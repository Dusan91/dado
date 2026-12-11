-- The weekly client needs a one-shot signal, separate from the idempotent receipt.
create function public.set_completion_with_reward(
    p_household_id uuid, p_task_id uuid, p_date text, p_desired boolean,
    p_observed_token text, p_operation_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
set datestyle = 'ISO, YMD'
as $$
declare
    principal uuid := auth.uid();
    local_day date := dado_private.weekly_date(p_date);
    zone text;
    was_incomplete boolean := false;
    result jsonb;
begin
    if principal is null then
        return jsonb_build_object('error', 'unauthenticated');
    end if;
    if not dado_private.has_live_session() or not exists (
        select from dado_private.accessible_households(false) h(id) where h.id = p_household_id
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;

    -- Use the same lock as completion and calendar writes to establish causality.
    select time_zone into zone from public.households where id = p_household_id for update;
    if not found or not dado_private.has_live_session() or not exists (
        select from dado_private.accessible_households(false) h(id) where h.id = p_household_id
    ) then
        return jsonb_build_object('error', 'forbidden');
    end if;
    if p_desired and p_task_id is not null and local_day = (clock_timestamp() at time zone zone)::date and not exists (
        select from dado_private.completion_receipts
        where (household_id, actor_id, operation_id) = (p_household_id, principal, p_operation_id)
    ) then
        select exists (
            select from dado_private.report_cells(p_household_id, local_day, local_day, local_day, p_task_id)
            where eligible and completed is false
        ) into was_incomplete;
    end if;

    result := public.set_completion(
        p_household_id, p_task_id, p_date, p_desired, p_observed_token, p_operation_id
    );
    if was_incomplete and result ->> 'status' = 'committed'
        and local_day = (clock_timestamp() at time zone zone)::date
        and not exists (
            select from dado_private.report_cells(p_household_id, local_day, local_day, local_day, null)
            where eligible and completed is false
        ) then
        return result || jsonb_build_object('completedDay', true);
    end if;
    return result;
end;
$$;

revoke execute on function public.set_completion_with_reward(uuid, uuid, text, boolean, text, uuid)
    from public, anon, authenticated, service_role;
grant execute on function public.set_completion_with_reward(uuid, uuid, text, boolean, text, uuid)
    to authenticated;
