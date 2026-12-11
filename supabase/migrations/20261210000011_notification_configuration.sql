create function dado_private.valid_notification_copy(p_copy text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select btrim(p_copy) <> '' and regexp_replace(
        p_copy, '\{\{(name|total_tasks|completed_tasks|remaining_tasks|completion_percentage|streak|date|day_name)\}\}',
        '', 'g'
    ) !~ '\{\{|\}\}';
$$;

create table public.notification_templates (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households (id),
    name text not null check (btrim(name) <> ''),
    title text not null,
    body text not null,
    -- Legacy content is kept verbatim and rendered literally until edited.
    legacy_literal boolean not null default false,
    created_at timestamptz not null default now(),
    updated_at timestamptz not null default now(),
    unique (household_id, id),
    check (btrim(title) <> '' and (legacy_literal or dado_private.valid_notification_copy(title))),
    check (btrim(body) <> '' and (legacy_literal or dado_private.valid_notification_copy(body)))
);

alter table public.notification_schedules
    alter column title drop not null,
    alter column message drop not null,
    alter column local_time drop not null,
    alter column time_zone drop not null,
    alter column recurrence drop not null,
    drop constraint notification_schedules_recurrence_check,
    drop constraint notification_schedules_send_condition_check,
    drop constraint notification_schedules_target_check,
    add column template_id uuid,
    add column preset_key text check (preset_key in ('morning', 'afternoon', 'evening', 'celebration')),
    add column trigger_type text not null default 'clock',
    add column weekday_mask integer default 127,
    add column starts_on date check (isfinite(starts_on)),
    add column ends_on date check (isfinite(ends_on)),
    add column version bigint not null default 1 check (version > 0),
    add column deleted_at timestamptz,
    add unique (household_id, id),
    add unique (household_id, preset_key),
    add foreign key (household_id, template_id) references public.notification_templates (household_id, id),
    add check (target in ('authorized_devices_with_active_push', 'selected_devices')),
    add check (starts_on <= ends_on),
    add check (deleted_at is null or not enabled),
    add check (
        (trigger_type = 'clock' and local_time is not null and time_zone is not null
            and weekday_mask is not null and weekday_mask between 1 and 127 and recurrence is not null
            and (recurrence = 'daily' or (recurrence = 'once' and starts_on is not null and ends_on is null))
            and send_condition in ('always', 'incomplete_scheduled_tasks', 'no_tasks_completed', 'all_tasks_completed'))
        or
        (trigger_type = 'completion' and local_time is null and time_zone is null and recurrence is null
            and weekday_mask is null and starts_on is null and ends_on is null
            and send_condition = 'all_tasks_completed' and skip_kod_oca and skip_no_scheduled_tasks
            and not skip_all_tasks_completed)
    );

insert into public.notification_templates (id, household_id, name, title, body, legacy_literal, created_at)
select id, household_id, name, title, message, true, created_at from public.notification_schedules;

update public.notification_schedules set template_id = id;
alter table public.notification_schedules alter column template_id set not null;

create index notification_schedules_template_idx on public.notification_schedules (household_id, template_id);
create index notification_schedules_active_idx on public.notification_schedules (trigger_type, household_id)
    where enabled and deleted_at is null;

create table public.notification_schedule_devices (
    household_id uuid not null,
    schedule_id uuid not null,
    device_id uuid not null,
    primary key (household_id, schedule_id, device_id),
    foreign key (household_id, schedule_id) references public.notification_schedules (household_id, id),
    foreign key (household_id, device_id) references public.devices (household_id, id)
);
create index notification_schedule_devices_device_idx on public.notification_schedule_devices (household_id, device_id);

create table public.notification_subscriptions (
    household_id uuid not null,
    device_id uuid not null,
    -- Shape validation only; dispatch must enforce its own outbound destination policy.
    endpoint text not null unique check (
        octet_length(endpoint) <= 2048 and endpoint ~ '^https://[A-Za-z0-9.-]+(:443)?/[^[:space:]#]+$'
    ),
    p256dh text not null check (p256dh ~ '^B[A-Za-z0-9_-]{86}$'),
    auth_secret text not null check (auth_secret ~ '^[A-Za-z0-9_-]{22}$'),
    expires_at timestamptz check (isfinite(expires_at)),
    updated_at timestamptz not null default now(),
    primary key (household_id, device_id),
    foreign key (household_id, device_id) references public.devices (household_id, id)
);

create table public.notification_preferences (
    household_id uuid not null,
    device_id uuid not null,
    enabled boolean not null default true,
    permission text not null default 'unknown' check (permission in ('unknown', 'default', 'denied', 'granted')),
    updated_at timestamptz not null default now(),
    primary key (household_id, device_id),
    foreign key (household_id, device_id) references public.devices (household_id, id)
);

create table dado_private.notification_preset_reconciliation (
    household_id uuid primary key references public.households (id),
    candidate_ids uuid[] not null,
    recorded_at timestamptz not null default now()
);

create table dado_private.notification_operation_receipts (
    household_id uuid not null,
    actor_id uuid not null,
    operation_id uuid not null,
    expected_revision bigint not null check (expected_revision >= 0),
    kind text not null,
    payload jsonb not null,
    result jsonb not null,
    primary key (household_id, actor_id, operation_id),
    foreign key (household_id, actor_id, operation_id)
        references public.audit_logs (household_id, actor_id, operation_id)
);

do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'notification_schedules', 'notification_templates', 'notification_schedule_devices',
        'notification_subscriptions', 'notification_preferences'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on public.%I from public, anon, authenticated, service_role', table_name);
        execute format('grant select on public.%I to service_role', table_name);
    end loop;
end;
$$;

grant delete on public.notification_subscriptions to service_role; -- retire an invalid endpoint
alter table dado_private.notification_preset_reconciliation enable row level security;
alter table dado_private.notification_operation_receipts enable row level security;
revoke all on dado_private.notification_preset_reconciliation, dado_private.notification_operation_receipts
    from public, anon, authenticated, service_role;

-- Compatibility for the existing operator bootstrap INSERT. New code uses template_id.
create function dado_private.notification_legacy_template()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if new.template_id is null and new.title is not null and new.message is not null then
        insert into public.notification_templates (id, household_id, name, title, body, legacy_literal, created_at)
        values (new.id, new.household_id, new.name, new.title, new.message, true, new.created_at);
        new.template_id := new.id;
    end if;
    return new;
end;
$$;

create trigger notification_legacy_template before insert on public.notification_schedules
for each row execute function dado_private.notification_legacy_template();

create function dado_private.provision_notification_presets(p_household_id uuid, p_bootstrapped_at timestamptz)
returns void
language plpgsql
set search_path = ''
as $$
declare
    candidates uuid[];
    preset record;
    template uuid;
begin
    if not exists (select from public.notification_schedules
        where household_id = p_household_id and preset_key = 'evening') then
        -- The old bootstrap wrote the reminder and its marker in one transaction.
        -- Names, copy, time and enabled state were editable and are not provenance.
        select coalesce(array_agg(id order by id), '{}') into candidates
        from public.notification_schedules
        where household_id = p_household_id and created_at = p_bootstrapped_at and preset_key is null;

        if cardinality(candidates) = 1 then
            update public.notification_schedules set preset_key = 'evening' where id = candidates[1];
        else
            insert into dado_private.notification_preset_reconciliation (household_id, candidate_ids)
            values (p_household_id, candidates) on conflict (household_id) do nothing;
            raise warning 'Evening reminder requires reconciliation for household %', p_household_id;
        end if;
    end if;

    for preset in select * from (values
        ('morning', 'Morning Reminder', 'Dobro jutro! ☀️', 'Spreman za novi dan i nove obaveze?', time '08:00'),
        ('afternoon', 'Afternoon Reminder', 'Kako napreduješ? 🚀', 'Proveri koje obaveze su ti još ostale.', time '16:00'),
        ('celebration', 'Daily Completion Celebration', 'Bravo, Danilo! 🎉',
            'Završio si sve današnje obaveze. Ponosni smo na tebe! ❤️', null)
    ) as p(key, name, title, body, local_time)
    loop
        if exists (select from public.notification_schedules
            where household_id = p_household_id and preset_key = preset.key) then
            continue;
        end if;
        insert into public.notification_templates (household_id, name, title, body)
        values (p_household_id, preset.name, preset.title, preset.body) returning id into template;
        insert into public.notification_schedules (
            household_id, template_id, preset_key, name, trigger_type, enabled, local_time,
            time_zone, recurrence, weekday_mask, send_condition, target,
            skip_kod_oca, skip_no_scheduled_tasks, skip_all_tasks_completed
        ) values (
            p_household_id, template, preset.key, preset.name,
            case when preset.local_time is null then 'completion' else 'clock' end,
            preset.local_time is null, preset.local_time,
            case when preset.local_time is not null then 'Europe/Belgrade' end,
            case when preset.local_time is not null then 'daily' end,
            case when preset.local_time is not null then 127 end,
            case when preset.local_time is null then 'all_tasks_completed' else 'incomplete_scheduled_tasks' end,
            'authorized_devices_with_active_push', true, true, preset.local_time is not null
        );
    end loop;
end;
$$;

create function dado_private.notification_bootstrap_presets()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    perform dado_private.provision_notification_presets(new.household_id, new.created_at);
    return new;
end;
$$;

create trigger notification_bootstrap_presets after insert on dado_private.household_bootstrap
for each row execute function dado_private.notification_bootstrap_presets();

select dado_private.provision_notification_presets(household_id, created_at)
from dado_private.household_bootstrap;

-- Share recipient checks between paired operations and test reservations. The row
-- lock serializes changes to subscription/preferences with device revocation.
create function dado_private.lock_active_notification_device(p_household_id uuid, p_device_id uuid)
returns uuid
language sql
set search_path = ''
as $$
    select d.id
    from public.devices d join auth.users u on u.id = d.user_id
    where (d.household_id, d.id) = (p_household_id, p_device_id)
      and d.revoked_at is null and u.is_anonymous is true
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    for update of d;
$$;

create function dado_private.lock_own_notification_device(p_household_id uuid)
returns uuid
language sql
set search_path = ''
as $$
    select dado_private.lock_active_notification_device(p_household_id, d.id)
    from public.devices d
    where d.household_id = p_household_id and d.user_id = auth.uid()
      and dado_private.has_live_session();
$$;

create function dado_private.invalidate_revoked_notification_subscription()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    delete from public.notification_subscriptions where (household_id, device_id) = (new.household_id, new.id);
    return new;
end;
$$;

create trigger invalidate_revoked_notification_subscription after update of revoked_at on public.devices
for each row when (old.revoked_at is null and new.revoked_at is not null)
execute function dado_private.invalidate_revoked_notification_subscription();

create function dado_private.notification_device_state(p_household_id uuid, p_device_id uuid)
returns jsonb
language sql
stable
set search_path = ''
as $$
    select jsonb_build_object(
        'enabled', coalesce(p.enabled, true),
        'permission', coalesce(p.permission, 'unknown'),
        'subscribed', s.device_id is not null and (s.expires_at is null or s.expires_at > statement_timestamp())
    )
    from public.devices d
    left join public.notification_preferences p on (p.household_id, p.device_id) = (d.household_id, d.id)
    left join public.notification_subscriptions s on (s.household_id, s.device_id) = (d.household_id, d.id)
    where (d.household_id, d.id) = (p_household_id, p_device_id);
$$;

create function public.read_push_state(p_household_id uuid)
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
    return dado_private.notification_device_state(p_household_id, device);
end;
$$;

create function public.register_push(p_household_id uuid, p_subscription jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
    device uuid := dado_private.lock_own_notification_device(p_household_id);
    expiry timestamptz;
begin
    if device is null then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if jsonb_typeof(p_subscription) is distinct from 'object'
        or jsonb_typeof(p_subscription -> 'endpoint') is distinct from 'string'
        or jsonb_typeof(p_subscription #> '{keys,p256dh}') is distinct from 'string'
        or jsonb_typeof(p_subscription #> '{keys,auth}') is distinct from 'string' then
        return jsonb_build_object('error', 'invalid_input');
    end if;
    if p_subscription ->> 'expirationTime' is not null then
        if jsonb_typeof(p_subscription -> 'expirationTime') <> 'number' then
            return jsonb_build_object('error', 'invalid_input');
        end if;
        expiry := to_timestamp((p_subscription ->> 'expirationTime')::double precision / 1000);
        if expiry <= clock_timestamp() or not isfinite(expiry) then
            return jsonb_build_object('error', 'invalid_input');
        end if;
    end if;

    insert into public.notification_subscriptions (household_id, device_id, endpoint, p256dh, auth_secret, expires_at)
    values (p_household_id, device, p_subscription ->> 'endpoint',
        p_subscription #>> '{keys,p256dh}', p_subscription #>> '{keys,auth}', expiry)
    on conflict (household_id, device_id) do update set endpoint = excluded.endpoint, p256dh = excluded.p256dh,
        auth_secret = excluded.auth_secret, expires_at = excluded.expires_at, updated_at = clock_timestamp();
    insert into public.notification_preferences (household_id, device_id, permission)
    values (p_household_id, device, 'granted')
    on conflict (household_id, device_id) do update set permission = excluded.permission, updated_at = clock_timestamp();

    return dado_private.notification_device_state(p_household_id, device);
exception
    when unique_violation then
        return jsonb_build_object('error', 'subscription_conflict');
    when check_violation or datetime_field_overflow or numeric_value_out_of_range then
        return jsonb_build_object('error', 'invalid_input');
end;
$$;

create function public.set_push_enabled(p_household_id uuid, p_enabled boolean, p_permission text default null)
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
    if p_enabled is null or p_permission not in ('unknown', 'default', 'denied', 'granted') then
        return jsonb_build_object('error', 'invalid_input');
    end if;
    insert into public.notification_preferences as preference (household_id, device_id, enabled, permission)
    values (p_household_id, device, p_enabled, coalesce(p_permission, 'unknown'))
    on conflict (household_id, device_id) do update set enabled = excluded.enabled,
        permission = coalesce(p_permission, preference.permission), updated_at = clock_timestamp();
    if p_permission in ('default', 'denied') then
        delete from public.notification_subscriptions where (household_id, device_id) = (p_household_id, device);
    end if;
    return dado_private.notification_device_state(p_household_id, device);
end;
$$;

create function public.mutate_notification_config(
    p_household_id uuid, p_operation_id uuid, p_expected_revision bigint, p_kind text, p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    principal uuid := auth.uid();
    current_revision bigint;
    previous dado_private.notification_operation_receipts%rowtype;
    affected_id uuid;
    target_device uuid;
    selected_ids uuid[];
    weekdays jsonb;
    rule public.notification_schedules%rowtype;
    invalid jsonb := '{"error":"invalid_input"}';
    conflict jsonb := '{"error":"conflict"}';
    forbidden jsonb := '{"error":"forbidden"}';
    result jsonb;
begin
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return forbidden;
    end if;
    select revision into current_revision from public.households where id = p_household_id for update;
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return forbidden;
    end if;
    if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0
        or jsonb_typeof(p_payload) is distinct from 'object' then
        return invalid;
    end if;
    select * into previous from dado_private.notification_operation_receipts
    where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id);
    if found then
        if (p_expected_revision, p_kind, p_payload) = (previous.expected_revision, previous.kind, previous.payload) then
            return previous.result;
        end if;
        return conflict;
    end if;
    if p_expected_revision <> current_revision or exists (
        select from public.audit_logs where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id)
    ) or exists (
        select from dado_private.completion_receipts
        where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        return conflict || jsonb_build_object('revision', current_revision);
    end if;

    affected_id := (p_payload ->> 'id')::uuid;
    case p_kind
    when 'saveTemplate' then
        if affected_id is null then
            insert into public.notification_templates (household_id, name, title, body)
            values (p_household_id, p_payload ->> 'name', p_payload ->> 'title', p_payload ->> 'body')
            returning id into affected_id;
        else
            update public.notification_templates set name = p_payload ->> 'name', title = p_payload ->> 'title',
                body = p_payload ->> 'body', legacy_literal = false, updated_at = clock_timestamp()
            where (household_id, id) = (p_household_id, affected_id);
            if not found then return forbidden; end if;
            update public.notification_schedules set version = version + 1
            where (household_id, template_id) = (p_household_id, affected_id) and deleted_at is null;
        end if;
    when 'saveRule' then
        rule.name := p_payload ->> 'name';
        rule.template_id := (p_payload ->> 'templateId')::uuid;
        rule.enabled := coalesce((p_payload ->> 'enabled')::boolean, false);
        rule.trigger_type := p_payload ->> 'trigger';
        rule.send_condition := p_payload ->> 'condition';
        rule.target := p_payload ->> 'target';
        rule.local_time := (p_payload ->> 'localTime')::time;
        rule.time_zone := p_payload ->> 'timeZone';
        rule.recurrence := p_payload ->> 'recurrence';
        rule.starts_on := (p_payload ->> 'startsOn')::date;
        rule.ends_on := (p_payload ->> 'endsOn')::date;
        if (rule.trigger_type = 'completion' and p_payload ?| array[
            'localTime', 'timeZone', 'recurrence', 'startsOn', 'endsOn', 'weekdays'
        ]) or (rule.trigger_type = 'clock' and not exists (
            select from pg_catalog.pg_timezone_names where name = rule.time_zone
        )) then
            return invalid;
        end if;
        if rule.trigger_type = 'clock' then
            weekdays := p_payload -> 'weekdays';
            if jsonb_typeof(weekdays) is distinct from 'array' then
                return invalid;
            end if;
            if exists (
                select from jsonb_array_elements(weekdays) day
                where jsonb_typeof(day) <> 'number' or day::text !~ '^[1-7]$'
            ) then
                return invalid;
            end if;
            select bit_or(1 << (day::integer - 1)) into rule.weekday_mask
            from jsonb_array_elements_text(weekdays) day
            having count(*) = count(distinct day);
        end if;
        select array(select value::uuid from jsonb_array_elements_text(
            coalesce(p_payload -> 'deviceIds', '[]'::jsonb)
        )) into selected_ids;
        if (rule.target = 'selected_devices') is distinct from (cardinality(selected_ids) > 0)
            or cardinality(selected_ids) <> (select count(distinct device_id) from unnest(selected_ids) ids(device_id))
            or exists (
                select from unnest(selected_ids) ids(device_id)
                where not exists (select from public.devices d where (d.household_id, d.id) = (p_household_id, ids.device_id))
            ) then
            return invalid;
        end if;

        if affected_id is null then
            insert into public.notification_schedules (household_id, template_id, name, enabled, trigger_type,
                send_condition, target, local_time, time_zone, recurrence, starts_on, ends_on, weekday_mask,
                skip_kod_oca, skip_no_scheduled_tasks, skip_all_tasks_completed)
            values (p_household_id, rule.template_id, rule.name, rule.enabled, rule.trigger_type,
                rule.send_condition, rule.target, rule.local_time, rule.time_zone, rule.recurrence,
                rule.starts_on, rule.ends_on, rule.weekday_mask, true, true, rule.send_condition = 'incomplete_scheduled_tasks')
            returning id into affected_id;
        else
            update public.notification_schedules set template_id = rule.template_id, name = rule.name,
                enabled = rule.enabled, trigger_type = rule.trigger_type, send_condition = rule.send_condition,
                target = rule.target, local_time = rule.local_time, time_zone = rule.time_zone, recurrence = rule.recurrence,
                starts_on = rule.starts_on, ends_on = rule.ends_on, weekday_mask = rule.weekday_mask,
                skip_kod_oca = true, skip_no_scheduled_tasks = true,
                skip_all_tasks_completed = rule.send_condition = 'incomplete_scheduled_tasks', version = version + 1
            where (household_id, id) = (p_household_id, affected_id) and deleted_at is null;
            if not found then return forbidden; end if;
            delete from public.notification_schedule_devices where (household_id, schedule_id) = (p_household_id, affected_id);
        end if;
        insert into public.notification_schedule_devices (household_id, schedule_id, device_id)
        select p_household_id, affected_id, device_id from unnest(selected_ids) ids(device_id);
    when 'deleteRule' then
        update public.notification_schedules set deleted_at = clock_timestamp(), enabled = false, version = version + 1
        where (household_id, id) = (p_household_id, affected_id) and deleted_at is null;
        if not found then return forbidden; end if;
        delete from public.notification_schedule_devices where (household_id, schedule_id) = (p_household_id, affected_id);
    when 'disableDevicePush' then
        target_device := dado_private.lock_active_notification_device(p_household_id, affected_id);
        if target_device is null then return forbidden; end if;
        insert into public.notification_preferences (household_id, device_id, enabled)
        values (p_household_id, target_device, false)
        on conflict (household_id, device_id) do update set enabled = false, updated_at = clock_timestamp();
    else
        return invalid;
    end case;

    update public.households set revision = revision + 1 where id = p_household_id returning revision into current_revision;
    result := jsonb_build_object('id', affected_id, 'revision', current_revision);
    insert into public.audit_logs (household_id, actor_id, action, operation_id, device_id)
    values (p_household_id, principal, 'notification.' || p_kind, p_operation_id, target_device);
    insert into dado_private.notification_operation_receipts values
        (p_household_id, principal, p_operation_id, p_expected_revision, p_kind, p_payload, result);
    return result;
exception
    when data_exception or check_violation or foreign_key_violation or not_null_violation then
        return invalid;
end;
$$;

grant select on public.notification_schedules, public.notification_templates, public.notification_schedule_devices
    to authenticated;

create policy notification_schedules_admin_read on public.notification_schedules for select to authenticated
    using (deleted_at is null and household_id in (select dado_private.accessible_households(true)));
create policy notification_templates_admin_read on public.notification_templates for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy notification_schedule_devices_admin_read on public.notification_schedule_devices for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));

revoke execute on function dado_private.valid_notification_copy(text), dado_private.notification_legacy_template(),
    dado_private.provision_notification_presets(uuid, timestamptz), dado_private.notification_bootstrap_presets(),
    dado_private.lock_active_notification_device(uuid, uuid), dado_private.lock_own_notification_device(uuid),
    dado_private.invalidate_revoked_notification_subscription(), dado_private.notification_device_state(uuid, uuid),
    public.read_push_state(uuid), public.register_push(uuid, jsonb), public.set_push_enabled(uuid, boolean, text),
    public.mutate_notification_config(uuid, uuid, bigint, text, jsonb)
    from public, anon, authenticated, service_role;

grant execute on function public.read_push_state(uuid), public.register_push(uuid, jsonb),
    public.set_push_enabled(uuid, boolean, text), public.mutate_notification_config(uuid, uuid, bigint, text, jsonb)
    to authenticated;
