create or replace function public.request_notification_test(
    p_household_id uuid, p_device_id uuid, p_template_id uuid, p_operation_id uuid
) returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    principal uuid := auth.uid();
    previous public.notification_outbox%rowtype;
    reserved_id uuid;
    template_name text;
    requested_at timestamptz;
    forbidden jsonb := '{"error":"forbidden"}';
    conflict jsonb := '{"error":"conflict"}';
begin
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return forbidden;
    end if;
    if p_operation_id is null or p_device_id is null or p_template_id is null then
        return '{"error":"invalid_input"}'::jsonb;
    end if;

    -- Use the same lock order as device revocation and serialize the household rate limit.
    perform 1 from public.households where id = p_household_id for update;
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return forbidden;
    end if;
    select * into previous from public.notification_outbox
    where (household_id, requested_by, operation_id) = (p_household_id, principal, p_operation_id) and kind = 'test';
    if found then
        if (p_device_id, p_template_id) = (previous.device_id, previous.template_id) then
            return jsonb_build_object('id', previous.id);
        end if;
        return conflict;
    end if;
    if exists (
        select from public.audit_logs where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id)
    ) or exists (
        select from dado_private.completion_receipts
        where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        return conflict;
    end if;
    select name into template_name from public.notification_templates
    where (household_id, id) = (p_household_id, p_template_id);
    if not found then
        return '{"error":"invalid_input"}'::jsonb;
    end if;
    -- A rejected recipient is definitive after authorization and receipt lookup.
    if dado_private.lock_active_notification_device(p_household_id, p_device_id) is null then
        return '{"error":"device_unauthorized"}'::jsonb;
    end if;

    requested_at := clock_timestamp();
    if not exists (
        select from public.notification_subscriptions s
        join public.notification_preferences p using (household_id, device_id)
        where (s.household_id, s.device_id) = (p_household_id, p_device_id)
          and p.enabled and p.permission = 'granted' and (s.expires_at is null or s.expires_at > requested_at)
    ) then
        return '{"error":"push_unavailable"}'::jsonb;
    end if;
    if exists (
        select from public.notification_outbox
        where household_id = p_household_id and kind = 'test' and device_id = p_device_id
            and created_at > requested_at - interval '1 minute'
    ) or (
        select count(*) from public.notification_outbox
        where household_id = p_household_id and kind = 'test' and created_at > requested_at - interval '10 minutes'
    ) >= 5 then
        return '{"error":"rate_limited"}'::jsonb;
    end if;

    insert into public.audit_logs (household_id, actor_id, action, operation_id, device_id)
    values (p_household_id, principal, 'notification.testSend', p_operation_id, p_device_id);
    insert into public.notification_outbox (
        household_id, device_id, kind, template_id, requested_by, operation_id,
        scheduled_at, created_at, expires_at, available_at
    ) values (
        p_household_id, p_device_id, 'test', p_template_id, principal, p_operation_id,
        requested_at, requested_at, requested_at + interval '5 minutes', requested_at
    ) returning id into reserved_id;
    insert into public.notification_logs (household_id, outbox_id, device_id, kind, notification_name, scheduled_at)
    values (p_household_id, reserved_id, p_device_id, 'test', template_name, requested_at);
    return jsonb_build_object('id', reserved_id);
end;
$$;
