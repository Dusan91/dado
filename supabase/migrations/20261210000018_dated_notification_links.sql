-- Keep the existing send authorization and claim barrier. Attach the date of
-- the reserved delivery in the household calendar, not the clock rule's zone.
alter function public.prepare_notification_send(uuid, uuid) set schema dado_private;
revoke execute on function dado_private.prepare_notification_send(uuid, uuid) from service_role;

create function public.prepare_notification_send(p_id uuid, p_claim uuid)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    delivery jsonb;
    household_date date;
begin
    delivery := dado_private.prepare_notification_send(p_id, p_claim);
    if delivery is null then return null; end if;

    select (o.scheduled_at at time zone h.time_zone)::date into strict household_date
    from public.notification_outbox o join public.households h on h.id = o.household_id
    where o.id = p_id and o.claim_id = p_claim;

    return delivery || jsonb_build_object('date', to_char(household_date, 'YYYY-MM-DD'));
end;
$$;

revoke all on function public.prepare_notification_send(uuid, uuid) from public, anon, authenticated;
grant execute on function public.prepare_notification_send(uuid, uuid) to service_role;
