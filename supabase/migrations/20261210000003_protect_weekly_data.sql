-- A schedule edit can affect an open-ended range. Record only the weekdays
-- whose eligibility actually changed, without materializing future cells.
create table dado_private.schedule_eligibility_changes (
    generation bigint generated always as identity primary key,
    household_id uuid not null,
    task_id uuid not null,
    dates daterange not null,
    weekdays integer not null check (weekdays between 1 and 127),
    foreign key (household_id, task_id) references public.tasks (household_id, id)
);

create index schedule_eligibility_changes_task_idx
    on dado_private.schedule_eligibility_changes (household_id, task_id, generation desc);

create table dado_private.day_eligibility_generations (
    household_id uuid not null references public.households (id),
    local_date date not null,
    generation uuid not null,
    primary key (household_id, local_date)
);

create table dado_private.completion_receipts (
    household_id uuid not null,
    actor_id uuid not null,
    operation_id uuid not null,
    task_id uuid not null,
    local_date date not null,
    desired boolean not null,
    observed_token text not null,
    receipt jsonb not null,
    primary key (household_id, actor_id, operation_id),
    foreign key (household_id, task_id, local_date)
        references public.task_completions (household_id, task_id, local_date),
    foreign key (household_id, actor_id) references public.household_members (household_id, user_id)
);

alter table dado_private.schedule_eligibility_changes enable row level security;
alter table dado_private.day_eligibility_generations enable row level security;
alter table dado_private.completion_receipts enable row level security;
revoke all on dado_private.schedule_eligibility_changes, dado_private.day_eligibility_generations,
    dado_private.completion_receipts from public, anon, authenticated, service_role;
revoke all on sequence dado_private.schedule_eligibility_changes_generation_seq
    from public, anon, authenticated, service_role;

create function dado_private.track_schedule_eligibility()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
    changed public.task_versions := case when tg_op = 'DELETE' then old else new end;
    previous_mask integer;
    next_mask integer;
    inherited_mask integer;
    end_date date;
begin
    select least(t.deleted_on, (
        select min(v.effective_from) from public.task_versions v
        where (v.household_id, v.task_id) = (changed.household_id, changed.task_id)
            and v.effective_from > changed.effective_from
    ))
    into end_date
    from public.tasks t where (t.household_id, t.id) = (changed.household_id, changed.task_id);

    if end_date <= changed.effective_from then
        return null;
    end if;

    if tg_op <> 'UPDATE' then
        select case when v.is_active and not v.is_archived then v.weekday_mask else 0 end
        into inherited_mask
        from public.task_versions v
        where (v.household_id, v.task_id) = (changed.household_id, changed.task_id)
            and v.effective_from < changed.effective_from
        order by v.effective_from desc limit 1;
    end if;
    previous_mask := case when tg_op = 'INSERT' then coalesce(inherited_mask, 0)
        when old.is_active and not old.is_archived then old.weekday_mask else 0 end;
    next_mask := case when tg_op = 'DELETE' then coalesce(inherited_mask, 0)
        when new.is_active and not new.is_archived then new.weekday_mask else 0 end;

    if previous_mask <> next_mask then
        insert into dado_private.schedule_eligibility_changes (household_id, task_id, dates, weekdays)
        values (changed.household_id, changed.task_id, daterange(changed.effective_from, end_date),
            previous_mask # next_mask);
    end if;
    return null;
end;
$$;

create trigger track_schedule_eligibility
after insert or update or delete on public.task_versions
for each row execute function dado_private.track_schedule_eligibility();

create function dado_private.track_day_eligibility()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    changed public.day_statuses := case when tg_op = 'DELETE' then old else new end;
begin
    if tg_op = 'UPDATE' and old.status = new.status then
        return null;
    end if;
    -- Keep the generation when a mask is removed, including masks predating
    -- this migration and dates that have never had a completion row.
    insert into dado_private.day_eligibility_generations (household_id, local_date, generation)
    values (changed.household_id, changed.local_date, gen_random_uuid())
    on conflict (household_id, local_date) do update set generation = excluded.generation;
    return null;
end;
$$;

create trigger track_day_eligibility
after insert or update or delete on public.day_statuses
for each row execute function dado_private.track_day_eligibility();

create function dado_private.weekly_date(p_value text)
returns date
language plpgsql
immutable
strict
set search_path = ''
as $$
begin
    if p_value !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
        return null;
    end if;
    return p_value::date;
exception when datetime_field_overflow or invalid_datetime_format then
    return null;
end;
$$;

-- Existing data and implicit unchecked cells start with absent generations.
-- Permanent task deletion cannot be undone and is represented by scheduled.
create function dado_private.weekly_cell(
    p_household_id uuid, p_task_id uuid, p_date date, p_masked boolean
)
returns table (
    effective_from date, label text, icon text, sort_order integer,
    scheduled boolean, completed boolean, token text
)
language sql
stable
set search_path = ''
as $$
    with weekday as (select 1 << (extract(isodow from p_date)::integer - 1) as bit)
    select v.effective_from, v.label, v.icon, v.sort_order, eligibility.scheduled,
        case when eligibility.scheduled and not p_masked then coalesce(c.completed, false) end,
        encode(extensions.digest(convert_to(jsonb_build_array(p_household_id, p_task_id,
            to_char(p_date, 'YYYY-MM-DD'), eligibility.scheduled, p_masked,
            generation.id, d.generation, c.write_token)::text, 'UTF8'), 'sha256'), 'hex')
    from weekday
    left join lateral (
        select s.effective_from, s.label, s.icon, s.sort_order, s.is_active, s.is_archived, s.weekday_mask
        from dado_private.task_schedule s
        where (s.household_id, s.task_id) = (p_household_id, p_task_id)
            and s.effective_from <= p_date and (s.effective_until is null or p_date < s.effective_until)
    ) v on true
    cross join lateral (
        select coalesce(v.is_active and not v.is_archived and (v.weekday_mask & weekday.bit) <> 0, false)
            as scheduled
    ) eligibility
    left join public.task_completions c
        on (c.household_id, c.task_id, c.local_date) = (p_household_id, p_task_id, p_date)
    left join dado_private.day_eligibility_generations d
        on (d.household_id, d.local_date) = (p_household_id, p_date)
    left join lateral (
        select e.generation as id
        from dado_private.schedule_eligibility_changes e
        where (e.household_id, e.task_id) = (p_household_id, p_task_id)
            and e.dates @> p_date and (e.weekdays & weekday.bit) <> 0
        order by e.generation desc limit 1
    ) generation on true;
$$;

create function public.read_week(p_household_id uuid, p_anchor text)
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
                cell.scheduled and not days.masked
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
                    'date', c.local_date, 'label', coalesce(c.label, h.label), 'scheduled', c.scheduled,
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
                'starDates', coalesce((select jsonb_agg(local_date order by local_date) from daily
                    where due > 0 and done = due), '[]'::jsonb),
                'weeklyAchievement', monday + 6 < today and totals.due > 0 and totals.done = totals.due
            )
        ) from totals
    );
end;
$$;

create function public.set_completion(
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

revoke execute on function dado_private.track_schedule_eligibility(), dado_private.track_day_eligibility(),
    dado_private.weekly_date(text), dado_private.weekly_cell(uuid, uuid, date, boolean),
    public.read_week(uuid, text), public.set_completion(uuid, uuid, text, boolean, text, uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.read_week(uuid, text), public.set_completion(uuid, uuid, text, boolean, text, uuid)
    to authenticated;
