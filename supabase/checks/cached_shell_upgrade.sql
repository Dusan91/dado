-- Database-only migration-22 regression; NOT cached-browser acceptance.
-- Run on a verified disposable target. All DDL and fixture writes roll back.
-- The runner must expand the migration include before sending this over stdin.
\set ON_ERROR_STOP on
begin;
set local lock_timeout = '3s';
set local statement_timeout = '30s';
set local plpgsql.check_asserts = on;
create temporary table shell_upgrade_fixture(home uuid, actor uuid, device uuid, session uuid);
do $$
declare
    h uuid := gen_random_uuid(); u uuid := gen_random_uuid();
    d uuid := gen_random_uuid(); s uuid := gen_random_uuid();
begin
    assert to_regprocedure('public.set_push_enabled(uuid,boolean,text)') is null;
    assert to_regprocedure('public.set_push_preference(uuid,boolean,text)') is not null;
    insert into auth.users(id,is_anonymous) values(u,true);
    insert into auth.sessions(id,user_id) values(s,u);
    insert into public.profiles(user_id,display_name) values(u,'Cached shell regression');
    insert into public.households(id,name) values(h,'Cached shell rollback QA');
    insert into public.household_members(household_id,user_id,role) values(h,u,'device');
    insert into public.devices(id,household_id,user_id,name) values(d,h,u,'Rollback device');
    insert into public.notification_preferences(household_id,device_id,enabled,permission)
        values(h,d,false,'granted');
    insert into public.notification_subscriptions(household_id,device_id,endpoint,p256dh,auth_secret)
        values(h,d,'https://example.invalid/cached-shell/' || d,'B' || repeat('A',86),repeat('A',22));
    insert into shell_upgrade_fixture values(h,u,d,s);
end;
$$;

-- Reconstruct only the pre-22 endpoint names, not a historical backend/build.
alter function public.set_push_preference(uuid,boolean,text) rename to set_push_enabled;
drop function public.report_push_permission(uuid,text);

-- Full JSON values, including timestamps, for every row in every public table.
create function pg_temp.shell_data() returns jsonb language plpgsql as $$
declare result jsonb := '{}'::jsonb; t record; rows jsonb;
begin
    for t in select tablename from pg_tables where schemaname='public' order by tablename loop
        execute format('select coalesce(jsonb_agg(v order by v::text), ''[]''::jsonb) from (select to_jsonb(r) v from public.%I r) q', t.tablename)
            into rows;
        result := result || jsonb_build_object(t.tablename, rows);
    end loop;
    return result;
end;
$$;
create temporary table shell_before as select pg_temp.shell_data() as snapshot;

\ir ../migrations/20261210000022_separate_push_permission_reporting.sql

do $$
begin
    assert (select snapshot = pg_temp.shell_data() from shell_before),
        'Migration 22 changed public-table data';
end;
$$;
\echo DATA: exact public-table row snapshots preserved across migration-22 replay

do $$
declare f shell_upgrade_fixture%rowtype; state jsonb; failed boolean := false;
begin
    select * into f from shell_upgrade_fixture;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor,
        'session_id',f.session,'role','authenticated','is_anonymous',true,'aal','aal1')::text,true);
    set local role authenticated;
    begin
        execute 'select public.set_push_enabled($1,$2,$3)' using f.home,true,'granted';
    exception when undefined_function then
        failed := true;
    end;
    reset role;
    assert failed, 'Retired operation unexpectedly succeeded';
    assert (select snapshot = pg_temp.shell_data() from shell_before),
        'Retired operation changed public-table data';
    set local role authenticated;
    state := public.read_push_state(f.home);
    assert state @> '{"enabled":false,"permission":"granted","subscribed":true}';
    state := public.set_push_preference(f.home,true,'granted');
    assert state @> '{"enabled":true,"permission":"granted","subscribed":true}';
    state := public.set_push_preference(f.home,false,'granted');
    assert state @> '{"enabled":false,"permission":"granted","subscribed":true}';
    state := public.report_push_permission(f.home,'default');
    assert state @> '{"enabled":false,"permission":"default","subscribed":false}',
        'Permission reporting lost opt-out';
    state := public.read_push_state(f.home);
    assert state @> '{"enabled":false,"permission":"default","subscribed":false}';
    reset role;
end;
$$;
\echo RPC: retired operation rejected with SQLSTATE 42883 and no row changes
\echo RPC: authenticated current read/enable/disable/permission-only/read passed
rollback;
\echo CLEANUP: fixture writes and endpoint reconstruction rolled back
