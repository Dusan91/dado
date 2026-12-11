# Cached-shell migration-22 QA

**Result: incomplete; not release approval.** Executed 2026-12-11 on the
verified local disposable container `supabase_db_dado-accept-current`
(`4cec3df6c644827bd91026e6e7d6c99d2739fa663079a45e70a130313aa9a334`),
with 24 migration-history entries, 00–23. No reset, production change,
worker credentials, provider request or real push delivery was performed.

## Separate evidence

- [Data preservation and RPC evidence](cached-shell-upgrade-data-evidence.json):
  **PASS within the recorded scope.** The rollback-only test reconstructs
  the pre-22 function names inside a transaction on the through-23 backend,
  then executes the exact checked-in migration 22. Full JSON snapshots of
  every row of every public table, including timestamps, match before/after
  migration replay and after the rejected retired operation. This includes
  existing household/task/completion and notification data, not just counts.
  The additional preference and synthetic subscription fixtures are populated
  before replay. The retired call raises SQLSTATE `42883`; authenticated
  current read, enable, disable, permission-only report and read succeed.
  Permission reporting preserves `enabled=false`. All DDL and writes roll
  back; the old endpoint remains absent, both new endpoints exist and the
  test household is absent afterward.
- [Client behavior evidence](cached-shell-upgrade-client-evidence.json):
  **INCOMPLETE.** A fresh isolated browser at `http://localhost:5173` cached
  the current shell. Its **Osveži aplikaciju** button successfully reloaded
  the current shell. The script uses the new endpoint names. This was an
  unpaired, current-to-current reload, not an old-to-new recovery test.

The reconstructed database transition is not an original pre-22 backend,
CLI migration-history upgrade, historical browser build or restored backup.
The row snapshots are compared in memory; no private row payloads are saved
in the evidence. Source fingerprints and the transcript are retained.

## Additional regression results

- `supabase/checks/notifications.sql`: passed; **31/31 required assertions**,
  no baseline assertion failure, transaction rolled back. The invalid-time-zone
  fixture emitted its expected skip warning.
- `supabase/checks/schema.sql`: **failed** in its first authenticated seed-device
  block (line 41, household visibility assertion). A subsequent read-only check
  confirmed the seed household A name still matched, but its seeded paired
  device (`10000000-0000-4000-8000-000000000002`) had no active binding.
  This suite requires a clean seed; the shared mutable target was not reset
  or repaired. The aborted transaction rolled back on connection exit.
  This is not a clean-seed regression pass or a proven application regression.
- The planned `pairing.sql` and `weekly.sql` follow-up loop stopped on that
  schema-suite failure; those two suites were **not run** for this task.
- Context7 returned a monthly-quota error; current external documentation
  could not be checked. Existing repository API/SQL patterns were used.

## Reproduction

After rechecking that the named stack remains a disposable through-23 target:

```sh
python3 supabase/checks/cached_shell_upgrade.py docs/cached-shell-upgrade-data-evidence.json
```

The runner verifies the container identity and expected migration inventory,
expands the migration include, runs with `ON_ERROR_STOP`, and checks rollback
postconditions. DDL is transaction-local, but takes locks; serialize this check
with other QA streams. Failures close the connection and roll back.

## Remaining acceptance gate

Supply a retained **authentic pre-22 production shell**, its asset/service-worker
fingerprints and provenance, on an isolated loopback origin/profile. Cache and
pair it against an authorized disposable pre-22 backend, populate notification
preferences/subscriptions plus existing application data, then upgrade only
that backend. Keep the stale client loaded long enough to capture its actual
retired request, HTTP status and visible error without leaking credentials.
Publish the matching current shell at the same origin and use the in-app refresh
path. Record old/new script and cache/controller identities, the visible result,
paired identity continuity, successful preference disable/enable/readback, and
separate before/after data comparisons. Use synthetic subscriptions with no
external delivery. Do not substitute rewritten current JavaScript, intercepted
requests, SQL exceptions or this current-to-current refresh for that evidence.

Until then the historical failure copy, HTTP response, cache transition and
paired preference UI recovery are **unverified**. See the
[release support procedure](release-operations.md#cached-shell-upgrade-and-notification-preference-support).
