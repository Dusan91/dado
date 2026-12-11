-- Companion phases for a genuine two-connection incomplete -> complete race.
-- Supply exactly one of setup/writer1/writer2/verify_cleanup=true; others=false.
-- Dedicated, committed UUIDs below are never household A/B. Cleanup deletes only
-- these exact IDs. Test endpoints use example.invalid; no transport invocation.
\set ON_ERROR_STOP on
set lock_timeout = '8s';
set statement_timeout = '15s';
\if :setup
begin;
do $$ begin
    assert not exists(select from public.households where id='70200000-0000-4000-8000-000000000001'), 'Dedicated QA fixture already exists; inspect before reuse';
    assert not exists(select from auth.users where id='70200000-0000-4000-8000-000000000002'), 'Dedicated QA actor already exists';
    assert not exists(select from vault.secrets where name in ('notification_worker_base_url','notification_worker_secret')), 'Refuse committed event fixtures when transport is configured';
end $$;
insert into auth.users(id,is_anonymous) values('70200000-0000-4000-8000-000000000002',true);
insert into public.profiles(user_id,display_name) values('70200000-0000-4000-8000-000000000002','task-20 concurrency QA');
insert into public.households(id,name) values('70200000-0000-4000-8000-000000000001','task-20 notification concurrency ONLY');
insert into public.household_members(household_id,user_id,role) values('70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000002','device');
insert into public.devices(id,household_id,user_id,name) values('70200000-0000-4000-8000-000000000003','70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000002','QA concurrency');
insert into public.child_profiles(household_id,display_name) values('70200000-0000-4000-8000-000000000001','QA child');
insert into public.tasks(id,household_id) values
('70200000-0000-4000-8000-000000000004','70200000-0000-4000-8000-000000000001'),
('70200000-0000-4000-8000-000000000005','70200000-0000-4000-8000-000000000001');
insert into public.task_versions(household_id,task_id,effective_from,label,icon,sort_order,weekday_mask,is_active,is_archived)
select household_id,id,(clock_timestamp() at time zone 'Europe/Belgrade')::date-1,'QA task','book',0,127,true,false
from public.tasks where id in ('70200000-0000-4000-8000-000000000004','70200000-0000-4000-8000-000000000005');
insert into public.notification_preferences(household_id,device_id,enabled,permission)
values('70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000003',true,'granted');
insert into public.notification_subscriptions(household_id,device_id,endpoint,p256dh,auth_secret)
values('70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000003',
'https://example.invalid/task-20-concurrency','B'||repeat('A',86),repeat('A',22));
insert into public.notification_templates(id,household_id,name,title,body)
values('70200000-0000-4000-8000-000000000006','70200000-0000-4000-8000-000000000001','QA','DADO','Bravo! 🎉');
insert into public.notification_schedules(id,household_id,name,template_id,enabled,trigger_type,local_time,time_zone,
recurrence,weekday_mask,send_condition,target,skip_kod_oca,skip_no_scheduled_tasks,skip_all_tasks_completed)
values('70200000-0000-4000-8000-000000000007','70200000-0000-4000-8000-000000000001','QA',
'70200000-0000-4000-8000-000000000006',true,'completion',null,null,null,null,'all_tasks_completed',
'authorized_devices_with_active_push',true,true,false);
commit;
\endif
\if :writer1
begin;
-- Connection one holds the actual guard's household lock while connection two
-- attempts the other final completion. Driver verifies a real lock wait.
insert into public.task_completions(household_id,task_id,local_date,completed,updated_by)
values('70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000004',
(clock_timestamp() at time zone 'Europe/Belgrade')::date,true,'70200000-0000-4000-8000-000000000002');
\echo QA_LOCK_READY
select pg_sleep(3);
commit;
\endif
\if :writer2
begin;
insert into public.task_completions(household_id,task_id,local_date,completed,updated_by)
values('70200000-0000-4000-8000-000000000001','70200000-0000-4000-8000-000000000005',
(clock_timestamp() at time zone 'Europe/Belgrade')::date,true,'70200000-0000-4000-8000-000000000002');
commit;
\endif
\if :verify_cleanup
begin;
create temporary table concurrent_checks(name text,passed boolean);
insert into concurrent_checks values
('two concurrent completion commits', (select count(*)=2 and bool_and(completed) from public.task_completions where household_id='70200000-0000-4000-8000-000000000001')),
('exactly one celebration day', (select count(*)=1 from dado_private.notification_completion_days where child_key='70200000-0000-4000-8000-000000000001')),
('exactly one recipient reservation', (select count(*)=1 from public.notification_outbox where household_id='70200000-0000-4000-8000-000000000001' and kind='celebration')),
('exactly one scheduled celebration history', (select count(*)=1 and bool_and(status='scheduled') from public.notification_logs where household_id='70200000-0000-4000-8000-000000000001' and kind='celebration'));
-- Both writers redo in later transactions too; durable event identity survives.
update public.task_completions set completed=false where household_id='70200000-0000-4000-8000-000000000001';
update public.task_completions set completed=true where household_id='70200000-0000-4000-8000-000000000001';
insert into concurrent_checks values
('committed undo redo retains one recipient', (select count(*)=1 from public.notification_outbox where household_id='70200000-0000-4000-8000-000000000001' and kind='celebration'));
select * from concurrent_checks;
select count(*) as assertions, count(*) filter(where passed) as passed, count(*) filter(where passed is not true) as failed from concurrent_checks;
-- Completion deletion is intentionally forbidden in normal use. Disable guard
-- behavior only in this cleanup transaction, in this connection; no DDL and no
-- application/global trigger changes. All deletes bind the exact created IDs.
set local session_replication_role = replica;
delete from public.notification_logs where household_id='70200000-0000-4000-8000-000000000001';
delete from public.notification_outbox where household_id='70200000-0000-4000-8000-000000000001';
delete from dado_private.notification_completion_days where child_key='70200000-0000-4000-8000-000000000001';
delete from public.task_completions where household_id='70200000-0000-4000-8000-000000000001';
delete from public.task_versions where household_id='70200000-0000-4000-8000-000000000001';
delete from public.tasks where household_id='70200000-0000-4000-8000-000000000001';
delete from public.notification_schedules where household_id='70200000-0000-4000-8000-000000000001';
delete from public.notification_templates where household_id='70200000-0000-4000-8000-000000000001';
delete from public.notification_subscriptions where household_id='70200000-0000-4000-8000-000000000001';
delete from public.notification_preferences where household_id='70200000-0000-4000-8000-000000000001';
delete from public.child_profiles where household_id='70200000-0000-4000-8000-000000000001';
delete from public.devices where id='70200000-0000-4000-8000-000000000003';
delete from public.household_members where household_id='70200000-0000-4000-8000-000000000001';
delete from public.households where id='70200000-0000-4000-8000-000000000001';
delete from public.profiles where user_id='70200000-0000-4000-8000-000000000002';
delete from auth.users where id='70200000-0000-4000-8000-000000000002';
commit;
do $$ begin
    assert not exists(select from concurrent_checks where passed is not true), 'Concurrent acceptance failure (exact fixtures already cleaned)';
    assert not exists(select from public.households where id='70200000-0000-4000-8000-000000000001'), 'QA household not cleaned';
    assert not exists(select from auth.users where id='70200000-0000-4000-8000-000000000002'), 'QA actor not cleaned';
end $$;
\endif
