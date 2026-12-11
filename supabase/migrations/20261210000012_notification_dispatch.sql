-- Durable recipient reservations. Workers may update processing metadata, but
-- cannot rewrite or delete occurrence identities after an attempt.
-- Test requests reserve work; this migration does not perform network delivery.
create table public.notification_outbox (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    device_id uuid not null,
    kind text not null,
    schedule_id uuid,
    schedule_version bigint check (schedule_version > 0),
    child_key uuid,
    local_date date check (isfinite(local_date)),
    local_slot time check (local_slot < time '24:00'),
    template_id uuid not null,
    requested_by uuid,
    operation_id uuid,
    scheduled_at timestamptz not null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null check (expires_at > scheduled_at and isfinite(expires_at)),
    available_at timestamptz not null,
    claim_id uuid,
    claim_until timestamptz,
    finalized_at timestamptz,
    unique (household_id, id, device_id, kind),
    foreign key (household_id, device_id) references public.devices (household_id, id),
    foreign key (household_id, schedule_id) references public.notification_schedules (household_id, id),
    foreign key (household_id, template_id) references public.notification_templates (household_id, id),
    foreign key (child_key) references public.child_profiles (household_id),
    foreign key (household_id, requested_by, operation_id)
        references public.audit_logs (household_id, actor_id, operation_id),
    check (child_key is null or child_key = household_id),
    check ((claim_id is null) = (claim_until is null)),
    check (finalized_at is null or claim_id is null),
    check (
        (kind = 'clock' and schedule_id is not null and schedule_version is not null and child_key is null
            and local_date is not null and local_slot is not null and requested_by is null and operation_id is null)
        or (kind = 'celebration' and schedule_id is not null and schedule_version is not null and child_key is not null
            and local_date is not null and local_slot is null and requested_by is null and operation_id is null)
        or (kind = 'test' and schedule_id is null and schedule_version is null and child_key is null
            and local_date is null and local_slot is null and requested_by is not null and operation_id is not null)
    )
);

create unique index notification_clock_occurrence_idx
    on public.notification_outbox (household_id, schedule_id, local_date, local_slot, device_id) where kind = 'clock';
create unique index notification_celebration_occurrence_idx
    on public.notification_outbox (household_id, child_key, local_date, device_id) where kind = 'celebration';
create unique index notification_test_operation_idx
    on public.notification_outbox (household_id, requested_by, operation_id) where kind = 'test';
create index notification_test_rate_idx on public.notification_outbox (household_id, created_at desc)
    include (device_id) where kind = 'test';
create index notification_outbox_available_idx on public.notification_outbox (available_at, id)
    where finalized_at is null;
create index notification_outbox_device_idx on public.notification_outbox (household_id, device_id);
create index notification_outbox_template_idx on public.notification_outbox (household_id, template_id);
create index notification_outbox_schedule_idx on public.notification_outbox (household_id, schedule_id)
    where schedule_id is not null;

-- Browser-visible history contains delivery metadata only. Subscription material
-- and transport responses must never be written here.
create table public.notification_logs (
    household_id uuid not null,
    outbox_id uuid not null,
    device_id uuid not null,
    kind text not null check (kind in ('clock', 'celebration', 'test')),
    notification_name text not null,
    rendered_title text,
    rendered_body text,
    scheduled_at timestamptz not null,
    executed_at timestamptz,
    status text not null default 'scheduled'
        check (status in ('scheduled', 'processing', 'sent', 'skipped', 'failed', 'cancelled')),
    reason_code text check (reason_code ~ '^[a-z][a-z0-9_]{0,63}$'),
    attempts integer not null default 0 check (attempts >= 0),
    primary key (household_id, outbox_id),
    foreign key (household_id, device_id) references public.devices (household_id, id),
    foreign key (household_id, outbox_id, device_id, kind)
        references public.notification_outbox (household_id, id, device_id, kind),
    check ((rendered_title is null) = (rendered_body is null))
);

create index notification_logs_date_idx on public.notification_logs (household_id, scheduled_at desc, outbox_id desc);
create index notification_logs_device_idx on public.notification_logs (household_id, device_id, scheduled_at desc, outbox_id desc);
create index notification_logs_status_idx on public.notification_logs (household_id, status, scheduled_at desc, outbox_id desc);
create index notification_logs_kind_idx on public.notification_logs (household_id, kind, scheduled_at desc, outbox_id desc);
create index notification_logs_accepted_idx on public.notification_logs (household_id, device_id, executed_at desc)
    where status = 'sent';

alter table public.notification_outbox enable row level security;
alter table public.notification_logs enable row level security;
revoke all on public.notification_outbox, public.notification_logs from public, anon, authenticated, service_role;
grant select, insert on public.notification_outbox, public.notification_logs to service_role;
grant update (available_at, claim_id, claim_until, finalized_at) on public.notification_outbox to service_role;
grant update (rendered_title, rendered_body, executed_at, status, reason_code, attempts)
    on public.notification_logs to service_role;
grant select on public.notification_logs to authenticated;
create policy notification_logs_admin_read on public.notification_logs for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));

create function public.request_notification_test(
    p_household_id uuid, p_device_id uuid, p_template_id uuid, p_operation_id uuid
)
returns jsonb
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
    if not found or dado_private.lock_active_notification_device(p_household_id, p_device_id) is null then
        return forbidden;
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

create function public.read_notification_config(p_household_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
    select coalesce((
        select jsonb_build_object(
            'revision', h.revision,
            'rules', coalesce((
                select jsonb_agg(jsonb_build_object(
                    'id', s.id, 'name', s.name, 'enabled', s.enabled, 'trigger', s.trigger_type,
                    'templateId', s.template_id, 'condition', s.send_condition, 'target', s.target,
                    'presetKey', s.preset_key, 'version', s.version, 'deviceIds', array(
                        select sd.device_id from public.notification_schedule_devices sd
                        where (sd.household_id, sd.schedule_id) = (s.household_id, s.id) order by sd.device_id
                    )
                ) || case when s.trigger_type = 'clock' then jsonb_build_object(
                    'localTime', s.local_time, 'timeZone', s.time_zone, 'recurrence', s.recurrence,
                    'startsOn', s.starts_on, 'endsOn', s.ends_on, 'weekdays', array(
                        select day from generate_series(1, 7) day
                        where (s.weekday_mask & (1 << (day - 1))) <> 0 order by day
                    )
                ) else '{}'::jsonb end order by s.created_at, s.id)
                from public.notification_schedules s where s.household_id = h.id and s.deleted_at is null
            ), '[]'::jsonb),
            'templates', coalesce((
                select jsonb_agg(to_jsonb(t) order by t.created_at, t.id)
                from public.notification_templates t where t.household_id = h.id
            ), '[]'::jsonb),
            'devices', coalesce((
                select jsonb_agg(dado_private.notification_device_state(d.household_id, d.id) ||
                    jsonb_build_object('id', d.id, 'name', d.name, 'lastAccepted', (
                        select max(l.executed_at) from public.notification_logs l
                        where (l.household_id, l.device_id) = (d.household_id, d.id) and l.status = 'sent'
                    )) order by d.name, d.id)
                from public.devices d join auth.users u on u.id = d.user_id
                where d.household_id = h.id and d.revoked_at is null and u.is_anonymous is true
                  and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
            ), '[]'::jsonb),
            'needsEveningReconciliation', exists (
                select from dado_private.notification_preset_reconciliation r
                where r.household_id = h.id and not exists (
                    select from public.notification_schedules s
                    where s.household_id = h.id and s.preset_key = 'evening'
                )
            )
        )
        from public.households h
        where h.id = p_household_id and h.id in (select dado_private.accessible_households(true))
    ), '{"error":"forbidden"}'::jsonb);
$$;

revoke execute on function public.request_notification_test(uuid, uuid, uuid, uuid), public.read_notification_config(uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.request_notification_test(uuid, uuid, uuid, uuid), public.read_notification_config(uuid)
    to authenticated;
