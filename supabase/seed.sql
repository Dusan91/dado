-- Local fixtures only. Anonymous users are for SQL policy checks; there are no
-- pre-issued sessions or refresh tokens. Admin accounts use local email login.
with fixture_users (id, email, display_name) as (
    values
        ('10000000-0000-4000-8000-000000000001'::uuid, 'admin-a@example.test', 'Household A admin'),
        ('10000000-0000-4000-8000-000000000002', null, 'Household A paired device'),
        ('10000000-0000-4000-8000-000000000003', null, 'Household A revoked device'),
        ('10000000-0000-4000-8000-000000000004', null, 'Unpaired device'),
        ('10000000-0000-4000-8000-000000000005', 'admin-b@example.test', 'Household B admin'),
        ('10000000-0000-4000-8000-000000000006', null, 'Household B paired device')
), seeded_users as (
    insert into auth.users (
        instance_id, id, aud, role, email, encrypted_password, email_confirmed_at,
        raw_app_meta_data, raw_user_meta_data, created_at, updated_at, is_anonymous,
        confirmation_token, recovery_token, email_change, email_change_token_new
    )
    select '00000000-0000-0000-0000-000000000000', id, 'authenticated', 'authenticated', email,
           case when email is not null then extensions.crypt('Dado-Local-Only-2026!', extensions.gen_salt('bf')) end,
           case when email is not null then now() end,
           case when email is null then '{}'::jsonb else '{"provider":"email","providers":["email"]}'::jsonb end,
           jsonb_build_object('display_name', display_name), now(), now(), email is null, '', '', '', ''
    from fixture_users
    returning id
)
insert into public.profiles (user_id, display_name)
select f.id, f.display_name from fixture_users f join seeded_users u on u.id = f.id;

insert into auth.identities (provider_id, user_id, identity_data, provider, created_at, updated_at)
select id::text, id, jsonb_build_object('sub', id, 'email', email, 'email_verified', true),
       'email', now(), now()
from auth.users
where id in ('10000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000005');

insert into public.households (id, name) values
    ('20000000-0000-4000-8000-000000000001', 'Fixture household A'),
    ('20000000-0000-4000-8000-000000000002', 'Fixture household B');

insert into public.household_members (household_id, user_id, role) values
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'administrator'),
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000002', 'device'),
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000003', 'device'),
    ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000005', 'administrator'),
    ('20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000006', 'device');

insert into public.devices (id, household_id, user_id, name, paired_at, last_seen_at, revoked_at) values
    ('30000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000002', 'Fixture tablet A', now() - interval '7 days', now(), null),
    ('30000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001',
     '10000000-0000-4000-8000-000000000003', 'Revoked tablet A', now() - interval '7 days',
     now() - interval '1 day', now() - interval '1 day'),
    ('30000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002',
     '10000000-0000-4000-8000-000000000006', 'Fixture tablet B', now() - interval '7 days', now(), null);

insert into public.tasks (id, household_id) values
    ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001'),
    ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001'),
    ('40000000-0000-4000-8000-000000000003', '20000000-0000-4000-8000-000000000002');

with calendar as (select (now() at time zone 'Europe/Belgrade')::date as today)
insert into public.task_versions (
    household_id, task_id, effective_from, label, icon, sort_order, weekday_mask, is_active, is_archived
)
select t.household_id, t.id, today + v.day_offset, v.label, v.icon, v.sort_order, 127,
       v.is_active, v.is_archived
from calendar cross join (values
    ('40000000-0000-4000-8000-000000000001'::uuid, -14, 'Read', 'book', 0, true, false),
    ('40000000-0000-4000-8000-000000000001', -3, 'Read for 15 minutes', 'book', 1, true, false),
    ('40000000-0000-4000-8000-000000000002', -14, 'Water the plants', 'plant', 1, true, false),
    ('40000000-0000-4000-8000-000000000002', -5, 'Water the plants', 'plant', 1, false, false),
    ('40000000-0000-4000-8000-000000000002', -3, 'Water the plants', 'plant', 1, false, true),
    ('40000000-0000-4000-8000-000000000003', -14, 'Pack school bag', 'bag', 0, true, false)
) as v(task_id, day_offset, label, icon, sort_order, is_active, is_archived)
join public.tasks t on t.id = v.task_id;

insert into public.task_completions (household_id, task_id, local_date, completed, updated_by) values
    ('20000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001',
     (now() at time zone 'Europe/Belgrade')::date - 1, true, '10000000-0000-4000-8000-000000000001'),
    ('20000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002',
     (now() at time zone 'Europe/Belgrade')::date - 6, true, '10000000-0000-4000-8000-000000000001'),
    ('20000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000003',
     (now() at time zone 'Europe/Belgrade')::date - 1, false, '10000000-0000-4000-8000-000000000005');

insert into public.day_statuses (household_id, local_date, status) values
    ('20000000-0000-4000-8000-000000000001', (now() at time zone 'Europe/Belgrade')::date - 1, 'kod_oca');

insert into public.settings (household_id)
select id from public.households;

insert into public.child_profiles (household_id, display_name) values
    ('20000000-0000-4000-8000-000000000001', 'Fixture child A'),
    ('20000000-0000-4000-8000-000000000002', 'Fixture child B');

insert into public.pairing_codes (household_id, code_digest, issued_by, issued_at, expires_at, invalidated_at)
values (
    '20000000-0000-4000-8000-000000000001',
    extensions.hmac('invalidated seed fixture', 'local fixture key', 'sha256'),
    '10000000-0000-4000-8000-000000000001', now() - interval '1 day',
    now() - interval '1 day' + interval '5 minutes', now() - interval '1 day' + interval '4 minutes'
);

insert into public.audit_logs (household_id, actor_id, action, task_id) values
    ('20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
     'task.archive', '40000000-0000-4000-8000-000000000002');
