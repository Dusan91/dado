alter table public.audit_logs
    add column details jsonb check (jsonb_typeof(details) = 'object');

create table dado_private.calendar_operation_receipts (
    household_id uuid not null,
    actor_id uuid not null,
    operation_id uuid not null,
    expected_revision bigint not null check (expected_revision >= 0),
    kind text not null,
    payload jsonb not null check (jsonb_typeof(payload) = 'object'),
    receipt jsonb not null check (jsonb_typeof(receipt) = 'object'),
    primary key (household_id, actor_id, operation_id),
    foreign key (household_id, actor_id, operation_id)
        references public.audit_logs (household_id, actor_id, operation_id)
);

alter table dado_private.calendar_operation_receipts enable row level security;
revoke all on dado_private.calendar_operation_receipts from public, anon, authenticated, service_role;

-- Reordering and management date lookups span tasks in a household.
create index task_versions_household_effective_idx
    on public.task_versions (household_id, effective_from, task_id);

create function public.mutate_calendar(
    p_household_id uuid, p_operation_id uuid, p_expected_revision bigint, p_kind text, p_payload jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    principal uuid := auth.uid();
    home public.households%rowtype;
    previous dado_private.calendar_operation_receipts%rowtype;
    today date;
    first_date date;
    last_date date;
    end_date date;
    day_status text;
    target_task_id uuid;
    task_ids uuid[] := '{}';
    applicable_ids uuid[];
    payload_keys text[];
    version_fields constant text[] := array['label', 'icon', 'order', 'weekdays', 'active'];
    invalid jsonb := jsonb_build_object('error', 'invalid_input');
    forbidden jsonb := jsonb_build_object('error', 'forbidden');
    conflict jsonb := jsonb_build_object('error', 'conflict');
    item jsonb;
    weekday_mask integer;
    position integer := 0;
    archived boolean;
    task_version dado_private.task_schedule%rowtype;
    result jsonb;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    if not exists (select from dado_private.accessible_households(true) h(id) where h.id = p_household_id) then
        return forbidden;
    end if;

    select * into home from public.households where id = p_household_id for update;
    if not found or not exists (
        select from dado_private.accessible_households(true) h(id) where h.id = p_household_id
    ) then
        return forbidden;
    end if;

    select * into previous from dado_private.calendar_operation_receipts r
    where (r.household_id, r.actor_id, r.operation_id) = (p_household_id, principal, p_operation_id);
    if found then
        if (p_expected_revision, p_kind, p_payload) = (previous.expected_revision, previous.kind, previous.payload) then
            return previous.receipt;
        end if;
        return conflict;
    end if;
    if p_operation_id is null or p_expected_revision is null or p_expected_revision < 0
        or jsonb_typeof(p_payload) is distinct from 'object' then
        return invalid;
    end if;
    if exists (
        select from public.audit_logs a
        where (a.household_id, a.actor_id, a.operation_id) = (p_household_id, principal, p_operation_id)
    ) or exists (
        select from dado_private.completion_receipts r
        where (r.household_id, r.actor_id, r.operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        return conflict;
    end if;
    if p_expected_revision <> home.revision then
        return conflict || jsonb_build_object('revision', home.revision);
    end if;

    payload_keys := case p_kind
        when 'create' then version_fields || array['effectiveDate']
        when 'edit' then version_fields || array['taskId', 'effectiveDate']
        when 'archive' then array['taskId', 'effectiveDate']
        when 'restore' then array['taskId', 'effectiveDate']
        when 'delete' then array['taskId', 'effectiveDate']
        when 'reorder' then array['taskIds', 'effectiveDate']
        when 'setDayStatus' then array['firstDate', 'lastDate', 'status']
    end;
    if payload_keys is null or p_payload - payload_keys <> '{}'::jsonb then
        return invalid;
    end if;

    if p_kind = 'setDayStatus' then
        first_date := dado_private.weekly_date(p_payload ->> 'firstDate');
        last_date := dado_private.weekly_date(p_payload ->> 'lastDate');
        day_status := p_payload ->> 'status';
        if first_date is null or last_date is null or first_date > last_date
            or not (p_payload ? 'status') or (day_status is not null and day_status <> 'kod_oca') then
            return invalid;
        end if;

        if day_status is null then
            delete from public.day_statuses s
            where s.household_id = p_household_id and s.local_date between first_date and last_date;
        else
            insert into public.day_statuses (household_id, local_date, status)
            select p_household_id, first_date + d.offset_days, day_status
            from generate_series(0, last_date - first_date) d(offset_days)
            where not exists (
                select from public.day_statuses s
                where (s.household_id, s.local_date) = (p_household_id, first_date + d.offset_days)
            );
        end if;
    else
        today := (clock_timestamp() at time zone home.time_zone)::date;
        first_date := case when p_payload ? 'effectiveDate'
            then dado_private.weekly_date(p_payload ->> 'effectiveDate') else today end;
        if first_date is null or first_date < today then
            return invalid;
        end if;

        if p_kind in ('edit', 'archive', 'restore', 'delete') then
            if not coalesce(pg_input_is_valid(p_payload ->> 'taskId', 'uuid'), false) then
                return invalid;
            end if;
            target_task_id := (p_payload ->> 'taskId')::uuid;
            if not exists (select from public.tasks t where (t.household_id, t.id) = (p_household_id, target_task_id)) then
                return forbidden;
            end if;
            task_ids := array[target_task_id];
            select s.* into task_version from dado_private.task_schedule s
            where (s.household_id, s.task_id) = (p_household_id, target_task_id)
                and s.effective_from <= first_date and (s.effective_until is null or first_date < s.effective_until);
            if not found and p_kind <> 'delete' then
                return invalid;
            end if;
        end if;

        if p_kind in ('create', 'edit') then
            if (p_kind = 'create' and not (p_payload ?& version_fields))
                or (p_kind = 'edit' and not (p_payload ?| version_fields)) then
                return invalid;
            end if;
            if (p_payload ? 'label' and (jsonb_typeof(p_payload -> 'label') <> 'string'
                    or (p_payload ->> 'label') !~ '[^[:space:]]'))
                or (p_payload ? 'icon' and (jsonb_typeof(p_payload -> 'icon') <> 'string'
                    or (p_payload ->> 'icon') !~ '[^[:space:]]'))
                or (p_payload ? 'order' and (jsonb_typeof(p_payload -> 'order') <> 'number'
                    or (p_payload ->> 'order') !~ '^[0-9]+$'
                    or not pg_input_is_valid(p_payload ->> 'order', 'integer')))
                or (p_payload ? 'active' and jsonb_typeof(p_payload -> 'active') <> 'boolean') then
                return invalid;
            end if;

            if p_payload ? 'weekdays' then
                if jsonb_typeof(p_payload -> 'weekdays') <> 'array' then
                    return invalid;
                end if;
                weekday_mask := 0;
                for item in select jsonb_array_elements(p_payload -> 'weekdays') loop
                    if jsonb_typeof(item) <> 'number' or item::text !~ '^[1-7]$' then
                        return invalid;
                    end if;
                    if (weekday_mask & (1 << (item::integer - 1))) <> 0 then
                        return invalid;
                    end if;
                    weekday_mask := weekday_mask | (1 << (item::integer - 1));
                end loop;
            end if;
            if p_kind = 'create' then
                target_task_id := gen_random_uuid();
                task_ids := array[target_task_id];
            end if;
            perform dado_private.set_task_version(p_household_id, target_task_id,
                coalesce(btrim(p_payload ->> 'label'), task_version.label),
                coalesce(btrim(p_payload ->> 'icon'), task_version.icon),
                coalesce((p_payload ->> 'order')::integer, task_version.sort_order),
                coalesce(weekday_mask, task_version.weekday_mask),
                coalesce((p_payload ->> 'active')::boolean, task_version.is_active),
                coalesce(task_version.is_archived, false), first_date, p_kind = 'create');
            last_date := task_version.effective_until - 1;
        elsif p_kind in ('archive', 'restore') then
            archived := p_kind = 'archive';
            if archived = task_version.is_archived then
                return invalid;
            end if;
            -- Lifecycle changes flow across presentation/schedule versions until
            -- the next planned lifecycle transition or permanent deletion.
            select least(t.deleted_on, (
                select min(v.effective_from) from public.task_versions v
                where (v.household_id, v.task_id) = (p_household_id, target_task_id)
                    and v.effective_from > first_date and v.is_archived = archived
            )) into end_date
            from public.tasks t where (t.household_id, t.id) = (p_household_id, target_task_id);
            perform dado_private.set_task_version(p_household_id, target_task_id, task_version.label, task_version.icon,
                task_version.sort_order, task_version.weekday_mask, task_version.is_active, archived, first_date);
            update public.task_versions v set is_archived = archived
            where (v.household_id, v.task_id) = (p_household_id, target_task_id)
                and v.effective_from > first_date and (end_date is null or v.effective_from < end_date);
            last_date := end_date - 1;
        elsif p_kind = 'delete' then
            if exists (
                select from public.tasks t where (t.household_id, t.id) = (p_household_id, target_task_id)
                    and t.deleted_on is not null
            ) then
                return invalid;
            end if;
            perform dado_private.end_task(p_household_id, target_task_id, first_date);
        else
            if jsonb_typeof(p_payload -> 'taskIds') is distinct from 'array' then
                return invalid;
            end if;
            for item in select jsonb_array_elements(p_payload -> 'taskIds') loop
                if jsonb_typeof(item) <> 'string' or not pg_input_is_valid(item #>> '{}', 'uuid') then
                    return invalid;
                end if;
                task_ids := array_append(task_ids, (item #>> '{}')::uuid);
            end loop;
            select array(select s.task_id from dado_private.task_schedule s
                where s.household_id = p_household_id and s.effective_from <= first_date
                    and (s.effective_until is null or first_date < s.effective_until)) into applicable_ids;
            if cardinality(task_ids) <> cardinality(applicable_ids)
                or not (applicable_ids <@ task_ids and task_ids <@ applicable_ids) then
                return invalid;
            end if;
            foreach target_task_id in array task_ids loop
                select s.* into strict task_version from dado_private.task_schedule s
                where (s.household_id, s.task_id) = (p_household_id, target_task_id)
                    and s.effective_from <= first_date and (s.effective_until is null or first_date < s.effective_until);
                if task_version.sort_order <> position then
                    perform dado_private.set_task_version(p_household_id, target_task_id, task_version.label, task_version.icon,
                        position, task_version.weekday_mask, task_version.is_active, task_version.is_archived, first_date);
                end if;
                -- If any interval is open-ended the combined impact is too.
                if position = 0 then
                    last_date := task_version.effective_until - 1;
                elsif last_date is not null then
                    last_date := case when task_version.effective_until is not null
                        then greatest(last_date, task_version.effective_until - 1) end;
                end if;
                position := position + 1;
            end loop;
        end if;
    end if;

    -- The calendar primitives and row guards advance the same revision. Even
    -- requests with no row changes get a revision and a durable receipt.
    if (select revision from public.households where id = p_household_id) = home.revision then
        perform dado_private.advance_calendar(p_household_id);
    end if;
    select jsonb_build_object('revision', h.revision, 'taskIds', task_ids,
        'firstDate', first_date, 'lastDate', last_date)
    into result from public.households h where h.id = p_household_id;
    insert into public.audit_logs (household_id, actor_id, operation_id, action, task_id, details)
    values (p_household_id, principal, p_operation_id,
        case when p_kind = 'setDayStatus' then 'day_status.set' else 'task.' || p_kind end,
        case when p_kind <> 'reorder' then target_task_id end,
        case when p_kind = 'setDayStatus' then result || jsonb_build_object('status', day_status) else result end);
    insert into dado_private.calendar_operation_receipts
        (household_id, actor_id, operation_id, expected_revision, kind, payload, receipt)
    values (p_household_id, principal, p_operation_id, p_expected_revision, p_kind, p_payload, result);
    return result;
exception when check_violation then
    -- The task primitives also check the household date at the write boundary
    -- in case a request crosses midnight after its initial validation.
    if first_date < (clock_timestamp() at time zone home.time_zone)::date and p_kind <> 'setDayStatus' then
        return invalid;
    end if;
    raise;
end;
$$;

revoke execute on function public.mutate_calendar(uuid, uuid, bigint, text, jsonb)
    from public, anon, authenticated, service_role;
grant execute on function public.mutate_calendar(uuid, uuid, bigint, text, jsonb) to authenticated;
