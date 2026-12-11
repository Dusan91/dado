-- Retire the old endpoint so cached clients cannot replay a stale enabled value.
alter function public.set_push_enabled(uuid, boolean, text) rename to set_push_preference;

create function public.report_push_permission(p_household_id uuid, p_permission text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    device uuid := dado_private.lock_own_notification_device(p_household_id);
begin
    if device is null then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if p_permission is null or p_permission not in ('default', 'denied') then
        return jsonb_build_object('error', 'invalid_input');
    end if;

    insert into public.notification_preferences (household_id, device_id, permission)
    values (p_household_id, device, p_permission)
    on conflict (household_id, device_id) do update set permission = excluded.permission,
        updated_at = clock_timestamp();
    delete from public.notification_subscriptions where (household_id, device_id) = (p_household_id, device);
    return dado_private.notification_device_state(p_household_id, device);
end;
$$;

revoke execute on function public.report_push_permission(uuid, text)
    from public, anon, authenticated, service_role;
grant execute on function public.report_push_permission(uuid, text) to authenticated;
