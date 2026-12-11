-- Run after the migrations and development seed. Claims simulate an Auth session.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;

do $$
declare
    home constant uuid := '20000000-0000-4000-8000-000000000001';
    other_home constant uuid := '20000000-0000-4000-8000-000000000002';
    existing_task constant uuid := '40000000-0000-4000-8000-000000000001';
    archived_task constant uuid := '40000000-0000-4000-8000-000000000002';
    foreign_task constant uuid := '40000000-0000-4000-8000-000000000003';
    admin_user constant uuid := '10000000-0000-4000-8000-000000000001';
    device_user constant uuid := '10000000-0000-4000-8000-000000000002';
    admin_session uuid := gen_random_uuid();
    device_session uuid := gen_random_uuid();
    operation uuid := gen_random_uuid();
    correction_operation uuid := gen_random_uuid();
    mask_operation uuid := gen_random_uuid();
    today date := (clock_timestamp() at time zone 'Europe/Belgrade')::date;
    initial_revision bigint;
    revision bigint;
    new_task uuid;
    create_payload jsonb := '{"label":"New task","icon":"book","weekdays":[1,7],"active":false,"order":2}';
    admin_claims text;
    device_claims text := jsonb_build_object('sub', device_user, 'session_id', device_session, 'role', 'authenticated',
        'is_anonymous', true, 'aal', 'aal1')::text;
    original_token text;
    corrected_token text;
    historical_token text;
    created jsonb;
    correction_receipt jsonb;
    mask_receipt jsonb;
    mask_payload jsonb := jsonb_build_object('firstDate', today - 1, 'lastDate', today + 1, 'status', 'kod_oca');
    result jsonb;
begin
    insert into auth.sessions (id, user_id) values (admin_session, admin_user), (device_session, device_user);
    admin_claims := jsonb_build_object('sub', admin_user, 'session_id', admin_session,
        'role', 'authenticated', 'is_anonymous', false, 'aal', 'aal2',
        'amr', jsonb_build_array(jsonb_build_object('method', 'totp')))::text;
    select h.revision into initial_revision from public.households h where id = home;

    perform set_config('request.jwt.claims', device_claims, true);
    set local role authenticated;
    assert public.mutate_calendar(home, operation, initial_revision, 'create', create_payload)
        ->> 'error' = 'forbidden';
    reset role;

    perform set_config('request.jwt.claims', admin_claims, true);
    set local role authenticated;
    assert public.mutate_calendar(other_home, operation, initial_revision, 'create', create_payload)
        ->> 'error' = 'forbidden';
    assert public.mutate_calendar(home, operation, initial_revision, 'edit', jsonb_build_object('taskId', foreign_task,
        'active', false)) ->> 'error' = 'forbidden';
    assert public.mutate_calendar(home, operation, initial_revision, 'create', create_payload || '{"weekdays":[{}]}')
        ->> 'error' = 'invalid_input';
    assert public.mutate_calendar(home, operation, initial_revision, 'create',
        create_payload || jsonb_build_object('effectiveDate', today - 1)) ->> 'error' = 'invalid_input';
    created := public.mutate_calendar(home, operation, initial_revision, 'create', create_payload);
    new_task := (created #>> '{taskIds,0}')::uuid;
    revision := (created ->> 'revision')::bigint;
    assert new_task is not null and revision > initial_revision;
    assert public.mutate_calendar(home, operation, initial_revision, 'create', create_payload) = created;
    assert public.mutate_calendar(home, operation, initial_revision, 'create', create_payload || '{"order":7}')
        ->> 'error' = 'conflict';
    assert public.mutate_calendar(home, gen_random_uuid(), initial_revision, 'edit',
        jsonb_build_object('taskId', new_task, 'active', true)) ->> 'error' = 'conflict';
    assert (select count(*) from public.audit_logs where operation_id = operation) = 1;

    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'edit',
        jsonb_build_object('taskId', new_task, 'effectiveDate', today + 2, 'label', 'Future label',
            'weekdays', '[2,4]'::jsonb, 'active', true));
    revision := (result ->> 'revision')::bigint;
    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'archive',
        jsonb_build_object('taskId', new_task));
    revision := (result ->> 'revision')::bigint;
    assert exists (select from public.task_versions where task_id = new_task and effective_from = today + 2
        and is_archived and is_active and weekday_mask = 10 and label = 'Future label');
    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'restore',
        jsonb_build_object('taskId', new_task, 'effectiveDate', today + 1));
    revision := (result ->> 'revision')::bigint;
    assert exists (select from public.task_versions where task_id = new_task and effective_from = today
        and is_archived and not is_active);
    assert exists (select from public.task_versions where task_id = new_task and effective_from = today + 2
        and not is_archived and is_active and label = 'Future label');

    assert public.mutate_calendar(home, gen_random_uuid(), revision, 'reorder',
        jsonb_build_object('taskIds', array[new_task, existing_task, new_task])) ->> 'error' = 'invalid_input';
    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'reorder',
        jsonb_build_object('taskIds', array[new_task, existing_task, archived_task]));
    revision := (result ->> 'revision')::bigint;
    assert (select sort_order from public.task_versions where task_id = new_task and effective_from = today) = 0;

    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'delete', jsonb_build_object('taskId', new_task));
    revision := (result ->> 'revision')::bigint;
    assert (select deleted_on from public.tasks where id = new_task) = today;
    assert exists (select from public.task_versions where task_id = new_task and effective_from = today + 2);
    assert public.mutate_calendar(home, gen_random_uuid(), revision, 'restore',
        jsonb_build_object('taskId', new_task)) ->> 'error' = 'invalid_input';
    reset role;

    select token into original_token from dado_private.weekly_cell(home, existing_task, today, false);
    set local role authenticated;
    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'edit',
        jsonb_build_object('taskId', existing_task, 'active', false));
    result := public.mutate_calendar(home, gen_random_uuid(), (result ->> 'revision')::bigint, 'edit',
        jsonb_build_object('taskId', existing_task, 'active', true));
    perform set_config('request.jwt.claims', device_claims, true);
    assert public.set_completion(home, existing_task, today::text, true, original_token, gen_random_uuid())
        ->> 'status' = 'conflict';
    perform set_config('request.jwt.claims', admin_claims, true);
    revision := (result ->> 'revision')::bigint;
    reset role;

    select token into original_token from dado_private.weekly_cell(home, existing_task, today, false);
    set local role authenticated;
    -- Establish yesterday's completion even when the development seed is older.
    result := public.read_admin_calendar_range(home, (today - 1)::text, (today - 1)::text, existing_task)
        #> '{history,0}';
    if not (result ->> 'masked')::boolean then
        assert public.set_completion(home, existing_task, (today - 1)::text, true, result ->> 'token', gen_random_uuid())
            ->> 'status' = 'committed', 'Yesterday has a completed historical occurrence';
    end if;
    correction_receipt := public.set_completion(home, existing_task, today::text, false, original_token, correction_operation);
    corrected_token := correction_receipt ->> 'token';
    assert correction_receipt ->> 'status' = 'committed' and corrected_token <> original_token;
    revision := (correction_receipt ->> 'revision')::bigint;
    assert public.mutate_calendar(home, gen_random_uuid(), revision, 'setDayStatus',
        jsonb_build_object('firstDate', today + 1, 'lastDate', today, 'status', 'kod_oca'))
        ->> 'error' = 'invalid_input';
    mask_receipt := public.mutate_calendar(home, mask_operation, revision, 'setDayStatus', mask_payload);
    assert public.mutate_calendar(home, mask_operation, revision, 'setDayStatus', mask_payload) = mask_receipt;
    revision := (mask_receipt ->> 'revision')::bigint;
    assert (select count(*) from public.day_statuses
        where household_id = home and local_date between today - 1 and today + 1) = 3;
    assert public.set_completion(home, existing_task, today::text, true, corrected_token, gen_random_uuid())
        ->> 'status' = 'ineligible';
    assert public.set_completion(home, existing_task, today::text, false, original_token, correction_operation)
        = correction_receipt;
    assert (select count(*) from public.audit_logs where operation_id = correction_operation) = 1;
    assert (select count(*) from public.audit_logs where operation_id = mask_operation) = 1;
    reset role;
    begin
        update public.task_completions set completed = true
        where (household_id, task_id, local_date) = (home, existing_task, today);
        raise exception 'Database accepted a masked completion';
    exception when check_violation then
        null;
    end;
    set local role authenticated;
    result := public.mutate_calendar(home, gen_random_uuid(), revision, 'setDayStatus',
        jsonb_build_object('firstDate', today - 1, 'lastDate', today + 1, 'status', null));
    assert result ? 'revision';
    assert (select completed from public.task_completions
        where (household_id, task_id, local_date) = (home, existing_task, today - 1));
    perform set_config('request.jwt.claims', device_claims, true);
    assert public.set_completion(home, existing_task, today::text, true, corrected_token, gen_random_uuid())
        ->> 'status' = 'conflict';
    perform set_config('request.jwt.claims', admin_claims, true);
    result := public.mutate_calendar(home, gen_random_uuid(), (result ->> 'revision')::bigint, 'delete',
        jsonb_build_object('taskId', existing_task));
    assert result ? 'revision';
    reset role;

    assert (select scheduled and completed from dado_private.weekly_cell(home, existing_task, today - 1, false));
    assert not (select scheduled from dado_private.weekly_cell(home, existing_task, today, false));

    set local role authenticated;
    result := public.read_admin_calendar_range(home, (today - 1)::text, (today - 1)::text, existing_task)
        #> '{history,0}';
    assert (result @> '{"scheduled":true,"masked":false,"completed":true,"canEdit":true}') is true,
        'Configured child: historical occurrence is editable';
    historical_token := result ->> 'token';
    reset role;

    -- Completion can reserve a celebration day that references the profile.
    delete from dado_private.notification_completion_days where child_key = home;
    delete from public.child_profiles where household_id = home;
    set local role authenticated;
    result := public.read_admin_calendar_range(home, (today - 1)::text, (today - 1)::text, existing_task)
        #> '{history,0}';
    assert (result @> '{"scheduled":true,"masked":false,"completed":true,"canEdit":false}') is true,
        'Missing child: historical occurrence remains visible but cannot be edited';
    assert public.set_completion(home, existing_task, (today - 1)::text, false, historical_token, gen_random_uuid())
        = '{"error":"configuration_unavailable"}', 'Missing child: a new correction is rejected';
    assert public.set_completion(home, existing_task, today::text, false, original_token, correction_operation)
        = correction_receipt, 'Missing child: exact retry returns the original correction receipt';
    reset role;

    delete from auth.sessions where id = admin_session;
    set local role authenticated;
    assert public.mutate_calendar(home, operation, initial_revision, 'create', create_payload)
        ->> 'error' = 'forbidden', 'Ended sessions cannot read receipts';
    reset role;
end;
$$;

rollback;
