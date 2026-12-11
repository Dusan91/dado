-- Simulated claims, not signed-token verification. All test data rolls back.
-- Run on a disposable migrated database with psql -X -v ON_ERROR_STOP=1.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
create temporary table device_session_results (requirement text, passed boolean, observed text);
create function pg_temp.device_session_check(ok boolean, requirement text, observed text)
returns void language plpgsql security definer set search_path = '' as $$
begin
    insert into pg_temp.device_session_results values (requirement, ok is true, observed);
end;
$$;
do $$
declare
    home uuid := gen_random_uuid();
    other_home uuid := gen_random_uuid();
    principal uuid := gen_random_uuid();
    outsider uuid := gen_random_uuid();
    session uuid := gen_random_uuid();
    other_session uuid := gen_random_uuid();
    outsider_session uuid := gen_random_uuid();
    task uuid := gen_random_uuid();
    today date := (statement_timestamp() at time zone 'Europe/Belgrade')::date;
    claims text;
    snapshot jsonb;
    result jsonb;
    receipt jsonb;
    token text;
    current_token text;
    operation uuid := gen_random_uuid();
    rejected_operation uuid;
    subscription jsonb := jsonb_build_object('endpoint', 'https://example.invalid/session/' || principal,
        'keys', jsonb_build_object('p256dh', 'B' || repeat('A', 86), 'auth', repeat('A', 22)));
    visible integer;
    state text;
begin
    insert into auth.users (id, aud, role, is_anonymous)
    values (principal, 'authenticated', 'authenticated', true),
        (outsider, 'authenticated', 'authenticated', true);
    insert into auth.sessions (id, user_id)
    values (session, principal), (other_session, principal), (outsider_session, outsider);
    insert into public.profiles (user_id, display_name) values (principal, 'QA session device');
    insert into public.households (id, name) values (home, 'QA device sessions'), (other_home, 'QA other home');
    insert into public.household_members (household_id, user_id, role) values (home, principal, 'device');
    insert into public.devices (household_id, user_id, name) values (home, principal, 'QA session device');
    insert into public.child_profiles (household_id, display_name) values (home, 'QA child');
    insert into public.tasks (household_id, id) values (home, task);
    insert into public.task_versions
        (household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived)
    values (home, task, today, 'QA session task', 'book', 0, 127, true, false);
    select c.token into token from dado_private.weekly_cell(home, task, today, false) c;
    claims := jsonb_build_object('sub', principal, 'session_id', session, 'role', 'authenticated',
        'is_anonymous', true, 'aal', 'aal1')::text;
    perform set_config('request.jwt.claims', claims, true);
    set local role authenticated;
    perform pg_temp.device_session_check(public.get_access() ->> 'status' = 'paired',
        'live device session paired', 'positive control');
    snapshot := public.read_week(home, today::text);
    perform pg_temp.device_session_check(snapshot ? 'rows', 'live device session reads week', 'positive control');
    perform pg_temp.device_session_check(public.read_rewards(home, today::text, today::text) ? 'childKey',
        'live device session reads rewards', 'positive control');
    select count(*) into visible from public.households where id = home;
    perform pg_temp.device_session_check(visible = 1, 'live device session reads household', visible::text);
    perform pg_temp.device_session_check(exists (select from public.household_revisions where household_id = home),
        'live device session sees revisions', 'positive control');
    perform pg_temp.device_session_check(not exists (select from public.households where id = other_home)
        and not exists (select from public.household_revisions where household_id = other_home)
        and public.read_week(other_home, today::text) ->> 'error' = 'forbidden'
        and public.read_rewards(other_home, today::text, today::text) ->> 'error' = 'forbidden'
        and public.set_completion(other_home, task, today::text, true, token, operation) ->> 'error' = 'forbidden'
        and public.set_completion_with_reward(other_home, task, today::text, true, token, operation)
            ->> 'error' = 'forbidden'
         and public.read_push_state(other_home) ->> 'error' = 'forbidden'
         and public.report_push_permission(other_home, 'denied') ->> 'error' = 'forbidden'
         and public.register_push(other_home, subscription) ->> 'error' = 'forbidden',
        'live device remains isolated from other household', 'cross-household requests');
    result := public.register_push(home, subscription);
    perform pg_temp.device_session_check(result ->> 'subscribed' = 'true',
        'live device can enroll push', result::text);
    receipt := public.set_completion_with_reward(home, task, today::text, true, token, operation);
    perform pg_temp.device_session_check(receipt ->> 'status' = 'committed' and receipt ->> 'completedDay' = 'true',
        'live device commits completion with reward', receipt::text);
    current_token := receipt ->> 'token';
    receipt := receipt - 'completedDay';
    reset role;

    foreach state in array array['ended', 'expired', 'missing claim', 'malformed claim', 'another user'] loop
        if state = 'ended' then
            delete from auth.sessions where id = session;
        elsif state = 'expired' then
            insert into auth.sessions (id, user_id, not_after)
            values (session, principal, statement_timestamp() - interval '1 second');
        elsif state = 'missing claim' then
            claims := (claims::jsonb - 'session_id')::text;
        elsif state = 'malformed claim' then
            claims := (claims::jsonb || '{"session_id":"invalid"}')::text;
        else
            claims := (claims::jsonb || jsonb_build_object('session_id', outsider_session))::text;
        end if;
        rejected_operation := gen_random_uuid();
        perform set_config('request.jwt.claims', claims, true);
        set local role authenticated;
        result := public.get_access();
        perform pg_temp.device_session_check(result ->> 'error' in ('forbidden', 'session_ended'),
            state || ' session discovery denied', result::text);
        result := public.read_week(home, today::text);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session week denied', coalesce(result ->> 'error', 'private week returned'));
        result := public.read_rewards(home, today::text, today::text);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session rewards denied', coalesce(result ->> 'error', 'private rewards returned'));
        select count(*) into visible from public.households where id = home;
        perform pg_temp.device_session_check(visible = 0,
            state || ' session direct RLS household denied', visible::text);
        perform pg_temp.device_session_check(not exists (select from public.household_revisions where household_id = home)
            and not exists (select from public.devices where household_id = home)
            and not exists (select from public.profiles where user_id = principal),
            state || ' session direct revision, device and profile RLS denied', 'RLS reads');
        result := public.set_completion_with_reward(home, task, today::text, false, current_token, rejected_operation);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session reward wrapper denied', result::text);
        result := public.set_completion(home, task, today::text, false, current_token, rejected_operation);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session legacy completion denied', result::text);
        result := public.set_completion(home, task, today::text, true, token, operation);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session legacy receipt lookup denied', result::text);
        result := public.set_completion_with_reward(home, task, today::text, true, token, operation);
        perform pg_temp.device_session_check(result ->> 'error' = 'forbidden',
            state || ' session reward receipt lookup denied', result::text);
        perform pg_temp.device_session_check(public.read_push_state(home) ->> 'error' = 'forbidden'
            and public.register_push(home, subscription) ->> 'error' = 'forbidden'
             and public.report_push_permission(home, 'denied') ->> 'error' = 'forbidden'
             and public.set_push_preference(home, false, 'denied') ->> 'error' = 'forbidden',
             state || ' session self-service push denied', 'state, registration, permission and preference');
        reset role;
    end loop;

    perform set_config('request.jwt.claims',
        (claims::jsonb || jsonb_build_object('session_id', other_session))::text, true);
    set local role authenticated;
    perform pg_temp.device_session_check(public.get_access() ->> 'status' = 'paired'
        and public.read_week(home, today::text) ? 'rows'
        and public.read_rewards(home, today::text, today::text) ? 'childKey'
        and exists (select from public.household_revisions where household_id = home),
        'independent live session retains reads and revisions', 'same authorized binding');
     result := public.set_push_preference(home, false, 'granted');
     perform pg_temp.device_session_check(result @> '{"enabled":false,"subscribed":true}',
         'independent live session can deliberately disable push', result::text);
     result := public.register_push(home, subscription || jsonb_build_object('endpoint', (subscription->>'endpoint') || '/renewed'));
     perform pg_temp.device_session_check(result @> '{"enabled":false,"permission":"granted","subscribed":true}',
         'self-only subscription renewal preserves an explicit opt-out', result::text);
     result := public.set_push_preference(home, true, 'granted');
     perform pg_temp.device_session_check(result @> '{"enabled":true,"subscribed":true}',
         'independent live session can deliberately enable push', result::text);
    result := public.set_completion(home, task, today::text, false, current_token, gen_random_uuid());
    perform pg_temp.device_session_check(result ->> 'status' = 'committed',
        'independent live session can write via legacy RPC', result::text);
    perform pg_temp.device_session_check(public.set_completion(home, task, today::text, true, token, operation) = receipt
        and public.set_completion_with_reward(home, task, today::text, true, token, operation) = receipt,
        'independent live session can retrieve exact receipt after correction', 'both RPCs');
    reset role;

    delete from auth.sessions where user_id = principal;
     perform pg_temp.device_session_check(exists (select from dado_private.notification_devices(home)),
         'eligible background push binding survives termination of all login sessions', 'worker recipient selection');

     insert into auth.sessions (id, user_id) values (other_session, principal);
     update public.devices set revoked_at = clock_timestamp() where (household_id, user_id) = (home, principal);
     perform pg_temp.device_session_check(not exists (select from public.notification_subscriptions where household_id = home),
         'revocation deletes the device subscription', 'no subscription remains');
     set local role authenticated;
     perform pg_temp.device_session_check(public.register_push(home, subscription) ->> 'error' = 'forbidden'
         and public.report_push_permission(home, 'default') ->> 'error' = 'forbidden',
         'revoked device cannot re-register or report permission', 'live session, revoked binding');
     reset role;
end;
$$;
select * from device_session_results;
select count(*) as assertions, count(*) filter (where passed) as passed,
    count(*) filter (where not passed) as failed from device_session_results;
select exists (select from device_session_results where not passed) as failures \gset
rollback;
\if :failures
do $$ begin raise exception 'Device-session acceptance failed; fixtures already rolled back'; end $$;
\endif
