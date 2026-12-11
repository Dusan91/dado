-- This gate covers discovery, private RPCs, direct RLS and both revision policies.
-- Keep worker-side push eligibility based on the binding and subscription.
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
    where not p_admin_only and (select dado_private.has_live_session()) and m.user_id = (select auth.uid())
      and m.role = 'device' and u.is_anonymous is true
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and exists (
          select from public.devices d
          where (d.household_id, d.user_id) = (m.household_id, m.user_id) and d.revoked_at is null
      );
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
    if not dado_private.has_live_session() then
        return jsonb_build_object('error', 'forbidden');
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

create or replace function dado_private.lock_own_notification_device(p_household_id uuid)
returns uuid
language plpgsql
set search_path = ''
as $$
declare
    device_id uuid;
begin
    if not exists (select from dado_private.accessible_households(false) h(id) where h.id = p_household_id) then
        return null;
    end if;

    select dado_private.lock_active_notification_device(p_household_id, d.id) into device_id
    from public.devices d
    where d.household_id = p_household_id and d.user_id = auth.uid();

    if device_id is not null and exists (
        select from dado_private.accessible_households(false) h(id) where h.id = p_household_id
    ) then
        return device_id;
    end if;
    return null;
end;
$$;

-- Redemption is invoked with explicit identities by the pairing service.
-- Read the session again after waiting for the redemption locks.
create function dado_private.can_redeem_pairing(p_user_id uuid, p_session_id uuid)
returns boolean
language sql
volatile
set search_path = ''
as $$
    select exists (
        select from auth.sessions s join auth.users u on u.id = s.user_id
        where (s.id, s.user_id) = (p_session_id, p_user_id)
          and (s.not_after is null or s.not_after > clock_timestamp())
          and u.is_anonymous is true and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= now())
    );
$$;

revoke execute on function dado_private.can_redeem_pairing(uuid, uuid)
    from public, anon, authenticated, service_role;

create or replace function public.redeem_pairing_code(
    p_user_id uuid, p_session_id uuid, p_ip inet, p_challenge_id uuid,
    p_code text, p_device_name text, p_request_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
    ip_key bytea;
    challenge public.pairing_codes%rowtype;
    binding public.devices%rowtype;
    receipt dado_private.pairing_receipts%rowtype;
    home_id uuid;
    zone text;
    device_id uuid;
    instant timestamptz;
    window_start timestamptz;
    retry_at timestamptz;
    submitted_digest bytea;
begin
    if not dado_private.can_redeem_pairing(p_user_id, p_session_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if p_ip is null or p_challenge_id is null or p_request_id is null
       or not dado_private.valid_device_name(p_device_name) then
        return jsonb_build_object('error', 'invalid_input');
    end if;

    -- Serialize across sessions of the same principal, then across requests from the same IP.
    ip_key := dado_private.pairing_digest('ip:' || host(p_ip));
    perform pg_advisory_xact_lock(1, hashtext(p_user_id::text));
    perform pg_advisory_xact_lock(2, hashtext(encode(ip_key, 'hex')));
    if not dado_private.can_redeem_pairing(p_user_id, p_session_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    if p_code ~ '^[0-9]{6}$' then
        submitted_digest := dado_private.pairing_digest('code:' || p_challenge_id || ':' || p_code);
    end if;

    select * into binding from public.devices d where d.user_id = p_user_id;
    if found then
        -- Recheck revocation after obtaining the same lock used by administrative mutations.
        select time_zone into zone from public.households where id = binding.household_id for update;
        if not dado_private.can_redeem_pairing(p_user_id, p_session_id)
            or not exists (select 1 from public.devices where id = binding.id and revoked_at is null) then
            return jsonb_build_object('error', 'forbidden');
        end if;
        select * into receipt from dado_private.pairing_receipts where user_id = p_user_id;
        if not found or receipt.request_id <> p_request_id then
            return jsonb_build_object('error', 'forbidden');
        end if;
        if receipt.challenge_id <> p_challenge_id
           or receipt.name_digest <> extensions.digest(p_device_name, 'sha256')
           or not exists (
               select 1 from public.pairing_codes c where c.id = receipt.challenge_id
               and c.consumed_by_device_id = binding.id and c.code_digest = submitted_digest
           ) then
            return jsonb_build_object('error', 'conflict');
        end if;
        if dado_private.touch_device(binding.household_id, p_user_id) is null then
            return jsonb_build_object('error', 'forbidden');
        end if;
        return jsonb_build_object('householdId', binding.household_id, 'deviceId', binding.id, 'timeZone', zone);
    end if;
    if exists (select 1 from public.household_members where user_id = p_user_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    instant := clock_timestamp();
    window_start := instant - interval '15 minutes';
    select max(until_at) into retry_at from (
        select min(failed_at) + interval '15 minutes' as until_at
        from dado_private.pairing_failures where session_id = p_session_id and failed_at > window_start
        having count(*) >= 5
        union all
        select min(failed_at) + interval '15 minutes'
        from dado_private.pairing_failures where ip_digest = ip_key and failed_at > window_start
        having count(*) >= 5
    ) limits;
    if retry_at is not null then
        return jsonb_build_object('error', 'throttled',
            'retryAfterSeconds', greatest(1, ceil(extract(epoch from retry_at - instant))::integer));
    end if;

    select household_id into home_id from public.pairing_codes where id = p_challenge_id;
    if found then
        -- Use the household/challenge order shared with issuance and revocation.
        select time_zone into zone from public.households where id = home_id for update;
        select * into challenge from public.pairing_codes where id = p_challenge_id for update;
        if not dado_private.can_redeem_pairing(p_user_id, p_session_id) then
            return jsonb_build_object('error', 'forbidden');
        end if;
    end if;
    instant := clock_timestamp();
    if challenge.id is not null and challenge.consumed_at is null and challenge.invalidated_at is null
       and instant >= challenge.issued_at and instant < challenge.expires_at then
        if challenge.code_digest = submitted_digest then
            insert into public.profiles (user_id, display_name) values (p_user_id, 'Paired device')
            on conflict (user_id) do nothing;
            insert into public.household_members (household_id, user_id, role) values (home_id, p_user_id, 'device');
            insert into public.devices (household_id, user_id, name, paired_at, last_seen_at)
            values (home_id, p_user_id, btrim(p_device_name), instant, instant) returning id into device_id;
            update public.pairing_codes set consumed_at = instant, consumed_by_device_id = device_id
            where id = p_challenge_id;
            insert into dado_private.pairing_receipts (user_id, request_id, challenge_id, name_digest)
            values (p_user_id, p_request_id, p_challenge_id, extensions.digest(p_device_name, 'sha256'));
            insert into public.audit_logs (household_id, actor_id, action, operation_id, device_id)
            values (home_id, p_user_id, 'pairing.redeem', p_request_id, device_id);
            update public.households set revision = revision + 1 where id = home_id;
            return jsonb_build_object('householdId', home_id, 'deviceId', device_id, 'timeZone', zone);
        end if;
        update public.pairing_codes
        set failed_attempts = failed_attempts + 1,
            invalidated_at = case when failed_attempts = 4 then instant end
        where id = p_challenge_id;
    end if;

    delete from dado_private.pairing_failures where ctid in (
        select ctid from dado_private.pairing_failures where failed_at <= instant - interval '15 minutes'
        order by failed_at limit 32 for update skip locked
    );
    insert into dado_private.pairing_failures (session_id, ip_digest, failed_at)
    values (p_session_id, ip_key, instant);
    return jsonb_build_object('error', 'invalid_code');
end;
$$;
