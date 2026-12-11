-- Match set_completion's child profile requirement for new corrections.
create or replace function public.read_admin_calendar_range(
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
    child_configured boolean;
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
    child_configured := exists (select from public.child_profiles c where c.household_id = home.id);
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
                'canEdit', child_configured and d.day <= today and c.scheduled and s.local_date is null,
                'token', c.token
            ) order by d.day)
            from generate_series(0, last_day - first_day) n
            cross join lateral (select first_day + n as day) d
            left join public.day_statuses s on (s.household_id, s.local_date) = (p_household_id, d.day)
            cross join lateral dado_private.weekly_cell(p_household_id, p_task_id, d.day, s.local_date is not null) c
        ) else '[]'::jsonb end
    );
end;
$$;
