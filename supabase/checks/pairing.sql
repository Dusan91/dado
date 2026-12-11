-- Run as the database owner after applying migrations and the local seed.
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    home constant uuid := '20000000-0000-4000-8000-000000000001';
    other_home constant uuid := '20000000-0000-4000-8000-000000000002';
    admin constant uuid := '10000000-0000-4000-8000-000000000001';
    device_user constant uuid := '10000000-0000-4000-8000-000000000004';
    session_id constant uuid := gen_random_uuid();
    admin_session_id constant uuid := gen_random_uuid();
    request_id constant uuid := gen_random_uuid();
    issue_id constant uuid := gen_random_uuid();
    rename_id constant uuid := gen_random_uuid();
    revoke_id constant uuid := gen_random_uuid();
    revision bigint;
    first_code jsonb;
    next_code jsonb;
    challenge_id uuid;
    code text;
    result jsonb;
    binding jsonb;
    device_id uuid;
    ip inet;
    attempt integer;
    other_principal uuid;
    other_session uuid;
begin
    insert into auth.sessions (id, user_id) values (session_id, device_user);
    insert into auth.sessions (id, user_id) values (admin_session_id, admin);
    assert not has_function_privilege('authenticated',
        'public.redeem_pairing_code(uuid,uuid,inet,uuid,text,text,uuid)', 'execute');
    assert not has_table_privilege('service_role', 'public.pairing_codes', 'select');

    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', admin::text, true);
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', admin_session_id, 'aal', 'aal1')::text, true);
    assert public.list_devices(home) ->> 'error' = 'forbidden';
    assert not exists (select from public.tasks);
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', admin_session_id, 'aal', 'aal2')::text, true);
    assert public.list_devices(home) ->> 'error' = 'forbidden';
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', admin_session_id, 'aal', 'aal2',
            'amr', jsonb_build_array(jsonb_build_object('method', 'totp')))::text, true);
    assert public.admin_access() = 'authorized';
    assert public.list_devices(other_home) ->> 'error' = 'forbidden';
    revision := (public.list_devices(home) ->> 'revision')::bigint;
    first_code := public.issue_code(home, issue_id, revision);
    assert first_code ->> 'code' ~ '^[0-9]{6}$';
    assert public.issue_code(home, issue_id, revision) = '{"error":"conflict"}';
    revision := (first_code ->> 'revision')::bigint;
    next_code := public.issue_code(home, gen_random_uuid(), revision);
    challenge_id := (next_code ->> 'challengeId')::uuid;
    code := next_code ->> 'code';
    perform set_config('role', 'none', true);
    assert exists (select from public.pairing_codes where id = (first_code ->> 'challengeId')::uuid
                   and invalidated_at is not null);
    assert exists (select from public.pairing_codes where id = challenge_id
                   and expires_at - issued_at = interval '5 minutes'
                   and code_digest <> extensions.digest(code, 'sha256'));

    -- Unknown IDs count; changing IP does not reset the session budget.
    for attempt in 1..5 loop
        perform set_config('role', 'service_role', true);
        ip := ('192.0.2.' || attempt)::inet;
        result := public.redeem_pairing_code(device_user, session_id, ip, gen_random_uuid(),
            code, 'Tablet', request_id);
        assert result = '{"error":"invalid_code"}';
    end loop;
    result := public.redeem_pairing_code(device_user, session_id, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id);
    assert result ->> 'error' = 'throttled' and (result ->> 'retryAfterSeconds')::integer between 1 and 900;

    -- A challenge's fifth failure invalidates it across different sessions and IPs.
    perform set_config('role', 'none', true);
    for attempt in 1..5 loop
        other_principal := gen_random_uuid();
        other_session := gen_random_uuid();
        insert into auth.users (id, is_anonymous) values (other_principal, true);
        insert into auth.sessions (id, user_id) values (other_session, other_principal);
        ip := ('198.51.100.' || attempt)::inet;
        perform set_config('role', 'service_role', true);
        assert public.redeem_pairing_code(other_principal, other_session, ip, challenge_id,
            'wrong', 'Tablet', gen_random_uuid()) = '{"error":"invalid_code"}';
        perform set_config('role', 'none', true);
    end loop;
    assert exists (select from public.pairing_codes where id = challenge_id
                   and failed_attempts = 5 and invalidated_at is not null);

    -- A different session on the same IP still shares its budget.
    perform set_config('role', 'service_role', true);
    for attempt in 1..4 loop
        assert public.redeem_pairing_code(other_principal, other_session, '192.0.2.1', gen_random_uuid(),
            code, 'Tablet', gen_random_uuid()) = '{"error":"invalid_code"}';
    end loop;
    perform set_config('role', 'none', true);
    insert into auth.sessions (id, user_id) values (gen_random_uuid(), device_user) returning id into other_session;
    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.1', challenge_id,
        code, 'Tablet', request_id) ->> 'error' = 'throttled';
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"invalid_code"}';

    perform set_config('role', 'authenticated', true);
    revision := (public.list_devices(home) ->> 'revision')::bigint;
    next_code := public.issue_code(home, gen_random_uuid(), revision);
    challenge_id := (next_code ->> 'challengeId')::uuid;
    code := next_code ->> 'code';
    perform set_config('role', 'none', true);
    update public.pairing_codes set issued_at = now() - interval '6 minutes', expires_at = now() - interval '1 minute'
    where id = challenge_id;
    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"invalid_code"}';

    perform set_config('role', 'authenticated', true);
    revision := (public.list_devices(home) ->> 'revision')::bigint;
    next_code := public.issue_code(home, gen_random_uuid(), revision);
    challenge_id := (next_code ->> 'challengeId')::uuid;
    code := next_code ->> 'code';
    perform set_config('role', 'none', true);
    update auth.sessions set not_after = clock_timestamp() - interval '1 second' where id = session_id;
    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, session_id, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"forbidden"}', 'Expired session consumed a valid code';
    perform set_config('role', 'none', true);
    delete from auth.sessions where id = session_id;
    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, session_id, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"forbidden"}', 'Ended session consumed a valid code';
    binding := public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id);
    device_id := (binding ->> 'deviceId')::uuid;
    assert device_id is not null and (binding ->> 'householdId')::uuid = home;
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Other name', request_id) = '{"error":"conflict"}';
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', gen_random_uuid()) = '{"error":"forbidden"}';

    perform set_config('role', 'none', true);
    update public.devices d set last_seen_at = null where d.id = (binding ->> 'deviceId')::uuid;
    perform set_config('role', 'authenticated', true);
    perform set_config('request.jwt.claim.sub', device_user::text, true);
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', other_session, 'aal', 'aal1')::text, true);
    assert public.get_access() ->> 'status' = 'paired';
    assert public.list_devices(home) ->> 'error' = 'forbidden';
    assert (select count(*) from public.households) = 1;
    perform set_config('request.jwt.claim.sub', admin::text, true);
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', admin_session_id, 'aal', 'aal2',
            'amr', jsonb_build_array(jsonb_build_object('method', 'totp')))::text, true);
    revision := (public.list_devices(home) ->> 'revision')::bigint;
    assert public.rename_device(home, gen_random_uuid(), revision - 1, device_id, 'New tablet') = '{"error":"conflict"}';
    result := public.rename_device(home, rename_id, revision, device_id, 'New tablet');
    assert (result ->> 'revision')::bigint = revision + 1;
    assert public.rename_device(home, rename_id, revision, device_id, 'New tablet') = result;
    assert public.rename_device(home, rename_id, revision, device_id, 'Changed') = '{"error":"conflict"}';
    assert exists (
        select from jsonb_array_elements(public.list_devices(home) -> 'devices') as listed(device)
        where listed.device ->> 'deviceId' = device_id::text and listed.device ->> 'name' = 'New tablet'
          and listed.device ->> 'lastSeenAt' is not null
    );

    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, session_id, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"forbidden"}', 'Ended session obtained an exact pairing receipt';
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = binding;
    perform set_config('role', 'authenticated', true);
    revision := (public.list_devices(home) ->> 'revision')::bigint;
    result := public.revoke_device(home, revoke_id, revision, device_id);
    assert (result ->> 'revision')::bigint = revision + 1;
    assert public.revoke_device(home, revoke_id, revision, device_id) = result;
    perform set_config('request.jwt.claim.sub', device_user::text, true);
    perform set_config('request.jwt.claims',
        jsonb_build_object('session_id', other_session, 'aal', 'aal1')::text, true);
    assert public.get_access() ->> 'status' = 'revoked';
    assert not exists (select from public.households) and not exists (select from public.devices);
    perform set_config('role', 'service_role', true);
    assert public.redeem_pairing_code(device_user, other_session, '192.0.2.100', challenge_id,
        code, 'Tablet', request_id) = '{"error":"forbidden"}';
    begin
        insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
        values (home, '40000000-0000-4000-8000-000000000001', (now() at time zone 'Europe/Belgrade')::date,
            true, device_user);
        raise exception 'A revoked device must not write completions';
    exception when check_violation then
        assert sqlerrm = 'Actor cannot write this completion date';
    end;
    perform set_config('role', 'none', true);
    assert (select count(*) from public.audit_logs a
            where a.device_id = (binding ->> 'deviceId')::uuid) = 3;
    assert (select count(*) from public.audit_logs where operation_id = rename_id) = 1;
    assert (select count(*) from public.audit_logs where operation_id = revoke_id) = 1;
end;
$$;

rollback;
