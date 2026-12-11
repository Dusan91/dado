-- Run explicitly with psql as the database owner. See README.md.
\set ON_ERROR_STOP on
\if :{?admin_user_id}
\else
    \set admin_user_id ''
\endif

begin isolation level read committed;
set local search_path = '';
lock table dado_private.household_bootstrap in exclusive mode;

-- psql quotes the operator input as a literal.
select set_config('dado.bootstrap_admin_id', :'admin_user_id', true) as bootstrap_admin_id
\gset

do $$
declare
    admin_id constant uuid := nullif(current_setting('dado.bootstrap_admin_id'), '')::uuid;
    home_id uuid;
    original_admin_id uuid;
begin
    if admin_id is null then
        raise exception 'Pass the explicitly authorized Auth user UUID with -v admin_user_id=...';
    end if;

    perform 1 from auth.users
    where id = admin_id
      and is_anonymous is false
      and nullif(btrim(email), '') is not null
      and email_confirmed_at is not null
      and deleted_at is null
      and (banned_until is null or banned_until <= now())
    for update;
    if not found then
        raise exception 'The authorized administrator must be an existing, active, verified email user';
    end if;

    if exists (select 1 from public.household_members where user_id = admin_id and role = 'device') then
        raise exception 'A device identity cannot be provisioned as the administrator';
    end if;

    select household_id, initial_admin_id into home_id, original_admin_id
    from dado_private.household_bootstrap where singleton;

    if found then
        if original_admin_id <> admin_id then
            raise exception 'Bootstrap already ran with a different administrator';
        end if;
    else
        if exists (select 1 from public.households where lower(btrim(name)) = 'dado') then
            raise exception 'A DADO household already exists without a bootstrap record';
        end if;

        insert into public.households (name) values ('DADO') returning id into home_id;
        insert into public.profiles (user_id, display_name) values (admin_id, 'Dušan Milenković')
        on conflict (user_id) do nothing;
        insert into public.household_members (household_id, user_id, role)
        values (home_id, admin_id, 'administrator');
        insert into public.child_profiles (household_id, display_name) values (home_id, 'Danilo');
        insert into public.settings (household_id, values) values (home_id, '{"locale":"sr-Latn","theme":"system"}');
        insert into public.notification_schedules (
            household_id, name, title, message, local_time, time_zone, recurrence, enabled,
            send_condition, target, skip_kod_oca, skip_no_scheduled_tasks, skip_all_tasks_completed
        ) values (
            home_id, 'Evening Reminder', 'DADO — Vreme za proveru! 📋',
            'Da li si završio i popunio svoje obaveze?', time '21:00', 'Europe/Belgrade', 'daily', true,
            'incomplete_scheduled_tasks', 'authorized_devices_with_active_push', true, true, true
        );
        insert into dado_private.household_bootstrap (household_id, initial_admin_id) values (home_id, admin_id);
    end if;

    perform set_config('dado.bootstrap_household_id', home_id::text, true);
    -- Bind the exact subject for the shared membership check below.
    -- Bootstrap verifies provisioning; runtime access also requires a live TOTP session.
    perform set_config('request.jwt.claim.sub', admin_id::text, true);
end;
$$;

do $$
declare
    home_id constant uuid := current_setting('dado.bootstrap_household_id')::uuid;
begin
    if home_id not in (select dado_private.verified_admin_households()) then
        raise exception 'The original administrator does not have a verified DADO membership';
    end if;
end;
$$;

select current_setting('dado.bootstrap_household_id') as bootstrap_household_id
\gset
commit;
\echo 'DADO administrator membership verified for household' :bootstrap_household_id
