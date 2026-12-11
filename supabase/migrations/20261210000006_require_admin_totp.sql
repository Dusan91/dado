-- Public Auth must accept device signup without opening email registration.
-- Trusted operator provisioning uses the Auth Admin API or SQL fixtures.
create function public.allow_anonymous_signup(event jsonb)
returns jsonb
language sql
immutable
set search_path = ''
as $$
    select case when event -> 'user' -> 'is_anonymous' = 'true'::jsonb then '{}'::jsonb
        else '{"error":{"http_code":403,"message":"Public account registration is disabled."}}'::jsonb
    end;
$$;

revoke execute on function public.allow_anonymous_signup(jsonb) from public, anon, authenticated, service_role;
grant usage on schema public to supabase_auth_admin;
grant execute on function public.allow_anonymous_signup(jsonb) to supabase_auth_admin;

create function dado_private.verified_admin_households()
returns setof uuid
language sql
stable
set search_path = ''
as $$
    select m.household_id
    from public.household_members m
    join auth.users u on u.id = m.user_id
    where m.user_id = (select auth.uid())
      and m.role = 'administrator'
      and u.is_anonymous is false
      and nullif(btrim(u.email), '') is not null
      and u.email_confirmed_at is not null
      and u.deleted_at is null
      and (u.banned_until is null or u.banned_until <= now());
$$;

create function dado_private.has_admin_assurance()
returns boolean
language sql
stable
set search_path = ''
as $$
    select coalesce((select auth.jwt()) ->> 'aal' = 'aal2'
        and (select auth.jwt()) -> 'amr' @> '[{"method":"totp"}]'::jsonb, false);
$$;

revoke execute on function dado_private.verified_admin_households(),
    dado_private.has_admin_assurance() from public, anon, authenticated, service_role;

create or replace function dado_private.accessible_households(p_admin_only boolean)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
    select household_id
    from dado_private.verified_admin_households() as admin(household_id)
    where (select dado_private.has_admin_assurance())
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

-- An AAL1 caller can discover only whether their own membership is eligible for MFA.
create function public.admin_access()
returns text
language sql
stable
security definer
set search_path = ''
as $$
    select case
        when not exists (select from dado_private.verified_admin_households()) then 'denied'
        when not dado_private.has_admin_assurance() then 'mfa_required'
        else 'authorized'
    end;
$$;

revoke execute on function public.admin_access() from public, anon, authenticated, service_role;
grant execute on function public.admin_access() to authenticated;
