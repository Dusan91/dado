-- Run after all migrations and the development seed on a disposable local DB.
-- Simulated claims test database authorization, not live Auth/JWT verification.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    home constant uuid := '20000000-0000-4000-8000-000000000001';
    task constant uuid := '40000000-0000-4000-8000-000000000001';
    device_user constant uuid := '10000000-0000-4000-8000-000000000002';
    admin_user constant uuid := '10000000-0000-4000-8000-000000000001';
    admin_session constant uuid := gen_random_uuid();
    device_session constant uuid := gen_random_uuid();
    today date := (clock_timestamp() at time zone 'Europe/Belgrade')::date;
    operation uuid := gen_random_uuid();
    snapshot jsonb;
    receipt jsonb;
    result jsonb;
    cell jsonb;
    due_today integer;
    original_token text;
    corrected_token text;
begin
    insert into auth.sessions (id, user_id) values (admin_session, admin_user), (device_session, device_user);
    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', device_user, 'session_id', device_session, 'role', 'authenticated', 'is_anonymous', true, 'aal', 'aal1'
    )::text, true);
    snapshot := public.read_week(home, today::text);
    assert snapshot ->> 'today' = today::text, 'Server household today';
    assert extract(isodow from (snapshot ->> 'monday')::date) = 1, 'Monday anchor';
    assert jsonb_array_length(snapshot -> 'columns') = 7, 'Seven columns';
    assert (snapshot #>> '{columns,6,date}')::date = (snapshot ->> 'monday')::date + 6;
    assert public.read_week('20000000-0000-4000-8000-000000000002', today::text)
        ->> 'error' = 'forbidden', 'Cross-household denial';
    select c into cell from jsonb_array_elements(snapshot -> 'rows') r,
        jsonb_array_elements(r -> 'cells') c
        where r ->> 'id' = task::text and c ->> 'date' = today::text;
    assert (cell ->> 'canEdit')::boolean, 'Today editable';
    original_token := cell ->> 'token';
    receipt := public.set_completion(home, task, today::text, true, original_token, operation);
    assert receipt ->> 'status' = 'committed', 'Initial completion';
    assert public.set_completion(home, task, today::text, false, original_token, gen_random_uuid())
        ->> 'status' = 'conflict', 'Stale token rejected';
    assert public.set_completion(home, task, today::text, false, original_token, operation)
        ->> 'status' = 'conflict', 'Changed payload under same operation rejected';
    assert public.set_completion(home, task, (today - 1)::text, true, original_token, gen_random_uuid())
        ->> 'status' = 'ineligible', 'Device historical write rejected';
    assert public.set_completion(home, task, (today + 1)::text, true, original_token, gen_random_uuid())
        ->> 'status' = 'ineligible', 'Future write rejected';

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', admin_user, 'session_id', admin_session, 'role', 'authenticated', 'is_anonymous', false,
        'aal', 'aal2', 'amr', jsonb_build_array(jsonb_build_object('method', 'totp'))
    )::text, true);
    result := public.set_completion(home, task, today::text, false, receipt ->> 'token', gen_random_uuid());
    assert result ->> 'status' = 'committed', 'Admin correction';
    corrected_token := result ->> 'token';
    assert corrected_token <> receipt ->> 'token', 'Correction fences old token';
    assert public.set_completion(home, task, (today + 1)::text, true, corrected_token, gen_random_uuid())
        ->> 'status' = 'ineligible', 'Admin future write rejected';

    perform set_config('request.jwt.claims', jsonb_build_object(
        'sub', device_user, 'session_id', device_session, 'role', 'authenticated', 'is_anonymous', true, 'aal', 'aal1'
    )::text, true);
    assert public.set_completion(home, task, today::text, true, original_token, operation) = receipt,
        'Lost-response exact replay returns original receipt after correction';
    assert not (select completed from public.task_completions
        where household_id = home and task_id = task and local_date = today),
        'Receipt replay must not undo correction';

    select (day #>> '{counts,due}')::integer into due_today
    from jsonb_array_elements(public.read_week(home, today::text) -> 'columns') day
    where day ->> 'date' = today::text;
    insert into public.day_statuses (household_id, local_date, status)
        values (home, today, 'kod_oca');
    snapshot := public.read_week(home, today::text);
    select c into cell from jsonb_array_elements(snapshot -> 'rows') r,
        jsonb_array_elements(r -> 'cells') c
        where r ->> 'id' = task::text and c ->> 'date' = today::text;
    assert (cell @> '{"masked":true,"scheduled":true,"completed":true,"canEdit":false}') is true,
        'Mask shows a credited, read-only cell instead of the saved unchecked value';
    assert (snapshot -> 'columns' @> jsonb_build_array(jsonb_build_object(
        'date', today, 'masked', true, 'counts', jsonb_build_object('due', due_today, 'done', due_today)))) is true
        and (snapshot #> '{rewards,starDates}' ? today::text) is true,
        'Masked household today has full progress and a derived star';
    assert public.set_completion(home, task, today::text, true, cell ->> 'token', gen_random_uuid())
        ->> 'status' = 'ineligible', 'Masked write rejected';
    assert public.set_completion_with_reward(home, task, today::text, true, cell ->> 'token', gen_random_uuid())
        = '{"status":"ineligible"}', 'Masked write through the reward endpoint cannot celebrate';
    delete from public.day_statuses where household_id = home and local_date = today;
    assert public.set_completion(home, task, today::text, true, corrected_token, gen_random_uuid())
        ->> 'status' = 'conflict', 'Mask/unmask fences stale intent';
    snapshot := public.read_week(home, today::text);
    select c into cell from jsonb_array_elements(snapshot -> 'rows') r,
        jsonb_array_elements(r -> 'cells') c
        where r ->> 'id' = task::text and c ->> 'date' = today::text;
    assert cell -> 'completed' = 'false'::jsonb, 'Unmask restores corrected value';

    insert into public.day_statuses (household_id, local_date, status)
        values (home, today + 14, 'kod_oca');
    snapshot := public.read_week(home, (today + 14)::text);
    select c into cell from jsonb_array_elements(snapshot -> 'rows') r,
        jsonb_array_elements(r -> 'cells') c
        where r ->> 'id' = task::text and c ->> 'date' = (today + 14)::text;
    assert (cell @> '{"masked":true,"scheduled":true,"completed":null,"canEdit":false}') is true,
        'Future masked occurrence remains a plan';
    assert (snapshot #>> '{counts,due}')::integer = 0
        and (snapshot #>> '{counts,done}')::integer = 0;
    assert snapshot #> '{rewards,starDates}' = '[]'::jsonb
        and snapshot #> '{rewards,weeklyAchievement}' = 'false'::jsonb,
        'Zero due has no rewards';
    assert not exists (
        select from jsonb_array_elements(snapshot -> 'rows') r,
            jsonb_array_elements(r -> 'cells') c where (c ->> 'canEdit')::boolean
    ), 'Future week entirely read-only';

    update public.devices set revoked_at = clock_timestamp()
        where household_id = home and user_id = device_user;
    assert public.read_week(home, today::text) ->> 'error' = 'forbidden';
    assert public.set_completion(home, task, today::text, true, original_token, operation)
        ->> 'error' = 'forbidden', 'Revocation precedes receipt replay';

    assert ('2026-03-28 22:59:59+00'::timestamptz at time zone 'Europe/Belgrade')::date = date '2026-03-28';
    assert ('2026-03-28 23:00:00+00'::timestamptz at time zone 'Europe/Belgrade')::date = date '2026-03-29';
    assert ('2026-10-24 21:59:59+00'::timestamptz at time zone 'Europe/Belgrade')::date = date '2026-10-24';
    assert ('2026-10-24 22:00:00+00'::timestamptz at time zone 'Europe/Belgrade')::date = date '2026-10-25';
end;
$$;
rollback;
\echo 'Weekly snapshots, writes, receipts, masks, revocation and Belgrade boundaries verified'
