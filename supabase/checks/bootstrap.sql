-- Run only on a disposable local database after a reset with --no-seed.
\set ON_ERROR_STOP on
set plpgsql.check_asserts = on;

do $$
begin
    assert not exists (select 1 from auth.users)
       and not exists (select 1 from public.households)
       and not exists (select 1 from dado_private.household_bootstrap),
        'Bootstrap check requires an empty, migrated database';
end;
$$;

-- A local Auth row for SQL policy verification. It has no login credential.
\set admin_user_id '10000000-0000-4000-8000-000000000010'
insert into auth.users (id, email, email_confirmed_at, is_anonymous)
values (:'admin_user_id', 'bootstrap-admin@example.test', now(), false);
insert into public.profiles (user_id, display_name) values (:'admin_user_id', 'Existing admin name');

\ir ../bootstrap.sql

do $$
declare
    home_id constant uuid := (select household_id from dado_private.household_bootstrap);
begin
    assert (select count(*) from public.households) = 1;
    assert exists (select 1 from public.households
                   where id = home_id and name = 'DADO' and time_zone = 'Europe/Belgrade');
    assert (select count(*) from auth.users) = 1;
    assert (select display_name from public.profiles) = 'Existing admin name';
    assert (select count(*) from public.household_members) = 1;
    assert exists (select 1 from public.household_members m
                   join dado_private.household_bootstrap b
                     on (m.household_id, m.user_id) = (b.household_id, b.initial_admin_id)
                   where m.role = 'administrator');
    assert (select display_name from public.child_profiles where household_id = home_id) = 'Danilo';
    assert (select values from public.settings where household_id = home_id)
        = '{"locale":"sr-Latn","theme":"system"}'::jsonb;
    assert (select count(*) from public.notification_schedules) = 4;
    assert (select array_agg(preset_key order by preset_key) from public.notification_schedules)
        = array['afternoon', 'celebration', 'evening', 'morning'];
    assert (select count(*) from public.notification_templates) = 4;
    assert exists (
        select 1 from public.notification_schedules where household_id = home_id
        and preset_key = 'evening' and name = 'Evening Reminder' and title = 'DADO — Vreme za proveru! 📋'
        and message = 'Da li si završio i popunio svoje obaveze?'
        and local_time = time '21:00' and time_zone = 'Europe/Belgrade' and recurrence = 'daily' and enabled
        and send_condition = 'incomplete_scheduled_tasks' and target = 'authorized_devices_with_active_push'
        and skip_kod_oca and skip_no_scheduled_tasks and skip_all_tasks_completed
    );
    assert (
        select count(*) from public.notification_schedules s
        join public.notification_templates t on (t.household_id, t.id) = (s.household_id, s.template_id)
        join (values
            ('morning', 'Morning Reminder', 'Dobro jutro! ☀️',
                'Spreman za novi dan i nove obaveze?', time '08:00', false),
            ('afternoon', 'Afternoon Reminder', 'Kako napreduješ? 🚀',
                'Proveri koje obaveze su ti još ostale.', time '16:00', false),
            ('evening', 'Evening Reminder', 'DADO — Vreme za proveru! 📋',
                'Da li si završio i popunio svoje obaveze?', time '21:00', true),
            ('celebration', 'Daily Completion Celebration', 'Bravo, Danilo! 🎉',
                'Završio si sve današnje obaveze. Ponosni smo na tebe! ❤️', null, true)
        ) as expected(key, name, title, body, local_time, enabled)
          on s.preset_key = expected.key
        where s.household_id = home_id and s.name = expected.name and t.name = expected.name
          and t.title = expected.title and t.body = expected.body
          and s.local_time is not distinct from expected.local_time and s.enabled = expected.enabled
          and s.target = 'authorized_devices_with_active_push' and s.deleted_at is null
          and s.skip_kod_oca and s.skip_no_scheduled_tasks
          and (
              (expected.key = 'celebration' and s.trigger_type = 'completion'
               and s.time_zone is null and s.recurrence is null and s.weekday_mask is null
               and s.send_condition = 'all_tasks_completed' and not s.skip_all_tasks_completed)
              or
              (expected.key <> 'celebration' and s.trigger_type = 'clock'
               and s.time_zone = 'Europe/Belgrade' and s.recurrence = 'daily' and s.weekday_mask = 127
               and s.send_condition = 'incomplete_scheduled_tasks' and s.skip_all_tasks_completed)
          )
          and s.starts_on is null and s.ends_on is null
    ) = 4, 'All four named notification presets must match their defaults';
    assert not has_table_privilege('authenticated', 'public.notification_schedules', 'insert,update,delete');
    assert not has_table_privilege('authenticated', 'dado_private.household_bootstrap', 'insert,update,delete');
end;
$$;

update public.households set name = 'Renamed household';
update public.child_profiles set display_name = 'Updated child name';
update public.settings set values = '{"locale":"sr-Latn","theme":"dark","custom":true}', updated_at = now();
update public.notification_schedules set name = 'Edited reminder', local_time = time '20:30', enabled = false
where preset_key = 'evening';
update public.notification_templates set title = 'Edited title', body = 'Edited body'
where id = (select template_id from public.notification_schedules where preset_key = 'evening');
create temporary table check_notification_schedules as select * from public.notification_schedules;
create temporary table check_notification_templates as select * from public.notification_templates;

\set first_household_id :bootstrap_household_id
\ir ../bootstrap.sql

select set_config('dado.check_first_household_id', :'first_household_id', false) as check_household_id
\gset

do $$
begin
    assert (select count(*) from public.households) = 1;
    assert (select id from public.households) = current_setting('dado.check_first_household_id')::uuid;
    assert (select name from public.households) = 'Renamed household';
    assert (select count(*) from public.household_members) = 1;
    assert (select display_name from public.profiles) = 'Existing admin name';
    assert (select display_name from public.child_profiles) = 'Updated child name';
    assert (select values from public.settings) = '{"locale":"sr-Latn","theme":"dark","custom":true}'::jsonb;
    assert (select count(*) from public.notification_schedules) = 4;
    assert exists (select 1 from public.notification_schedules
                    where preset_key = 'evening' and name = 'Edited reminder'
                      and local_time = time '20:30' and not enabled);
    assert not exists (
        (select * from public.notification_schedules except all select * from check_notification_schedules)
        union all
        (select * from check_notification_schedules except all select * from public.notification_schedules)
    ), 'Bootstrap rerun changed an edited or untouched notification schedule';
    assert not exists (
        (select * from public.notification_templates except all select * from check_notification_templates)
        union all
        (select * from check_notification_templates except all select * from public.notification_templates)
    ), 'Bootstrap rerun changed an edited or untouched notification template';
end;
$$;

\echo 'Bootstrap defaults and rerun preservation verified'
