# Local notification acceptance — `local-notification-acceptance`

Run: **2026-12-10**. **Tested backend scenarios pass; full feature acceptance remains incomplete.** No production resources or real push providers were used. Admin-screen interactions, visual celebration and real notification receipt were not validated.

## Isolation and evidence

- Disposable project/container: `dado-notification-qa` / `supabase_db_dado-notification-qa`.
- Shadow/API/database/Studio/mail/analytics ports: `58320/58321/58322/58323/58324/58327`.
- Evidence directory: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-notification-qa`.
- Existing `dado`, `dado-infra-16` and `dado-validation-local` stacks were not reset or migrated.
- Migration, seed and bootstrap contents matched the checkout at **2026-12-10T16:13:07.067Z**. `source-provenance.json` records SHA-256 fingerprints; this checkout has no Git metadata.
- Only the disposable worker's provider destination was changed: the actual encrypted request goes to a controlled local HTTP server instead of the allowed provider. Its database RPCs, endpoint validation, encryption, response classification and finalization remained intact. The exact single-site transport replacement was verified against source.

## Executed checks

| Check | Actual result |
| --- | --- |
| Clean migration replay | Passed: migrations **00–22**, both seeded and empty reset paths. |
| Bootstrap defaults and second bootstrap | Passed: morning **08:00 disabled**, afternoon **16:00 disabled**, evening **21:00 enabled**, completion celebration **enabled**. Exact preset copy, conditions, targets and skip flags verified. Full schedule/template rows remained unchanged after editing and rerunning bootstrap. |
| Populated upgrade | Passed: seeded **00–08**, bootstrapped, edited evening name/title/body/time/enabled, settings and child name, then applied **09–22** in order. All **three complete completion-row JSON values** and selected edited fields matched before/after. Edited evening remained disabled at 20:30; newly provisioned morning/afternoon remained disabled and celebration enabled. Final clean reset restored CLI migration history before worker tests. |
| Existing notification SQL plus added coverage | Passed: **96/96 baseline**, **31/31 required-behavior assertions**, rollback completed. Final log: `logs/notifications-final.log`. |
| Real concurrent final writes | Passed twice: **6/6 assertions plus two cleanup postconditions**, observed actual overlapping household-lock wait, one celebration reservation, no multiplication after undo/redo. Final log: `logs/concurrency-final.log`. |
| Schema, pairing and weekly regression suites | Passed before and after worker tests; final `logs/{schema,pairing,weekly}-final.log`. |
| Build/typecheck and lint | Passed. Build output was outside the checkout; existing `dist/` preserved. |
| Actual built service-worker/link harness | Passed: **41 assertions**, including valid/invalid/duplicate/leap/legacy dates, dated push routing, same-origin safety, focusing/navigating an existing view, closed-window fallback and leaving admin/recovery/pairing views alone. Synthetic events, not physical taps. Log: `logs/pwa.log`. |

### Management, preview, preferences and history

The SQL suite now also exercises authorized template creation/editing, disabled 21:00 rule creation, configuration reads, rule deletion, draft variable rendering and disabled-rule reasons. It rejects an unknown template variable and invalid history date.

Test requests reserve exactly once on replay and enforce rate limits. History combines inclusive date, status, device and type filters; skipped rows expose reasons. An additional protected history check queried the actual controlled worker's accepted test and eleven failed clock outcomes.

Existing regression checks passed for activation/version catch-up boundaries, template edits, DST spring gaps and first fall-fold occurrence, weekday/range/once recurrence, stale work/claims, expired/prior-day reservations, pre-send authorization/target/subscription revalidation, immediate disable/delete cancellation, in-flight uncertainty, superseded retry prevention and per-device opt-out. Permission-only reporting preserved an intervening administrator opt-out; the old combined RPC is absent.

These are backend/RPC checks with simulated live-session AAL2 fixtures, **not fresh administrator login/MFA or browser form acceptance**.

### §14.1 outcome coverage

| Required outcome | Executed evidence |
| --- | --- |
| Complete before the evening reminder | Confirmed completion reserves celebration; subsequent reminder preparation skips with `all_tasks_completed`. |
| Unfinished obligations | Incomplete context is eligible; reminder work prepares and can finalize accepted; no completion event exists before the complete transition. |
| Complete after an already-needed reminder | Fixture accepts clock work before the final completion, which then creates celebration reservations. Controlled integration separately sends a reminder before completing the task and observes trigger-woken celebration acceptance. |
| Masked day | Reminder preparation skips with `masked_day`; no eligible completion event is consumed. |
| No scheduled obligations | Preparation skips with `no_tasks_due`; no celebration event is consumed. |
| Complete again after undo/redo | SQL, committed concurrent-writer fixtures and controlled worker integration retain one event/reservation per recipient; no second celebration. |

The 21:00 default and its winter/summer UTC offsets were asserted. Before/after-21:00 behavior was tested through state ordering and scheduler helpers, **not by waiting for a real 21:00 tick or changing the database clock**. DST coverage is deterministic, not an unattended DST soak.

## Actual Cron / Edge / controlled transport

`worker_acceptance.py` and `transport.py` in the evidence directory executed the real one-minute Cron job, Vault wake, `pg_net`, Edge HTTP handler and database enqueue/claim/prepare/finish path.

- A bounded **65-second wait** observed automatic Cron invocation; HTTP response records contained **204**.
- Valid due work proceeded despite an enabled invalid-zone legacy rule. Separately queued invalid-zone work completed as **skipped / invalid_time_zone / zero attempts**, with worker HTTP **204**.
- The local server observed encrypted `aes128gcm` bodies. No allowed-provider URL was contacted.
- **201** became `sent`; **404/410** became `invalid_subscription` and retired current subscriptions.
- **429/503** scheduled retries, honoring a **65-second Retry-After** minimum. Advancing only retry availability exercised attempts two and three: terminal `retry_exhausted`, **three attempts/two retries**.
- A **300-second Retry-After** exceeded the remaining window and produced terminal `retry_exhausted` without retry.
- **500** and a connection closed without response became terminal `delivery_uncertain`, without retry.
- **400** and **307** became `provider_rejected`; redirects were not followed.
- Disallowed destinations and malformed encryption keys became `destination_not_allowed` / `invalid_payload`, without contacting the local transport.
- Committing a final completion woke Edge independently of the minute tick; one selected recipient reached `sent`. Committed undo/redo left one reservation.
- An authorized `request_notification_test` likewise woke Edge and reached `sent`; actual history filters and failure reasons passed.
- Wrong/missing authorization returned **401**; an authenticated GET returned **405**.

Principal logs: `logs/worker-acceptance-extended.log`, `logs/worker-first-results.json`, `logs/worker-retry-results.json`, `logs/worker-backoff.log`, `logs/cron-evidence.log`, `logs/worker-celebration.log`, `logs/worker-test-history.log`, `logs/worker-queued-invalid.log`, `logs/transport.log`.

**Transport boundary:** `sent` here means the controlled server accepted the encrypted HTTP request. No real provider accepted a push, no browser decrypted one, and no physical device received or tapped a notification.

## Errors, limits and cleanup

- Context7 returned a monthly-quota error; current external documentation could not be checked. Existing project commands and APIs were used.
- Initial Cron setup correctly refused insecure queue permissions. Revoking public access as extension owner then also removed the local `postgres` worker's inherited access, causing `pg_net` permission errors. Explicit operator-only queue/response privileges restored operation; application roles remained denied. The README now documents identifying and preserving the actual operator/worker grants and checking effective privileges. No application security check was bypassed.
- An attempted `SET ROLE supabase_admin` from `postgres` was denied; the local extension-owner connection was used instead. An initial gateway alias was replaced with the documented project-specific container hostname.
- One rerun hit unique fake endpoint collisions; fixture endpoints were made run-specific and the next run passed.
- A later supplemental worker request received gateway 503 after the test servers exited. Restarting only the disposable servers allowed the queued-invalid-rule assertion to pass.
- Direct SQL upgrade verifies migration contents, not CLI history insertion. A subsequent full reset replayed all migrations normally.
- Browser rule/template forms, preview/test buttons, history UI, visual/confetti celebration, closed-app behavior, actual device preferences and real-provider delivery remain unrun. No whole-feature or production acceptance is granted by these backend passes.
- Cleanup completed: removed this run's Vault wake secrets, terminated its transport/serve processes and stopped only `dado-notification-qa` with `stop --no-backup`. Existing stacks remained running. Source, scripts, build and logs are retained; the evidence directory is mode 700 and secret files mode 600. Do not publish local secret files or raw startup logs.

## Test changes

- `supabase/checks/notifications.sql`: added management/preview/test/history assertions and explicit 21:00 winter/summer offset checks.
- `supabase/checks/notifications_concurrency.py`: accepts `NOTIFICATION_TEST_CONTAINER`, retaining its existing default.
- No application or production migration changes.

## Backlog reconciliation follow-up

The historical [`reconcile-backlog-closeout` ledger](acceptance-report.md#backlog-reconciliation--reconcile-backlog-closeout) left B11, B13 and V04–V05 open at the time. The mounted follow-up below supplies the combined B11 scenario and original V04 matrix. See the [execution matrix](execution-matrix.md) for the current disposition.

On **2026-12-11**, the inspected disposable `dado-validation-local` target was restricted through its `supabase_admin` extension-owner connection. Before the change, queue and response access came from `PUBLIC`; the wake function and Cron job were owned/run by `postgres`, and `net.http_post` was owned by `supabase_admin`. The operator revoked application and `PUBLIC` table grants on the queue, response and decrypted Vault view, and explicitly preserved the formerly inherited queue/response privileges for `postgres`; its existing Vault grant was retained. Effective table checks for all seven table privileges and protected header/decrypted-value column checks denied `anon`, `authenticated`, `authenticator` and `service_role`; no explicit column ACLs were present. Both identified owners retained queue/response privileges, and `postgres` retained Vault SELECT. No worker Vault entries existed at inspection, and none were provisioned by this change.

This is privilege evidence only: authorized worker operation, unauthorized invocation denial and Cron dispatch **after** the restriction remain unverified on this target. Historical controlled transport on `dado-notification-qa` does not clear those checks. Five-panel UI, real provider/device receipt and independent machine-disconnected operation remain unverified; this update renews none of the earlier evidence.

### Independent pre-provisioning check — 2026-12-11 08:55 UTC

**Provisioning blocked on `dado-validation-local`.** The database checks passed, but the worker endpoint did not demonstrate authentication denial.

| Live check | Redacted result |
| --- | --- |
| Application access | The README effective table/column privilege query returned zero rows. Under each of `anon`, `authenticated`, `authenticator` and `service_role`, zero-row reads of both header columns and the decrypted Vault value were denied (`42501`), without retrieving data. None had EXECUTE on the private wake function. |
| Operator and Cron | `postgres` owned the wake function and ran the active Cron job; `supabase_admin` owned `net.http_post`. All 30 expected queue, response and Vault privilege checks passed across the two roles. |
| Worker database operations | `service_role` executed enqueue, claim, prepare and finish in a rolled-back transaction. Claim returned zero work items; prepare and finish used nonexistent identifiers. The other three application roles lacked EXECUTE on all four RPCs. This verifies permissions, not delivery. |
| Unauthorized HTTP invocation | POSTs to `127.0.0.1:57321/functions/v1/notification-worker` with missing and invalid bearer credentials both returned **503**, not the worker's expected **401**. No Edge Runtime container was listed for this project. |

Neither named worker Vault entry existed; no credentials were provisioned or grants changed. Restore the controlled worker endpoint and repeat both HTTP probes on this target before provisioning. End-to-end Cron dispatch remains unverified.

### Dashboard management follow-up — 2026-12-11

[`verify-notification-management`](notification-management-qa.md) exercised all five mounted notification panels and the primary Devices push controls against a separate disposable backend. Thirty-nine distinct assertions passed across resumed runs, including legacy-zone repair, exact substitutions in both template fields, conditions/targets/event configuration, preview/test actions, filtered/paginated history, timed-preset deletion, immediate cancellation reasons, retained history and no recreation after bootstrap/reload. This supersedes the earlier **unrun dashboard-management checks only**; it does not establish physical-device receipt, real-provider delivery or whole-feature acceptance.

The [`task-notifications` reconciliation](notification-management-qa.md#task-notifications-reconciliation) preserves those results and tracks the separate rejected-recipient and draft-navigation fixes. The `dado-validation-local` authorization and Cron reruns (B13) and physical installation, delivery and taps (V05) remain separate gates.
