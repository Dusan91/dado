-- The child profile is household data, independent of Auth and device identities.
create table public.child_profiles (
    household_id uuid primary key references public.households (id),
    display_name text not null check (btrim(display_name) <> ''),
    created_at timestamptz not null default now()
);

-- Configuration only. Creating or enabling a schedule does not send anything.
create table public.notification_schedules (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households (id),
    name text not null check (btrim(name) <> ''),
    title text not null check (btrim(title) <> ''),
    message text not null check (btrim(message) <> ''),
    local_time time not null check (local_time < time '24:00'),
    time_zone text not null check (btrim(time_zone) <> ''),
    recurrence text not null check (recurrence = 'daily'),
    enabled boolean not null default false,
    send_condition text not null check (send_condition = 'incomplete_scheduled_tasks'),
    target text not null check (target = 'authorized_devices_with_active_push'),
    skip_kod_oca boolean not null,
    skip_no_scheduled_tasks boolean not null,
    skip_all_tasks_completed boolean not null,
    created_at timestamptz not null default now()
);

create index notification_schedules_household_idx on public.notification_schedules (household_id);

alter table public.child_profiles enable row level security;
alter table public.notification_schedules enable row level security;
revoke all on public.child_profiles, public.notification_schedules from public, anon, authenticated, service_role;
grant select, insert, update, delete on public.child_profiles, public.notification_schedules to service_role;

-- A one-time record that survives display-name changes and administrator removal.
-- The original administrator ID is historical, so this does not prevent removing that account.
create table dado_private.household_bootstrap (
    singleton boolean primary key default true check (singleton),
    household_id uuid not null references public.households (id),
    initial_admin_id uuid not null,
    created_at timestamptz not null default now()
);

alter table dado_private.household_bootstrap enable row level security;
revoke all on dado_private.household_bootstrap from public, anon, authenticated, service_role;
