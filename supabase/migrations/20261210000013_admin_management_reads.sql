create function public.read_tasks(p_household_id uuid, p_effective_date text)
returns jsonb
language sql
stable
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
    select coalesce((
        select case when requested.day is null then jsonb_build_object('error', 'invalid_input')
            else jsonb_build_object('revision', h.revision, 'today', (now() at time zone h.time_zone)::date,
                'tasks', coalesce((
                    select jsonb_agg(jsonb_build_object(
                        'id', t.id, 'label', coalesce(v.label, original.label),
                        'icon', coalesce(v.icon, original.icon), 'order', v.sort_order,
                        'active', v.is_active, 'archived', v.is_archived, 'deletedOn', t.deleted_on,
                        'effectiveFrom', v.effective_from, 'effectiveUntil', v.effective_until,
                        'applicable', coalesce(v.effective_from <= requested.day
                            and (v.effective_until is null or requested.day < v.effective_until), false),
                        'weekdays', array(select n from generate_series(1, 7) n
                            where (v.weekday_mask & (1 << (n - 1))) <> 0 order by n)
                    ) order by v.sort_order, t.id)
                    from public.tasks t
                    left join lateral (
                        select s.* from dado_private.task_schedule s
                        where (s.household_id, s.task_id) = (t.household_id, t.id)
                        order by (s.effective_from <= requested.day) desc,
                            case when s.effective_from <= requested.day then s.effective_from end desc,
                            s.effective_from
                        limit 1
                    ) v on true
                    left join lateral (
                        select raw.label, raw.icon from public.task_versions raw
                        where v.effective_from is null
                            and (raw.household_id, raw.task_id) = (t.household_id, t.id)
                        order by raw.effective_from
                        limit 1
                    ) original on true
                    where t.household_id = h.id
                ), '[]'::jsonb))
            end
        from public.households h
        cross join lateral (select dado_private.weekly_date(p_effective_date) as day) requested
        where h.id = p_household_id and h.id in (select dado_private.accessible_households(true))
    ), jsonb_build_object('error', case when auth.uid() is null then 'unauthenticated' else 'forbidden' end));
$$;

-- A single snapshot for masks in the selected range and, on task drilldown,
-- the same dated values and tokens used by set_completion.
create function public.read_admin_calendar_range(
    p_household_id uuid, p_first_date text, p_last_date text, p_task_id uuid default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    home public.households%rowtype;
    first_day date := dado_private.weekly_date(p_first_date);
    last_day date := dado_private.weekly_date(p_last_date);
    today date;
begin
    select * into home from public.households h
    where h.id = p_household_id and h.id in (select dado_private.accessible_households(true));
    if not found then
        return jsonb_build_object('error', case when auth.uid() is null then 'unauthenticated' else 'forbidden' end);
    end if;
    if first_day is null or last_day is null or first_day > last_day
        or (p_task_id is not null and last_day - first_day >= 31) then
        return jsonb_build_object('error', 'invalid_input');
    end if;
    if p_task_id is not null and not exists (
        select from public.tasks t where (t.household_id, t.id) = (p_household_id, p_task_id)
    ) then
        return jsonb_build_object('error', 'invalid_input');
    end if;

    today := (now() at time zone home.time_zone)::date;
    return jsonb_build_object(
        'revision', home.revision, 'today', today,
        'maskedDates', coalesce((
            select jsonb_agg(s.local_date order by s.local_date) from public.day_statuses s
            where s.household_id = p_household_id and s.local_date between first_day and last_day
        ), '[]'::jsonb),
        'history', case when p_task_id is not null then (
            select jsonb_agg(jsonb_build_object(
                'date', d.day, 'label', c.label, 'icon', c.icon, 'scheduled', c.scheduled,
                'masked', s.local_date is not null,
                'completed', case when d.day <= today then c.completed end,
                'canEdit', d.day <= today and c.scheduled and s.local_date is null, 'token', c.token
            ) order by d.day)
            from generate_series(0, last_day - first_day) n
            cross join lateral (select first_day + n as day) d
            left join public.day_statuses s on (s.household_id, s.local_date) = (p_household_id, d.day)
            cross join lateral dado_private.weekly_cell(p_household_id, p_task_id, d.day, s.local_date is not null) c
        ) else '[]'::jsonb end
    );
end;
$$;

revoke execute on function public.read_tasks(uuid, text),
    public.read_admin_calendar_range(uuid, text, text, uuid) from public, anon, authenticated, service_role;
grant execute on function public.read_tasks(uuid, text),
    public.read_admin_calendar_range(uuid, text, text, uuid) to authenticated;
