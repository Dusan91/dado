"""Rollback-only timed-preset deletion with the checked-in bootstrap body."""
from pathlib import Path
import subprocess

root = Path(__file__).resolve().parents[2]
bootstrap = (root / "supabase/bootstrap.sql").read_text()
assert bootstrap.count("begin isolation level read committed;") == 1
assert bootstrap.count("\ncommit;") == 1
# Preserve the bootstrap statements, but let this test own the transaction.
body = bootstrap.replace("begin isolation level read committed;", "").replace("\ncommit;", "")
setup = r"""
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts=on;
-- Only the singleton routing row is hidden inside this rollback-only fixture.
delete from dado_private.household_bootstrap;
insert into auth.users(id,email,email_confirmed_at,is_anonymous)
values('10000000-0000-4000-8000-000000000099','integrated-bootstrap@example.test',now(),false);
\set admin_user_id '10000000-0000-4000-8000-000000000099'
"""
deletion = r"""
create temporary table preset_fixture(home uuid, rule uuid, work uuid);
do $$
declare
 h uuid := (select household_id from dado_private.household_bootstrap);
 u uuid := gen_random_uuid(); d uuid := gen_random_uuid(); s uuid := gen_random_uuid();
 r public.notification_schedules%rowtype; w uuid := gen_random_uuid(); receipt jsonb;
begin
 insert into auth.users(id,is_anonymous) values(u,true);
 insert into public.profiles(user_id,display_name) values(u,'Synthetic preset device');
 insert into public.household_members(household_id,user_id,role) values(h,u,'device');
 insert into public.devices(id,household_id,user_id,name) values(d,h,u,'Synthetic preset test device');
 select * into r from public.notification_schedules where household_id=h and preset_key='morning';
 insert into public.notification_outbox(id,household_id,device_id,kind,schedule_id,schedule_version,
   local_date,local_slot,template_id,scheduled_at,expires_at,available_at)
 values(w,h,d,'clock',r.id,r.version,(now() at time zone 'Europe/Belgrade')::date,
   r.local_time,r.template_id,now(),now()+interval '5 minutes',now());
 insert into public.notification_logs(household_id,outbox_id,device_id,kind,notification_name,scheduled_at,status)
 values(h,w,d,'clock','Synthetic morning preset',now(),'scheduled');
 insert into auth.sessions(id,user_id) values(s,'10000000-0000-4000-8000-000000000099');
 perform set_config('request.jwt.claims',jsonb_build_object(
   'sub','10000000-0000-4000-8000-000000000099','session_id',s,'role','authenticated',
   'is_anonymous',false,'aal','aal2','amr',jsonb_build_array(jsonb_build_object('method','totp')))::text,true);
 set local role authenticated;
 receipt := public.mutate_notification_config(h,gen_random_uuid(),
   (select revision from public.households where id=h),'deleteRule',jsonb_build_object('id',r.id));
 reset role;
 assert receipt->>'error' is null, 'Delete must succeed';
 assert exists(select from public.notification_schedules where id=r.id and deleted_at is not null and not enabled);
 assert exists(select from public.notification_logs where outbox_id=w and status='cancelled'
   and reason_code='schedule_deleted' and attempts=0);
 assert exists(select from public.notification_outbox where id=w and finalized_at is not null);
 insert into preset_fixture values(h,r.id,w);
 raise notice 'PASS timed preset delete, immediate cancellation, retained unattempted history';
end $$;
"""
verify = r"""
do $$
declare f preset_fixture%rowtype;
begin
 select * into f from preset_fixture;
 assert (select count(*) from public.notification_schedules where household_id=f.home and preset_key='morning')=1;
 assert exists(select from public.notification_schedules where id=f.rule and deleted_at is not null and not enabled);
 assert exists(select from public.notification_logs where outbox_id=f.work and status='cancelled'
   and reason_code='schedule_deleted' and attempts=0);
 assert (select count(*) from public.notification_schedules where household_id=f.home)=4;
 raise notice 'PASS bootstrap does not recreate or re-enable deleted timed preset; history retained';
end $$;
rollback;
"""
command = ["docker", "exec", "-i", "supabase_db_dado-qa-25", "psql", "-U", "postgres",
           "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1"]
result = subprocess.run(command, input=setup + body + deletion + body + verify, text=True,
                        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
evidence = root / "docs/integrated-local-evidence/timed-preset-bootstrap.txt"
evidence.write_text(result.stdout)
print(result.stdout)
raise SystemExit(result.returncode)
