-- Authorize joining the private Realtime topic. Delivery of Postgres Changes
-- is independently checked by the household_revisions SELECT policy.
create policy household_revision_channel_join on realtime.messages
    for select to authenticated
    using (
        extension = 'broadcast'
        and (select realtime.topic()) in (
            select 'household-revisions:' || h.id::text
            from dado_private.accessible_households(false) h(id)
        )
    );
