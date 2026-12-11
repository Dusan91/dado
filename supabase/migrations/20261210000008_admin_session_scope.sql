create function dado_private.has_live_session()
returns boolean
language sql
stable
set search_path = ''
as $$
    select exists (
        select from auth.sessions s
        where s.user_id = (select auth.uid())
          and s.id = (
              select case when pg_input_is_valid(claim, 'uuid') then claim::uuid end
              from (select auth.jwt() ->> 'session_id' as claim) jwt
          )
          and (s.not_after is null or s.not_after > statement_timestamp())
    );
$$;

revoke execute on function dado_private.has_live_session() from public, anon, authenticated, service_role;

create or replace function dado_private.accessible_households(p_admin_only boolean)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
    select household_id
    from dado_private.verified_admin_households() as admin(household_id)
    where (select dado_private.has_live_session()) and (select dado_private.has_admin_assurance())
    union all
    select m.household_id
    from public.household_members m
    join auth.users u on u.id = m.user_id
    where not p_admin_only and m.user_id = (select auth.uid())
      and m.role = 'device' and u.is_anonymous is true
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and exists (
          select from public.devices d
          where (d.household_id, d.user_id) = (m.household_id, m.user_id) and d.revoked_at is null
      );
$$;

create or replace function public.admin_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select case
        when not dado_private.has_live_session() then 'session_ended'
        when not exists (select from dado_private.verified_admin_households()) then 'denied'
        when not dado_private.has_admin_assurance() then 'mfa_required'
        else 'authorized'
    end;
$$;

create or replace function public.get_access()
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
    principal uuid := auth.uid();
    provisioned_home uuid;
    admin_homes uuid[];
    binding public.devices%rowtype;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;

    select array(select dado_private.accessible_households(true)) into admin_homes;
    if cardinality(admin_homes) > 0 then
        select household_id into provisioned_home from dado_private.household_bootstrap where singleton;
        if not found then
            -- Development fixtures can run without operator bootstrap.
            if cardinality(admin_homes) > 1 then
                return jsonb_build_object('error', 'ambiguous_household');
            end if;
            provisioned_home := admin_homes[1];
        end if;
        if provisioned_home = any(admin_homes) then
            return (
                select jsonb_build_object('status', 'admin', 'householdId', h.id, 'timeZone', h.time_zone)
                from public.households h where h.id = provisioned_home
            );
        end if;
        return jsonb_build_object('error', 'forbidden');
    end if;

    if not exists (
        select from auth.users u where u.id = principal and u.is_anonymous is true
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    select * into binding from public.devices d where d.user_id = principal;
    if not found then
        return jsonb_build_object('status', 'unpaired');
    end if;
    if binding.revoked_at is not null then
        return jsonb_build_object('status', 'revoked');
    end if;
    if binding.household_id not in (select dado_private.accessible_households(false))
        or dado_private.touch_device(binding.household_id, principal) is null then
        return jsonb_build_object('error', 'forbidden');
    end if;

    return jsonb_build_object('status', 'paired', 'householdId', binding.household_id,
        'deviceId', binding.id, 'timeZone', (select time_zone from public.households where id = binding.household_id));
end;
$$;
