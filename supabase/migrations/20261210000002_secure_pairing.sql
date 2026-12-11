-- Outstanding legacy verifiers cannot be redeemed under the new protocol.
update public.pairing_codes
set invalidated_at = greatest(issued_at, clock_timestamp())
where consumed_at is null and invalidated_at is null;

alter table public.pairing_codes
    add column failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
    add check (failed_attempts < 5 or invalidated_at is not null),
    add check (consumed_at is not null or invalidated_at is not null or expires_at = issued_at + interval '5 minutes');

create table dado_private.pairing_key (
    singleton boolean primary key default true check (singleton),
    secret bytea not null check (octet_length(secret) = 32)
);

insert into dado_private.pairing_key (secret) values (extensions.gen_random_bytes(32));

create table dado_private.pairing_failures (
    session_id uuid not null,
    ip_digest bytea not null,
    failed_at timestamptz not null
);

create index pairing_failures_session_idx on dado_private.pairing_failures (session_id, failed_at);
create index pairing_failures_ip_idx on dado_private.pairing_failures (ip_digest, failed_at);
create index pairing_failures_time_idx on dado_private.pairing_failures (failed_at);

create table dado_private.pairing_receipts (
    user_id uuid primary key references auth.users (id),
    request_id uuid not null,
    challenge_id uuid not null unique references public.pairing_codes (id),
    name_digest bytea not null
);

create table dado_private.device_operation_receipts (
    household_id uuid not null,
    actor_id uuid not null,
    operation_id uuid not null,
    action text not null,
    expected_revision bigint not null,
    device_id uuid,
    name text,
    revision bigint not null,
    primary key (household_id, actor_id, operation_id),
    foreign key (household_id, actor_id, operation_id)
        references public.audit_logs (household_id, actor_id, operation_id)
);

alter table dado_private.pairing_key enable row level security;
alter table dado_private.pairing_failures enable row level security;
alter table dado_private.pairing_receipts enable row level security;
alter table dado_private.device_operation_receipts enable row level security;
revoke all on dado_private.pairing_key, dado_private.pairing_failures, dado_private.pairing_receipts,
    dado_private.device_operation_receipts from public, anon, authenticated, service_role;
revoke all on public.pairing_codes from service_role;
revoke insert, update on public.devices from service_role;

create or replace function dado_private.accessible_households(p_admin_only boolean)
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
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
      and (
        (m.role = 'administrator' and u.is_anonymous is false
            and u.email_confirmed_at is not null and nullif(btrim(u.email), '') is not null
            and (select auth.jwt() ->> 'aal') = 'aal2'
            and (select auth.jwt() -> 'amr') @> '[{"method":"totp"}]'::jsonb)
        or (not p_admin_only and m.role = 'device' and u.is_anonymous is true and exists (
            select 1 from public.devices d
            where (d.household_id, d.user_id) = (m.household_id, m.user_id) and d.revoked_at is null
        ))
      );
$$;

create function dado_private.valid_device_name(p_name text)
returns boolean
language sql
immutable
set search_path = ''
as $$
    select coalesce(char_length(p_name) <= 80 and p_name ~ '[^[:space:]]'
        and p_name !~ '[[:cntrl:]]', false);
$$;

create function dado_private.pairing_digest(p_value text)
returns bytea
language sql
stable
set search_path = ''
as $$
    select extensions.hmac(convert_to(p_value, 'UTF8'), secret, 'sha256')
    from dado_private.pairing_key where singleton;
$$;

-- A device contact updates server-observed activity without changing the household revision.
-- Protected data functions can use this after acquiring their household lock, if any.
create function dado_private.touch_device(p_household_id uuid, p_user_id uuid)
returns uuid
language sql
set search_path = ''
as $$
    update public.devices d
    set last_seen_at = greatest(d.paired_at, d.last_seen_at, clock_timestamp())
    where (d.household_id, d.user_id) = (p_household_id, p_user_id) and d.revoked_at is null
    returning d.id;
$$;

create function public.get_access()
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
    principal uuid := auth.uid();
    binding public.devices%rowtype;
    result jsonb;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;

    select jsonb_build_object('status', 'admin', 'householdId', h.id, 'timeZone', h.time_zone)
    into result
    from public.households h
    where h.id in (select dado_private.accessible_households(true))
    order by h.id limit 1;
    if found then
        return result;
    end if;

    if not exists (
        select 1 from auth.users u where u.id = principal and u.is_anonymous is true
        and u.deleted_at is null and (u.banned_until is null or u.banned_until <= now())
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    select * into binding from public.devices d where d.user_id = principal;
    if not found then
        return jsonb_build_object('status', 'unpaired');
    end if;
    if dado_private.touch_device(binding.household_id, principal) is null then
        return jsonb_build_object('status', 'revoked');
    end if;

    return jsonb_build_object('status', 'paired', 'householdId', binding.household_id,
        'deviceId', binding.id, 'timeZone', (select time_zone from public.households where id = binding.household_id));
end;
$$;

create function public.list_devices(p_household_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
set timezone = 'UTC'
as $$
    select coalesce((
        select jsonb_build_object('revision', h.revision, 'devices', coalesce((
            select jsonb_agg(jsonb_build_object('deviceId', d.id, 'name', d.name,
                'lastSeenAt', d.last_seen_at, 'revokedAt', d.revoked_at) order by d.paired_at, d.id)
            from public.devices d where d.household_id = h.id
        ), '[]'::jsonb))
        from public.households h
        where h.id = p_household_id and h.id in (select dado_private.accessible_households(true))
    ), jsonb_build_object('error', case when auth.uid() is null then 'unauthenticated' else 'forbidden' end));
$$;

create function dado_private.change_devices(
    p_household_id uuid, p_operation_id uuid, p_expected_revision bigint,
    p_action text, p_device_id uuid, p_name text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set timezone = 'UTC'
as $$
declare
    principal uuid := auth.uid();
    current_revision bigint;
    receipt dado_private.device_operation_receipts%rowtype;
    challenge_id uuid;
    pairing_code text;
    random_bytes bytea;
    random_number integer;
    issued timestamptz;
    expiry timestamptz;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    if not exists (select 1 from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0
       or (p_action <> 'pairing.issue' and p_device_id is null)
       or (p_action = 'device.rename' and not dado_private.valid_device_name(p_name)) then
        return jsonb_build_object('error', 'invalid_input');
    end if;

    select revision into current_revision from public.households where id = p_household_id for update;
    if not exists (select 1 from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    select * into receipt from dado_private.device_operation_receipts r
    where (r.household_id, r.actor_id, r.operation_id) = (p_household_id, principal, p_operation_id);
    if found then
        if p_action <> 'pairing.issue' and p_action = receipt.action
           and p_expected_revision = receipt.expected_revision and p_device_id = receipt.device_id
           and p_name is not distinct from receipt.name then
            return jsonb_build_object('deviceId', receipt.device_id, 'revision', receipt.revision);
        end if;
        return jsonb_build_object('error', 'conflict');
    end if;
    if p_expected_revision <> current_revision or exists (
        select 1 from public.audit_logs a
        where (a.household_id, a.actor_id, a.operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        return jsonb_build_object('error', 'conflict');
    end if;

    if p_action = 'pairing.issue' then
        -- Rejection sampling over 24 random bits avoids modulo bias.
        loop
            random_bytes := extensions.gen_random_bytes(3);
            random_number := (get_byte(random_bytes, 0) << 16) + (get_byte(random_bytes, 1) << 8)
                + get_byte(random_bytes, 2);
            exit when random_number < 16000000;
        end loop;
        pairing_code := lpad((random_number % 1000000)::text, 6, '0');
        challenge_id := gen_random_uuid();
        issued := clock_timestamp();
        expiry := issued + interval '5 minutes';
        update public.pairing_codes set invalidated_at = greatest(issued_at, issued)
        where household_id = p_household_id and consumed_at is null and invalidated_at is null;
        insert into public.pairing_codes (id, household_id, code_digest, issued_by, issued_at, expires_at)
        values (challenge_id, p_household_id, dado_private.pairing_digest('code:' || challenge_id || ':' || pairing_code),
            principal, issued, expiry);
    else
        if p_action = 'device.rename' then
            update public.devices set name = btrim(p_name)
            where (household_id, id) = (p_household_id, p_device_id);
        elsif p_action = 'device.revoke' then
            update public.devices set revoked_at = coalesce(revoked_at, greatest(paired_at, clock_timestamp()))
            where (household_id, id) = (p_household_id, p_device_id);
        else
            raise exception 'Unknown device operation';
        end if;
        if not found then
            return jsonb_build_object('error', 'forbidden');
        end if;
    end if;

    update public.households set revision = revision + 1 where id = p_household_id returning revision into current_revision;
    insert into public.audit_logs (household_id, actor_id, action, operation_id, device_id)
    values (p_household_id, principal, p_action, p_operation_id, p_device_id);
    insert into dado_private.device_operation_receipts
        (household_id, actor_id, operation_id, action, expected_revision, device_id, name, revision)
    values (p_household_id, principal, p_operation_id, p_action, p_expected_revision, p_device_id, p_name, current_revision);

    if p_action = 'pairing.issue' then
        return jsonb_build_object('challengeId', challenge_id, 'code', pairing_code,
            'expiresAt', expiry, 'revision', current_revision);
    end if;
    return jsonb_build_object('deviceId', p_device_id, 'revision', current_revision);
end;
$$;

create function public.issue_code(p_household_id uuid, p_operation_id uuid, p_expected_revision bigint)
returns jsonb language sql security definer set search_path = ''
as $$
    select dado_private.change_devices(p_household_id, p_operation_id, p_expected_revision, 'pairing.issue', null, null);
$$;

create function public.rename_device(
    p_household_id uuid, p_operation_id uuid, p_expected_revision bigint, p_device_id uuid, p_name text
)
returns jsonb language sql security definer set search_path = ''
as $$
    select dado_private.change_devices(p_household_id, p_operation_id, p_expected_revision, 'device.rename', p_device_id, p_name);
$$;

create function public.revoke_device(
    p_household_id uuid, p_operation_id uuid, p_expected_revision bigint, p_device_id uuid
)
returns jsonb language sql security definer set search_path = ''
as $$
    select dado_private.change_devices(p_household_id, p_operation_id, p_expected_revision, 'device.revoke', p_device_id, null);
$$;

-- Only the trusted ingress may pass an authenticated session and the peer IP.
-- Expected failures are returned (rather than raised) so their counters commit.
create function public.redeem_pairing_code(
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
    if not exists (
        select 1 from auth.sessions s join auth.users u on u.id = s.user_id
        where (s.id, s.user_id) = (p_session_id, p_user_id)
          and (s.not_after is null or s.not_after > clock_timestamp())
          and u.is_anonymous is true and u.deleted_at is null
          and (u.banned_until is null or u.banned_until <= now())
    ) then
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

    if p_code ~ '^[0-9]{6}$' then
        submitted_digest := dado_private.pairing_digest('code:' || p_challenge_id || ':' || p_code);
    end if;

    select * into binding from public.devices d where d.user_id = p_user_id;
    if found then
        -- Recheck revocation after obtaining the same lock used by administrative mutations.
        select time_zone into zone from public.households where id = binding.household_id for update;
        if not exists (select 1 from public.devices where id = binding.id and revoked_at is null) then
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

revoke execute on function dado_private.valid_device_name(text), dado_private.pairing_digest(text),
    dado_private.touch_device(uuid, uuid), dado_private.change_devices(uuid, uuid, bigint, text, uuid, text),
    public.get_access(), public.list_devices(uuid), public.issue_code(uuid, uuid, bigint),
    public.rename_device(uuid, uuid, bigint, uuid, text), public.revoke_device(uuid, uuid, bigint, uuid),
    public.redeem_pairing_code(uuid, uuid, inet, uuid, text, text, uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.get_access(), public.list_devices(uuid), public.issue_code(uuid, uuid, bigint),
    public.rename_device(uuid, uuid, bigint, uuid, text), public.revoke_device(uuid, uuid, bigint, uuid)
    to authenticated;
grant execute on function public.redeem_pairing_code(uuid, uuid, inet, uuid, text, text, uuid) to service_role;
