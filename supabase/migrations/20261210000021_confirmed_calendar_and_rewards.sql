create or replace function public.read_week(p_household_id uuid, p_anchor text)
returns jsonb
language plpgsql
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    principal uuid := auth.uid();
    anchor date := dado_private.weekly_date(p_anchor);
    monday date;
    home public.households%rowtype;
    today date;
    is_admin boolean;
    child_configured boolean;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    if not exists (select from dado_private.accessible_households(false) h(id) where h.id = p_household_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    monday := anchor - (extract(isodow from anchor)::integer - 1);
    if monday is null or monday < date '0001-01-01' or monday + 6 > date '9999-12-31' then
        return jsonb_build_object('error', 'invalid_input');
    end if;

    -- Pin the revision and calendar together, and recheck access after waiting.
    select * into home from public.households where id = p_household_id for share;
    if not found or not exists (
        select from dado_private.accessible_households(false) h(id) where h.id = p_household_id
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    is_admin := exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id);
    if not is_admin and dado_private.touch_device(p_household_id, principal) is null then
        return jsonb_build_object('error', 'forbidden');
    end if;
    today := (clock_timestamp() at time zone home.time_zone)::date;
    child_configured := exists (select from public.child_profiles c where c.household_id = home.id);

    return (
        with days as (
            select monday + n as local_date, s.local_date is not null as masked
            from generate_series(0, 6) n
            left join public.day_statuses s
                on (s.household_id, s.local_date) = (p_household_id, monday + n)
        ), week_tasks as (
            select distinct s.task_id
            from dado_private.task_schedule s
            where s.household_id = p_household_id
                and s.effective_from <= monday + 6 and (s.effective_until is null or s.effective_until > monday)
                and s.is_active and not s.is_archived and s.weekday_mask <> 0
        ), cells as (
            select task_id, days.*, cell.*,
                cell.scheduled and not days.masked and days.local_date <= today as due,
                child_configured and cell.scheduled and not days.masked
                    and (days.local_date = today or (is_admin and days.local_date < today)) as can_edit
            from week_tasks cross join days
            cross join lateral dado_private.weekly_cell(p_household_id, task_id, days.local_date, days.masked) cell
        ), row_headers as (
            select distinct on (task_id) task_id, label, icon, sort_order
            from cells
            order by task_id, effective_from desc nulls last, local_date desc
        ), week_rows as (
            select h.task_id, h.label, h.icon, h.sort_order,
                jsonb_agg(jsonb_build_object(
                    'date', c.local_date, 'label', coalesce(c.label, h.label),
                    'icon', coalesce(c.icon, h.icon), 'scheduled', c.scheduled,
                    'masked', c.masked, 'completed', case when c.due then c.completed end,
                    'canEdit', c.can_edit, 'token', c.token
                ) order by c.local_date) as cells
            from row_headers h join cells c using (task_id)
            group by h.task_id, h.label, h.icon, h.sort_order
            having bool_or(c.scheduled)
        ), daily as (
            select d.local_date, d.masked, count(*) filter (where c.due) as due,
                count(*) filter (where c.due and c.completed) as done
            from days d left join cells c using (local_date)
            group by d.local_date, d.masked
        ), totals as (
            select sum(due) as due, sum(done) as done from daily
        )
        select jsonb_build_object(
            'monday', monday, 'today', today, 'timeZone', home.time_zone, 'revision', home.revision,
            'columns', (select jsonb_agg(jsonb_build_object('date', local_date, 'masked', masked,
                'counts', jsonb_build_object('due', due, 'done', done)) order by local_date) from daily),
            'rows', coalesce((select jsonb_agg(jsonb_build_object('id', task_id, 'label', label,
                'icon', icon, 'cells', cells) order by sort_order, task_id) from week_rows), '[]'::jsonb),
            'counts', jsonb_build_object('due', totals.due, 'done', totals.done),
            'rewards', jsonb_build_object(
                'available', child_configured,
                'starDates', coalesce((select jsonb_agg(local_date order by local_date) from daily
                    where child_configured and due > 0 and done = due), '[]'::jsonb),
                'weeklyAchievement', child_configured and monday + 6 < today and totals.due > 0 and totals.done = totals.due
            )
        ) from totals
    );
end;
$$;

-- Both completion entry points use this function. Resolve exact authorized
-- receipts before checking configuration for a new write.
create or replace function public.set_completion(
    p_household_id uuid, p_task_id uuid, p_date text, p_desired boolean,
    p_observed_token text, p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    principal uuid := auth.uid();
    local_day date := dado_private.weekly_date(p_date);
    home public.households%rowtype;
    today date;
    is_admin boolean;
    cell record;
    previous dado_private.completion_receipts%rowtype;
    result jsonb;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    if not exists (select from dado_private.accessible_households(false) h(id) where h.id = p_household_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    select * into home from public.households where id = p_household_id for update;
    if not found or not exists (
        select from dado_private.accessible_households(false) h(id) where h.id = p_household_id
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    is_admin := exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id);
    if not is_admin and dado_private.touch_device(p_household_id, principal) is null then
        return jsonb_build_object('error', 'forbidden');
    end if;

    select * into previous from dado_private.completion_receipts r
    where (r.household_id, r.actor_id, r.operation_id) = (p_household_id, principal, p_operation_id);
    if found then
        if (p_task_id, local_day, p_desired, p_observed_token) =
            (previous.task_id, previous.local_date, previous.desired, previous.observed_token) then
            return previous.receipt;
        end if;
        return jsonb_build_object('status', 'conflict');
    end if;
    if p_operation_id is null or p_task_id is null or local_day is null or p_desired is null
        or p_observed_token is null or p_observed_token !~ '^[0-9a-f]{64}$' then
        return jsonb_build_object('error', 'invalid_input');
    end if;
    if exists (
        select from public.audit_logs a
        where (a.household_id, a.actor_id, a.operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        return jsonb_build_object('status', 'conflict');
    end if;
    if not exists (select from public.tasks t where (t.household_id, t.id) = (p_household_id, p_task_id)) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    -- Keep the profile present through the write and its celebration trigger.
    perform from public.child_profiles c where c.household_id = home.id for key share;
    if not found then
        return jsonb_build_object('error', 'configuration_unavailable');
    end if;

    today := (clock_timestamp() at time zone home.time_zone)::date;
    if local_day > today or (not is_admin and local_day <> today) or exists (
        select from public.day_statuses s where (s.household_id, s.local_date) = (p_household_id, local_day)
    ) then
        return jsonb_build_object('status', 'ineligible');
    end if;
    select * into cell from dado_private.weekly_cell(p_household_id, p_task_id, local_day, false);
    if not cell.scheduled then
        return jsonb_build_object('status', 'ineligible');
    end if;
    if cell.token <> p_observed_token then
        return jsonb_build_object('status', 'conflict', 'current',
            jsonb_build_object('value', cell.completed, 'token', cell.token, 'revision', home.revision));
    end if;

    begin
        -- Avoid firing both the insert and update guards on an existing row.
        update public.task_completions set completed = p_desired, updated_by = principal
        where (household_id, task_id, local_date) = (p_household_id, p_task_id, local_day);
        if not found then
            insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
            values (p_household_id, p_task_id, local_day, p_desired, principal);
        end if;
    exception when check_violation then
        -- The completion trigger checks the clock again at write time.
        if not is_admin and local_day < (clock_timestamp() at time zone home.time_zone)::date then
            return jsonb_build_object('status', 'ineligible');
        end if;
        raise;
    end;

    select jsonb_build_object('status', 'committed', 'value', c.completed, 'token', c.token, 'revision', h.revision)
    into result
    from public.households h
    cross join dado_private.weekly_cell(p_household_id, p_task_id, local_day, false) c
    where h.id = p_household_id;

    if is_admin then
        insert into public.audit_logs (household_id, actor_id, action, operation_id, task_id)
        values (p_household_id, principal, 'completion.correct', p_operation_id, p_task_id);
    end if;
    insert into dado_private.completion_receipts
        (household_id, actor_id, operation_id, task_id, local_date, desired, observed_token, receipt)
    values (p_household_id, principal, p_operation_id, p_task_id, local_day, p_desired, p_observed_token, result);
    return result;
end;
$$;
