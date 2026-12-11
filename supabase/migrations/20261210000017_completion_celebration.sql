alter table dado_private.notification_completion_days enable row level security;
revoke all on dado_private.notification_completion_days from public, anon, authenticated, service_role;

create or replace function dado_private.enqueue_completion_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    occurred_at timestamptz := clock_timestamp();
    home_zone text;
    today date;
    deadline timestamptz;
begin
    if not new.completed or (tg_op = 'UPDATE' and old.completed) then return new; end if;

    -- The completion guard already advanced the household revision and holds
    -- its lock. Concurrent progress, mask and schedule writes serialize here.
    select time_zone into home_zone from public.households where id = new.household_id;
    today := (occurred_at at time zone home_zone)::date;
    if new.local_date <> today then return new; end if;

    -- The just-checked cell must be due, and all due cells must now be done.
    -- An empty or masked day has no eligible cells and cannot pass this check.
    if not exists (
        select from dado_private.report_cells(new.household_id, today, today, today, null) c
        where c.eligible
        having bool_or(c.task_id = new.task_id) and bool_and(c.completed is true)
    ) then return new; end if;

    -- Consume the first transition even if there are no recipients. Registering
    -- a device or changing a rule later must not make undo/redo a new event.
    insert into dado_private.notification_completion_days (child_key, local_date)
    select household_id, today from public.child_profiles where household_id = new.household_id
    on conflict do nothing;
    if not found then return new; end if;

    deadline := least(occurred_at + interval '5 minutes', (today + 1)::timestamp at time zone home_zone);
    if deadline <= occurred_at then return new; end if;

    with reserved as (
        insert into public.notification_outbox (
            household_id, device_id, kind, schedule_id, schedule_version, child_key, local_date,
            template_id, scheduled_at, created_at, expires_at, available_at
        )
        select distinct on (d.device_id) s.household_id, d.device_id, 'celebration', s.id, s.version,
            s.household_id, today, s.template_id, occurred_at, occurred_at, deadline, occurred_at
        from public.notification_schedules s
        cross join lateral dado_private.notification_devices(s.household_id) d
        where s.household_id = new.household_id and s.trigger_type = 'completion'
          and s.enabled and s.deleted_at is null
          and (d.expires_at is null or d.expires_at > occurred_at)
          and dado_private.notification_targets(s.household_id, s.id, s.target, d.device_id)
        order by d.device_id, s.created_at, s.id
        on conflict do nothing returning *
    )
    insert into public.notification_logs (household_id, outbox_id, device_id, kind, notification_name, scheduled_at)
    select r.household_id, r.id, r.device_id, r.kind, s.name, r.scheduled_at
    from reserved r join public.notification_schedules s on (s.household_id, s.id) = (r.household_id, r.schedule_id);

    -- The existing outbox insert trigger queues a best-effort worker wake.
    -- Both the wake and the delivery history become visible only at commit.
    return new;
end;
$$;
