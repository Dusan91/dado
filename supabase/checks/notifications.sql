-- Notification SQL acceptance. No transport or persistent application changes.
-- docker exec -i supabase_db_dado-acceptance-20 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/checks/notifications.sql
-- Every fixture and every scheduler/claim side effect is rolled back.
\set ON_ERROR_STOP on
begin;
set local plpgsql.check_asserts = on;
set local lock_timeout = '3s';
create temporary table notification_checks (n serial, name text, passed boolean not null);
create function pg_temp.check_notification(ok boolean, label text) returns void language plpgsql as $$
begin
    insert into notification_checks(name, passed) values (label, coalesce(ok, false));
    if ok is not true then raise warning 'FAIL: %', label; end if;
end;
$$;
create temporary table notification_fixture (
    home uuid, actor uuid, admin_actor uuid, device uuid, device2 uuid,
    task uuid, template uuid, rule uuid, celebration uuid, today date, slot_counter integer default 0
);
do $$
declare
    h uuid := gen_random_uuid(); u uuid := gen_random_uuid(); u2 uuid := gen_random_uuid();
    a uuid := gen_random_uuid(); d uuid := gen_random_uuid(); d2 uuid := gen_random_uuid();
    t uuid := gen_random_uuid(); copy uuid := gen_random_uuid(); r uuid := gen_random_uuid();
    c uuid := gen_random_uuid(); today date := (clock_timestamp() at time zone 'Europe/Belgrade')::date;
begin
    insert into auth.users(id, is_anonymous, email, email_confirmed_at)
    values (u, true, null, null), (u2, true, null, null), (a, false, a || '@example.test', now());
    insert into public.profiles(user_id, display_name) values (u, 'QA notification'), (u2, 'QA notification 2'), (a, 'QA admin');
    insert into public.households(id, name) values (h, 'task-20 rollback notification QA');
    insert into public.household_members(household_id, user_id, role) values (h,u,'device'), (h,u2,'device'), (h,a,'administrator');
    insert into public.devices(id, household_id, user_id, name) values (d,h,u,'QA 1'), (d2,h,u2,'QA 2');
    insert into public.child_profiles(household_id, display_name) values (h, 'QA child');
    insert into public.tasks(id, household_id) values (t,h);
    insert into public.task_versions(household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived)
    values (h,t,today-10,'QA task','book',0,127,true,false);
    insert into public.notification_preferences(household_id, device_id, enabled, permission)
    values (h,d,true,'granted'), (h,d2,true,'granted');
    insert into public.notification_subscriptions(household_id, device_id, endpoint, p256dh, auth_secret)
    values (h,d,'https://example.invalid/qa/' || d,'B' || repeat('A',86),repeat('A',22)),
           (h,d2,'https://example.invalid/qa/' || d2,'B' || repeat('A',86),repeat('A',22));
    insert into public.notification_templates(id, household_id, name, title, body)
    values (copy,h,'QA','Hello {{name}}','Due {{total_tasks}}, done {{completed_tasks}}, remaining {{remaining_tasks}}');
    insert into public.notification_schedules(id,household_id,name,template_id,enabled,local_time,time_zone,recurrence,send_condition,target,
        skip_kod_oca,skip_no_scheduled_tasks,skip_all_tasks_completed)
    values (r,h,'QA clock',copy,true,(statement_timestamp() at time zone 'Europe/Belgrade' - interval '1 minute')::time,
        'Europe/Belgrade','daily','incomplete_scheduled_tasks','authorized_devices_with_active_push',true,true,true);
    update public.notification_schedules set activated_at = statement_timestamp() - interval '10 minutes' where id = r;
    insert into public.notification_schedules(id,household_id,name,template_id,enabled,trigger_type,local_time,time_zone,
        recurrence,weekday_mask,send_condition,target,skip_kod_oca,skip_no_scheduled_tasks,skip_all_tasks_completed)
    values (c,h,'QA completion',copy,true,'completion',null,null,null,null,'all_tasks_completed',
        'authorized_devices_with_active_push',true,true,false);
    insert into notification_fixture(home,actor,admin_actor,device,device2,task,template,rule,celebration,today)
    values(h,u,a,d,d2,t,copy,r,c,today);
end;
$$;

-- Reserve a synthetic in-window occurrence for isolated send-state tests.
create function pg_temp.notification_work() returns uuid language plpgsql as $$
declare f notification_fixture%rowtype; work uuid := gen_random_uuid();
begin
    update notification_fixture set slot_counter = slot_counter + 1 returning * into f;
    insert into public.notification_outbox(id,household_id,device_id,kind,schedule_id,schedule_version,local_date,
        local_slot,template_id,scheduled_at,expires_at,available_at,claim_id,claim_until)
    select work,f.home,f.device,'clock',s.id,s.version,f.today,
        time '00:00' + f.slot_counter * interval '1 second',f.template,clock_timestamp(),
        clock_timestamp() + interval '5 minutes',clock_timestamp(),gen_random_uuid(),clock_timestamp() + interval '30 seconds'
    from public.notification_schedules s where id=f.rule;
    insert into public.notification_logs(household_id,outbox_id,device_id,kind,notification_name,scheduled_at,status)
    select household_id,id,device_id,kind,'QA clock',scheduled_at,'processing' from public.notification_outbox where id=work;
    return work;
end;
$$;
create function pg_temp.prepare_notification(work uuid) returns jsonb language sql as $$
    select public.prepare_notification_send(id,claim_id) from public.notification_outbox where id=work;
$$;
create function pg_temp.finish_notification(work uuid, result text, delay_seconds integer default 0) returns void language sql as $$
    select public.finish_notification_send(id,claim_id,result,delay_seconds) from public.notification_outbox where id=work;
$$;

do $$
declare
    f notification_fixture%rowtype; r public.notification_schedules%rowtype;
    original public.notification_schedules%rowtype; copy public.notification_templates%rowtype;
    work uuid; payload jsonb; reason text; i integer; old_claim uuid; new_claim uuid;
    admin_session uuid := gen_random_uuid();
    mask_receipt jsonb;
    outbox_count bigint;
    reminder_body text;
begin
    select * into f from notification_fixture;
    select * into original from public.notification_schedules where id=f.rule;
    select * into copy from public.notification_templates where id=f.template;
    r := original; r.local_time := '21:00';
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-10') = timestamptz '2026-12-10 20:00+00',
        '21:00 evening slot uses Belgrade winter offset');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-07-10') = timestamptz '2026-07-10 19:00+00',
        '21:00 evening slot uses Belgrade summer offset');
    perform pg_temp.check_notification(dado_private.notification_instant(timestamp '2026-03-29 02:30','Europe/Belgrade') is null,'DST spring nonexistent slot skipped');
    perform pg_temp.check_notification(dado_private.notification_instant(timestamp '2026-10-25 02:30','Europe/Belgrade') = timestamptz '2026-10-25 00:30+00','DST fall repeated slot chooses first instant');
    perform pg_temp.check_notification(dado_private.notification_instant(timestamp '2026-10-25 03:30','Europe/Belgrade') = timestamptz '2026-10-25 02:30+00','DST post-fold normal slot');
    r := original; r.local_time := '02:30'; r.weekday_mask := 127;
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-03-29') is null,'scheduler skips spring gap');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-10-25') = timestamptz '2026-10-25 00:30+00','scheduler repeated civil slot has one instant');
    r.local_time := '08:00'; r.starts_on := '2026-12-10'; r.ends_on := '2026-12-12';
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-09') is null,'inclusive range excludes before start');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-10') is not null,'inclusive range includes start');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-12') is not null,'inclusive range includes end');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-13') is null,'inclusive range excludes after end');
    r.weekday_mask := 1;
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-10') is null,'weekday exclusion');
    r.starts_on := '2026-12-14'; r.ends_on := null;
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-14') is not null,'weekday inclusion Monday');
    r.weekday_mask := 127; r.recurrence := 'once';
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-14') is not null,'once runs on startsOn');
    perform pg_temp.check_notification(dado_private.notification_slot(r,'2026-12-15') is null,'once does not recur');

    -- Real minute tick, current time; all resulting writes remain uncommitted.
    perform public.enqueue_due_notifications();
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='clock')=2,'all active targets reserved');
    perform public.enqueue_due_notifications();
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='clock')=2,'repeat tick deduplicates recipients');
    update public.notification_schedules set local_time=(statement_timestamp() at time zone time_zone + interval '1 minute')::time where id=f.rule;
    perform public.enqueue_due_notifications();
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='clock')=2,'future occurrence not queued');
    update public.notification_schedules set local_time=(statement_timestamp() at time zone time_zone - interval '6 minutes')::time where id=f.rule;
    perform public.enqueue_due_notifications();
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='clock')=2,'occurrence older than five minutes not queued');
    update public.notification_schedules set local_time=(statement_timestamp() at time zone time_zone - interval '2 minutes')::time,
        target='selected_devices' where id=f.rule;
    insert into public.notification_schedule_devices values(f.home,f.rule,f.device);
    perform public.enqueue_due_notifications();
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='clock')=3,'selected target reserves one device');
    perform pg_temp.check_notification(not exists(select from public.notification_outbox where household_id=f.home and device_id=f.device2
        and local_slot=(statement_timestamp() at time zone 'Europe/Belgrade' - interval '2 minutes')::time),'unselected recipient excluded');
    update public.notification_schedules set target='authorized_devices_with_active_push' where id=f.rule;

    r := original;
    select c.reason into reason from dado_private.notification_context(f.home,f.today,f.today,r,copy)c;
    perform pg_temp.check_notification(reason is null,'incomplete due day eligible');
    r.send_condition := 'no_tasks_completed';
    select c.reason into reason from dado_private.notification_context(f.home,f.today,f.today,r,copy)c;
    perform pg_temp.check_notification(reason is null,'zero completions condition eligible');
    r.send_condition := 'all_tasks_completed'; r.skip_all_tasks_completed := false;
    select c.reason into reason from dado_private.notification_context(f.home,f.today,f.today,r,copy)c;
    perform pg_temp.check_notification(reason='condition_not_met','incomplete day excludes completion-only condition');
    insert into auth.sessions (id, user_id) values (admin_session, f.admin_actor);
    perform set_config('request.jwt.claims', jsonb_build_object('sub', f.admin_actor, 'session_id', admin_session,
        'role', 'authenticated', 'is_anonymous', false, 'aal', 'aal2', 'amr', '[{"method":"totp"}]'::jsonb)::text, true);
    select count(*) into outbox_count from public.notification_outbox where household_id=f.home;
    mask_receipt := public.mutate_calendar(f.home, gen_random_uuid(),
        (select revision from public.households where id=f.home), 'setDayStatus',
        jsonb_build_object('firstDate', f.today, 'lastDate', f.today, 'status', 'kod_oca'));
    perform pg_temp.check_notification(mask_receipt ? 'revision'
        and (select count(*) from public.notification_outbox where household_id=f.home)=outbox_count,
        'Applying Kod Oca queues no push');
    r := original;
    select c.reason into reason from dado_private.notification_context(f.home,f.today,f.today,r,copy)c;
    perform pg_temp.check_notification(reason='masked_day','Kod Oca skips reminder evaluation');
    work := pg_temp.notification_work();
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'Kod Oca blocks pre-send');
    perform pg_temp.check_notification((select reason_code='masked_day' from public.notification_logs where outbox_id=work),'Kod Oca skip reason');
    mask_receipt := public.mutate_calendar(f.home, gen_random_uuid(), (mask_receipt ->> 'revision')::bigint,
        'setDayStatus', jsonb_build_object('firstDate', f.today, 'lastDate', f.today, 'status', null));
    perform pg_temp.check_notification(mask_receipt ? 'revision'
        and (select count(*) from public.notification_outbox where household_id=f.home)=outbox_count+1
        and not exists (select from dado_private.notification_completion_days where child_key=f.home),
        'Clearing Kod Oca queues no catch-up push; neither status change consumes a celebration');
    select c.reason, c.body into reason, reminder_body from dado_private.notification_context(f.home,f.today,f.today,r,copy)c;
    perform pg_temp.check_notification(reason is null and reminder_body = 'Due 1, done 0, remaining 1',
        'After clearing Kod Oca reminders use restored obligations');
    perform set_config('request.jwt.claims', '{}', true);
    update public.task_versions set is_active=false where household_id=f.home;
    work := pg_temp.notification_work();
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'zero due blocks pre-send');
    perform pg_temp.check_notification((select reason_code='no_tasks_due' from public.notification_logs where outbox_id=work),'zero due skip reason');
    perform pg_temp.check_notification(not exists(select from dado_private.notification_completion_days where child_key=f.home),'zero due consumes no celebration');
    update public.task_versions set is_active=true where household_id=f.home;

    work := pg_temp.notification_work();
    update public.notification_preferences set enabled=false where (household_id,device_id)=(f.home,f.device);
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'opt-out after reservation blocks send');
    perform pg_temp.check_notification((select reason_code='push_unavailable' and attempts=0 from public.notification_logs where outbox_id=work),'opt-out has no attempt');
    update public.notification_preferences set enabled=true where household_id=f.home;
    work := pg_temp.notification_work();
    update public.devices set revoked_at=clock_timestamp() where id=f.device;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'revocation after reservation blocks send');
    perform pg_temp.check_notification((select reason_code='device_unauthorized' and attempts=0 from public.notification_logs where outbox_id=work),'revocation has no attempt');
    perform pg_temp.check_notification(not exists(select from public.notification_subscriptions where (household_id,device_id)=(f.home,f.device)),'revocation retires subscription');
    update public.devices set revoked_at=null where id=f.device;
    insert into public.notification_subscriptions(household_id,device_id,endpoint,p256dh,auth_secret)
    values(f.home,f.device,'https://example.invalid/qa/' || f.device,'B'||repeat('A',86),repeat('A',22));
    work := pg_temp.notification_work();
    update public.notification_schedules set version=version+1 where id=f.rule;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'changed version blocks old reservation');
    perform pg_temp.check_notification((select reason_code='schedule_changed' from public.notification_logs where outbox_id=work),'changed version reason');
    work := pg_temp.notification_work();
    update public.notification_schedules set enabled=false where id=f.rule;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'disabled rule rechecked before send');
    perform pg_temp.check_notification((select status='cancelled' and reason_code='schedule_disabled' and attempts=0
        from public.notification_logs where outbox_id=work),'disabling cancels even claimed work before dispatch');
    update public.notification_schedules set enabled=true where id=f.rule;
    work := pg_temp.notification_work();
    update public.notification_preferences set permission='denied' where (household_id,device_id)=(f.home,f.device);
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'permission denied after reservation blocks send');
    perform pg_temp.check_notification((select reason_code='push_unavailable' and attempts=0 from public.notification_logs where outbox_id=work),'denied permission causes no transport attempt');
    update public.notification_preferences set permission='granted' where household_id=f.home;
    work := pg_temp.notification_work();
    -- Recipient selection evaluates expiry at the start of this SQL statement.
    update public.notification_subscriptions set expires_at=statement_timestamp()-interval '1 second' where (household_id,device_id)=(f.home,f.device);
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'expired subscription after reservation blocks send');
    perform pg_temp.check_notification((select reason_code='push_unavailable' and attempts=0 from public.notification_logs where outbox_id=work),'expired subscription has no attempt');
    update public.notification_subscriptions set expires_at=null where household_id=f.home;
    work := pg_temp.notification_work();
    update public.notification_schedules set target='selected_devices' where id=f.rule;
    delete from public.notification_schedule_devices where household_id=f.home;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'removed target rechecked before send');
    perform pg_temp.check_notification((select reason_code='device_not_targeted' from public.notification_logs where outbox_id=work),'removed target reason');
    update public.notification_schedules set target='authorized_devices_with_active_push' where id=f.rule;

    work := pg_temp.notification_work();
    select claim_id into old_claim from public.notification_outbox where id=work;
    perform pg_temp.check_notification(public.prepare_notification_send(work,gen_random_uuid()) is null,'wrong claim cannot prepare');
    payload := pg_temp.prepare_notification(work);
    perform pg_temp.check_notification(payload is not null,'authorized fresh work prepares');
    perform pg_temp.check_notification(payload->>'title'='DADO' and payload->>'body'='Otvori aplikaciju da pogledaš obaveze.','lock-screen copy omits private template values');
    perform pg_temp.check_notification(payload->>'date'=f.today::text,'payload binds household civil date');
    perform pg_temp.check_notification((select attempts=1 from public.notification_logs where outbox_id=work),'prepare records exactly one attempt');
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'dispatch barrier forbids second prepare');
    perform public.finish_notification_send(work,gen_random_uuid(),'accepted',0);
    perform pg_temp.check_notification((select finalized_at is null from public.notification_outbox where id=work),'wrong claim cannot finish');
    perform pg_temp.finish_notification(work,'accepted');
    perform pg_temp.check_notification((select status='sent' and attempts=1 from public.notification_logs where outbox_id=work),'accepted transport finalized sent');
    perform public.finish_notification_send(work,old_claim,'delivery_uncertain',0);
    perform pg_temp.check_notification((select status='sent' from public.notification_logs where outbox_id=work),'late duplicate finish cannot overwrite accepted');

    work := pg_temp.notification_work();
    for i in 1..3 loop
        if i>1 then
            update public.notification_outbox set claim_id=gen_random_uuid(),claim_until=clock_timestamp()+interval '30 seconds',available_at=clock_timestamp() where id=work;
        end if;
        payload := pg_temp.prepare_notification(work);
        perform pg_temp.check_notification(payload is not null,'retry attempt ' || i || ' prepares');
        perform pg_temp.finish_notification(work,'retryable_rejection');
        if i<3 then
            perform pg_temp.check_notification((select status='scheduled' and retries=i and attempts=i from public.notification_logs where outbox_id=work),'retry ' || i || ' records bounded backoff');
            perform pg_temp.check_notification((select available_at>=clock_timestamp()+make_interval(secs=>60*i-2) and not dispatch_started and claim_id is null from public.notification_outbox where id=work),'retry ' || i || ' releases claim with delay');
        end if;
    end loop;
    perform pg_temp.check_notification((select status='failed' and reason_code='retry_exhausted' and attempts=3 and retries=2 from public.notification_logs where outbox_id=work),'third rejection exhausts retries');
    work := pg_temp.notification_work(); payload := pg_temp.prepare_notification(work);
    perform pg_temp.finish_notification(work,'delivery_uncertain');
    perform pg_temp.check_notification((select status='failed' and reason_code='delivery_uncertain' and retries=0 and attempts=1 from public.notification_logs where outbox_id=work),'uncertain acceptance is terminal without retry');
    perform pg_temp.check_notification((select finalized_at is not null and dispatch_started from public.notification_outbox where id=work),'uncertain delivery retains dispatch barrier');
    work := pg_temp.notification_work(); payload := pg_temp.prepare_notification(work);
    update public.notification_subscriptions set updated_at=clock_timestamp() where (household_id,device_id)=(f.home,f.device);
    perform pg_temp.finish_notification(work,'invalid_subscription');
    perform pg_temp.check_notification(exists(select from public.notification_subscriptions where (household_id,device_id)=(f.home,f.device)),'invalid old endpoint response preserves replacement subscription');
    work := pg_temp.notification_work(); payload := pg_temp.prepare_notification(work);
    perform pg_temp.finish_notification(work,'invalid_subscription');
    perform pg_temp.check_notification(not exists(select from public.notification_subscriptions where (household_id,device_id)=(f.home,f.device)),'invalid current endpoint is retired');
    insert into public.notification_subscriptions(household_id,device_id,endpoint,p256dh,auth_secret)
    values(f.home,f.device,'https://example.invalid/qa/' || f.device,'B'||repeat('A',86),repeat('A',22));
    work := pg_temp.notification_work();
    update public.notification_outbox set claim_until=clock_timestamp()-interval '1 second' where id=work;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'expired processing lease cannot prepare');
    work := pg_temp.notification_work();
    update public.notification_outbox set scheduled_at=clock_timestamp()-interval '2 days',expires_at=clock_timestamp()-interval '1 second' where id=work;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'expired occurrence skips');
    perform pg_temp.check_notification((select reason_code='expired' and attempts=0 from public.notification_logs where outbox_id=work),'expired occurrence never attempts transport');
    work := pg_temp.notification_work();
    update public.notification_outbox set scheduled_at=clock_timestamp()-interval '1 day',local_date=f.today-1 where id=work;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'prior-day event rejected even with future expiry');
    perform pg_temp.check_notification((select reason_code='expired' and attempts=0 from public.notification_logs where outbox_id=work),'prior-day occurrence never attempts transport');

    -- Confirmed completions: history, today, replay and undo/redo.
    insert into public.task_completions(household_id,task_id,local_date,completed,updated_by)
    values(f.home,f.task,f.today-1,true,f.admin_actor);
    perform pg_temp.check_notification(not exists(select from public.notification_outbox where household_id=f.home and kind='celebration'),'historical correction creates no event');
    insert into public.task_completions(household_id,task_id,local_date,completed,updated_by)
    values(f.home,f.task,f.today,true,f.actor);
    perform pg_temp.check_notification((select count(*) from dado_private.notification_completion_days where child_key=f.home)=1,'today complete transition consumes one event');
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='celebration')=2,'today complete transition reserves both devices');
    perform pg_temp.check_notification((select count(*) from public.notification_logs where household_id=f.home and kind='celebration')=2,'celebration history matches reservations');
    update public.task_completions set completed=true where household_id=f.home and local_date=f.today;
    update public.task_completions set completed=false where household_id=f.home and local_date=f.today;
    update public.notification_templates set body='Changed celebration' where id=f.template;
    update public.task_completions set completed=true where household_id=f.home and local_date=f.today;
    perform pg_temp.check_notification((select count(*) from public.notification_outbox where household_id=f.home and kind='celebration')=2,'same-value replay and undo redo template edit do not duplicate');
    work := pg_temp.notification_work();
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'completed day skips evening reminder');
    perform pg_temp.check_notification((select reason_code='all_tasks_completed' from public.notification_logs where outbox_id=work),'complete-day skip reason');
    select id into work from public.notification_outbox where household_id=f.home and kind='celebration' limit 1;
    update public.notification_outbox set claim_id=gen_random_uuid(),claim_until=clock_timestamp()+interval '30 seconds' where id=work;
    payload := pg_temp.prepare_notification(work);
    perform pg_temp.check_notification(payload is not null and payload->>'body'='Bravo! 🎉','complete celebration eligible with safe copy');
    perform pg_temp.finish_notification(work,'accepted');
    select id into work from public.notification_outbox where household_id=f.home and kind='celebration' and finalized_at is null limit 1;
    update public.task_completions set completed=false where household_id=f.home and local_date=f.today;
    update public.notification_outbox set claim_id=gen_random_uuid(),claim_until=clock_timestamp()+interval '30 seconds' where id=work;
    perform pg_temp.check_notification(pg_temp.prepare_notification(work) is null,'undo before celebration send rechecks done count');
    perform pg_temp.check_notification((select reason_code='condition_not_met' from public.notification_logs where outbox_id=work),'undone celebration skip reason');
end;
$$;
do $$
declare
    f notification_fixture%rowtype;
    recoverable uuid; uncertain uuid; expired uuid; future_work uuid; old_claim uuid;
    claimed uuid[]; next_claimed uuid[]; work uuid; payload jsonb; i integer;
begin
    select * into f from notification_fixture;
    -- Global worker entry points have no household argument. Refuse this group
    -- rather than touch any other household's pending work or expired endpoints.
    if exists(select from public.notification_outbox where household_id<>f.home and finalized_at is null)
       or exists(select from public.notification_subscriptions where household_id<>f.home and expires_at<=clock_timestamp()) then
        raise exception 'Isolated claim recovery requires no other household pending/expired work; rollback and retry when idle';
    end if;
    update public.notification_outbox set finalized_at=clock_timestamp(),claim_id=null,claim_until=null
    where household_id=f.home and finalized_at is null;
    -- Put the task back into an eligible incomplete state.
    update public.task_completions set completed=false where household_id=f.home and local_date=f.today;
    recoverable := pg_temp.notification_work();
    select claim_id into old_claim from public.notification_outbox where id=recoverable;
    update public.notification_outbox set claim_until=clock_timestamp()-interval '1 second' where id=recoverable;
    uncertain := pg_temp.notification_work(); payload := pg_temp.prepare_notification(uncertain);
    perform pg_temp.check_notification(payload is not null,'abandoned dispatch fixture crossed actual send barrier');
    update public.notification_outbox set claim_until=clock_timestamp()-interval '1 second' where id=uncertain;
    expired := pg_temp.notification_work();
    update public.notification_outbox set claim_id=null,claim_until=null,scheduled_at=clock_timestamp()-interval '10 minutes',
        expires_at=clock_timestamp()-interval '1 second' where id=expired;
    future_work := pg_temp.notification_work();
    update public.notification_outbox set claim_id=null,claim_until=null,available_at=clock_timestamp()+interval '2 minutes' where id=future_work;
    select array_agg(c.id) into claimed from public.claim_notification_work(8)c;
    perform pg_temp.check_notification(claimed=array[recoverable],'expired unstarted lease reclaimed, future work not claimed');
    perform pg_temp.check_notification((select claim_id<>old_claim and claim_until>clock_timestamp() from public.notification_outbox where id=recoverable),'recovered claim has new ownership and lease');
    perform pg_temp.check_notification(public.prepare_notification_send(recoverable,old_claim) is null,'recovered work rejects stale claimant');
    perform pg_temp.check_notification((select status='failed' and reason_code='delivery_uncertain' and attempts=1 and retries=0 from public.notification_logs where outbox_id=uncertain),'abandoned started dispatch finalizes uncertain without retry');
    perform pg_temp.check_notification((select finalized_at is not null and claim_id is null from public.notification_outbox where id=uncertain),'uncertain abandoned claim cannot be reassigned');
    perform pg_temp.check_notification((select status='skipped' and reason_code='expired' and attempts=0 from public.notification_logs where outbox_id=expired),'expired unstarted occurrence finalized without attempt');
    perform pg_temp.check_notification(not exists(select from public.claim_notification_work(8)),'active lease excludes second worker claim');
    perform pg_temp.check_notification(pg_temp.prepare_notification(recoverable) is not null,'recovered unstarted work can prepare once');
    perform pg_temp.finish_notification(recoverable,'accepted');
    update public.notification_outbox set finalized_at=clock_timestamp() where id=future_work;
    for i in 1..10 loop
        work := pg_temp.notification_work();
        update public.notification_outbox set claim_id=null,claim_until=null where id=work;
    end loop;
    perform pg_temp.check_notification(not exists(select from public.claim_notification_work(0)),'zero-size claim returns no work');
    select array_agg(c.id) into claimed from public.claim_notification_work(999)c;
    perform pg_temp.check_notification(cardinality(claimed)=8,'worker claim batch capped at eight');
    select array_agg(c.id) into next_claimed from public.claim_notification_work(999)c;
    perform pg_temp.check_notification(cardinality(next_claimed)=2 and not claimed && next_claimed,'second worker claims remaining two, no duplicate lease');
    perform pg_temp.check_notification(not exists(select from public.claim_notification_work(8)),'all leased work excluded from further claims');

    -- A first confirmed completion consumes its event even with no subscribers.
    delete from dado_private.notification_completion_days where child_key=f.home;
    update public.notification_preferences set enabled=false where household_id=f.home;
    update public.task_completions set completed=true where household_id=f.home and local_date=f.today;
    perform pg_temp.check_notification((select count(*)=1 from dado_private.notification_completion_days where child_key=f.home),'no-recipient complete transition still consumes event');
    perform pg_temp.check_notification((select count(*)=2 from public.notification_outbox where household_id=f.home and kind='celebration'),'no-recipient event adds no reservations');
    update public.notification_preferences set enabled=true where household_id=f.home;
    update public.task_completions set completed=false where household_id=f.home and local_date=f.today;
    update public.task_completions set completed=true where household_id=f.home and local_date=f.today;
    perform pg_temp.check_notification((select count(*)=2 from public.notification_outbox where household_id=f.home and kind='celebration'),'re-enabled recipients do not receive replayed celebration');
end;
$$;
select n, name, passed from notification_checks order by n;
select count(*) as assertions, count(*) filter(where passed) as passed, count(*) filter(where not passed) as failed from notification_checks;
do $$ begin assert not exists(select from notification_checks where not passed), 'Notification acceptance failures; see result rows'; end $$;

-- Required-behavior regression probes. These are NOT expected-bad assertions:
-- passed means the required behavior is satisfied. Known defects remain FAIL.
-- Keep their results separate from the baseline implementation guarantees above.
create temporary table notification_requirements(name text, passed boolean not null, observed text);
create function pg_temp.require_notification(ok boolean, label text, actual text) returns void language plpgsql as $$
begin
    insert into notification_requirements values(label,coalesce(ok,false),actual);
    if ok is not true then raise warning 'REQUIRED BEHAVIOR FAIL: %: %',label,actual; end if;
end;
$$;
create function pg_temp.notification_admin_mutation(kind text, payload jsonb) returns jsonb language plpgsql as $$
declare f notification_fixture%rowtype; session uuid := gen_random_uuid(); revision bigint; result jsonb;
begin
    select * into f from notification_fixture;
    insert into auth.sessions(id,user_id) values(session,f.admin_actor);
    select h.revision into revision from public.households h where id=f.home;
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.admin_actor,'session_id',session,
        'role','authenticated','is_anonymous',false,'aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp')))::text,true);
    set local role authenticated;
    result := public.mutate_notification_config(f.home,gen_random_uuid(),revision,kind,payload);
    reset role;
    assert result->>'error' is null and result->>'id' is not null,
        'Admin RPC setup failed, not a required-behavior result';
    return result;
end;
$$;
create function pg_temp.notification_rule_payload(enabled boolean) returns jsonb language sql as $$
    select jsonb_build_object('id',s.id,'name',s.name,'templateId',s.template_id,
        'enabled',$1,'trigger','clock','condition','incomplete_scheduled_tasks',
        'target','authorized_devices_with_active_push','localTime',s.local_time,
        'timeZone',s.time_zone,'recurrence','daily','weekdays',jsonb_build_array(1,2,3,4,5,6,7))
    from public.notification_schedules s join notification_fixture f on s.id=f.rule;
$$;
do $$
declare
    f notification_fixture%rowtype; copy_id uuid; rule_id uuid;
    result jsonb; preview jsonb; history jsonb; test_id uuid; rule_payload jsonb;
    operation uuid := gen_random_uuid(); rejected_operation uuid := gen_random_uuid(); session uuid := gen_random_uuid();
begin
    select * into f from notification_fixture;
    result := pg_temp.notification_admin_mutation('saveTemplate',
        '{"name":"QA management","title":"Hello {{name}}","body":"Remaining {{remaining_tasks}}"}');
    copy_id := (result->>'id')::uuid;
    perform pg_temp.require_notification(exists(select from public.notification_templates where id=copy_id),
        'admin creates template through RPC', 'template persisted');
    result := pg_temp.notification_admin_mutation('saveRule',
        pg_temp.notification_rule_payload(false) || jsonb_build_object('id',null,'templateId',copy_id,'localTime','21:00'));
    rule_id := (result->>'id')::uuid;
    perform pg_temp.require_notification(exists(select from public.notification_schedules where id=rule_id and local_time='21:00' and not enabled),
        'admin creates disabled 21:00 rule through RPC', 'rule persisted');
    insert into auth.sessions(id,user_id) values(session,f.admin_actor);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.admin_actor,'session_id',session,
        'role','authenticated','is_anonymous',false,'aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp')))::text,true);
    set local role authenticated;
    preview := public.preview_notification_draft(f.home,f.today::text,null,
        '{"title":"Hello {{name}}","body":"Remaining {{remaining_tasks}}"}');
    result := public.read_notification_config(f.home);
    reset role;
    perform pg_temp.require_notification(preview->>'title'='Hello QA child' and preview->>'body'='Remaining 0',
        'draft template preview renders confirmed counts', preview::text);
    perform pg_temp.require_notification(exists(select from jsonb_array_elements(result->'rules') r where r->>'id'=rule_id::text),
        'config read returns created rule', 'created rule in authorized config');
    rule_payload := pg_temp.notification_rule_payload(false);
    set local role authenticated;
    preview := public.preview_notification_draft(f.home,f.today::text,rule_payload,null);
    reset role;
    perform pg_temp.require_notification(preview->>'reason'='schedule_disabled',
        'draft preview explains disabled rule', preview::text);
    set local role authenticated;
    result := public.request_notification_test(f.home,f.device,copy_id,operation);
    test_id := (result->>'id')::uuid;
    preview := public.request_notification_test(f.home,f.device,copy_id,operation);
    history := public.read_delivery_history(f.home,f.today::text,f.today::text,'scheduled',f.device,'test',null);
    reset role;
    perform pg_temp.require_notification(test_id is not null and result=preview,
        'test request reserves once and exact retry returns same id', result::text);
    perform pg_temp.require_notification(jsonb_array_length(history->'rows')=1
        and history#>>'{rows,0,id}'=test_id::text and history#>>'{rows,0,type}'='test',
        'history combines inclusive dates status device and type filters', history::text);
    set local role authenticated;
    result := public.request_notification_test(f.home,f.device,copy_id,gen_random_uuid());
    history := public.read_delivery_history(f.home,f.today::text,f.today::text,'skipped',f.device,'clock',null);
    reset role;
    perform pg_temp.require_notification(result->>'error'='rate_limited',
        'test request rate limit enforced', result::text);
    perform pg_temp.require_notification(jsonb_array_length(history->'rows')>0 and not exists(
        select from jsonb_array_elements(history->'rows') r where r->>'reason' is null or r->>'status'<>'skipped'),
        'filtered skipped history exposes reasons', 'all returned skipped rows have reasons');
    update public.devices set revoked_at=clock_timestamp() where id=f.device;
    set local role authenticated;
    result := public.request_notification_test(f.home,f.device,copy_id,rejected_operation);
    preview := public.request_notification_test(f.home,f.device,copy_id,operation);
    reset role;
    perform pg_temp.require_notification(result->>'error'='device_unauthorized'
        and not exists(select from public.notification_outbox where operation_id=rejected_operation)
        and not exists(select from public.audit_logs where operation_id=rejected_operation),
        'revoked recipient rejected without reserving or auditing a test', result::text);
    perform pg_temp.require_notification(preview->>'id'=test_id::text,
        'exact retry still finds a committed test after recipient revocation', preview::text);
    update public.devices set revoked_at=null where id=f.device;
    -- Revocation intentionally deletes the subscription. Restore this synthetic
    -- recipient before the later two-recipient scheduler scenarios.
    insert into public.notification_subscriptions(household_id,device_id,endpoint,p256dh,auth_secret)
    values(f.home,f.device,'https://example.invalid/qa/' || f.device,'B'||repeat('A',86),repeat('A',22));
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.admin_actor,'session_id',session,
        'role','authenticated','is_anonymous',false,'aal','aal1')::text,true);
    set local role authenticated;
    result := public.request_notification_test(f.home,f.device,copy_id,operation);
    reset role;
    perform pg_temp.require_notification(result->>'error'='forbidden',
        'administrator authorization still required to replay a committed test', result::text);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.admin_actor,'session_id',session,
        'role','authenticated','is_anonymous',false,'aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp')))::text,true);
    set local role authenticated;
    result := public.read_delivery_history(f.home,'2026-02-30',null,null,null,null,null);
    preview := public.preview_notification_draft(f.home,f.today::text,null,
        '{"title":"Invalid {{unknown}}","body":"Body"}');
    reset role;
    perform pg_temp.require_notification(result->>'error'='invalid_input' and preview->>'error'='invalid_input',
        'history rejects invalid date and preview rejects unknown variable', result::text || preview::text);
    result := pg_temp.notification_admin_mutation('saveTemplate',
        jsonb_build_object('id',copy_id,'name','QA renamed','title','Edited','body','Edited body'));
    perform pg_temp.require_notification(exists(select from public.notification_templates where id=copy_id and title='Edited'),
        'admin edits template through RPC', 'updated copy persisted');
    result := pg_temp.notification_admin_mutation('deleteRule',jsonb_build_object('id',rule_id));
    perform pg_temp.require_notification(exists(select from public.notification_schedules where id=rule_id and deleted_at is not null and not enabled),
        'admin deletes rule through RPC', 'soft deleted and disabled');
end;
$$;
do $$
declare
    f notification_fixture%rowtype; bad uuid := gen_random_uuid(); work uuid; bad_work uuid;
    disabled_work uuid; deleted_work uuid; accepted_work uuid; uncertain_work uuid; rejected_work uuid; superseded_work uuid;
    error_state text; error_message text; reserved integer; result jsonb; stale jsonb; payload jsonb;
    status text; reason text; finished boolean; original_slot time; valid_claim uuid; device_session uuid := gen_random_uuid();
begin
    select * into f from notification_fixture;
    update public.task_completions set completed=false where household_id=f.home and local_date=f.today;
    update public.notification_outbox set finalized_at=clock_timestamp(),claim_id=null,claim_until=null
    where household_id=f.home and finalized_at is null;
    -- A legacy/imported row can retain an invalid zone: the table has no zone
    -- validator, although new saveRule payloads are validated.
    original_slot := (statement_timestamp() at time zone 'Europe/Belgrade' - interval '3 minutes')::time;
    update public.notification_schedules set local_time=original_slot,activated_at=statement_timestamp()-interval '4 minutes'
    where id=f.rule;
    work := pg_temp.notification_work();
    update public.notification_outbox set claim_id=null,claim_until=null where id=work;
    update public.notification_logs set status='scheduled' where outbox_id=work;
    insert into public.notification_schedules(id,household_id,name,template_id,enabled,local_time,time_zone,recurrence,
        send_condition,target,skip_kod_oca,skip_no_scheduled_tasks,skip_all_tasks_completed)
    values(bad,f.home,'QA invalid legacy zone',f.template,true,original_slot,'QA/Invalid_Legacy_Zone','daily',
        'incomplete_scheduled_tasks','authorized_devices_with_active_push',true,true,true);
    begin
        perform public.enqueue_due_notifications();
    exception when others then
        get stacked diagnostics error_state=returned_sqlstate,error_message=message_text;
    end;
    select count(*) into reserved from public.notification_outbox
    where household_id=f.home and schedule_id=f.rule and local_slot=original_slot;
    perform pg_temp.require_notification(error_state is null,'invalid legacy zone must not abort valid-rule enqueue',
        coalesce(error_state || ': ' || error_message,'enqueue completed'));
    perform pg_temp.require_notification(reserved=2,'valid due rule must enqueue despite invalid legacy rule',
        'valid due recipient reservations=' || reserved);
    perform pg_temp.require_notification((select finalized_at is null and claim_id is null from public.notification_outbox where id=work),
        'existing queued reservation survives malformed-rule enqueue','existing queued reservation remains unfinalized/unclaimed');
    bad_work := pg_temp.notification_work();
    update public.notification_outbox o set schedule_id=s.id,schedule_version=s.version
    from public.notification_schedules s where o.id=bad_work and s.id=bad;
    perform pg_temp.require_notification(pg_temp.prepare_notification(bad_work) is null,
        'queued malformed rule is isolated during prepare', 'no delivery payload');
    perform pg_temp.require_notification((select l.status='skipped' and reason_code='invalid_time_zone' and attempts=0
        from public.notification_logs l where outbox_id=bad_work),
        'queued malformed rule has an explicit reason', 'skipped / invalid_time_zone / no attempts');
    select c.claim_id into valid_claim from public.claim_notification_work(8) c where c.id=work;
    perform pg_temp.require_notification(public.prepare_notification_send(work,valid_claim) is not null,
        'existing queued work remains sendable after malformed-rule enqueue', 'claim and prepare returned a payload');
    perform pg_temp.finish_notification(work,'accepted');

    result := pg_temp.notification_admin_mutation('saveRule',
        pg_temp.notification_rule_payload(true) || jsonb_build_object('id',bad,'enabled',false));
    perform pg_temp.require_notification((select time_zone='Europe/Belgrade' from public.notification_schedules where id=bad),
        'admin can repair the legacy zone', 'saveRule updated the legacy row');

    -- Enable after the civil slot, but inside the five-minute catch-up window.
    -- Use real saveRule RPC so version advancement is production behavior.
    update public.notification_schedules set enabled=false,
        local_time=(statement_timestamp() at time zone time_zone - interval '150 seconds')::time where id=f.rule;
    payload := pg_temp.notification_rule_payload(true);
    result := pg_temp.notification_admin_mutation('saveRule',payload);
    perform public.enqueue_due_notifications();
    select count(*) into reserved from public.notification_outbox o join public.notification_schedules s
        on s.id=o.schedule_id and s.version=o.schedule_version
        where o.household_id=f.home and s.id=f.rule;
    perform pg_temp.require_notification(reserved=0,'enabling rule must not backfill slot before version activation',
        'pre-activation reservations at current version=' || reserved);
    -- Updating an already enabled rule is a distinct version-activation path.
    update public.notification_schedules set local_time=(statement_timestamp() at time zone time_zone - interval '210 seconds')::time where id=f.rule;
    payload := pg_temp.notification_rule_payload(true) || '{"name":"QA updated after slot"}'::jsonb;
    result := pg_temp.notification_admin_mutation('saveRule',payload);
    perform public.enqueue_due_notifications();
    select count(*) into reserved from public.notification_outbox o join public.notification_schedules s
        on s.id=o.schedule_id and s.version=o.schedule_version
        where o.household_id=f.home and s.id=f.rule;
    perform pg_temp.require_notification(reserved=0,'updating enabled rule must not backfill slot before version activation',
        'pre-activation reservations at current version=' || reserved);

    update public.notification_schedules set activated_at=statement_timestamp()-interval '4 minutes' where id=f.rule;
    result := pg_temp.notification_admin_mutation('saveTemplate',
        jsonb_build_object('id',f.template,'name','QA edited','title','Edited','body','Edited body'));
    perform public.enqueue_due_notifications();
    perform pg_temp.require_notification(not exists(
        select from public.notification_outbox o join public.notification_schedules s
        on s.id=o.schedule_id and s.version=o.schedule_version where s.id=f.rule),
        'editing a template must not backfill a slot for the new rule version', 'no current-version reservations');

    disabled_work := pg_temp.notification_work();
    accepted_work := pg_temp.notification_work();
    rejected_work := pg_temp.notification_work();
    superseded_work := pg_temp.notification_work();
    assert pg_temp.prepare_notification(accepted_work) is not null;
    assert pg_temp.prepare_notification(rejected_work) is not null;
    assert pg_temp.prepare_notification(superseded_work) is not null;
    update public.notification_outbox set claim_id=null,claim_until=null where id=disabled_work;
    update public.notification_logs set status='scheduled' where outbox_id=disabled_work;
    result := pg_temp.notification_admin_mutation('saveRule',pg_temp.notification_rule_payload(false));
    select l.status,l.reason_code,o.finalized_at is not null into status,reason,finished
    from public.notification_logs l join public.notification_outbox o on o.id=l.outbox_id where o.id=disabled_work;
    perform pg_temp.require_notification(status='cancelled' and reason='schedule_disabled' and finished,
        'disabling rule cancels unsent reservation with reason',
        format('immediately after RPC: status=%s reason=%s finalized=%s',status,coalesce(reason,'NULL'),finished));
    perform pg_temp.require_notification((select finalized_at is null and dispatch_started from public.notification_outbox where id=accepted_work),
        'disable preserves in-flight dispatch', 'dispatch barrier remains and claim is open');
    perform pg_temp.finish_notification(accepted_work,'accepted');
    perform pg_temp.require_notification((select l.status='sent' from public.notification_logs l where outbox_id=accepted_work),
        'acceptance after disable remains sent', 'provider acceptance recorded');
    perform pg_temp.finish_notification(rejected_work,'retryable_rejection');
    perform pg_temp.require_notification((select l.status='cancelled' and l.reason_code='schedule_disabled' and l.retries=0
        and o.finalized_at is not null from public.notification_logs l join public.notification_outbox o on o.id=l.outbox_id
        where o.id=rejected_work), 'confirmed rejection after disable cannot reschedule', 'cancelled with no retry');

    result := pg_temp.notification_admin_mutation('saveRule',pg_temp.notification_rule_payload(true));
    perform pg_temp.finish_notification(superseded_work,'retryable_rejection');
    perform pg_temp.require_notification((select l.status='cancelled' and l.reason_code='schedule_changed' and l.retries=0
        from public.notification_logs l where l.outbox_id=superseded_work),
        're-enabling a rule cannot reschedule a rejected attempt from the old version', 'cancelled with no retry');
    deleted_work := pg_temp.notification_work();
    uncertain_work := pg_temp.notification_work();
    assert pg_temp.prepare_notification(uncertain_work) is not null;
    update public.notification_outbox set claim_id=null,claim_until=null where id=deleted_work;
    update public.notification_logs set status='scheduled' where outbox_id=deleted_work;
    result := pg_temp.notification_admin_mutation('deleteRule',jsonb_build_object('id',f.rule));
    select l.status,l.reason_code,o.finalized_at is not null into status,reason,finished
    from public.notification_logs l join public.notification_outbox o on o.id=l.outbox_id where o.id=deleted_work;
    perform pg_temp.require_notification(status='cancelled' and reason='schedule_deleted' and finished,
        'deleting rule cancels unsent reservation with reason',
        format('immediately after RPC: status=%s reason=%s finalized=%s',status,coalesce(reason,'NULL'),finished));
    update public.notification_outbox set claim_until=clock_timestamp()-interval '1 second' where id=uncertain_work;
    perform public.claim_notification_work(0);
    perform pg_temp.require_notification((select l.status='failed' and reason_code='delivery_uncertain' and attempts=1
        from public.notification_logs l where outbox_id=uncertain_work),
        'abandoned dispatch after delete is recorded as uncertain', 'recovery recorded an uncertain outcome');

    -- DevicePush.sync reads enabled=true before an admin opts the device out.
    -- Its next RPC reports browser permission using that stale snapshot.
    insert into auth.sessions(id,user_id) values(device_session,f.actor);
    update public.notification_preferences set enabled=true,permission='granted' where (household_id,device_id)=(f.home,f.device);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor,'session_id',device_session,'role','authenticated','is_anonymous',true,'aal','aal1')::text,true);
    set local role authenticated;
    stale := public.read_push_state(f.home);
    reset role;
    assert stale @> '{"enabled":true,"permission":"granted","subscribed":true}',
        'DevicePush stale-read fixture failed';
    result := pg_temp.notification_admin_mutation('disableDevicePush',jsonb_build_object('id',f.device));
    assert exists(select from public.notification_preferences where (household_id,device_id)=(f.home,f.device) and not enabled),
        'Admin disable RPC setup failed';
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.actor,'session_id',device_session,'role','authenticated','is_anonymous',true,'aal','aal1')::text,true);
    set local role authenticated;
    result := public.report_push_permission(f.home,'default');
    reset role;
    perform pg_temp.require_notification(result @> '{"enabled":false,"permission":"default","subscribed":false}'
        and not exists(select from public.notification_subscriptions where (household_id,device_id)=(f.home,f.device)),
        'stale DevicePush permission sync must preserve admin opt-out',
        format('read %s; admin disabled; permission-only sync returned %s',stale,result));
    perform pg_temp.require_notification(to_regprocedure('public.set_push_enabled(uuid,boolean,text)') is null,
        'cached clients cannot call the old combined push endpoint', 'legacy RPC signature retired');
end;
$$;
do $$
declare
    f notification_fixture%rowtype; admin_session uuid := gen_random_uuid(); operation uuid := gen_random_uuid();
    rejected uuid := gen_random_uuid(); legacy uuid := gen_random_uuid(); original_revision bigint;
    payload jsonb; receipt jsonb; result jsonb; config jsonb; overview jsonb;
begin
    select * into f from notification_fixture;
    insert into auth.sessions(id,user_id) values(admin_session,f.admin_actor);
    perform set_config('request.jwt.claims',jsonb_build_object('sub',f.admin_actor,'session_id',admin_session,
        'role','authenticated','is_anonymous',false,'aal','aal2',
        'amr',jsonb_build_array(jsonb_build_object('method','totp')))::text,true);
    select revision into original_revision from public.households where id=f.home;
    payload := pg_temp.notification_rule_payload(true) || jsonb_build_object('id',null);
    set local role authenticated;
    result := public.mutate_notification_config(f.home,rejected,original_revision,'saveRule',
        payload || '{"startsOn":"10000-01-01"}');
    reset role;
    perform pg_temp.require_notification(result->>'error'='invalid_input'
        and not exists(select from dado_private.notification_operation_receipts where operation_id=rejected),
        'out-of-range rule date is rejected without a receipt', result::text);

    insert into public.notification_schedules(id,household_id,name,template_id,enabled,local_time,time_zone,recurrence,starts_on,
        send_condition,target,skip_kod_oca,skip_no_scheduled_tasks,skip_all_tasks_completed)
    values(legacy,f.home,'QA legacy date',f.template,true,'21:00','Europe/Belgrade','daily','10000-01-01',
        'incomplete_scheduled_tasks','authorized_devices_with_active_push',true,true,true);
    set local role authenticated;
    config := public.read_notification_config(f.home);
    overview := public.read_notification_overview(f.home);
    reset role;
    perform pg_temp.require_notification(exists(select from jsonb_array_elements(config->'rules') r
        where r->>'id'=legacy::text and r->>'startsOn'='10000-01-01') and overview->'nextByRule'->legacy::text='null'::jsonb,
        'legacy date remains readable for repair without an out-of-range next send', 'legacy rule and overview');
    result := pg_temp.notification_admin_mutation('saveRule',payload || jsonb_build_object('id',legacy,'startsOn',f.today));
    perform pg_temp.require_notification((select starts_on=f.today from public.notification_schedules where id=legacy),
        'legacy rule date can be repaired through the normal write', result::text);

    select revision into original_revision from public.households where id=f.home;
    payload := jsonb_build_object('id',f.device2);
    set local role authenticated;
    receipt := public.mutate_notification_config(f.home,operation,original_revision,'disableDevicePush',payload);
    reset role;
    update auth.users set banned_until=now()+interval '1 hour'
        where id=(select user_id from public.devices where id=f.device2);
    set local role authenticated;
    result := public.mutate_notification_config(f.home,operation,original_revision,'disableDevicePush',payload);
    reset role;
    perform pg_temp.require_notification(receipt->>'id'=f.device2::text and result=receipt
        and (select count(*)=1 from public.audit_logs where operation_id=operation),
        'committed Disable push replays after target becomes inactive', result::text);

    select revision into original_revision from public.households where id=f.home;
    rejected := gen_random_uuid();
    set local role authenticated;
    result := public.mutate_notification_config(f.home,rejected,original_revision,'disableDevicePush',payload);
    reset role;
    perform pg_temp.require_notification(result->>'error'='device_unauthorized'
        and not exists(select from public.audit_logs where operation_id=rejected)
        and not exists(select from dado_private.notification_operation_receipts where operation_id=rejected),
        'inactive Disable push target is definitively rejected without writes', result::text);
    perform set_config('request.jwt.claims','{}',true);
    set local role authenticated;
    result := public.mutate_notification_config(f.home,operation,original_revision,'disableDevicePush',payload);
    reset role;
    perform pg_temp.require_notification(result->>'error'='forbidden',
        'missing admin authority still denies Disable push', result::text);
end;
$$;
select name,passed,observed from notification_requirements;
select count(*) as required_assertions,count(*) filter(where passed) as passed,
    count(*) filter(where not passed) as failed from notification_requirements;
select exists(select from notification_requirements where not passed) as required_failures \gset
rollback;
\if :required_failures
do $$ begin raise exception 'Required notification behavior failures reproduced; all test writes already rolled back'; end $$;
\endif
