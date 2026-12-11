-- Analytics, rewards and confirmed calendar acceptance after all migrations.
-- All principals, sessions, households and results disappear at ROLLBACK.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
create temporary table analytics_results (requirement text, passed boolean, known_defect boolean);
create function pg_temp.qa(ok boolean, requirement text, known_defect boolean default false)
returns void language plpgsql security definer set search_path = '' as $$
begin
    insert into pg_temp.analytics_results values (requirement, ok is true, known_defect);
end;
$$;

do $$
declare
    home uuid := gen_random_uuid();
    streak_home uuid := gen_random_uuid();
    milestone_home uuid := gen_random_uuid();
    milestone_task uuid := gen_random_uuid();
    boundary integer;
    missing_home uuid := gen_random_uuid();
    foreign_home uuid := gen_random_uuid();
    admin_id uuid := gen_random_uuid();
    device_id uuid := gen_random_uuid();
    outsider_id uuid := gen_random_uuid();
    admin_session uuid := gen_random_uuid();
    device_session uuid := gen_random_uuid();
    outsider_session uuid := gen_random_uuid();
    binding uuid := gen_random_uuid();
    a uuid := gen_random_uuid();
    b uuid := gen_random_uuid();
    c uuid := gen_random_uuid();
    s uuid := gen_random_uuid();
    missing_task uuid := gen_random_uuid();
    foreign_task uuid := gen_random_uuid();
    today date := (statement_timestamp() at time zone 'Europe/Belgrade')::date;
    admin_claims text;
    device_claims text;
    outsider_claims text;
    r jsonb;
    rewards jsonb;
    receipt jsonb;
    operation uuid := gen_random_uuid();
    token text;
    old_token text;
    revision bigint;
    missing_revision bigint;
begin
    insert into auth.users (id, aud, role, email, email_confirmed_at, is_anonymous)
    values (admin_id, 'authenticated', 'authenticated', 'analytics-task20@example.test', now(), false),
        (device_id, 'authenticated', 'authenticated', null, null, true),
        (outsider_id, 'authenticated', 'authenticated', null, null, true);
    insert into auth.sessions (id, user_id) values
        (admin_session, admin_id), (device_session, device_id), (outsider_session, outsider_id);
    insert into public.profiles (user_id, display_name) values
        (admin_id, 'Task20 admin'), (device_id, 'Task20 device'), (outsider_id, 'Task20 outsider');
    insert into public.households (id, name) values
        (home, 'Task20 analytics'), (streak_home, 'Task20 streaks'),
        (missing_home, 'Task20 missing child'), (foreign_home, 'Task20 inaccessible');
    insert into public.household_members (household_id, user_id, role) values
        (home, admin_id, 'administrator'), (streak_home, admin_id, 'administrator'),
        (missing_home, admin_id, 'administrator'), (home, device_id, 'device');
    insert into public.devices (id, household_id, user_id, name)
    values (binding, home, device_id, 'Task20 paired');
    insert into public.child_profiles (household_id, display_name) values
        (home, 'Task20 child'), (streak_home, 'Task20 streak child');
    insert into public.tasks (household_id, id) values
        (home, a), (home, b), (home, c), (streak_home, s),
        (missing_home, missing_task), (foreign_home, foreign_task);
    -- Historic rows are trusted fixture inserts, not backdated application mutations.
    insert into public.task_versions
        (household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived)
    values
        (home, a, '2024-01-01', 'Original label', 'book', 0, 127, true, false),
        (home, a, '2024-01-02', 'Renamed label', 'star', 2, 127, true, false),
        (home, a, '2024-01-03', 'Archived label', 'archive', 2, 127, true, true),
        (home, a, '2024-01-04', 'Restored label', 'sun', 1, 127, true, false),
        (home, b, '2024-01-02', 'Tuesday B', 'b', 1, 2, true, false),
        (home, c, '2024-01-02', 'Tuesday C', 'c', 3, 2, true, false),
        (streak_home, s, '2024-01-08', 'Streak task', 'flame', 0, 29, true, false),
        (streak_home, s, '2024-01-13', 'Ended streak task', 'flame', 0, 29, true, true),
        (missing_home, missing_task, '2024-01-01', 'Monday task', 'book', 0, 1, true, false),
        (missing_home, missing_task, today, 'Current task', 'star', 0, 127, true, false);
    insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
    values (home, a, '2024-01-01', true, admin_id), (home, a, '2024-01-02', true, admin_id),
        (home, b, '2024-01-02', false, admin_id),
        (home, a, '2024-01-04', true, admin_id),
        (streak_home, s, '2024-01-08', true, admin_id),
        (streak_home, s, '2024-01-11', true, admin_id);
    insert into public.day_statuses values (streak_home, '2024-01-10', 'kod_oca');
    admin_claims := jsonb_build_object('sub', admin_id, 'session_id', admin_session,
        'role', 'authenticated', 'is_anonymous', false, 'aal', 'aal2',
        'amr', '[{"method":"totp"}]'::jsonb)::text;
    device_claims := jsonb_build_object('sub', device_id, 'session_id', device_session,
        'role', 'authenticated', 'is_anonymous', true, 'aal', 'aal1')::text;
    outsider_claims := jsonb_build_object('sub', outsider_id, 'session_id', outsider_session,
        'role', 'authenticated', 'is_anonymous', true, 'aal', 'aal1')::text;

    perform set_config('request.jwt.claims', '{}', true);
    set local role authenticated;
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'unauthenticated', 'analytics: no principal');
    perform pg_temp.qa(public.read_rewards(home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'unauthenticated', 'rewards: no principal');
    perform set_config('request.jwt.claims', outsider_claims, true);
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'forbidden', 'analytics: unpaired live session denied');
    perform pg_temp.qa(public.read_rewards(home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'forbidden', 'rewards: unpaired live session denied');
    perform set_config('request.jwt.claims', device_claims, true);
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'forbidden', 'analytics: paired device denied');
    r := public.read_rewards(home, '2024-01-01', '2024-01-04');
    perform pg_temp.qa(r ->> 'childKey' = home::text and r -> 'starDates' = '["2024-01-01","2024-01-04"]',
        'rewards: paired live session reads confirmed child awards');
    perform pg_temp.qa(public.read_rewards(foreign_home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'forbidden', 'rewards: household isolation');
    perform set_config('request.jwt.claims', (admin_claims::jsonb || '{"aal":"aal1","amr":[]}')::text, true);
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'forbidden', 'analytics: insufficient assurance denied');
    perform set_config('request.jwt.claims', admin_claims, true);
    perform pg_temp.qa(public.read_analytics(foreign_home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'forbidden', 'analytics: household isolation');
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day', foreign_task)
        ->> 'error' = 'forbidden', 'analytics: foreign task denied');
    perform pg_temp.qa(public.read_analytics(home, '2024-02-30', '2024-03-01', 'day')
        ->> 'error' = 'invalid_input', 'analytics: invalid civil date');
    perform pg_temp.qa(public.read_analytics(home, '2024-01-02', '2024-01-01', 'day')
        ->> 'error' = 'invalid_input', 'analytics: reversed range');
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'hour')
        ->> 'error' = 'invalid_input', 'analytics: invalid grouping');
    perform pg_temp.qa(public.read_rewards(home, '2024-01-02', '2024-01-01')
        ->> 'error' = 'invalid_input', 'rewards: reversed range');

    r := public.read_analytics(home, '2024-01-01', '2024-01-02', 'day', null,
        '{"firstDate":"2024-01-01","lastDate":"2024-01-01"}');
    perform pg_temp.qa(r -> 'totals' = '{"done":2,"due":4,"unfinished":2,"percentage":50}',
        'analytics: unequal denominators weighted 2/4 not mean 67%');
    perform pg_temp.qa(r #> '{buckets,0}' @> '{"done":1,"due":1,"percentage":100}'
        and r #> '{buckets,1}' @> '{"done":1,"due":3,"percentage":33}',
        'analytics: per-day raw counts and display-only rounding');
    perform pg_temp.qa(r -> 'comparison' @> '{"done":1,"due":1,"firstDate":"2024-01-01","lastDate":"2024-01-01","percentagePointChange":-50}',
        'analytics: comparison denominator, dates, percentage-point difference');
    perform pg_temp.qa(jsonb_array_length(r -> 'byTask') = 3, 'analytics: stable-task groups');
    r := public.read_analytics(home, '2024-01-01', '2024-01-02', 'week');
    perform pg_temp.qa(r #> '{buckets,0}' @> '{"periodStart":"2024-01-01","firstDate":"2024-01-01","lastDate":"2024-01-02","partial":true,"done":2,"due":4}',
        'analytics: partial Monday-week actual coverage');
    r := public.read_analytics(home, '2024-01-01', '2024-01-02', 'month');
    perform pg_temp.qa(r #>> '{buckets,0,periodStart}' = '2024-01-01'
        and r #>> '{buckets,0,due}' = '4', 'analytics: month counts');
    r := public.read_analytics(home, '2024-01-01', '2024-01-02', 'year');
    perform pg_temp.qa(r #>> '{buckets,0,periodStart}' = '2024-01-01'
        and r #>> '{buckets,0,due}' = '4', 'analytics: year counts');

    -- Exercise actual public deletion; it must not erase old labels or values.
    reset role;
    select h.revision into revision from public.households h where id = home;
    set local role authenticated;
    r := public.mutate_calendar(home, gen_random_uuid(), revision, 'delete',
        jsonb_build_object('taskId', a, 'effectiveDate', today));
    perform pg_temp.qa(r ? 'revision', 'history: public dated deletion succeeds');
    r := public.read_analytics(home, '2024-01-01', '2024-01-04', 'day', a);
    perform pg_temp.qa(r #> '{history,0}' @> '{"label":"Original label","icon":"book","sortOrder":0,"eligible":true,"completed":true}',
        'history: original label icon order and completion retained after deletion');
    perform pg_temp.qa(r #> '{history,1}' @> '{"label":"Renamed label","icon":"star","sortOrder":2,"eligible":true,"completed":true}',
        'history: dated renamed label icon order');
    perform pg_temp.qa(r #> '{history,2}' @> '{"label":"Archived label","scheduled":false,"eligible":false,"completed":null}',
        'history: archive removes date denominator');
    perform pg_temp.qa(r #> '{history,3}' @> '{"label":"Restored label","icon":"sun","scheduled":true,"completed":true}',
        'history: restore preserves prior intervals');
    perform pg_temp.qa(r -> 'totals' @> '{"done":3,"due":3,"percentage":100}'
        and nullif(r #>> '{history,0,token}', '') is not null, 'history: drilldown counts and confirmed tokens');
    select row -> 'cells' into r
    from jsonb_array_elements(public.read_week(home, '2024-01-01') -> 'rows') row
    where row ->> 'id' = a::text;
    perform pg_temp.qa(r -> 0 @> '{"date":"2024-01-01","label":"Original label","icon":"book","scheduled":true}'
        and r -> 1 @> '{"date":"2024-01-02","label":"Renamed label","icon":"star","scheduled":true}'
        and r -> 3 @> '{"date":"2024-01-04","label":"Restored label","icon":"sun","scheduled":true}',
        'week: occurrences pair historical labels and icons after a later task change');
    r := public.read_analytics(home, today::text, today::text, 'day', a);
    perform pg_temp.qa(r #>> '{history,0,scheduled}' = 'false'
        and r #> '{totals,percentage}' = 'null', 'history: deletion excludes effective day without zero percent');

    r := public.read_analytics(home, '2024-01-03', '2024-01-03', 'day', null,
        '{"firstDate":"2024-01-01","lastDate":"2024-01-01"}');
    perform pg_temp.qa(r -> 'totals' = '{"done":0,"due":0,"unfinished":0,"percentage":null}'
        and r #>> '{days,0,status}' = 'zero_due', 'analytics: zero obligation is null progress and distinct heatmap state');
    perform pg_temp.qa(r #> '{comparison,percentagePointChange}' = 'null',
        'analytics: no percentage-point change with zero denominator');
    r := public.read_analytics(home, (today + 1)::text, (today + 1)::text, 'day');
    perform pg_temp.qa(r -> 'totals' @> '{"done":0,"due":0,"percentage":null}'
        and r #>> '{days,0,status}' = 'future'
        and r #> '{buckets,0,elapsedThrough}' = 'null', 'analytics: future excluded and distinguished');
    reset role;
    perform pg_temp.qa(exists (select from dado_private.report_cells(home, today + 1, today + 7, today, b)
        where scheduled and not eligible and completed is null), 'analytics: future scheduled plans remain visible but not eligible');

    select h.revision into revision from public.households h where id = home;
    select x.token into old_token from dado_private.weekly_cell(home, b, '2024-01-02', false) x;
    set local role authenticated;
    r := public.mutate_calendar(home, gen_random_uuid(), revision, 'setDayStatus',
        '{"firstDate":"2024-01-02","lastDate":"2024-01-03","status":"kod_oca"}');
    perform pg_temp.qa(r ? 'revision', 'mask: public historical mask accepted');
    r := public.read_analytics(home, '2024-01-01', '2024-01-03', 'day', null,
        '{"firstDate":"2024-01-02","lastDate":"2024-01-02"}');
    perform pg_temp.qa(r -> 'totals' = '{"done":4,"due":4,"unfinished":0,"percentage":100}'
        and r #> '{days,1}' @> '{"status":"masked","done":3,"due":3}'
        and r #> '{days,2}' @> '{"status":"masked","done":0,"due":0,"percentage":null}',
        'mask: scheduled tasks credited and zero-due mask neutral in the heatmap');
    perform pg_temp.qa(r #> '{buckets,1}' @> '{"done":3,"due":3,"percentage":100}'
        and r -> 'comparison' @> '{"done":3,"due":3,"percentagePointChange":0}'
        and r -> 'byTask' @> jsonb_build_array(jsonb_build_object('taskId', b, 'done', 1, 'due', 1),
            jsonb_build_object('taskId', c, 'done', 1, 'due', 1)),
        'mask: buckets, comparison and per-task totals use derived credit');
    r := public.read_analytics(home, '2024-01-02', '2024-01-02', 'day', b);
    perform pg_temp.qa(r #> '{history,0}' @> '{"scheduled":true,"masked":true,"eligible":true,"completed":true}',
        'mask: drilldown shows credit over a saved false');
    r := public.read_week(home, '2024-01-01');
    perform pg_temp.qa(r -> 'counts' = '{"done":5,"due":8}'
        and r #> '{columns,1}' @> '{"masked":true,"counts":{"done":3,"due":3}}'
        and r #> '{columns,2}' @> '{"masked":true,"counts":{"done":0,"due":0}}',
        'mask: week snapshot credits the scheduled day only');
    rewards := public.read_rewards(home, '2024-01-01', '2024-01-02');
    perform pg_temp.qa(rewards -> 'starDates' = '["2024-01-01","2024-01-02"]', 'mask: one derived star added');
    perform pg_temp.qa(public.set_completion(home, b, '2024-01-02', true, old_token, gen_random_uuid())
        ->> 'status' = 'ineligible', 'mask: even admin historical correction forbidden');
    reset role;
    perform pg_temp.qa((select count(*) = 2 and count(*) filter (where completed) = 1 from public.task_completions
        where household_id = home and local_date = '2024-01-02'),
        'mask: saved true, saved false and absent completions preserved');
    select h.revision into revision from public.households h where id = home;
    set local role authenticated;
    r := public.mutate_calendar(home, gen_random_uuid(), revision, 'setDayStatus',
        '{"firstDate":"2024-01-02","lastDate":"2024-01-03","status":null}');
    perform pg_temp.qa(r ? 'revision', 'mask: clearing accepted');
    rewards := public.read_rewards(home, '2024-01-01', '2024-01-02');
    perform pg_temp.qa(rewards -> 'starDates' = '["2024-01-01"]', 'mask: clearing removes the derived star');
    r := public.read_analytics(home, '2024-01-01', '2024-01-02', 'day');
    perform pg_temp.qa(r -> 'totals' = '{"done":2,"due":4,"unfinished":2,"percentage":50}',
        'mask: clearing restores 2/4 without a completion write');
    perform pg_temp.qa(public.set_completion(home, b, '2024-01-02', true, old_token, gen_random_uuid())
        ->> 'status' = 'conflict', 'mask: clearing cannot revive stale token');
    reset role;
    select x.token into token from dado_private.weekly_cell(home, a, '2024-01-01', false) x;
    set local role authenticated;
    r := public.set_completion(home, a, '2024-01-01', false, token, gen_random_uuid());
    perform pg_temp.qa(r ->> 'status' = 'committed', 'correction: admin can uncheck retained historical occurrence');
    token := r ->> 'token';
    rewards := public.read_rewards(home, '2024-01-01', '2024-01-01');
    perform pg_temp.qa(rewards -> 'starDates' = '[]', 'correction: star withdrawn');
    r := public.set_completion(home, a, '2024-01-01', true, token, gen_random_uuid());
    perform pg_temp.qa(r ->> 'status' = 'committed', 'correction: admin restore committed');
    rewards := public.read_rewards(home, '2024-01-01', '2024-01-01');
    perform pg_temp.qa(rewards -> 'starDates' = '["2024-01-01"]', 'correction: star restored');
    reset role;

    -- Explicit helper today: no wall-clock mocking, session mutation or stack reset.
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-12');
    perform pg_temp.qa(rewards ->> 'currentStreak' = '3' and rewards ->> 'longestStreak' = '3',
        'streak: masked Wednesday extends, zero-due Tuesday skipped, incomplete today provisional');
    perform pg_temp.qa(rewards -> 'starDates' = '["2024-01-08","2024-01-10","2024-01-11"]'
        and rewards -> 'awardedWeeks' = '[]', 'streak: neutral days earn no stars; open week not awarded');
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-13');
    perform pg_temp.qa(rewards ->> 'currentStreak' = '0' and rewards ->> 'longestStreak' = '3',
        'streak: yesterday incomplete resets next day');
    insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
    values (streak_home, s, '2024-01-12', true, admin_id);
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-12');
    perform pg_temp.qa(rewards ->> 'currentStreak' = '4' and rewards ->> 'successfulDays' = '4'
        and rewards -> 'milestones' @> '["first_day","three_days"]', 'streak: completed today extends and earns total milestones');
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-14');
    perform pg_temp.qa(rewards -> 'awardedWeeks' = '[]', 'achievement: Sunday still provisional');
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-21', '2024-01-22');
    perform pg_temp.qa(rewards -> 'awardedWeeks' = '["2024-01-08"]',
        'achievement: masked occurrence qualifies a closed full week; zero-due week not awarded');
    set local role authenticated;
    r := public.read_week(streak_home, '2024-01-08');
    perform pg_temp.qa(r -> 'counts' = '{"done":4,"due":4}'
        and r #> '{rewards,weeklyAchievement}' = 'true', 'achievement: closed week snapshot includes masked credit');
    reset role;
    rewards := dado_private.reward_summary(streak_home, '2024-01-20', '2024-01-21', '2024-01-22');
    perform pg_temp.qa(rewards -> 'starDates' = '[]' and rewards -> 'awardedWeeks' = '[]'
        and rewards ->> 'successfulDays' = '4' and rewards ->> 'currentStreak' = '4',
        'rewards: requested range filters dates not all-history scalar totals');
    update public.task_completions set completed = false
    where household_id = streak_home and task_id = s and local_date = '2024-01-11';
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-15');
    perform pg_temp.qa(rewards -> 'awardedWeeks' = '[]' and rewards ->> 'currentStreak' = '1'
        and rewards -> 'milestones' @> '["three_days"]', 'correction: week withdrawn and downstream streak recomputed');
    update public.task_completions set completed = true
    where household_id = streak_home and task_id = s and local_date = '2024-01-11';
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-15');
    perform pg_temp.qa(rewards -> 'awardedWeeks' = '["2024-01-08"]' and rewards ->> 'currentStreak' = '4',
        'correction: week and downstream streak restored');
    delete from public.day_statuses where household_id = streak_home and local_date = '2024-01-10';
    rewards := dado_private.reward_summary(streak_home, '2024-01-08', '2024-01-14', '2024-01-15');
    perform pg_temp.qa(rewards -> 'awardedWeeks' = '[]' and rewards ->> 'currentStreak' = '2'
        and not (rewards -> 'starDates' ? '2024-01-10'),
        'mask: clearing withdraws the derived achievement and recomputes the streak');

    -- Controlled civil dates exercise every threshold just below, at and above it.
    -- These fixtures are not evidence of a real midnight or a 100-day device soak.
    insert into public.households (id, name) values (milestone_home, 'QA milestone boundaries');
    insert into public.household_members (household_id, user_id, role)
    values (milestone_home, admin_id, 'administrator');
    insert into public.child_profiles (household_id, display_name) values (milestone_home, 'QA child');
    insert into public.tasks (household_id, id) values (milestone_home, milestone_task);
    insert into public.task_versions
        (household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived)
    values (milestone_home, milestone_task, '2024-01-01', 'Daily threshold task', 'star', 0, 127, true, false);
    insert into public.task_completions (household_id, task_id, local_date, completed, updated_by)
    select milestone_home, milestone_task, date '2024-01-01' + n, true, admin_id
    from generate_series(0, 100) n;
    foreach boundary in array array[0,1,2,3,4,6,7,8,13,14,15,29,30,31,99,100,101] loop
        rewards := dado_private.reward_summary(milestone_home, '2024-01-01', '2024-04-10',
            date '2024-01-01' + boundary - 1);
        perform pg_temp.qa((rewards ->> 'successfulDays')::integer = boundary
            and (rewards ->> 'currentStreak')::integer = boundary
            and (rewards ->> 'longestStreak')::integer = boundary,
            format('threshold %s: confirmed successes and streak counts', boundary));
        perform pg_temp.qa(rewards -> 'milestones' = to_jsonb(array_remove(array[
            case when boundary >= 1 then 'first_day' end,
            case when boundary >= 3 then 'three_days' end,
            case when boundary >= 7 then 'streak_7' end,
            case when boundary >= 14 then 'streak_14' end,
            case when boundary >= 30 then 'streak_30' end,
            case when boundary >= 100 then 'tasks_100' end
        ], null)), format('threshold %s: exact milestone set without early awards', boundary));
    end loop;
    update public.task_completions set completed = false
    where household_id = milestone_home and local_date = '2024-01-01';
    rewards := dado_private.reward_summary(milestone_home, '2024-01-01', '2024-04-09', '2024-04-09');
    perform pg_temp.qa(not (rewards -> 'milestones' ? 'tasks_100')
        and rewards ->> 'successfulDays' = '99',
        'threshold correction: 100th-task milestone withdrawn at 99');
    update public.task_completions set completed = true
    where household_id = milestone_home and local_date = '2024-01-01';
    rewards := dado_private.reward_summary(milestone_home, '2024-01-01', '2024-04-09', '2024-04-09');
    perform pg_temp.qa(rewards -> 'milestones' ? 'tasks_100'
        and rewards ->> 'successfulDays' = '100',
        'threshold correction: 100th-task milestone restored');

    insert into public.child_profiles (household_id, display_name) values (missing_home, 'Previously configured');
    select x.token into old_token from dado_private.weekly_cell(missing_home, missing_task, '2024-01-01', false) x;
    set local role authenticated;
    receipt := public.set_completion_with_reward(missing_home, missing_task, '2024-01-01', true, old_token, operation);
    perform pg_temp.qa(receipt ->> 'status' = 'committed' and not (receipt ? 'completedDay'),
        'configured child: historical completion commits without a live celebration');
    r := public.read_week(missing_home, '2024-01-01');
    perform pg_temp.qa(r -> 'rewards' @> '{"available":true,"starDates":["2024-01-01"],"weeklyAchievement":true}',
        'configured child: closed week and successful day confirmed; zero-due days earn no stars');
    reset role;
    delete from public.child_profiles where household_id = missing_home;
    select h.revision into missing_revision from public.households h where h.id = missing_home;
    select x.token into token from dado_private.weekly_cell(missing_home, missing_task, today, false) x;
    set local role authenticated;
    perform pg_temp.qa(public.read_analytics(missing_home, today::text, today::text, 'day')
        ->> 'error' = 'configuration_unavailable', 'missing child: analytics explicitly unavailable');
    perform pg_temp.qa(public.read_rewards(missing_home, today::text, today::text)
        ->> 'error' = 'configuration_unavailable', 'missing child: rewards explicitly unavailable');
    r := public.read_week(missing_home, '2024-01-01');
    perform pg_temp.qa(r -> 'counts' = '{"done":1,"due":1}'
        and r -> 'rewards' @> '{"available":false,"starDates":[],"weeklyAchievement":false}'
        and r #> '{rows,0,cells,0}' @> '{"canEdit":false,"completed":true}',
        'missing child: confirmed history remains readable without awards or editing');
    perform pg_temp.qa(public.set_completion(missing_home, missing_task, today::text, true, token, gen_random_uuid())
        = '{"error":"configuration_unavailable"}', 'missing child: completion rejects new write');
    perform pg_temp.qa(public.set_completion_with_reward(missing_home, missing_task, today::text, true, token, gen_random_uuid())
        = '{"error":"configuration_unavailable"}', 'missing child: reward wrapper rejects new write without celebration');
    perform pg_temp.qa(public.set_completion(missing_home, missing_task, '2024-01-01', true, old_token, operation) = receipt
        and public.set_completion_with_reward(missing_home, missing_task, '2024-01-01', true, old_token, operation) = receipt,
        'missing child: both entry points return the exact authorized receipt');
    perform pg_temp.qa(public.set_completion_with_reward(missing_home, missing_task, '2024-01-01', false, old_token, operation)
        = '{"status":"conflict"}', 'missing child: mismatched retry cannot reuse the receipt');
    reset role;
    perform pg_temp.qa((select h.revision = missing_revision from public.households h where h.id = missing_home)
        and not exists (select from public.task_completions where household_id = missing_home and local_date = today),
        'missing child: rejected writes do not change progress or advance the revision');

    update auth.sessions set not_after = statement_timestamp() - interval '1 second' where id = admin_session;
    set local role authenticated;
    perform pg_temp.qa(public.read_analytics(home, '2024-01-01', '2024-01-02', 'day')
        ->> 'error' = 'forbidden', 'analytics: expired auth.sessions row denied');
    perform pg_temp.qa(public.read_rewards(home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'forbidden', 'rewards: expired admin session denied');
    reset role;
    delete from auth.sessions where id = device_session;
    perform set_config('request.jwt.claims', device_claims, true);
    set local role authenticated;
    perform pg_temp.qa(public.read_rewards(home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'forbidden', 'rewards: ended device session denied');
    reset role;
    insert into auth.sessions (id, user_id) values (device_session, device_id);
    update public.devices set revoked_at = clock_timestamp() where id = binding;
    set local role authenticated;
    perform pg_temp.qa(public.read_rewards(home, '2024-01-01', '2024-01-02')
        ->> 'error' = 'forbidden', 'rewards: revoked live device denied');
    reset role;
end;
$$;

select requirement, passed, known_defect from analytics_results where not passed order by requirement;
select count(*) as assertions, count(*) filter (where passed) as passed,
    count(*) filter (where not passed and not known_defect) as unexpected_failures,
    count(*) filter (where not passed and known_defect) as known_defects
from analytics_results;
select not exists (select from analytics_results where not passed) as acceptance_ok \gset
rollback;
\if :acceptance_ok
\echo 'Analytics/rewards acceptance passed'
\else
do $$ begin raise exception 'Analytics/rewards acceptance failed; see requirement results above (fixtures rolled back)'; end $$;
\endif
