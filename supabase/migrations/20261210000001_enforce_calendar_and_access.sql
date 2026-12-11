create schema dado_private;
revoke all on schema dado_private from public, anon, authenticated;
grant usage on schema dado_private to authenticated, service_role;

-- An interval's exclusive end is the next start, capped by permanent deletion.
-- Keeping one row per start makes overlaps impossible and preserves future edits.
create view dado_private.task_schedule as
select v.*,
       least(
           lead(v.effective_from) over (
               partition by v.household_id, v.task_id order by v.effective_from
           ),
           t.deleted_on
       ) as effective_until
from public.task_versions v
join public.tasks t on (t.household_id, t.id) = (v.household_id, v.task_id)
where t.deleted_on is null or v.effective_from < t.deleted_on;

grant select on dado_private.task_schedule to service_role;

create function dado_private.validate_household_zone()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    if not exists (select 1 from pg_catalog.pg_timezone_names where name = new.time_zone) then
        raise exception 'Unknown household time zone' using errcode = '23514';
    end if;

    if tg_op = 'UPDATE' and new.time_zone is distinct from old.time_zone and (
        old.revision > 0
        or exists (select 1 from public.task_versions where household_id = old.id)
        or exists (select 1 from public.day_statuses where household_id = old.id)
    ) then
        raise exception 'Household time zone is fixed once calendar data exists' using errcode = '23514';
    end if;
    return new;
end;
$$;

create trigger validate_household_zone
before insert or update of time_zone on public.households
for each row execute function dado_private.validate_household_zone();

-- Schedule, masks and completions serialize on the same household row.
-- Updating it also causes conflicting transactions at stronger isolation to retry.
create function dado_private.advance_calendar(p_household_id uuid)
returns date
language plpgsql
set search_path = ''
as $$
declare
    household_today date;
begin
    update public.households
    set revision = revision + 1
    where id = p_household_id
    returning (clock_timestamp() at time zone time_zone)::date into household_today;

    if not found then
        raise exception 'Unknown household' using errcode = '23503';
    end if;
    return household_today;
end;
$$;

-- Backend-only primitive. Pass the complete state for this interval.
create function dado_private.set_task_version(
    p_household_id uuid, p_task_id uuid, p_label text, p_icon text, p_sort_order integer,
    p_weekday_mask integer, p_is_active boolean, p_is_archived boolean,
    p_effective_from date default null, p_create boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    household_today date := dado_private.advance_calendar(p_household_id);
    effective_date date := coalesce(p_effective_from, household_today);
    first_start date;
    deletion_date date;
begin
    if not isfinite(effective_date) or effective_date < household_today then
        raise exception 'Task changes cannot start before household today' using errcode = '23514';
    end if;

    if p_create then
        insert into public.tasks (id, household_id) values (p_task_id, p_household_id);
    else
        select t.deleted_on, (
            select min(v.effective_from) from public.task_versions v
            where (v.household_id, v.task_id) = (t.household_id, t.id)
        )
        into deletion_date, first_start
        from public.tasks t where (t.household_id, t.id) = (p_household_id, p_task_id);

        if not found then
            raise exception 'Unknown household task' using errcode = '23503';
        end if;
        if effective_date < first_start or effective_date >= deletion_date then
            raise exception 'Task change falls outside the task lifetime' using errcode = '23514';
        end if;
    end if;

    insert into public.task_versions (
        household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived
    ) values (
        p_household_id, p_task_id, effective_date, p_label, p_icon, p_sort_order,
        p_weekday_mask, p_is_active, p_is_archived
    )
    on conflict (household_id, task_id, effective_from) do update
    set label = excluded.label, icon = excluded.icon, sort_order = excluded.sort_order,
        weekday_mask = excluded.weekday_mask, is_active = excluded.is_active,
        is_archived = excluded.is_archived;
end;
$$;

create function dado_private.end_task(
    p_household_id uuid, p_task_id uuid, p_effective_from date default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
    household_today date := dado_private.advance_calendar(p_household_id);
    effective_date date := coalesce(p_effective_from, household_today);
begin
    if not isfinite(effective_date) or effective_date < household_today then
        raise exception 'Task deletion cannot start before household today' using errcode = '23514';
    end if;

    update public.tasks set deleted_on = effective_date
    where (household_id, id) = (p_household_id, p_task_id) and deleted_on is null;
    if not found then
        raise exception 'Unknown or already deleted household task' using errcode = '23514';
    end if;
end;
$$;

create function dado_private.guard_day_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    if tg_op = 'DELETE' then
        perform dado_private.advance_calendar(old.household_id);
        return old;
    end if;
    if tg_op = 'UPDATE' and (new.household_id, new.local_date) <> (old.household_id, old.local_date) then
        raise exception 'Day status key cannot be changed' using errcode = '23514';
    end if;
    perform dado_private.advance_calendar(new.household_id);
    return new;
end;
$$;

create trigger guard_day_status
before insert or update or delete on public.day_statuses
for each row execute function dado_private.guard_day_status();

create function dado_private.guard_completion()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
    household_today date;
    scheduled boolean;
begin
    if tg_op = 'DELETE' then
        raise exception 'Record an unchecked completion instead of deleting it' using errcode = '23514';
    end if;
    if tg_op = 'UPDATE' and
        (new.household_id, new.task_id, new.local_date) <> (old.household_id, old.task_id, old.local_date)
    then
        raise exception 'Completion key cannot be changed' using errcode = '23514';
    end if;
    household_today := dado_private.advance_calendar(new.household_id);

    if new.local_date > household_today or not exists (
        select 1 from public.household_members m
        where (m.household_id, m.user_id) = (new.household_id, new.updated_by)
        and (m.role = 'administrator' or (
            new.local_date = household_today and exists (
                select 1 from public.devices d
                where (d.household_id, d.user_id) = (m.household_id, m.user_id)
                and d.revoked_at is null
            )
        ))
    ) then
        raise exception 'Actor cannot write this completion date' using errcode = '23514';
    end if;

    select v.is_active and not v.is_archived
           and (v.weekday_mask & (1 << (extract(isodow from new.local_date)::integer - 1))) <> 0
    into scheduled
    from public.task_versions v
    join public.tasks t on (t.household_id, t.id) = (v.household_id, v.task_id)
    where (v.household_id, v.task_id) = (new.household_id, new.task_id)
        and v.effective_from <= new.local_date
        and (t.deleted_on is null or new.local_date < t.deleted_on)
    order by v.effective_from desc
    limit 1;

    if scheduled is not true or exists (
        select 1 from public.day_statuses s
        where (s.household_id, s.local_date) = (new.household_id, new.local_date)
    ) then
        raise exception 'Completion requires a scheduled, unmasked occurrence' using errcode = '23514';
    end if;

    new.write_token := gen_random_uuid();
    new.updated_at := clock_timestamp();
    return new;
end;
$$;

create trigger guard_completion
before insert or update or delete on public.task_completions
for each row execute function dado_private.guard_completion();

create function dado_private.accessible_households(p_admin_only boolean)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
    select m.household_id
    from public.household_members m
    join auth.users u on u.id = m.user_id
    where m.user_id = (select auth.uid())
      and (
        (m.role = 'administrator' and u.is_anonymous is false)
        or (not p_admin_only and m.role = 'device' and u.is_anonymous is true and exists (
            select 1 from public.devices d
            where (d.household_id, d.user_id) = (m.household_id, m.user_id) and d.revoked_at is null
        ))
      );
$$;

-- Explicit revokes also cover installations with global default function grants.
revoke execute on all functions in schema dado_private from public, anon, authenticated, service_role;
grant execute on function dado_private.set_task_version(uuid, uuid, text, text, integer, integer,
    boolean, boolean, date, boolean), dado_private.end_task(uuid, uuid, date) to service_role;
grant execute on function dado_private.accessible_households(boolean) to authenticated;

grant select on public.households, public.profiles, public.household_members, public.devices,
    public.tasks, public.task_versions, public.task_completions, public.day_statuses,
    public.settings, public.audit_logs to authenticated;

create policy household_read on public.households for select to authenticated
    using (id in (select dado_private.accessible_households(false)));
create policy profile_read on public.profiles for select to authenticated
    using (user_id = (select auth.uid()) and exists (select dado_private.accessible_households(false)));
create policy household_member_admin_read on public.household_members for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy device_read on public.devices for select to authenticated
    using (household_id in (select dado_private.accessible_households(true))
        or (user_id = (select auth.uid()) and household_id in (
            select dado_private.accessible_households(false)
        )));
create policy task_admin_read on public.tasks for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy task_version_admin_read on public.task_versions for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy completion_admin_read on public.task_completions for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy day_status_admin_read on public.day_statuses for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy settings_admin_read on public.settings for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
create policy audit_admin_read on public.audit_logs for select to authenticated
    using (household_id in (select dado_private.accessible_households(true)));
