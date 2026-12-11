-- Keep derived credit out of report_cells, which also feeds notification rules
-- and completion-event eligibility. Preserve its dated schedule and tokens.
create function dado_private.progress_cells(
    p_household_id uuid, p_first date, p_last date, p_today date, p_task_id uuid
)
returns table (
    local_date date, masked boolean, task_id uuid, effective_from date, label text, icon text,
    sort_order integer, scheduled boolean, eligible boolean, completed boolean, token text
)
language sql stable
set search_path = ''
as $$
    select c.local_date, c.masked, c.task_id, c.effective_from, c.label, c.icon, c.sort_order,
        c.scheduled, c.scheduled and c.local_date <= p_today,
        case when c.scheduled and c.local_date <= p_today then c.masked or c.completed end,
        c.token
    from dado_private.report_cells(p_household_id, p_first, p_last, p_today, p_task_id) c;
$$;

revoke execute on function dado_private.progress_cells(uuid, date, date, date, uuid)
    from public, anon, authenticated, service_role;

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
            select task_id, days.*, cell.effective_from, cell.label, cell.icon, cell.sort_order,
                cell.scheduled, cell.token, progress.due,
                case when progress.due then days.masked or cell.completed end as completed,
                child_configured and cell.scheduled and not days.masked
                    and (days.local_date = today or (is_admin and days.local_date < today)) as can_edit
            from week_tasks cross join days
            cross join lateral dado_private.weekly_cell(p_household_id, task_id, days.local_date, days.masked) cell
            cross join lateral (select cell.scheduled and days.local_date <= today as due) progress
        ), row_headers as (
            select distinct on (task_id) task_id, label, icon, sort_order
            from cells
            order by task_id, effective_from desc nulls last, local_date desc
        ), week_rows as (
            select h.task_id, h.label, h.icon, h.sort_order,
                jsonb_agg(jsonb_build_object(
                    'date', c.local_date, 'label', coalesce(c.label, h.label),
                    'icon', coalesce(c.icon, h.icon), 'scheduled', c.scheduled,
                    'masked', c.masked, 'completed', c.completed,
                    'canEdit', c.can_edit, 'token', c.token
                ) order by c.local_date) as cells
            from row_headers h join cells c using (task_id)
            group by h.task_id, h.label, h.icon, h.sort_order
            having bool_or(c.scheduled)
        ), daily as (
            select d.local_date, d.masked, count(*) filter (where c.due) as due,
                count(*) filter (where c.completed) as done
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

-- read_rewards already uses this summary. Range filters apply only to dated awards.
create or replace function dado_private.reward_summary(p_household_id uuid, p_first date, p_last date, p_today date)
returns jsonb
language sql stable
set search_path = ''
as $$
    with first_plan as (
        select min(effective_from) as start_date
        from dado_private.task_schedule
        where household_id = p_household_id and effective_from <= p_today
            and is_active and not is_archived and weekday_mask <> 0
    ), daily as (
        select c.local_date, count(*) as due, count(*) filter (where c.completed) as done
        from first_plan f
        cross join lateral dado_private.progress_cells(p_household_id, f.start_date, p_today, p_today, null) c
        where c.eligible
        group by c.local_date
    ), streak_days as (
        select *,
            count(*) filter (where done < due and local_date < p_today)
                over (order by local_date) as segment
        from daily
    ), streaks as (
        select segment, count(*) filter (where done = due) as length
        from streak_days
        group by segment
    ), weeks as (
        select local_date - (extract(isodow from local_date)::integer - 1) as monday
        from daily
        group by 1
        having bool_and(done = due)
    ), totals as (
        select count(*) filter (where done = due) as successes, coalesce(sum(done), 0) as completions
        from daily
    ), lengths as (
        select coalesce((select length from streaks order by segment desc limit 1), 0) as current,
            coalesce(max(length), 0) as longest
        from streaks
    )
    select jsonb_build_object(
        'starDates', array(select local_date from daily where done = due
            and local_date between p_first and p_last order by local_date),
        'awardedWeeks', array(select monday from weeks where monday + 6 < p_today
            and monday between p_first and p_last order by monday),
        'successfulDays', successes, 'currentStreak', current, 'longestStreak', longest,
        'milestones', array_remove(array[
            case when successes >= 1 then 'first_day' end,
            case when successes >= 3 then 'three_days' end,
            case when longest >= 7 then 'streak_7' end,
            case when longest >= 14 then 'streak_14' end,
            case when longest >= 30 then 'streak_30' end,
            case when completions >= 100 then 'tasks_100' end
        ], null)
    )
    from totals cross join lengths;
$$;

create or replace function public.read_analytics(
    p_household_id uuid, p_first_date text, p_last_date text, p_group text,
    p_task_id uuid default null, p_compare jsonb default null
)
returns jsonb
language plpgsql stable security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    first_day date := dado_private.weekly_date(p_first_date);
    last_day date := dado_private.weekly_date(p_last_date);
    compare_first date := dado_private.weekly_date(p_compare ->> 'firstDate');
    compare_last date := dado_private.weekly_date(p_compare ->> 'lastDate');
    home public.households%rowtype;
    today date;
begin
    if auth.uid() is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    -- Stable reads share a snapshot for authorization, revision and aggregates.
    select h.* into home
    from public.households h
    where h.id = p_household_id and h.id in (select dado_private.accessible_households(true));
    if not found then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if first_day is null or last_day is null or first_day > last_day
        or p_group is null or p_group not in ('day', 'week', 'month', 'year')
        or (p_compare is not null and (jsonb_typeof(p_compare) <> 'object'
            or compare_first is null or compare_last is null or compare_first > compare_last)) then
        return jsonb_build_object('error', 'invalid_input');
    end if;
    if p_task_id is not null and not exists (
        select from public.tasks t where (t.household_id, t.id) = (home.id, p_task_id)
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if not exists (select from public.child_profiles c where c.household_id = home.id) then
        return jsonb_build_object('error', 'configuration_unavailable');
    end if;
    today := (statement_timestamp() at time zone home.time_zone)::date;

    return (
        with periods(is_comparison, first_date, last_date) as (
            select false, first_day, last_day
            union all select true, compare_first, compare_last where compare_first is not null
        ), cells as (
            select p.is_comparison, c.*
            from periods p
            cross join lateral dado_private.progress_cells(home.id, p.first_date, p.last_date, today, p_task_id) c
        ), daily as (
            select p.is_comparison, d.local_date, d.masked,
                count(*) filter (where c.eligible) as due,
                count(*) filter (where c.completed) as done
            from periods p
            cross join lateral dado_private.report_days(home.id, p.first_date, p.last_date) d
            left join cells c on c.is_comparison = p.is_comparison and c.local_date = d.local_date
            group by p.is_comparison, d.local_date, d.masked
        ), days as (
            select local_date, masked, done, due, date_trunc(p_group, local_date::timestamp)::date as period_start
            from daily where not is_comparison
        ), buckets as (
            select period_start, min(local_date) as first_date, max(local_date) as last_date,
                sum(done)::bigint as done, sum(due)::bigint as due,
                (period_start + case p_group
                    when 'day' then interval '1 day' when 'week' then interval '1 week'
                    when 'month' then interval '1 month' else interval '1 year' end)::date - 1 as period_end
            from days group by period_start
        ), totals as (
            select is_comparison, sum(done)::bigint as done, sum(due)::bigint as due
            from daily group by is_comparison
        ), task_totals as (
            select task_id, count(*) filter (where completed) as done, count(*) filter (where eligible) as due
            from cells where not is_comparison group by task_id
        ), task_headers as (
            select distinct on (task_id) task_id, label, icon
            from cells where not is_comparison and effective_from is not null
            order by task_id, local_date desc
        ), rewards as materialized (
            select dado_private.reward_summary(home.id, first_day, last_day, today) as summary
        )
        select jsonb_build_object(
            'revision', home.revision, 'today', today,
            'totals', dado_private.report_counts(t.done, t.due),
            'successfulDays', (select count(*) from days where due > 0 and done = due),
            'currentStreak', rewards.summary -> 'currentStreak', 'longestStreak', rewards.summary -> 'longestStreak',
            'buckets', (select jsonb_agg(dado_private.report_counts(b.done, b.due) || jsonb_build_object(
                'firstDate', b.first_date, 'lastDate', b.last_date, 'periodStart', b.period_start,
                'elapsedThrough', case when b.first_date <= today then least(b.last_date, today) end,
                'partial', b.first_date > b.period_start or b.last_date < b.period_end or today <= b.period_end
            ) order by b.period_start) from buckets b),
            'comparison', case when cmp.is_comparison then
                dado_private.report_counts(cmp.done, cmp.due) || jsonb_build_object(
                    'firstDate', compare_first, 'lastDate', compare_last,
                    'elapsedThrough', case when compare_first <= today then least(compare_last, today) end,
                    'partial', compare_last >= today
                        or compare_first <> date_trunc(p_group, compare_first::timestamp)::date
                        or compare_last + 1 <> date_trunc(p_group, (compare_last + 1)::timestamp)::date,
                    'percentagePointChange', (100 * t.done::numeric / nullif(t.due, 0))
                        - (100 * cmp.done::numeric / nullif(cmp.due, 0))
                ) end,
            'byTask', coalesce((select jsonb_agg(dado_private.report_counts(tt.done, tt.due) || jsonb_build_object(
                'taskId', tt.task_id, 'label', h.label, 'icon', h.icon
            ) order by tt.task_id) from task_totals tt left join task_headers h using (task_id)), '[]'::jsonb),
            'days', (select jsonb_agg(dado_private.report_counts(d.done, d.due) || jsonb_build_object(
                'date', d.local_date, 'masked', d.masked, 'status', case
                    when d.local_date > today then 'future' when d.masked then 'masked'
                    when d.due = 0 then 'zero_due' else 'due' end
            ) order by d.local_date) from days d),
            'history', coalesce((select jsonb_agg(jsonb_build_object(
                'taskId', c.task_id, 'date', c.local_date, 'label', c.label, 'icon', c.icon,
                'sortOrder', c.sort_order, 'effectiveFrom', c.effective_from,
                'scheduled', c.scheduled, 'masked', c.masked, 'eligible', c.eligible,
                'completed', c.completed, 'token', c.token
            ) order by c.local_date) from cells c where not c.is_comparison and p_task_id is not null), '[]'::jsonb)
        )
        from totals t left join totals cmp on cmp.is_comparison cross join rewards
        where not t.is_comparison
    );
end;
$$;
