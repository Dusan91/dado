-- Keep authorization and exact receipt replay ahead of new-write validation.
create or replace function public.mutate_notification_config(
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
        rule.starts_on := dado_private.weekly_date(p_payload ->> 'startsOn');
        rule.ends_on := dado_private.weekly_date(p_payload ->> 'endsOn');
        if (p_payload ->> 'startsOn' is not null and rule.starts_on is null)
            or (p_payload ->> 'endsOn' is not null and rule.ends_on is null) then
            return invalid;
        end if;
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
        if target_device is null then return '{"error":"device_unauthorized"}'::jsonb; end if;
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

create or replace function dado_private.next_notification_slot(p_rule public.notification_schedules)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
    -- Keep legacy rules visible for repair without emitting out-of-range next-send dates.
    if not dado_private.notification_zone_valid(p_rule.time_zone)
        or p_rule.starts_on > date '9999-12-31'
        or (p_rule.recurrence = 'once' and p_rule.starts_on < date '0001-01-01') then
        return null;
    end if;
    -- Start at the first possible civil day; allow for a skipped DST slot.
    return (
        select min(slot.instant)
        from generate_series(0, case when p_rule.recurrence = 'once' then 0 else 14 end) n
        cross join lateral (select case when p_rule.recurrence = 'once' then p_rule.starts_on else
            greatest((statement_timestamp() at time zone p_rule.time_zone)::date, p_rule.starts_on) + n end as day) d
        cross join lateral (select dado_private.notification_slot(p_rule, d.day) as instant) slot
        where slot.instant > statement_timestamp()
            and slot.instant < timestamptz '10000-01-01 00:00:00+00'
    );
end;
$$;
