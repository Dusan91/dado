-- Run after a local reset with seed data. All mutations are rolled back.
begin;
set local plpgsql.check_asserts = on;

-- Session fixtures are transaction-local, just like the policy mutations below.
insert into auth.sessions (id, user_id) values
    ('90000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001'),
    ('90000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002'),
    ('90000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003'),
    ('90000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004'),
    ('90000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005');

-- Browser pairing checks may have added household-A audit rows since seeding.
select set_config('dado.check_household_a_audit_count', count(*)::text, true)
from public.audit_logs where household_id = '20000000-0000-4000-8000-000000000001';

do $$
begin
    assert public.allow_anonymous_signup('{"user":{"is_anonymous":true}}') = '{}'::jsonb;
    assert public.allow_anonymous_signup('{"user":{"is_anonymous":false}}') -> 'error' ->> 'http_code' = '403';
    assert public.allow_anonymous_signup('{"user":{}}') -> 'error' ->> 'http_code' = '403';
end;
$$;

set local role anon;
do $$
begin
    begin
        perform id from public.households;
        raise exception 'Signed-out requests must not read households';
    exception when insufficient_privilege then null;
    end;
end;
$$;

set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000002';
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000002","aal":"aal1"}';
do $$
begin
    assert (select array_agg(name) from public.households) = array['Fixture household A'];
    assert (select count(*) from public.devices) = 1;
    assert not exists (select from public.task_completions);
    assert not exists (select from public.audit_logs);
    assert not has_table_privilege('public.pairing_codes', 'select');
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000003';
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000003","aal":"aal1"}';
do $$
begin
    assert not exists (select from public.households), 'Revoked device still has access';
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000004';
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000004","aal":"aal1"}';
do $$
begin
    assert not exists (select from public.households), 'Unpaired user discovered a household';
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000005';
set local request.jwt.claims = '{"aal":"aal2","amr":[{"method":"totp"}]}';
do $$
begin
    assert public.admin_access() = 'session_ended', 'Missing session was accepted';
    assert not exists (select from public.households);
end;
$$;

set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000001","aal":"aal2","amr":[{"method":"totp"}]}';
do $$
begin
    assert public.admin_access() = 'session_ended', 'Another user''s session was accepted';
    assert not exists (select from public.households);
end;
$$;

reset role;
update auth.sessions set not_after = now() - interval '1 minute'
where id = '90000000-0000-4000-8000-000000000005';
set local role authenticated;
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000005","aal":"aal2","amr":[{"method":"totp"}]}';
do $$
begin
    assert public.admin_access() = 'session_ended', 'Expired session was accepted';
    assert not exists (select from public.households);
end;
$$;

reset role;
update auth.sessions set not_after = null where id = '90000000-0000-4000-8000-000000000005';
set local role authenticated;
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000005","aal":"aal1","amr":[{"method":"password"}],"user_metadata":{"role":"administrator"}}';
do $$
begin
    assert public.admin_access() = 'mfa_required';
    assert not exists (select from public.households), 'AAL1 administrator read household data';
    assert not exists (select from public.tasks), 'AAL1 administrator read tasks';
end;
$$;

set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000005","aal":"aal2","amr":[{"method":"mfa/phone"}]}';
do $$
begin
    assert public.admin_access() = 'mfa_required', 'Non-TOTP AAL2 was accepted';
end;
$$;

set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000004","aal":"aal2","amr":[{"method":"totp"}]}';
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000004';
do $$
begin
    assert public.admin_access() = 'denied';
end;
$$;

reset role;
update auth.users set email_confirmed_at = null where id = '10000000-0000-4000-8000-000000000005';
set local role authenticated;
set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000005';
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000005","aal":"aal2","amr":[{"method":"totp"}]}';
do $$
begin
    assert public.admin_access() = 'denied', 'Unverified administrator was accepted';
    assert not exists (select from public.households);
end;
$$;

reset role;
update auth.users set email_confirmed_at = now() where id = '10000000-0000-4000-8000-000000000005';
set local role authenticated;
do $$
begin
    assert public.admin_access() = 'authorized';
    assert (select array_agg(name) from public.households) = array['Fixture household B'];
    assert (select count(*) from public.tasks) = 1;
    assert (select count(*) from public.task_completions where not completed) = 1;
    assert not exists (select from public.audit_logs), 'Audit leaked across households';
    assert not has_table_privilege('public.task_completions', 'insert,update,delete');
end;
$$;

set local request.jwt.claim.sub = '10000000-0000-4000-8000-000000000001';
set local request.jwt.claims = '{"session_id":"90000000-0000-4000-8000-000000000001","aal":"aal2","amr":[{"method":"totp"}]}';
do $$
begin
    assert (select count(*) from public.audit_logs)
        = current_setting('dado.check_household_a_audit_count')::bigint;
    assert not exists (select from public.audit_logs
                       where household_id <> '20000000-0000-4000-8000-000000000001');
    assert (select count(*) from public.audit_logs
            where action = 'task.archive' and task_id = '40000000-0000-4000-8000-000000000002') = 1;
end;
$$;

set local role service_role;
do $$
declare
    home constant uuid := '20000000-0000-4000-8000-000000000001';
    other_home constant uuid := '20000000-0000-4000-8000-000000000002';
    task constant uuid := '40000000-0000-4000-8000-000000000001';
    admin constant uuid := '10000000-0000-4000-8000-000000000001';
    paired constant uuid := '10000000-0000-4000-8000-000000000002';
    today constant date := (now() at time zone 'Europe/Belgrade')::date;
    previous_token uuid;
begin
    begin
        insert into public.audit_logs (household_id, actor_id, action, task_id)
        values (home, admin, 'task.edit', '40000000-0000-4000-8000-000000000003');
        raise exception 'Cross-household task references must fail';
    exception when foreign_key_violation then null;
    end;

    begin
        perform dado_private.set_task_version(other_home, task, 'Wrong household', 'book', 0, 127, true, false);
        raise exception 'Cross-household schedule updates must fail';
    exception when foreign_key_violation then null;
    end;

    begin
        perform dado_private.set_task_version(home, task, 'Backdated', 'book', 0, 127, true, false, today - 1);
        raise exception 'Historical schedule must be immutable';
    exception when check_violation then null;
    end;

    begin
        update public.households set time_zone = 'UTC' where id = home;
        raise exception 'Time zone must be fixed once history exists';
    exception when check_violation then null;
    end;

    begin
        update public.task_completions set completed = false
        where household_id = home and task_id = task and local_date = today - 1;
        raise exception 'Even an administrator cannot write a masked completion';
    exception when check_violation then null;
    end;

    delete from public.day_statuses where household_id = home and local_date = today - 1;
    assert (select completed from public.task_completions
            where household_id = home and task_id = task and local_date = today - 1);

    begin
        insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
        values (home, task, today - 1, false, admin);
        raise exception 'Duplicate task/date completion must fail';
    exception when unique_violation then null;
    end;

    insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
    values (home, task, today, true, paired)
    on conflict (household_id, task_id, local_date)
    do update set completed = excluded.completed, updated_by = excluded.updated_by
    returning write_token into previous_token;

    perform dado_private.set_task_version(home, task, 'Future rename', 'book', 2, 127, true, false, today + 2);
    perform dado_private.set_task_version(home, task, 'Today only', 'book', 3, 127, true, true);
    assert (select effective_until from dado_private.task_schedule
            where task_id = task and effective_from = today) = today + 2;
    assert (select label from dado_private.task_schedule
            where task_id = task and effective_from = today + 2) = 'Future rename';

    begin
        update public.task_completions set completed = false
        where household_id = home and task_id = task and local_date = today;
        raise exception 'Archived occurrences must reject completion writes';
    exception when check_violation then null;
    end;

    perform dado_private.set_task_version(home, task, 'Today only', 'book', 3, 127, false, false);
    begin
        update public.task_completions set completed = false
        where household_id = home and task_id = task and local_date = today;
        raise exception 'Inactive occurrences must reject completion writes';
    exception when check_violation then null;
    end;

    perform dado_private.set_task_version(home, task, 'Today restored', 'book', 3, 127, true, false);
    update public.task_completions set completed = true, updated_by = admin
    where household_id = home and task_id = task and local_date = today;
    assert (select write_token <> previous_token from public.task_completions
            where household_id = home and task_id = task and local_date = today);

    perform dado_private.end_task(home, task);
    assert not exists (select from dado_private.task_schedule where task_id = task and effective_from >= today);
    assert (select label from dado_private.task_schedule
            where task_id = task and effective_from <= today - 1 and effective_until > today - 1)
           = 'Read for 15 minutes';
    assert (select count(*) from public.task_completions
            where household_id = home and task_id = task and completed) = 2;

    begin
        perform dado_private.set_task_version(home, task, 'Restore deleted', 'book', 0, 127, true, false);
        raise exception 'Deletion must be permanent';
    exception when check_violation then null;
    end;
end;
$$;
rollback;
