create function dado_private.next_notification_slot(p_rule public.notification_schedules)
returns timestamptz language sql stable set search_path = '' as $$
    -- Start at the first possible civil day; allow for a skipped DST slot.
    select min(slot.instant)
    from generate_series(0, case when p_rule.recurrence = 'once' then 0 else 14 end) n
    cross join lateral (select case when p_rule.recurrence = 'once' then p_rule.starts_on else
        greatest((statement_timestamp() at time zone p_rule.time_zone)::date, p_rule.starts_on) + n end as day) d
    cross join lateral (select dado_private.notification_slot(p_rule, d.day) as instant) slot
    where slot.instant > statement_timestamp();
$$;

create function public.read_notification_overview(p_household_id uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
    if not exists (select from dado_private.accessible_households(true) h(id) where id = p_household_id) then
        return '{"error":"forbidden"}';
    end if;
    return (
        with slots as (
            select id, name, dado_private.next_notification_slot(s) as instant
            from public.notification_schedules s
            where household_id = p_household_id and enabled and deleted_at is null and trigger_type = 'clock'
        )
        select jsonb_build_object(
            'activeSchedules', (select count(*) from slots),
            'activeDevices', (select count(*) from dado_private.notification_devices(p_household_id)),
            'sent', count(*) filter (where status = 'sent'),
            'skipped', count(*) filter (where status = 'skipped'),
            'failed', count(*) filter (where status = 'failed'),
            'nextSend', (select jsonb_build_object('name', name, 'instant', instant)
                from slots where instant is not null order by instant, id limit 1),
            'nextByRule', (select coalesce(jsonb_object_agg(id, instant), '{}'::jsonb) from slots)
        )
        from public.notification_logs where household_id = p_household_id
    );
end;
$$;

create function public.preview_notification_draft(
    p_household_id uuid, p_date text, p_rule jsonb default null, p_template jsonb default null
)
returns jsonb language plpgsql stable security definer set search_path = '' set datestyle = 'ISO, YMD' as $$
declare
    home_zone text;
    preview_day date := dado_private.weekly_date(p_date);
    today date;
    rule public.notification_schedules;
    template public.notification_templates;
    context record;
    next_slot timestamptz;
    reason text;
begin
    select h.time_zone into home_zone from public.households h
    where h.id = p_household_id and h.id in (select dado_private.accessible_households(true));
    if not found then return '{"error":"forbidden"}'; end if;
    if preview_day is null or (p_rule is null) = (p_template is null) then
        return '{"error":"invalid_input"}';
    end if;
    if p_template is not null then
        template.title := p_template ->> 'title';
        template.body := p_template ->> 'body';
        template.legacy_literal := false;
        if not coalesce(dado_private.valid_notification_copy(template.title)
                and dado_private.valid_notification_copy(template.body), false) then
            return '{"error":"invalid_input"}';
        end if;
    else
        rule.trigger_type := p_rule ->> 'trigger';
        rule.send_condition := p_rule ->> 'condition';
        rule.enabled := coalesce((p_rule ->> 'enabled')::boolean, false);
        rule.skip_kod_oca := true;
        rule.skip_no_scheduled_tasks := true;
        rule.skip_all_tasks_completed := rule.send_condition = 'incomplete_scheduled_tasks';
        select * into template
        from public.notification_templates
        where household_id = p_household_id and id = (p_rule ->> 'templateId')::uuid;
        if not found
            or coalesce(rule.send_condition, '') not in ('always', 'incomplete_scheduled_tasks', 'no_tasks_completed', 'all_tasks_completed')
            or coalesce(rule.trigger_type, '') not in ('clock', 'completion')
            or (rule.trigger_type = 'completion' and (rule.send_condition <> 'all_tasks_completed'
                or p_rule ?| array['localTime', 'timeZone', 'recurrence', 'startsOn', 'endsOn', 'weekdays'])) then
            return '{"error":"invalid_input"}';
        end if;
    end if;

    today := (statement_timestamp() at time zone home_zone)::date;
    if rule.trigger_type = 'clock' then
        rule.local_time := (p_rule ->> 'localTime')::time;
        rule.time_zone := p_rule ->> 'timeZone';
        rule.recurrence := p_rule ->> 'recurrence';
        rule.starts_on := dado_private.weekly_date(p_rule ->> 'startsOn');
        rule.ends_on := dado_private.weekly_date(p_rule ->> 'endsOn');
        if rule.local_time is null or rule.local_time >= time '24:00' or coalesce(rule.recurrence, '') not in ('once', 'daily')
            or not exists (select from pg_catalog.pg_timezone_names where name = rule.time_zone)
            or (p_rule ->> 'startsOn' is not null and rule.starts_on is null)
            or (p_rule ->> 'endsOn' is not null and rule.ends_on is null)
            or rule.starts_on > rule.ends_on or (rule.recurrence = 'once' and (rule.starts_on is null or rule.ends_on is not null))
            or jsonb_typeof(p_rule -> 'weekdays') is distinct from 'array' then
            return '{"error":"invalid_input"}';
        end if;
        if exists (select from jsonb_array_elements(p_rule -> 'weekdays') day where day::text !~ '^[1-7]$') then
            return '{"error":"invalid_input"}';
        end if;
        select bit_or(1 << (day::integer - 1)) into rule.weekday_mask
        from jsonb_array_elements_text(p_rule -> 'weekdays') day having count(*) = count(distinct day);
        if rule.weekday_mask is null then return '{"error":"invalid_input"}'; end if;
        if rule.enabled then next_slot := dado_private.next_notification_slot(rule); end if;
    end if;

    select * into context from dado_private.notification_context(p_household_id, preview_day, today, rule, template);
    if context.reason = 'missing_child' then return '{"error":"configuration_unavailable"}'; end if;
    if p_rule is not null then
        reason := case
            when not rule.enabled then 'schedule_disabled'
            when rule.trigger_type = 'clock' and dado_private.notification_slot(rule, preview_day) is null then 'outside_schedule'
            when context.reason in ('masked_day', 'no_tasks_due') then context.reason
            when preview_day > today then 'future_day'
            when rule.trigger_type = 'completion' and preview_day <> today then 'expired'
            else context.reason
        end;
    end if;
    return jsonb_build_object('title', context.title, 'body', context.body, 'reason', reason, 'nextOccurrence', next_slot);
exception when data_exception then
    return '{"error":"invalid_input"}';
end;
$$;

create function public.read_delivery_history(
    p_household_id uuid, p_first_date text default null, p_last_date text default null,
    p_status text default null, p_device_id uuid default null, p_type text default null, p_cursor uuid default null
)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    home_zone text;
    first_day date := dado_private.weekly_date(p_first_date);
    last_day date := dado_private.weekly_date(p_last_date);
    after_instant timestamptz;
begin
    select h.time_zone into home_zone from public.households h
    where h.id = p_household_id and h.id in (select dado_private.accessible_households(true));
    if not found then return '{"error":"forbidden"}'; end if;
    if (p_first_date is not null and first_day is null) or (p_last_date is not null and last_day is null)
        or first_day > last_day
        or p_status not in ('scheduled', 'processing', 'sent', 'skipped', 'failed', 'cancelled')
        or p_type not in ('clock', 'celebration', 'test') then
        return '{"error":"invalid_input"}';
    end if;
    if p_cursor is not null then
        select scheduled_at into after_instant from public.notification_logs
        where household_id = p_household_id and outbox_id = p_cursor;
        if not found then return '{"error":"invalid_input"}'; end if;
    end if;
    return (
        with candidates as (
            select l.*, d.name as device_name
            from public.notification_logs l join public.devices d on (d.household_id, d.id) = (l.household_id, l.device_id)
            where l.household_id = p_household_id
                and (first_day is null or l.scheduled_at >= first_day::timestamp at time zone home_zone)
                and (last_day is null or l.scheduled_at < (last_day + 1)::timestamp at time zone home_zone)
                and (p_status is null or l.status = p_status)
                and (p_type is null or l.kind = p_type)
                and (p_device_id is null or l.device_id = p_device_id)
                and (p_cursor is null or (l.scheduled_at, l.outbox_id) < (after_instant, p_cursor))
            order by scheduled_at desc, outbox_id desc limit 31
        ), page as (
            select * from candidates order by scheduled_at desc, outbox_id desc limit 30
        )
        select jsonb_build_object(
            'rows', coalesce(jsonb_agg(jsonb_build_object(
                'id', outbox_id, 'name', notification_name, 'type', kind, 'deviceName', device_name,
                'title', rendered_title, 'body', rendered_body, 'scheduledAt', scheduled_at, 'executedAt', executed_at,
                'status', status, 'reason', reason_code, 'attempts', attempts
            ) order by scheduled_at desc, outbox_id desc), '[]'::jsonb),
            'nextCursor', case when (select count(*) from candidates) > 30 then
                (select outbox_id from page order by scheduled_at, outbox_id limit 1) end,
            'devices', (select coalesce(jsonb_agg(jsonb_build_object('id', d.id, 'name', d.name) order by d.name, d.id), '[]'::jsonb)
                from public.devices d where d.household_id = p_household_id and exists (
                    select from public.notification_logs l where l.household_id = d.household_id and l.device_id = d.id
                ))
        ) from page
    );
end;
$$;

revoke execute on function dado_private.next_notification_slot(public.notification_schedules),
    public.read_notification_overview(uuid), public.preview_notification_draft(uuid, text, jsonb, jsonb),
    public.read_delivery_history(uuid, text, text, text, uuid, text, uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_notification_overview(uuid), public.preview_notification_draft(uuid, text, jsonb, jsonb),
    public.read_delivery_history(uuid, text, text, text, uuid, text, uuid) to authenticated;
