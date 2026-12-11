# Authentication, offline synchronization, and lifecycle QA

## V02 continuation — 2026-12-11, 10:38 UTC

**Not accepted: reproducible mounted enrollment-privacy defect; physical and
fully integrated lifecycle cases remain open.** This section supersedes the
older result counts below for this execution. Application code was not changed.

| Current check | Result |
| --- | --- |
| Live integration, final run at 10:37:55 UTC | 36/36 passed |
| Chrome adapter/offline checks at 10:29:28 UTC | 39/39 passed |
| New mounted current-source checks at 10:38:18 UTC | 18 passed, 2 failed |
| Root typecheck and lint | Passed |
| New mounted runner syntax | Passed |
| `weekly.sql` | Setup failed: `ERROR: Server household today`; seed device remains revoked |

### Identity and evidence

- Rechecked container label `dado-accept-current`, container
  `supabase_db_dado-accept-current`, API `http://127.0.0.1:58321`, and 24 applied
  migrations (`20261210000000`–`20261210000023`). Migration 24 is not applied.
- Mounted checks used a separate current-source server at
  `http://localhost:5881`, configured with that target's public API settings,
  and a fresh isolated Chrome profile. They do **not** validate the older
  production assets served at port 5173. Auth/offline source hashes are recorded
  in [mounted evidence](auth-offline-mounted-evidence.json) and matched a final
  readback. Other concurrent edits triggered CSS/notification HMR; this was not
  a frozen-build or visual acceptance run. The QA server was stopped afterward.
- [Final live evidence](auth-lifecycle-integration-evidence.json),
  [adapter evidence](auth-offline-browser-evidence.json), and
  [independent enrollment reproduction](auth-offline-enrollment-v02-evidence.json).
- Earlier live attempts are retained, not silently counted as passes:
  [first attempt](auth-lifecycle-integration-v02-first-evidence.json) had 32
  passes and four failures: `signed logout revision subscription ready`,
  `signed logout positive revision delivery`,
  `signed expiry positive revision delivery`, and
  `signed live control positive revision delivery`.
  [Retry](auth-lifecycle-integration-v02-retry-evidence.json) verified identity
  then failed `Anonymous fixture signup failed (504)`. The final independent
  run had all subscription-readiness and positive-delivery controls pass.
  Cause of the transient target failures is not established.

### Newly exercised mounted behavior

- Real signed device sessions rendered an isolated private task. Persisted-page
  hide/show events with an expired **local access deadline** invoked actual
  refresh, rotated the token, retained the principal, and restored the task.
- Actual signed local logout and an expired `auth.sessions.not_after` each
  concealed the task after a resume check and kept it concealed after reload.
  These are not natural JWT-expiry or physical sleep tests.
- The actual mounted `AdminAuth` component, with controlled enrollment/access
  responses and a synthetic non-secret setup key, reproduced both privacy
  failures: the key remains in the rendered DOM after hidden visibility and
  during delayed resume validation. It disappears only after the denied
  response. Reproduced independently in admin-only and full mounted runs.
- Queued denial/regrant, dependent tabs, restart recovery, long-sleep deadline,
  and Belgrade midnight/DST reran successfully in the existing **adapter**
  harness. Their RPC/feed remain controlled, not mounted live-backend proof.

### Fix-and-retest routing

See the [historical V02 enrollment privacy failure](#historical-v02-enrollment-privacy-failure)
for the twice-reproduced failure and its raw evidence. The [local follow-up](local-followup.md#changes-and-fix-evidence)
implements concealment and matching-setup restoration. The [final local retest](final-retest.md#executed-results)
verified those behaviors with controlled authority; the signed-device lifecycle
and live Auth gates remain open.

### Explicitly unrun / blocked

- Enrolled administrator password recovery followed by actual TOTP verification.
- Physical sleep/resume, genuine BFCache restoration, natural JWT expiry, and
  physical browser/OS lifecycle behavior (events above were dispatched).
- Mounted live-backend queued denial/regrant, dependent multi-tab edits, and
  termination precisely during a real mutation or receipt transaction.
- Actual server wall-clock Belgrade midnight and spring/fall DST transitions;
  only injected client-clock checks ran. No host/database clock was changed.
- Clean-fixture `weekly.sql`: the fixed device's `revoked_at IS NOT NULL` was
  confirmed read-only. No shared fixture repair, reset, or migration was done.
- Current external tool documentation could not be checked: Context7 returned
  its monthly quota error.

Generated household and tracked Auth fixtures were exact-ID cleaned in the
final runs. Early mounted-harness iterations did not track the app's initial
automatic anonymous signup; residual unpaired anonymous users from those
iterations are possible. The final runner tracks and removes that initial
signup too. No broad deletion was attempted. Chrome profiles remain in the
approved temporary directory and may contain disposable session credentials.
No worker, push subscription, or external delivery was configured.

## Historical V02 enrollment privacy failure

**Open on the failing candidate; reproduced twice.** Owner: Authority /
`src/auth/AdminAuth.tsx`. QA made no application fix in this run. The failing
file fingerprint was
`sha256:1a1b7dc14c21942b2a3d387003fd7ba37da5920be7f210c4dcc7484311d12909`.
See [full mounted evidence](auth-offline-mounted-evidence.json) and the separate
[admin-only reproduction](auth-offline-enrollment-v02-evidence.json).

The documented command for the historical candidate used the
[current-source QA server setup](#reproduction):

```sh
DADO_QA_ADMIN_ONLY=1 node supabase/checks/auth_offline_mounted.mjs
```

The runner mounted the actual app, returned controlled matching-session `enroll`
access, clicked its enrollment button and verified a synthetic setup key in
`<code>`. No real administrator or TOTP secret was involved.

1. Dispatch hidden `visibilitychange`.
2. Observe the setup key remains in the DOM after the event/render turn.
3. Return to visible while `adminAuth.access()` is deliberately unresolved.
4. Observe the same key remains exposed during that delayed validation.
5. Resolve validation as denied: the key is finally removed.

Expected: hide the secret immediately on suspension and through delayed,
failed, denied, or replacement-session checks. Reveal only after positive
validation of the same setup/session.

Actual: both concealment assertions failed. In `onVisibility`,
`setAccess((current) => current?.step === 'authorized' ? null : current)` left
`enroll` intact; visible `check()` did not first conceal it.

Historical fix retest criteria:

- Both failed assertions must pass, while initial matching enrollment and
  post-denial concealment continue passing.
- Add failed/temporary validation, replacement session, offline, and persisted
  page hide/show cases; the reproducer covered hidden/visible delay and denial.
- Verify positively revalidated matching setup can resume without exposing a
  stale or different session's key.
- Rerun the full mounted runner, 36-check live integration, 39-check adapter
  runner, root typecheck, and lint. Synthetic events do not establish physical
  sleep acceptance.

### Separate target and harness issues

- The [first live attempt](auth-lifecycle-integration-v02-first-evidence.json)
  had four Realtime readiness/positive-control failures; the
  [retry](auth-lifecycle-integration-v02-retry-evidence.json) hit anonymous signup
  HTTP 504. The [final live run](auth-lifecycle-integration-evidence.json) passed
  36/36. Investigate target health if these recur; the first run did not
  establish logout stream isolation without its positive control.
- `weekly.sql` stopped at `ERROR: Server household today` because the fixed
  seed device was revoked. Rerun on an approved clean fixture without changing
  shared fixtures.
- Early mounted runs failed on expression wrapping and then unavailable fixture
  rendering. The corrected runner reproduced the privacy defect and passed live
  signed-device rendering, refresh, logout/expiry concealment and cleanup.

Later results: [local fix and evidence](local-followup.md#changes-and-fix-evidence)
and [final retest and remaining gates](final-retest.md#remaining-gates).

## Earlier validation record

Validated on 2026-12-11. **Partial acceptance: executed checks pass; the limits
below prevent a claim of complete end-to-end acceptance.** No application code
was changed by this task.

## Results

| Check | Result |
| --- | --- |
| `supabase/checks/auth_lifecycle_integration.mjs` | 36/36 passed |
| `supabase/checks/auth_offline_browser.mjs` | 39/39 passed |
| Existing `device_sessions.sql` | 67/67 passed; simulated JWT claims |
| Existing `pairing.sql` | Passed; transaction rolled back |
| `pnpm run typecheck`, `pnpm run lint` | Passed |
| Syntax checks for both new scripts | Passed |
| Existing `weekly.sql` | Setup blocked: seeded device is already revoked |

Machine-readable results:
[live integration](auth-lifecycle-integration-evidence.json) and
[browser checks](auth-offline-browser-evidence.json).

### Live backend coverage

Tests use the verified `supabase_db_dado-accept-current` disposable container
(migrations 00–23), API port 58321, and an isolated generated household.
Anonymous tokens come from actual Auth signup, not hand-signed claims.

- Three authorized subscribers first receive a positive-control revision.
  Local logout ends one signed session; `auth.sessions.not_after` expires another
  while their JWTs and subscriptions remain open. A subsequent revision reaches
  the live control, but neither terminated subscriber. Both terminated tokens
  lose discovery, week/reward reads, and direct revision-table reads.
- Explicit token refresh preserves the live control's principal and signed
  session binding.
- Independent database connections race two attempts after four failures.
  Exactly one returns `invalid_code`, the other returns `throttled` with a
  bounded retry delay, and exactly five session failures are stored.
- A separate verified disposable email account completes actual PKCE recovery
  through the local Mailpit service. The allowlisted callback is checked;
  a weak password is rejected, a strong replacement works, and recovery does
  not itself provision administrator authorization.

All generated database fixtures are removed with exact-ID cleanup. The revision
retention trigger requires a transaction-local replication-role bypass for the
fixture revision row only; normal triggers are restored before FK cleanup.
No stack reset, seed repair, push subscription, worker setup, or external push
delivery was performed. Initial harness runs hit cleanup constraints and reused
an IP budget; those harness defects were corrected, their fixtures were removed,
and the final clean run passed.

### Browser coverage

An isolated headless Chrome profile executes the actual source data adapters,
IndexedDB transactions, Web Locks, and BroadcastChannel. RPC and revision-feed
responses are mocked; these tests do not prove rendered UI behavior.

- A queued offline operation remains durable but inaccessible after denial and
  repeated denied validation. A fresh grant restores the exact authorized intent.
- Two independent browser tabs serialize a later inverse edit behind an already
  dispatched predecessor, using its receipt token rather than rebasing.
- Durable dispatched requests replay unchanged; durable receipts finalize without
  another mutation. Full Chrome restarts verify denial persistence and queue
  recovery; dispatch/receipt restart phases use SIGKILL on a previously persisted
  profile. Fault states are deliberately seeded, not killed mid-HTTP transaction.
- An eight-hour clock advance blocks replay under an expired grant; a fresh
  grant resumes the retained operation.
- The running 15-second midnight interval invalidates an open subscriber after
  an injected Belgrade midnight. Date projection disables the previous day.
  Spring-forward, fall-back, and their following midnights are checked.
- Confirmed revocation removes both the offline grant and private partition.

## Remaining acceptance gaps

- Real device sleep/resume, browser lifecycle events and refresh orchestration,
  rendered private-content concealment, and an enrolled administrator's TOTP
  recovery path were not exercised end to end.
- Midnight/DST and long sleep use an injected browser clock. Server wall-clock
  rollover and physical suspension were not tested or altered.
- Crash recovery uses actual browser termination with seeded durable outbox states;
  termination precisely during a real backend dispatch/receipt remains unverified.
- `weekly.sql` failed its first snapshot assertion because its fixed seeded
  household-A device returns `revoked` and `read_week` returns `forbidden`.
  A diagnostic transaction confirmed `revoked_at IS NOT NULL`; it rolled back.
  This is a mutable shared-fixture condition, not evidence of a calendar regression.
  Rerun that suite on an operator-approved clean disposable target.
- The shared browser tool was locked by another session. The isolated Chrome
  runner avoided interfering with it. Context7 was unavailable due to quota;
  Mailpit's local OpenAPI document was consulted instead.

## Reproduction

From the repository root, start a separate development server:

```sh
pnpm exec vite --host 127.0.0.1 --port 5881 --strictPort
```

In another terminal:

```sh
node supabase/checks/auth_offline_browser.mjs
node supabase/checks/auth_lifecycle_integration.mjs
```

The integration runner intentionally binds to the documented disposable project
and reads only its browser-visible public key from its built assets. Never
retarget it to production. Keep the app origin and disposable endpoints local.
