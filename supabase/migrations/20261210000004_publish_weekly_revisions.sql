-- Subscribe to UPDATE on public.household_revisions, filtered by household_id.
-- Realtime Postgres Changes checks the SELECT policy for each event with the
-- subscriber's JWT. This checks live membership/device state on open streams.
create table public.household_revisions (
    household_id uuid primary key references public.households (id),
    revision bigint not null check (revision >= 0)
);

alter table public.household_revisions enable row level security;
revoke all on public.household_revisions from public, anon, authenticated, service_role;
grant select on public.household_revisions to authenticated;

create policy household_revision_read on public.household_revisions for select to authenticated
    using (household_id in (select dado_private.accessible_households(false)));

create function dado_private.publish_household_revision()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
    insert into public.household_revisions (household_id, revision)
    values (new.id, new.revision)
    on conflict (household_id) do update set revision = excluded.revision;
    return null;
end;
$$;

create trigger publish_household_initial_revision
after insert on public.households
for each row execute function dado_private.publish_household_revision();

create trigger publish_household_revision
after update of revision on public.households
for each row when (old.revision is distinct from new.revision)
execute function dado_private.publish_household_revision();

insert into public.household_revisions (household_id, revision)
select id, revision from public.households
on conflict (household_id) do nothing;

-- Realtime cannot apply RLS to DELETE events. Revision rows are permanent.
create function dado_private.keep_household_revisions()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
    raise exception 'Household revision rows cannot be removed' using errcode = '23514';
end;
$$;

create trigger keep_household_revisions
before delete or truncate on public.household_revisions
for each statement execute function dado_private.keep_household_revisions();

revoke execute on function dado_private.publish_household_revision(), dado_private.keep_household_revisions()
    from public, anon, authenticated, service_role;

alter publication supabase_realtime add table public.household_revisions;
