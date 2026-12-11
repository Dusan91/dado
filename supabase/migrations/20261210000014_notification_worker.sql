create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

alter table public.notification_outbox add column dispatch_started boolean not null default false,
    add column subscription_version timestamptz;
alter table public.notification_logs add column retries integer not null default 0 check (retries >= 0);
create index notification_subscriptions_expiry_idx on public.notification_subscriptions (expires_at)
    where expires_at is not null;
create index notification_outbox_expiry_idx on public.notification_outbox (expires_at)
    where finalized_at is null;

-- Prefer the first occurrence of an ambiguous slot. A missing civil time has
-- no round-trip candidate. This also prevents a missed first fold being sent in
-- the second fold an hour later.
create function dado_private.notification_instant(p_local timestamp, p_zone text)
returns timestamptz language sql stable set search_path = '' as $$
    select min(candidate)
    from (values (p_local at time zone p_zone),
        (((p_local - interval '1 day') at time zone p_zone) + interval '24 hours')) as slots(candidate)
    where candidate at time zone p_zone = p_local;
$$;

create function dado_private.notification_devices(p_household uuid)
returns setof public.notification_subscriptions language sql stable set search_path = '' as $$
    select s.*
    from public.notification_subscriptions s
    join public.notification_preferences p using (household_id, device_id)
    join public.devices d on (d.household_id, d.id) = (s.household_id, s.device_id)
    join public.household_members m on (m.household_id, m.user_id) = (d.household_id, d.user_id)
    join auth.users u on u.id = d.user_id
    where s.household_id = p_household and p.enabled and p.permission = 'granted'
      and (s.expires_at is null or s.expires_at > statement_timestamp())
      and d.revoked_at is null and m.role = 'device' and u.is_anonymous is true
      and u.deleted_at is null and (u.banned_until is null or u.banned_until <= statement_timestamp());
$$;

create function dado_private.notification_targets(p_household uuid, p_schedule uuid, p_target text, p_device uuid)
returns boolean language sql stable set search_path = '' as $$
    select p_target = 'authorized_devices_with_active_push' or exists (
        select from public.notification_schedule_devices
        where (household_id, schedule_id, device_id) = (p_household, p_schedule, p_device)
    );
$$;

create function dado_private.notification_slot(p_rule public.notification_schedules, p_date date)
returns timestamptz language sql stable set search_path = '' as $$
    select dado_private.notification_instant(p_date + p_rule.local_time, p_rule.time_zone)
    where p_rule.trigger_type = 'clock'
      and (p_rule.starts_on is null or p_date >= p_rule.starts_on)
      and (p_rule.ends_on is null or p_date <= p_rule.ends_on)
      and (p_rule.recurrence <> 'once' or p_rule.starts_on = p_date)
      and (p_rule.weekday_mask & (1 << (extract(isodow from p_date)::integer - 1))) <> 0;
$$;

create function public.enqueue_due_notifications()
returns void language sql security definer set search_path = '' as $$
    with due as (
        select s.*, local.day, slot.instant
        from public.notification_schedules s
        cross join lateral (select (statement_timestamp() at time zone s.time_zone)::date as day) local
        cross join lateral (select dado_private.notification_slot(s, local.day) as instant) slot
        where s.enabled and s.deleted_at is null and s.trigger_type = 'clock'
          and slot.instant > statement_timestamp() - interval '5 minutes'
          and slot.instant <= statement_timestamp()
    ), reserved as (
        insert into public.notification_outbox (
            household_id, device_id, kind, schedule_id, schedule_version, local_date, local_slot,
            template_id, scheduled_at, expires_at, available_at
        )
        select s.household_id, d.device_id, 'clock', s.id, s.version, s.day, s.local_time,
            s.template_id, s.instant, s.instant + interval '5 minutes', statement_timestamp()
        from due s
        cross join lateral dado_private.notification_devices(s.household_id) d
        where dado_private.notification_targets(s.household_id, s.id, s.target, d.device_id)
          and not exists (
              select from public.notification_outbox o where o.kind = 'clock'
              and (o.household_id, o.schedule_id, o.local_date, o.local_slot, o.device_id) =
                  (s.household_id, s.id, s.day, s.local_time, d.device_id)
          )
        order by s.instant, s.id, d.device_id
        limit 256
        on conflict do nothing
        returning *
    )
    insert into public.notification_logs (household_id, outbox_id, device_id, kind, notification_name, scheduled_at)
    select r.household_id, r.id, r.device_id, r.kind, s.name, r.scheduled_at
    from reserved r join due s on (s.household_id, s.id) = (r.household_id, r.schedule_id);
$$;

-- One event per child and day, even when no devices were eligible at the first
-- transition. This key also prevents undo/redo from picking up newly added devices.
create table dado_private.notification_completion_days (
    child_key uuid references public.child_profiles(household_id),
    local_date date,
    primary key (child_key, local_date)
);

create function dado_private.enqueue_completion_notification()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    occurred_at timestamptz := clock_timestamp();
    today date;
begin
    if not new.completed or (tg_op = 'UPDATE' and old.completed) then return new; end if;
    select (occurred_at at time zone time_zone)::date into today from public.households where id = new.household_id;
    if today <> new.local_date or exists (
        select from public.day_statuses where (household_id, local_date) = (new.household_id, today)
    ) or not exists (
        select from dado_private.report_cells(new.household_id, today, today, today, new.task_id)
        where eligible
    ) or exists (
        select from dado_private.report_cells(new.household_id, today, today, today, null)
        where eligible and not completed
    ) then return new; end if;

    insert into dado_private.notification_completion_days (child_key, local_date)
    select household_id, today from public.child_profiles where household_id = new.household_id
    on conflict do nothing;
    if not found then return new; end if;

    with reserved as (
        insert into public.notification_outbox (
            household_id, device_id, kind, schedule_id, schedule_version, child_key, local_date,
            template_id, scheduled_at, expires_at, available_at
        )
        select distinct on (d.device_id) s.household_id, d.device_id, 'celebration', s.id, s.version,
            s.household_id, today, s.template_id, occurred_at, occurred_at + interval '5 minutes', occurred_at
        from public.notification_schedules s
        cross join lateral dado_private.notification_devices(s.household_id) d
        where s.household_id = new.household_id and s.trigger_type = 'completion'
          and s.enabled and s.deleted_at is null
          and dado_private.notification_targets(s.household_id, s.id, s.target, d.device_id)
        order by d.device_id, s.created_at, s.id
        on conflict do nothing returning *
    )
    insert into public.notification_logs (household_id, outbox_id, device_id, kind, notification_name, scheduled_at)
    select r.household_id, r.id, r.device_id, r.kind, s.name, r.scheduled_at
    from reserved r join public.notification_schedules s on (s.household_id, s.id) = (r.household_id, r.schedule_id);
    return new;
end;
$$;

create trigger enqueue_completion_notification after insert or update of completed on public.task_completions
for each row execute function dado_private.enqueue_completion_notification();

create function public.claim_notification_work(p_limit integer)
returns table (id uuid, claim_id uuid)
language plpgsql security definer set search_path = '' as $$
declare
    tick timestamptz := clock_timestamp();
begin
    delete from public.notification_subscriptions s using (
        select household_id, device_id from public.notification_subscriptions
        where expires_at <= tick order by expires_at limit 256 for update skip locked
    ) expired where (s.household_id, s.device_id) = (expired.household_id, expired.device_id);

    with expired as (
        select o.id from public.notification_outbox o
        where finalized_at is null and (claim_until is null or claim_until <= tick)
          and (expires_at <= tick or dispatch_started)
        order by expires_at limit 256 for update skip locked
    ), finalized as (
        update public.notification_outbox o set finalized_at = tick, claim_id = null, claim_until = null,
            subscription_version = null
        from expired e where o.id = e.id
        returning o.household_id, o.id, o.dispatch_started
    )
    update public.notification_logs l set executed_at = tick,
        status = case when f.dispatch_started then 'failed' else 'skipped' end,
        reason_code = case when f.dispatch_started then 'delivery_uncertain' else 'expired' end
    from finalized f where (l.household_id, l.outbox_id) = (f.household_id, f.id);

    return query
    with queued as (
        select o.id from public.notification_outbox o
        where finalized_at is null and available_at <= tick and expires_at > tick
          and (claim_until is null or claim_until <= tick) and not dispatch_started
        order by available_at, o.id limit greatest(0, least(coalesce(p_limit, 0), 8)) for update skip locked
    ), claimed as (
        update public.notification_outbox o
        set claim_id = gen_random_uuid(), claim_until = tick + interval '30 seconds'
        from queued q where o.id = q.id returning o.household_id, o.id, o.claim_id
    )
    update public.notification_logs l set status = 'processing', reason_code = null
    from claimed c where (l.household_id, l.outbox_id) = (c.household_id, c.id)
    returning c.id, c.claim_id;
end;
$$;

-- A single pass avoids reinterpreting a variable token contained in a value.
create function dado_private.render_notification(p_copy text, p_values jsonb)
returns text language sql immutable set search_path = '' as $$
    select string_agg(case when pieces[2] is null then pieces[1] else p_values ->> pieces[2] end, '' order by n)
    from regexp_matches(p_copy, '(\{\{([a-z_]+)\}\}|[^{]+|\{)', 'g') with ordinality as parts(pieces, n);
$$;

create function dado_private.notification_context(
    p_household uuid, p_date date, p_today date, p_rule public.notification_schedules,
    p_template public.notification_templates
)
returns table (title text, body text, reason text)
language plpgsql stable set search_path = '' as $$
declare
    child_name text;
    due bigint;
    done bigint;
    masked boolean;
    data jsonb;
begin
    select display_name into child_name from public.child_profiles where household_id = p_household;
    -- A preview on a future date can see planned occurrences, but no future completions.
    select d.masked, count(*) filter (where c.eligible), count(*) filter (where c.eligible and c.completed)
    into masked, due, done
    from dado_private.report_days(p_household, p_date, p_date) d
    left join lateral dado_private.report_cells(p_household, p_date, p_date, greatest(p_date, p_today), null) c on true
    group by d.masked;

    reason := case
        when child_name is null then 'missing_child'
        when not p_rule.enabled or p_rule.deleted_at is not null then 'schedule_changed'
        when masked and p_rule.skip_kod_oca then 'masked_day'
        when due = 0 and p_rule.skip_no_scheduled_tasks then 'no_tasks_due'
        when due > 0 and done = due and p_rule.skip_all_tasks_completed then 'all_tasks_completed'
        when p_rule.send_condition = 'incomplete_scheduled_tasks' and done >= due then 'condition_not_met'
        when p_rule.send_condition = 'no_tasks_completed' and (due = 0 or done <> 0) then 'condition_not_met'
        when p_rule.send_condition = 'all_tasks_completed' and (due = 0 or done <> due) then 'condition_not_met'
    end;
    title := p_template.title;
    body := p_template.body;
    if not p_template.legacy_literal and child_name is not null then
        data := jsonb_build_object('name', child_name, 'total_tasks', due, 'completed_tasks', done,
            'remaining_tasks', due - done, 'completion_percentage', coalesce(round(100 * done::numeric / nullif(due, 0)), 0),
            'date', to_char(p_date, 'DD.MM.YYYY.'),
            'day_name', (array['ponedeljak', 'utorak', 'sreda', 'četvrtak', 'petak', 'subota', 'nedelja'])[extract(isodow from p_date)::integer]);
        if strpos(title || body, '{{streak}}') > 0 then
            data := data || jsonb_build_object('streak',
                dado_private.reward_summary(p_household, p_date, p_date, least(p_date, p_today)) -> 'currentStreak');
        end if;
        title := dado_private.render_notification(title, data);
        body := dado_private.render_notification(body, data);
    end if;
    return next;
end;
$$;

create function public.preview_notification(p_household_id uuid, p_rule_id uuid, p_date date)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
    rule public.notification_schedules%rowtype;
    template public.notification_templates%rowtype;
    today date;
    first_date date;
    next_slot timestamptz;
    context record;
begin
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return '{"error":"forbidden"}';
    end if;
    if p_date is null or not isfinite(p_date) or p_date not between date '0001-01-01' and date '9999-12-31' then
        return '{"error":"invalid_input"}';
    end if;
    select * into rule from public.notification_schedules
    where (household_id, id) = (p_household_id, p_rule_id) and deleted_at is null;
    if not found then return '{"error":"forbidden"}'; end if;
    select * into template from public.notification_templates
    where (household_id, id) = (p_household_id, rule.template_id);
    select (statement_timestamp() at time zone time_zone)::date into today from public.households where id = p_household_id;
    select * into context from dado_private.notification_context(p_household_id, p_date, today, rule, template);
    if rule.enabled and rule.trigger_type = 'clock' then
        first_date := greatest((statement_timestamp() at time zone rule.time_zone)::date, rule.starts_on);
        -- Two weeks cover a weekly slot lost to the spring-forward gap.
        if first_date <= date '9999-12-31' then
            select min(slot.instant) into next_slot from generate_series(0, 14) day(offset_days)
            cross join lateral (select dado_private.notification_slot(rule, first_date + day.offset_days) as instant) slot
            where slot.instant > statement_timestamp();
        end if;
        if dado_private.notification_slot(rule, p_date) is null then
            context.reason := coalesce(context.reason, 'not_scheduled');
        end if;
    end if;
    return jsonb_build_object('title', context.title, 'body', context.body,
        'reason', context.reason, 'nextOccurrence', next_slot);
end;
$$;

create function public.prepare_notification_send(p_id uuid, p_claim uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    work public.notification_outbox%rowtype;
    rule public.notification_schedules%rowtype;
    template public.notification_templates%rowtype;
    subscription public.notification_subscriptions%rowtype;
    home_zone text;
    today date;
    reason text;
    tick timestamptz;
    deadline timestamptz;
    title text;
    body text;
begin
    -- Match the household -> device order of configuration and revocation.
    select h.time_zone into home_zone from public.households h
    join public.notification_outbox o on o.household_id = h.id
    where o.id = p_id and o.claim_id = p_claim for share of h;
    select * into work from public.notification_outbox
    where id = p_id and claim_id = p_claim and not dispatch_started and finalized_at is null for update;
    if not found or work.claim_until <= clock_timestamp() then return null; end if;
    today := (clock_timestamp() at time zone home_zone)::date;

    if work.expires_at <= clock_timestamp()
        or (work.kind <> 'test' and (work.scheduled_at at time zone home_zone)::date <> today) then
        reason := 'expired';
    elsif work.kind <> 'test' then
        select * into rule from public.notification_schedules
        where (household_id, id) = (work.household_id, work.schedule_id);
        if not found or not rule.enabled or rule.deleted_at is not null or rule.version <> work.schedule_version then
            reason := 'schedule_changed';
        elsif not dado_private.notification_targets(work.household_id, rule.id, rule.target, work.device_id) then
            reason := 'device_not_targeted';
        elsif work.kind = 'clock' and work.local_date <> (clock_timestamp() at time zone rule.time_zone)::date then
            reason := 'expired';
        end if;
    elsif not exists (
        select from public.household_members m join auth.users u on u.id = m.user_id
        where (m.household_id, m.user_id) = (work.household_id, work.requested_by)
          and m.role = 'administrator' and u.is_anonymous is false
          and nullif(btrim(u.email), '') is not null and u.email_confirmed_at is not null
          and u.deleted_at is null and (u.banned_until is null or u.banned_until <= clock_timestamp())
    ) then
        reason := 'requester_unauthorized';
    end if;

    if reason is null then
        select * into template from public.notification_templates
        where (household_id, id) = (work.household_id, work.template_id);
        select c.title, c.body, c.reason into title, body, reason
        from dado_private.notification_context(work.household_id, today, today, rule, template) c;
        if work.kind = 'test' and reason = 'missing_child' then
            reason := null;
        end if;
    end if;

    if reason is null then
        -- Render the template, but only approved public copy may leave the
        -- server. Arbitrary free-form text can contain names or family details.
        if (title, body) not in (
            ('DADO — Vreme za proveru! 📋', 'Da li si završio i popunio svoje obaveze?'),
            ('Dobro jutro! ☀️', 'Spreman za novi dan i nove obaveze?'),
            ('Kako napreduješ? 🚀', 'Proveri koje obaveze su ti još ostale.')
        ) or not template.legacy_literal and (strpos(template.title, '{{') > 0 or strpos(template.body, '{{') > 0) then
            title := 'DADO';
            body := case work.kind when 'test' then 'Probno obaveštenje.'
                when 'celebration' then 'Bravo! 🎉' else 'Otvori aplikaciju da pogledaš obaveze.' end;
        end if;

        if dado_private.lock_active_notification_device(work.household_id, work.device_id) is null or not exists (
            select from public.devices d join public.household_members m using (household_id, user_id)
            where (d.household_id, d.id) = (work.household_id, work.device_id) and m.role = 'device'
        ) then
            reason := 'device_unauthorized';
        else
            select * into subscription from dado_private.notification_devices(work.household_id) d
            where d.device_id = work.device_id;
            if not found then reason := 'push_unavailable'; end if;
        end if;
    end if;

    tick := clock_timestamp();
    deadline := least(work.expires_at, subscription.expires_at,
        case when work.kind <> 'test' then (today + 1)::timestamp at time zone home_zone end,
        case when work.kind = 'clock' then (work.local_date + 1)::timestamp at time zone rule.time_zone end);
    if work.claim_until <= tick then return null; end if;
    if deadline <= tick then reason := 'expired'; end if;
    if reason is not null then
        update public.notification_outbox set finalized_at = tick, claim_id = null, claim_until = null where id = p_id;
        update public.notification_logs set status = 'skipped', reason_code = reason, executed_at = tick
        where (household_id, outbox_id) = (work.household_id, work.id);
        return null;
    end if;

    -- After this barrier, even an abandoned lease may have sent a request.
    update public.notification_outbox set dispatch_started = true, subscription_version = subscription.updated_at,
        claim_until = tick + interval '30 seconds' where id = p_id;
    update public.notification_logs set attempts = attempts + 1, rendered_title = title, rendered_body = body
    where (household_id, outbox_id) = (work.household_id, work.id);
    return jsonb_build_object('endpoint', subscription.endpoint, 'keys',
        jsonb_build_object('p256dh', subscription.p256dh, 'auth', subscription.auth_secret),
        'title', title, 'body', body, 'expiresAt', deadline);
end;
$$;

create function public.finish_notification_send(p_id uuid, p_claim uuid, p_result text, p_retry_seconds integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
    work public.notification_outbox%rowtype;
    attempt_count integer;
    tick timestamptz := clock_timestamp();
    retry_at timestamptz;
begin
    if p_result is null or p_result not in ('accepted', 'invalid_subscription', 'provider_rejected',
        'retryable_rejection', 'delivery_uncertain', 'destination_not_allowed', 'invalid_payload', 'expired') then
        raise exception 'invalid notification outcome';
    end if;
    select * into work from public.notification_outbox
    where id = p_id and claim_id = p_claim and dispatch_started and finalized_at is null for update;
    if not found then return; end if;

    if p_result = 'invalid_subscription' then
        delete from public.notification_subscriptions
        where (household_id, device_id, updated_at) = (work.household_id, work.device_id, work.subscription_version);
    end if;
    select attempts into attempt_count from public.notification_logs
    where (household_id, outbox_id) = (work.household_id, work.id);
    retry_at := tick + make_interval(secs => greatest(60 * attempt_count, coalesce(p_retry_seconds, 0)));

    if p_result = 'retryable_rejection' and attempt_count < 3 and retry_at < work.expires_at then
        update public.notification_outbox set available_at = retry_at, claim_id = null, claim_until = null,
            dispatch_started = false, subscription_version = null where id = p_id;
        update public.notification_logs set status = 'scheduled', reason_code = 'retry_scheduled',
            retries = retries + 1, executed_at = tick
        where (household_id, outbox_id) = (work.household_id, work.id);
    else
        update public.notification_outbox set finalized_at = tick, claim_id = null, claim_until = null,
            subscription_version = null where id = p_id;
        update public.notification_logs set executed_at = tick,
            status = case p_result when 'accepted' then 'sent' when 'expired' then 'skipped' else 'failed' end,
            reason_code = case p_result when 'accepted' then null when 'retryable_rejection' then 'retry_exhausted' else p_result end
        where (household_id, outbox_id) = (work.household_id, work.id);
    end if;
end;
$$;

-- Vault contains the function base URL and a dedicated invocation secret; no
-- external transport is enabled merely by applying migrations.
create function dado_private.wake_notification_worker()
returns void language sql security definer set search_path = '' as $$
    select net.http_post(
        url := rtrim(base.decrypted_secret, '/') || '/functions/v1/notification-worker',
        headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || token.decrypted_secret),
        timeout_milliseconds := 55000
    )
    from vault.decrypted_secrets base cross join vault.decrypted_secrets token
    where base.name = 'notification_worker_base_url' and token.name = 'notification_worker_secret'
      and length(token.decrypted_secret) >= 32
      -- Local extension objects are owned by supabase_admin, not the migration
      -- role. Refuse to enqueue credentials until the operator restricts access.
      and not exists (
          select from (values ('anon'), ('authenticated'), ('authenticator'), ('service_role')) as roles(name)
          where has_table_privilege(roles.name, 'net.http_request_queue', 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
             or has_column_privilege(roles.name, 'net.http_request_queue', 'headers', 'SELECT, INSERT, UPDATE')
             or has_table_privilege(roles.name, 'vault.decrypted_secrets', 'SELECT')
             or has_column_privilege(roles.name, 'vault.decrypted_secrets', 'decrypted_secret', 'SELECT')
      );
$$;

create function dado_private.wake_for_notification_insert()
returns trigger language plpgsql set search_path = '' as $$
begin
    if exists (select from new_work where kind in ('celebration', 'test')) then
        perform dado_private.wake_notification_worker();
    end if;
    return null;
exception when others then
    -- The outbox is durable; a failed best-effort wake is recovered by Cron.
    return null;
end;
$$;

create trigger wake_for_notification_insert after insert on public.notification_outbox
referencing new table as new_work for each statement execute function dado_private.wake_for_notification_insert();

select cron.schedule('dado-notification-worker', '* * * * *', 'select dado_private.wake_notification_worker()');

revoke execute on function dado_private.notification_instant(timestamp, text),
    dado_private.notification_devices(uuid), dado_private.notification_targets(uuid, uuid, text, uuid),
    dado_private.notification_slot(public.notification_schedules, date),
    dado_private.enqueue_completion_notification(), dado_private.render_notification(text, jsonb),
    dado_private.notification_context(uuid, date, date, public.notification_schedules, public.notification_templates),
    dado_private.wake_notification_worker(), dado_private.wake_for_notification_insert(),
    public.enqueue_due_notifications(), public.claim_notification_work(integer),
    public.prepare_notification_send(uuid, uuid), public.finish_notification_send(uuid, uuid, text, integer),
    public.preview_notification(uuid, uuid, date)
    from public, anon, authenticated, service_role;
grant execute on function public.enqueue_due_notifications(), public.claim_notification_work(integer),
    public.prepare_notification_send(uuid, uuid), public.finish_notification_send(uuid, uuid, text, integer)
    to service_role;
grant execute on function public.preview_notification(uuid, uuid, date) to authenticated;
