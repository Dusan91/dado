# Integrated local acceptance — task-verify-local

## Outcome: partial; acceptance remains open

Executed on 2026-12-11. Build, lint, seven SQL suites, synthetic PWA checks,
and bounded mounted presentation/admin regressions passed. This run **does not**
close V01, V03 or V04 as integrated authenticated acceptance.
No application implementation, persisted migration, reset, hosted deployment,
worker credential, Vault secret or real push delivery was performed.

## Identity and evidence

- Repository: `/Users/dusanmilenkovic/Desktop/private-projects/dado`; no Git revision.
- Tested application fingerprint:
  `sha256:fe9af76e655878791cd4485fcb5362abd6ca558d3afaba42a84e5dc320d99d35`.
- Frozen `dist` fingerprint:
  `sha256:99c677198a1c087dac8c9dc49eea55e39e5a761fac70cdd4a979bbbc42418340`.
  Entry: `/assets/index-DvARr38q.js`.
- [Evidence index](integrated-local-evidence/evidence-index.json) binds every
  observation to its target, application/build fingerprints, evidence hash and
  write timestamp. It lists the exact application file hashes and aggregation
  algorithm. QA harnesses are excluded from that application fingerprint.
- [Runner manifest](integrated-local-evidence/manifest.json) additionally records
  its broader source fingerprint, migrations, commands, exit codes and execution
  interval. Later additions affected QA files only, not application/build inputs.

## Executed results

All evidence paths below are under `docs/integrated-local-evidence/`.

| Scenario | Result and target | Evidence |
| --- | --- | --- |
| Build/typecheck; lint | PASS, repository root, production build without backend environment overrides | `build.txt`, `lint.txt` |
| PWA boundaries | PASS 57/57, generated `dist/service-worker.js`; synthetic worker/DOM, not delivery | `pwa-synthetic.txt` |
| SQL schema, pairing, weekly, calendar, device sessions | PASS, `supabase_db_dado-qa-25` | `sql-{schema,pairing,weekly,admin_calendar,device_sessions}.txt` |
| Kod Oca, dated reads, rewards and analytics | PASS 110/110, real database functions on that container | `sql-analytics.txt` |
| Notifications, including masking safeguards and rejected-recipient exact replay | PASS 100 baseline + 34 required assertions | `sql-notifications.txt` |
| Timed preset deletion across bootstrap | PASS: actual delete RPC, immediate `schedule_deleted` cancellation, retained unattempted history, one deleted/disabled preset after rerunning bootstrap statements | `timed-preset-bootstrap.txt` |
| V01 draft lifecycle | PASS 8 mounted component checks: same-date submission, same-scope conceal/remount, Edit toggle/reopen, explicit independent discard and replacement-scope clearing | `admin-mounted-controlled.json` |
| V01 conflict/retry/rejection | PASS 9 mounted hook checks: persistent review until acknowledgment, blocked new write, original uncertain closure across remount, retry settlement, definitive configuration rejection release/explanation | `admin-mounted-controlled.json` |
| V03 correction-history clock skew | PASS 4 checks, ±3-day injected clock, server Monday→today defaults and deliberate selection retained | `admin-mounted-controlled.json` |
| V03 analytics clock skew | PASS 4 checks, same offsets, server-today anchor and deliberate selection retained | `analytics-clock-skew.json` |
| V03 presentation/confirmed completion | PASS 30/30 in each normal/reduced-motion mode: all five confirmed signals together, no premature/masked/offline/pending/future celebration, reversal, menus/theme/focus | `presentation-normal.json`, `presentation-reduced.json` |
| B10 dated analytics drilldown | PASS, distinct December 7 bed/old-label and December 8 books/new-label in one mounted drilldown; nonzero chart | `dated-analytics.json`, `analytics-mounted.json` |
| Frozen responsive daily demo | PASS after waiting for rendering at 390×844, 844×390, 768×1024 and 1440×900; no page overflow or sampled active targets below 48px | `frozen-layout-{390,844,768,1440}.json` |
| Frozen shell/service worker | PASS loopback secure context, active worker, standalone manifest and cached demo restart under blocked network; uncached control failed with `ERR_INTERNET_DISCONNECTED` | `frozen-shell.json`, `frozen-offline.json`, `frozen-offline-control.json` |

### Scope and corrections

SQL ran serially against a seeded **00–24** database. Migration 25 was loaded
inside each suite's rollback-only transaction, not installed persistently.
This proves those functions together transactionally, **not** a clean 00–25
startup, populated upgrade, or live API schema rollout.

The first notification run passed 100 baseline assertions but failed later
two-recipient scheduler prerequisites. The newly added revocation probe correctly
deleted its synthetic subscription; restoring only `revoked_at` did not restore
that subscription. The test now explicitly restores the synthetic subscription
before unrelated scheduler probes. The complete rerun passed. Initial failure:
`sql-notifications-initial-fixture-failure.txt`. No production logic was changed.

The bootstrap probe uses the checked-in bootstrap statements twice, removing
only their outer BEGIN/COMMIT so the test owns one rollback-only transaction.
It creates an isolated temporary household and synthetic unattempted reservation.
The first fixture attempt lacked its required profile row; that setup was fixed
before the successful run. This is SQL-level bootstrap evidence, **not mounted
Scheduler deletion**.

Source-component checks ran at `http://127.0.0.1:5197` with controlled Auth/read/
write adapters. Remount is not a real suspended administrator session; retrying
the original closure is not proof of a real committed original receipt.
The development server reported CSS hot updates while QA files changed; these
observations are not frozen-CSS acceptance. No application input had a modification
timestamp after the first runner started.
The frozen build at `http://127.0.0.1:5198` uses the local demo adapter.
Its settled final-completion probe did **not** produce confetti/the event output
(`frozen-completion-settled.json`), although progress reached 4/4 with the happy
mascot and gold star. That demo subscription emits invalidation without the
confirmation event metadata consumed by the celebration path. This does not
establish a protected-completion regression or a frozen five-signal pass.
The earlier `frozen-completion.json` also used an incorrect raw-progress
comparison; the settled probe correctly compares value/max.

Network emulation blocked requests but left `navigator.onLine` true in this
browser; this is cached-shell network-blocking evidence, not OS-offline status.
Initial responsive measurements caught the loading screen; the saved layout
observations were replaced with measurements requiring a rendered progress bar.
An independent preview startup was refused by the existing preview lock; a
loopback-only Python static server served the new build without changing the
existing listener.

## Outstanding acceptance

1. **V01:** authenticate with real password/TOTP on an aligned frozen build/API;
   repeat privacy/revalidation, save/discard/manual refresh, conflict acknowledgment,
   definitive rejection and uncertainty with the canonical same-URL waiting
   worker. Drop committed calendar/correction/rename/revoke responses, resume and
   prove the identical original receipts and one mutation each. Not executed here.
2. **V03:** repeat protected confirmed completion, sign-in and notification
   presentation on frozen assets, real browser zoom and the required themes.
   The controlled mounted checks and frozen demo are not that cross-product.
3. **V04:** the five mounted panels, primary Devices, stale-recipient rejection/
   alternate recipient/exact retry, dirty navigation, timed-preset deletion and
   bootstrap/reload must run together after real login on a persistently migrated
   00–25 target. This run executed SQL coverage, **not that mounted matrix**.
4. **Alignment:** `http://localhost:5173` still served `index-BJwoNts1.js` when
   checked. It is not the current bundle. The inspected `dado-qa-25` database
   name does not imply migration 25 is installed: its history ends at 24.
   No old evidence was relabeled as matching-build acceptance.
5. Kod Oca clean/populated migration rollout and physical/hosted/device delivery
   gates remain separate. No provider acceptance, real receipt or installation
   claim follows from synthetic transport, SQL state, manifest or browser checks.

Final database verification: six users, three tasks, no bootstrap singleton,
no pending outbox, 25 stored migration versions (00–24), household revisions
A=3/B=1, unchanged from the initial fixture observations.
See `final-database-state.txt`. Test servers/browser contexts are local QA only.
Both test listeners were stopped and both isolated pages were closed. The frozen
origin's worker registrations and caches were removed before closure
(`frozen-cleanup.json`). Existing app/pairing listeners and database stacks were
left running.
