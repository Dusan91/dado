create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table public.households (
    id uuid primary key default gen_random_uuid(),
    name text not null check (btrim(name) <> ''),
    time_zone text not null default 'Europe/Belgrade',
    revision bigint not null default 0 check (revision >= 0),
    created_at timestamptz not null default now()
);

create table public.profiles (
    user_id uuid primary key references auth.users (id) on delete cascade,
    display_name text not null check (btrim(display_name) <> ''),
    created_at timestamptz not null default now()
);

create table public.household_members (
    household_id uuid not null references public.households (id),
    user_id uuid not null references public.profiles (user_id),
    role text not null check (role in ('administrator', 'device')),
    created_at timestamptz not null default now(),
    primary key (household_id, user_id),
    unique (household_id, user_id, role)
);

create index household_members_user_idx on public.household_members (user_id, household_id);

create table public.devices (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    user_id uuid not null unique,
    member_role text generated always as ('device'::text) stored,
    name text not null check (btrim(name) <> ''),
    paired_at timestamptz not null default now(),
    last_seen_at timestamptz check (last_seen_at >= paired_at),
    revoked_at timestamptz check (revoked_at >= paired_at),
    unique (household_id, id),
    foreign key (household_id, user_id, member_role)
        references public.household_members (household_id, user_id, role)
);

create table public.tasks (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null references public.households (id),
    deleted_on date check (isfinite(deleted_on)),
    created_at timestamptz not null default now(),
    unique (household_id, id)
);

create table public.task_versions (
    household_id uuid not null,
    task_id uuid not null,
    effective_from date not null check (isfinite(effective_from)),
    label text not null check (btrim(label) <> ''),
    icon text not null check (btrim(icon) <> ''),
    sort_order integer not null check (sort_order >= 0),
    -- Bit 0 is Monday, bit 6 is Sunday.
    weekday_mask integer not null check (weekday_mask between 0 and 127),
    is_active boolean not null,
    is_archived boolean not null,
    primary key (household_id, task_id, effective_from),
    foreign key (household_id, task_id) references public.tasks (household_id, id)
);

create table public.task_completions (
    household_id uuid not null,
    task_id uuid not null,
    local_date date not null check (isfinite(local_date)),
    completed boolean not null,
    updated_by uuid not null,
    updated_at timestamptz not null default now(),
    write_token uuid not null default gen_random_uuid(),
    primary key (household_id, task_id, local_date),
    foreign key (household_id, task_id) references public.tasks (household_id, id),
    foreign key (household_id, updated_by) references public.household_members (household_id, user_id)
);

create index task_completions_household_date_idx
    on public.task_completions (household_id, local_date);
create index task_completions_updated_by_idx
    on public.task_completions (household_id, updated_by);

create table public.day_statuses (
    household_id uuid not null references public.households (id),
    local_date date not null check (isfinite(local_date)),
    status text not null check (status = 'kod_oca'),
    primary key (household_id, local_date)
);

create table public.pairing_codes (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    code_digest bytea not null unique check (octet_length(code_digest) = 32),
    issued_by uuid not null,
    issuer_role text generated always as ('administrator'::text) stored,
    issued_at timestamptz not null default now(),
    expires_at timestamptz not null check (expires_at > issued_at),
    invalidated_at timestamptz check (invalidated_at >= issued_at),
    consumed_at timestamptz check (consumed_at >= issued_at and consumed_at < expires_at),
    consumed_by_device_id uuid,
    check ((consumed_at is null) = (consumed_by_device_id is null)),
    check (consumed_at is null or invalidated_at is null),
    foreign key (household_id, issued_by, issuer_role)
        references public.household_members (household_id, user_id, role),
    foreign key (household_id, consumed_by_device_id) references public.devices (household_id, id)
);

-- Replacing a code invalidates any unresolved predecessor, including expired rows.
create unique index pairing_codes_one_unresolved_idx on public.pairing_codes (household_id)
    where consumed_at is null and invalidated_at is null;
create index pairing_codes_household_issuer_idx on public.pairing_codes (household_id, issued_by);
create index pairing_codes_consumed_device_idx
    on public.pairing_codes (household_id, consumed_by_device_id)
    where consumed_by_device_id is not null;

create table public.settings (
    household_id uuid primary key references public.households (id),
    values jsonb not null default '{}'::jsonb check (jsonb_typeof(values) = 'object'),
    updated_at timestamptz not null default now()
);

create table public.audit_logs (
    id uuid primary key default gen_random_uuid(),
    household_id uuid not null,
    actor_id uuid not null,
    action text not null check (btrim(action) <> ''),
    operation_id uuid,
    task_id uuid,
    device_id uuid,
    created_at timestamptz not null default now(),
    foreign key (household_id, actor_id) references public.household_members (household_id, user_id),
    foreign key (household_id, task_id) references public.tasks (household_id, id),
    foreign key (household_id, device_id) references public.devices (household_id, id),
    unique (household_id, actor_id, operation_id)
);

create index audit_logs_household_created_idx on public.audit_logs (household_id, created_at desc, id);
create index audit_logs_task_idx on public.audit_logs (household_id, task_id) where task_id is not null;
create index audit_logs_device_idx on public.audit_logs (household_id, device_id) where device_id is not null;

-- Supabase projects can inherit API grants for new public tables.
do $$
declare
    table_name text;
begin
    foreach table_name in array array[
        'households', 'profiles', 'household_members', 'devices', 'tasks', 'task_versions',
        'task_completions', 'day_statuses', 'pairing_codes', 'settings', 'audit_logs'
    ] loop
        execute format('alter table public.%I enable row level security', table_name);
        execute format('revoke all on public.%I from public, anon, authenticated, service_role', table_name);
        execute format('grant select, insert, update, delete on public.%I to service_role', table_name);
    end loop;
end;
$$;

revoke insert, update, delete on public.task_versions from service_role;
revoke insert, update, delete on public.tasks from service_role;
revoke delete on public.task_completions, public.devices from service_role;
revoke update, delete on public.audit_logs from service_role;
