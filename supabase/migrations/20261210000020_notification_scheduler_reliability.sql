-- Earlier rule versions did not record their activation instant. Start their
-- catch-up window at migration time rather than guessing from created_at.
alter table public.notification_schedules
    add column activated_at timestamptz not null default statement_timestamp();

create function dado_private.stamp_notification_activation()
returns trigger language plpgsql set search_path = '' as $$
begin
    if tg_op = 'INSERT' then
        new.activated_at := clock_timestamp();
    elsif (new.version, new.enabled) is distinct from (old.version, old.enabled) then
        new.activated_at := clock_timestamp();
    end if;
    return new;
end;
$$;

create trigger stamp_notification_activation before insert or update on public.notification_schedules
for each row execute function dado_private.stamp_notification_activation();

create function dado_private.notification_zone_valid(p_zone text)
returns boolean language sql stable set search_path = '' as $$
    select exists (select from pg_catalog.pg_timezone_names where name = p_zone);
$$;

create or replace function public.enqueue_due_notifications()
returns void language plpgsql security definer set search_path = '' as $$
declare
    tick timestamptz := statement_timestamp();
    invalid_rule uuid;
begin
    for invalid_rule in
        with active as materialized (
            select s as rule, z.name as zone
            from public.notification_schedules s
            left join pg_catalog.pg_timezone_names z on z.name = s.time_zone
            where s.enabled and s.deleted_at is null and s.trigger_type = 'clock'
        ), due as (
            select (a.rule).*, local.day, slot.instant
            from active a
            cross join lateral (select (tick at time zone a.zone)::date as day) local
            cross join lateral (select case when a.zone is not null
                then dado_private.notification_slot(a.rule, local.day) end as instant) slot
            where slot.instant > tick - interval '5 minutes'
                and slot.instant <= tick and slot.instant >= (a.rule).activated_at
        ), locked_due as materialized (
            -- Serialize reservations with disable/delete. If configuration is
            -- in progress, a later tick can pick up a still-valid occurrence.
            select d.*
            from due d join public.notification_schedules s on s.id = d.id
                and s.version = d.version and s.activated_at = d.activated_at
            where s.enabled and s.deleted_at is null
            for share of s skip locked
        ), reserved as (
            insert into public.notification_outbox (
                household_id, device_id, kind, schedule_id, schedule_version, local_date, local_slot,
                template_id, scheduled_at, expires_at, available_at
            )
            select s.household_id, d.device_id, 'clock', s.id, s.version, s.day, s.local_time,
                s.template_id, s.instant, s.instant + interval '5 minutes', tick
            from locked_due s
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
        ), logged as (
            insert into public.notification_logs (household_id, outbox_id, device_id, kind, notification_name, scheduled_at)
            select r.household_id, r.id, r.device_id, r.kind, s.name, r.scheduled_at
            from reserved r join locked_due s on (s.household_id, s.id) = (r.household_id, r.schedule_id)
        )
        select (rule).id from active where zone is null
    loop
        raise warning 'Notification rule % skipped: invalid_time_zone', invalid_rule;
    end loop;
end;
$$;

create function dado_private.cancel_inactive_notification_work()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
    tick timestamptz := clock_timestamp();
begin
    with cancelled as (
        update public.notification_outbox
        set finalized_at = tick, claim_id = null, claim_until = null, subscription_version = null
        where (household_id, schedule_id) = (new.household_id, new.id)
            and finalized_at is null and not dispatch_started
        returning household_id, id
    )
    update public.notification_logs l
    set executed_at = tick, status = 'cancelled',
        reason_code = case when new.deleted_at is not null then 'schedule_deleted' else 'schedule_disabled' end
    from cancelled c where (l.household_id, l.outbox_id) = (c.household_id, c.id);
    return null;
end;
$$;

create trigger cancel_inactive_notification_work after update of enabled, deleted_at on public.notification_schedules
for each row when (not new.enabled or new.deleted_at is not null)
execute function dado_private.cancel_inactive_notification_work();

-- Reconcile unsent work left by disables/deletions before this migration.
update public.notification_schedules s set enabled = s.enabled
where not s.enabled and exists (
    select from public.notification_outbox o
    where (o.household_id, o.schedule_id) = (s.household_id, s.id)
        and o.finalized_at is null and not o.dispatch_started
);

create or replace function public.finish_notification_send(p_id uuid, p_claim uuid, p_result text, p_retry_seconds integer)
returns void language plpgsql security definer set search_path = '' as $$
declare
    work public.notification_outbox%rowtype;
    attempt_count integer;
    tick timestamptz;
    retry_at timestamptz;
    retry_allowed boolean;
    retry_block_reason text;
begin
    if p_result is null or p_result not in ('accepted', 'invalid_subscription', 'provider_rejected',
        'retryable_rejection', 'delivery_uncertain', 'destination_not_allowed', 'invalid_payload', 'expired') then
        raise exception 'invalid notification outcome';
    end if;

    if p_result = 'retryable_rejection' then
        -- A confirmed rejection may return the row to the unsent queue. Use
        -- the same rule -> outbox lock order as disable/delete.
        select case when s.deleted_at is not null then 'schedule_deleted'
                    when not s.enabled then 'schedule_disabled'
                    when s.version <> o.schedule_version then 'schedule_changed' end
        into retry_block_reason
        from public.notification_outbox o join public.notification_schedules s
            on (s.household_id, s.id) = (o.household_id, o.schedule_id)
        where o.id = p_id and o.claim_id = p_claim and o.dispatch_started and o.finalized_at is null
        for share of s;
    end if;

    select * into work from public.notification_outbox
    where id = p_id and claim_id = p_claim and dispatch_started and finalized_at is null for update;
    if not found then return; end if;
    tick := clock_timestamp();

    if p_result = 'invalid_subscription' then
        delete from public.notification_subscriptions
        where (household_id, device_id, updated_at) = (work.household_id, work.device_id, work.subscription_version);
    end if;
    select attempts into attempt_count from public.notification_logs
    where (household_id, outbox_id) = (work.household_id, work.id);
    retry_at := tick + make_interval(secs => greatest(60 * attempt_count, coalesce(p_retry_seconds, 0)));
    retry_allowed := p_result = 'retryable_rejection' and attempt_count < 3 and retry_at < work.expires_at;
    if not retry_allowed then retry_block_reason := null; end if;

    if retry_allowed and retry_block_reason is null then
        update public.notification_outbox set available_at = retry_at, claim_id = null, claim_until = null,
            dispatch_started = false, subscription_version = null where id = p_id;
        update public.notification_logs set status = 'scheduled', reason_code = 'retry_scheduled',
            retries = retries + 1, executed_at = tick
        where (household_id, outbox_id) = (work.household_id, work.id);
    else
        update public.notification_outbox set finalized_at = tick, claim_id = null, claim_until = null,
            subscription_version = null where id = p_id;
        update public.notification_logs set executed_at = tick,
            status = case when retry_block_reason is not null then 'cancelled'
                when p_result = 'accepted' then 'sent' when p_result = 'expired' then 'skipped' else 'failed' end,
            reason_code = case when retry_block_reason is not null then retry_block_reason
                when p_result = 'accepted' then null when p_result = 'retryable_rejection' then 'retry_exhausted' else p_result end
        where (household_id, outbox_id) = (work.household_id, work.id);
    end if;
end;
$$;

create or replace function dado_private.next_notification_slot(p_rule public.notification_schedules)
returns timestamptz language plpgsql stable set search_path = '' as $$
begin
    if not dado_private.notification_zone_valid(p_rule.time_zone) then return null; end if;
    -- Start at the first possible civil day; allow for a skipped DST slot.
    return (
        select min(slot.instant)
        from generate_series(0, case when p_rule.recurrence = 'once' then 0 else 14 end) n
        cross join lateral (select case when p_rule.recurrence = 'once' then p_rule.starts_on else
            greatest((statement_timestamp() at time zone p_rule.time_zone)::date, p_rule.starts_on) + n end as day) d
        cross join lateral (select dado_private.notification_slot(p_rule, d.day) as instant) slot
        where slot.instant > statement_timestamp()
    );
end;
$$;

create or replace function dado_private.prepare_notification_send(p_id uuid, p_claim uuid)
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
    clock_deadline timestamptz;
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
        elsif work.kind = 'clock' then
            if not dado_private.notification_zone_valid(rule.time_zone) then
                reason := 'invalid_time_zone';
            elsif work.local_date <> (clock_timestamp() at time zone rule.time_zone)::date then
                reason := 'expired';
            else
                clock_deadline := (work.local_date + 1)::timestamp at time zone rule.time_zone;
            end if;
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
    deadline := least(work.expires_at, subscription.expires_at, clock_deadline,
        case when work.kind <> 'test' then (today + 1)::timestamp at time zone home_zone end);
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

create or replace function public.preview_notification(p_household_id uuid, p_rule_id uuid, p_date date)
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
        if not dado_private.notification_zone_valid(rule.time_zone) then
            context.reason := 'invalid_time_zone';
        else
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
    end if;
    return jsonb_build_object('title', context.title, 'body', context.body,
        'reason', context.reason, 'nextOccurrence', next_slot);
end;
$$;

revoke execute on function dado_private.stamp_notification_activation(), dado_private.notification_zone_valid(text),
    dado_private.cancel_inactive_notification_work() from public, anon, authenticated, service_role;
