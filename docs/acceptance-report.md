# Local acceptance — `task-13-acceptance`

**Current disposition: partial local evidence; acceptance withheld.** See the [current acceptance ledger](#current-acceptance-ledger), [execution matrix](execution-matrix.md) and [final retest](final-retest.md). Earlier results retain their original build and target scope.

Run date: 2026-12-10. Source comparison completed at **12:55:25 UTC**: all 33 copied application, migration, seed, bootstrap, pairing-server and package/lock files still matched the checkout. This directory has no Git metadata, so no commit identity is available.

**No phase is marked complete.** Most local happy-path checks pass, but the reproduced bootstrap/discovery and logout authorization defects prevent acceptance. This report supersedes the original audit's unavailable-local-stack result for this run, not its historical record.

## Isolation and commands

Disposable copy: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-acceptance-DLtQye`.

Supabase CLI `2.122.1`, project `dado-acceptance-13`, database container `supabase_db_dado-acceptance-13`; API/database/Studio/mail/analytics ports **55321/55322/55323/55324/55327**, shadow port **55320**. Only the disposable config's project ID and ports were changed. The existing `supabase_*_dado` containers were neither reset nor migrated. No hosted project or production credentials were used.

| Command/check | Actual result |
| --- | --- |
| `node --version`; `pnpm --version` | `v22.23.1`; `9.12.2`. |
| `pnpm install --frozen-lockfile` in the clean copy | Passed; 45 packages installed from the unchanged lockfile. |
| `pnpm run lint && pnpm run build` | Passed; zero lint errors, `tsc --noEmit` passed, production bundle built. |
| `npx --yes supabase@2.122.1 start` | Passed; migrations `00`–`07` and seed applied. |
| `npx --yes supabase@2.122.1 db reset --local --no-seed` | Passed on the disposable project only. |
| Copy bootstrap/checks into the disposable container; `docker exec supabase_db_dado-acceptance-13 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres -f /tmp/checks/bootstrap.sql` | Passed: defaults, authorized membership, second bootstrap and preservation of edited household/profile/settings/reminder. |
| `npx --yes supabase@2.122.1 db reset --local` | Passed; restored fixtures for live browser checks. |
| `docker exec -i supabase_db_dado-acceptance-13 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/checks/schema.sql` | Passed, rollback completed. |
| Same command with `supabase/checks/pairing.sql` | Passed, rollback completed: authorization, expiry, failure budgets, throttles, retries, rename and revoke. |
| Same command with new `supabase/checks/weekly.sql` | Passed, rollback completed: snapshots, stale tokens, changed operation payloads, receipt replay after correction, masking/unmasking, future/past restrictions, zero due, revocation and Belgrade boundaries. |
| `pnpm run dev --host 127.0.0.1 --port 5173 --strictPort` | Passed. Browser origin `http://localhost:5173`; disposable public API configuration only. |
| `node supabase/pairing-server.mjs` with disposable server environment and `PAIRING_PORT=8877` | Passed; actual browser pairing used this endpoint. Privileged credentials stayed out of browser configuration. |

The host has no `psql` on PATH; the container's client was used. Context7 returned a monthly-quota error, so current external documentation was unavailable. The CLI emitted a non-blocking `[inbucket]` deprecation warning.

Cleanup completed: `npx --yes supabase@2.122.1 stop --no-backup` stopped only `dado-acceptance-13`; the two test server processes were terminated. A final `docker ps` still listed the original `dado` stack and unrelated Qdrant container. The disposable source copy and its source fingerprints were retained for inspection.

## Live browser acceptance

Chrome used three isolated storage contexts: administrator, phone device, tablet device. These were distinct Auth principals, not two tabs sharing one device identity.

| Scenario | Result and evidence |
| --- | --- |
| Admin email/password and TOTP | Passed: fixture administrator reached enrollment, an incorrect code returned HTTP 422 without unlocking devices, correct TOTP yielded AAL2 and device management. Reload retained access. Signing in again challenged the existing verified factor. |
| Public registration | Passed: a new email/password signup returned HTTP 403, “Public account registration is disabled.” |
| First-run anonymous access | Passed: fresh device displayed pairing only, no household task data. The two browser profiles acquired different anonymous user IDs. |
| Pairing | Passed: admin generated links/codes; two devices paired separately through the server and loaded protected data. A stale admin revision produced a conflict, refreshed the list and required a deliberate retry. |
| Persisted sessions | Passed: both device views and checked values survived reload; admin AAL2 survived reload. Forcing the stored device refresh deadline then calling the existing access flow rotated the token while preserving principal and active pairing. This is accelerated refresh-path evidence, not an unattended real-time expiry soak. |
| Admin/device separation | Passed: admin sign-in and logout in a paired browser left its device principal unchanged and paired. |
| Two-client weekly synchronization | Passed without manual refresh: check changed both devices from 0/3 to 1/3 (33%) weekly and today's 0/1 to 1/1 (100%). |
| Daily view and reverse synchronization | Passed: second device's `/daily` displayed 1 complete, 0 remaining, 100% and a successful day. Unchecking there changed both devices back to 0%; weekly 0/3 and daily 0/1. |
| Monday–Sunday navigation | Passed: current week 7–13 December; next week 14–20 December; previous returned to 7–13. Seven ordered Monday–Sunday headers were present. |
| Read-only future and masked cells | Passed: future week had zero editable inputs and zero progress elements. Current “Kod Oca” cell was disabled; prior dates were locked and future dates shown as plans. Database checks separately rejected forbidden writes. |
| Zero-progress states | Passed: eligible but unchecked today displayed 0%; zero-due future/masked dates showed “Nema obaveza za obračun” with no percentage/progress value. SQL confirmed no zero-due reward. |
| Revocation and fresh repair | Passed: revoked device's old token received `{"error":"forbidden"}` from `read_week`. Resume revalidation removed the grid and replaced the anonymous principal. A fresh code beginning with zero paired successfully and created a new device binding; the old binding stayed revoked. |
| Already-open revision streams after revocation | Passed: independent raw private sockets were joined before a second revocation. Revoked socket remained open but received **zero** notices; still-authorized socket received revisions **13 and 14**, with record keys only `household_id` and `revision`, including an authorized completion after revocation. This verifies delivery denial, not merely refusal to join later. |
| Admin explicit logout | **Failed authorization check:** UI storage cleared, but replaying the just-ended session's AAL2 token to `list_devices` returned HTTP 200 and five device records. See `blokers.md`. |

Revocation does not instantly erase an already displayed snapshot: the open view retained its previous render until access revalidation. The backend denied subsequent access immediately; resume revalidation hid the view. No claim of instantaneous remote erasure is made.

## Calendar and responsive checks

- Nine direct assertions against the actual `calendar.ts` exports passed: New Year Monday/Sunday mapping, both 2026 DST weeks, and just-before/at Belgrade midnight for winter New Year and both DST weekends. `Date` was temporarily controlled only inside the assertions and restored afterward.
- The SQL suite tests Belgrade midnight around both DST weekends; live snapshots matched server `Europe/Belgrade` today. No live system/database clock was changed.
- Weekly and daily views were exercised with Chrome mobile/touch viewport emulation at **390×844, 844×390, 768×1024 and 1024×768**. The document fit the viewport in both orientations; the weekly table scrolled internally and retained its sticky task column. Editable weekly controls were at least 67×48 CSS pixels; daily controls were 48×48. Disabled masked inputs were 18×18 and non-interactive. Full-page screenshots were visually inspected for weekly tablet landscape and daily phone portrait. The other layouts were checked through measured geometry, not screenshot-by-screenshot visual review.

## Additional database integration

- **Concurrent code consumption passed:** a Python standard-library harness launched two independent `docker exec … psql` connections simultaneously, redeeming one newly issued code for distinct unpaired principals/sessions/IPs. Exactly one received a device binding and the other `invalid_code`. This was real concurrent redemption, not the sequential pairing suite.
- **Populated baseline upgrade passed:** in the disposable copy only, moved migrations `02`–`07` aside, ran `db reset --local` with `00`–`01` plus fixtures, then applied `02`–`07` in numeric order through `psql -v ON_ERROR_STOP=1`. All three pre-existing completion rows matched their full JSON values before/after. Restored the migration files in the copy. Schema, pairing and weekly suites all passed again after the upgrade. Direct SQL application tested migration contents; it did not populate CLI migration-history rows for `02`–`07`.
- **Bootstrap household selection failed:** after the upgrade, bootstrapped fixture administrator A, who already belonged to fixture household A. Bootstrap succeeded with DADO household `f0e9217b-8d5a-45ea-8df7-98a5d8fd59d9`; `get_access()` instead returned fixture household `20000000-0000-4000-8000-000000000001`. This reproduces the code-review concern against actual SQL.

## Errors, unrun checks and phase status

- Applying the seed directly after the committing bootstrap test failed with duplicate `settings_pkey`: the seed selects all households for settings. The prescribed clean reset/seed path subsequently passed. Seed-after-bootstrap is not a supported bootstrap rerun test; do not confuse fixtures with provisioning.
- A later reset recreated the container and removed its temporary `/tmp/bootstrap.sql`; an attempted invocation reported “No such file or directory.” Recopying the file resolved this test setup error.
- No full password-recovery email/callback/password-change round trip, actual browser process restart, unattended token-expiry/sleep soak, live midnight rollover, physical phone/tablet test or six-client concurrent fifth-failure race was run. Sequential fifth-failure and per-session/IP throttling passed in the pairing suite.
- The temporary-ban credential-loss, sleeping-admin-tab and lost-response rename/revoke issues from the integrated review were not independently reproduced in this run; they are not silently cleared.
- Production Auth/hosting/deployment, PWA/offline replay and later phases were outside this local scope.

| Phase | Acceptance status |
| --- | --- |
| 1 — Foundation | **Not complete:** installation/build/migrations/seed/basic bootstrap reruns passed; bootstrap-to-admin household discovery failed. |
| 2 — Authentication/security | **Not complete:** main Auth/MFA/pairing/repair/isolation checks passed; ended admin session retained protected database access. Remaining integrated-review security issues and unrun Auth checks still need validation. |
| 3 — Interface | **Not complete:** tested weekly/daily/sync/navigation/progress/responsive scenarios passed, but first-run and administration screens still use English rather than the required Serbian interface, and full protected-flow acceptance depends on resolving phase 2. |

At the time of this run, `questions.md` (since retired) was unchanged: no new owner decision was needed; the existing Supabase Decisions and integration contracts answered the tested behavior.

---

# Feature acceptance — `task-20-acceptance`

Run date: **2026-12-10**. **Acceptance is blocked; no feature or phase is marked complete.** The results below extend, rather than overwrite, task 13's historical evidence. A passing build, synthetic push handler, or SQL reservation is not evidence of installation or physical push receipt.

## Environments and isolation

| Environment | Actual availability and use |
| --- | --- |
| macOS / Node | Node `v22.23.1`, pnpm `9.12.2`; lint, typecheck/build and the new worker/link/update-guard harness executed. |
| Disposable backend | Project `dado-acceptance-20`, container `supabase_db_dado-acceptance-20`, shadow/API/database/Studio/mail/analytics ports **57320/57321/57322/57323/57324/57327**. Clean start applied **00–18 and seed**. No hosted project or production credentials used. Existing `dado` and `dado-infra-16` stacks were not reset or migrated. |
| Production browser build | Disposable copy at `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-acceptance-20`; preview `http://localhost:5173`, pairing server `http://127.0.0.1:8879/pair`. Browser received public configuration only. |
| Independent browser clients | Chrome isolated contexts `acceptance20-phone` and `acceptance20-tablet`. Separate anonymous Auth users and separately consumed pairing challenges; not shared-storage tabs. The pairing server performed real redemption; challenge issuance used a simulated, live-session AAL2 SQL fixture, **not a fresh administrator MFA UI test**. |
| Browser emulation | A 390×844 mobile/touch viewport and network-offline interception were used. The tool left `navigator.onLine` true, so offline scenarios also explicitly overrode that property and dispatched offline/online events. This is controlled desktop-browser evidence, not a physical device or OS airplane-mode test. |
| Physical Android | `adb devices -l` returned no attached devices. Installation, standalone launch, closed-app delivery and notification clicks **unrun**. |
| Physical iOS/iPadOS | `xcrun xctrace list devices` listed the host Mac and one **offline** physical iPhone; no reachable physical iPhone/iPad. Listed simulators were **not exercised**. Installation and closed-app push **unrun**. |
| Push transport | No authorized subscription/transport credentials or device-reachable trusted HTTPS origin supplied. Browser showed “Push obaveštenja nisu podešena.” Synthetic subscriptions stayed inside SQL fixtures; **no external push was sent**. |

## Results by requirement

**Pass (bounded)** means only the named environment/assertions passed, not complete end-to-end acceptance.

| Requirement | Environment and result | Remaining gap / failure |
| --- | --- | --- |
| Dated create/edit/archive/restore/reorder/delete; retained history | **Pass (bounded), SQL:** `admin_calendar.sql`, repaired `schema.sql`, and new `analytics.sql` exercise effective intervals, revision conflicts, exact receipts, retained old labels/icons/order/completions and historical drilldown after deletion. | Complete admin UI acceptance, dated daily icon rendering and uncertain calendar retry across background/resume remain unverified; task 18 findings are not cleared. |
| “Kod Oca” ranges, masking/unmasking | **Pass (bounded), SQL/browser:** inclusive ranges; hidden values and disabled checkbox; device/admin/database write denial; retained values; clearing restores values and fences old intent. Analytics tests withdraw/restore derived stars and exclude masked denominators. | Physical UI and notification receipt remain unrun. |
| Analytics denominator, exclusions and comparisons | **Pass (bounded), SQL:** 1/1 plus 1/3 aggregates to **2/4 = 50%**, not an average of daily percentages. Day/week/month/year buckets, partial coverage, comparison difference, future/zero/masked distinctions and null zero-denominator percentages pass. | Chart visual treatment, including task 18's zero-bar fill issue, not accepted by these SQL checks. |
| Streaks, stars, weekly awards and corrections | **Pass (bounded), SQL:** fixed-date helper checks skip masked/zero-due days, keep incomplete today provisional, reset after it becomes yesterday, and recompute awards/streaks after corrections. First-day/three-day milestones and closed versus open/zero-due weeks pass. | No wall-clock midnight soak; 7/14/30-day and 100-task thresholds not exhaustively exercised. |
| Missing child configuration | **Fail, SQL:** reads report `configuration_unavailable`, but both older completion and reward-wrapper writes still commit. | Child-specific write/award acceptance blocked; see task 18 and the new regression assertions. |
| Two independently paired clients | **Pass (bounded), live Chrome + local Auth/RPC/revision feed:** checking on phone changed tablet without manual refresh; weekly **0→33%**, daily **0→100%**, streak **0→1**. Reverse change propagated and withdrew the award. | Not two physical devices; fresh MFA and long-running session expiry not retested here. |
| Offline launch, durable queue and replay | **Pass (bounded), production Chrome worker + real backend:** queued an uncheck, reloaded offline, retained one pending edit and confirmed 33%/100% progress, then reconnected; queue drained and both devices became unchecked. | Browser-process/OS restart and installed standalone lifecycle unrun. Reload is not represented as either. |
| Conflict after another device changes the cell | **Pass (bounded), Chrome:** phone queued offline uncheck; tablet unchecked and checked again, advancing the token. Reconnect rejected the stale intent, removed it from pending and retained server `true`; explicit conflict message displayed. | Broader schedule-edit/delete and multi-tab dependent-queue fault matrix remains unrun at browser level; SQL covers eligibility fencing. |
| Lost-response replay after correction | **Pass (bounded), Chrome + SQL:** injected response loss **after actual server commit**, retained dispatched operation across reload, changed the value on the other client, then recovered the original receipt without undoing the correction. Exactly one receipt for operation `8cd73ac5-e3bf-4da0-9171-cef0225103eb`; both views ended unchecked and synchronized. | This is deliberate fetch fault injection, not a real radio failure. Other uncertainty/termination windows remain unrun. |
| Midnight and offline rollover | **Fail, controlled Chrome clock:** reopened Thursday's cached week with Friday `2026-12-11T12:00:00Z`. Friday was editable and marked today, but its progress still said no obligations; `/daily` displayed the task without a daily progress summary. SQL boundary conversions and deterministic streak rollover pass separately. | Cached totals are not relabeled/recomputed consistently. No live system/database clock changed and no real midnight soak performed. |
| Revocation with pending offline intent | **Pass (bounded), live backend/Chrome:** revoked phone with one queued edit; reconnect returned pairing-only, replaced its anonymous principal and left **zero private IndexedDB keys**. | Already-displayed offline data cannot be remotely erased before reconnect. Live stream delivery denial was not repeated in this run. |
| Explicit denied read then offline restart | **Fail, controlled Chrome/backend response:** injected `read_week → forbidden` and failing access recheck. Stored binding retained `needsValidation=false`; subsequent network-offline reload exposed the private task and an editable checkbox. | Immediate denial locking remains acceptance-blocking even though confirmed revocation purge passes. |
| Ended paired-session authority | **Fail, real local Auth logout:** logout returned **204**, but the old signed token still obtained `get_access → paired`, one private week row and one RLS household row. Older `set_completion` committed `true`; `set_completion_with_reward` correctly returned `forbidden`. New SQL regression checks also reproduce discovery/read/write/receipt access with deleted **and expired database session rows**. | All directly callable private read/write/receipt authorities must agree on ended-session denial. Task 19's hold is confirmed and extended to a real legacy write. SQL expired-row tests are not expired-JWT verification. |
| App update | **Partial, real production worker lifecycle:** built a second disposable shell generation, with a comment-only worker-source change. Injected dirty text form held the new worker in `installed`/waiting and prevented reload. Discarding the edit activated it and reloaded; two public cache generations remained. | Synthetic guard assertions **fail for checkbox, icon select and textarea changes**. The injected form is a boundary test, not complete admin-screen save/retry acceptance. |
| Daily links and notification clicks | **Pass (bounded):** live `/daily?date=2026-12-07` showed the historical date, locked controls; invalid `2026-02-30` fell back to household today. Actual parser and built worker harness cover valid/leap/invalid/duplicate/legacy dates, same-origin fallback, exact-window focus, overview navigation, closed-window fallback and leaving admin/recovery/pairing windows alone. | Push/click events in the harness are synthetic. No physical notification was tapped. |
| Scheduler DST and recurrence | **Pass (bounded), SQL:** fixed-date spring nonexistent slots and first fall-back occurrence, daily/weekday/range/once timing, grace-window bounds and reservation dedup. | Not a running Cron/Edge-to-provider timing test. |
| Scheduler activation timing | **Fail, SQL:** enabling and updating through actual `saveRule` RPC reserved recipients for slots before the new version was active, within catch-up. | Five-minute catch-up must not backfill pre-activation slots. |
| Invalid legacy rule isolation | **Fail, SQL:** one invalid time zone raised SQLSTATE `22023`, aborted enqueue and prevented valid due-rule reservations; existing queued work survived. | Whole HTTP worker drain was not run. Source calls enqueue before drain, so acceptance cannot assume queued work will still be delivered. |
| Skip rules and targets | **Pass (bounded), SQL:** masked/no-scheduled/all-complete conditions, all-authorized versus selected targets, opt-out, denied permission, expired/missing subscription and revocation/pre-send revalidation. | These are reservation/preparation assertions, not provider receipt. |
| Opt-out interleaving | **Fail, SQL:** device reads enabled, administrator disables, stale permission synchronization writes enabled again; returned `enabled=true`. | Automatic permission reporting can undo explicit admin opt-out. |
| Rule disable/delete cancellation | **Fail, SQL:** unsent reservations remain `scheduled`, no reason, unfinalized immediately after disable/delete; later preparation marks `skipped / schedule_changed`, not cancellation. | Required immediate cancellation/history semantics unmet. |
| Retry and uncertain delivery | **Pass (bounded), SQL:** claim ownership, bounded retry metadata, expiry, accepted/uncertain outcomes, invalid subscription and abandoned-claim handling. | Delays were advanced synthetically; actual transport responses, worker HTTP orchestration, automatic Cron invocation and provider delivery unrun. |
| Concurrent celebration deduplication | **Pass (bounded), two real database connections:** overlapping final writes observed waiting on the household lock; one persistent daily event/recipient reservation. Undo/redo and exact receipt replay did not multiply it; six assertions plus two cleanup postconditions passed. | Does not prove exactly-once network receipt or delivery after app closure. |
| Standalone installation and closed-app push | **Blocked/unrun, Android and iOS/iPadOS physical environments.** | No available supported enrolled physical devices, authorized delivery setup or reachable trusted HTTPS origin. Emulation, SQL and synthetic events do not close this gate. |

## Reproducible checks and evidence

New acceptance files: `supabase/checks/analytics.sql`, `supabase/checks/device_sessions.sql`, `supabase/checks/notifications.sql`, `supabase/checks/notifications_concurrency.sql`, `supabase/checks/notifications_concurrency.py`, and `pwa/checks/acceptance.mjs`. Schema/pairing fixtures now supply the admin sessions required by migration 08; bootstrap fixtures check all four named presets and edit only evening. These are test changes, not application fixes.

Run SQL only against a verified disposable stack:

```sh
docker exec -i supabase_db_dado-acceptance-20 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/checks/analytics.sql
docker exec -i supabase_db_dado-acceptance-20 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/checks/device_sessions.sql
docker exec -i supabase_db_dado-acceptance-20 psql -X -v ON_ERROR_STOP=1 -U postgres -d postgres < supabase/checks/notifications.sql
python3 supabase/checks/notifications_concurrency.py
node --experimental-strip-types pwa/checks/acceptance.mjs <fresh-build>/service-worker.js
```

The concurrency check commits dedicated fixtures to establish real contention and deletes only those exact fixtures afterward. Other new SQL checks roll back before reporting requirement failures. Known defects remain failing requirements; an expected reproduction is **not** a passing acceptance result.

| Final command/check | Actual result |
| --- | --- |
| `pnpm run lint` | **Passed**, exit 0. |
| `pnpm run build --outDir <disposable>/source-final-build` | **Passed**, exit 0; includes `tsc --noEmit`. Existing checkout `dist/` preserved. |
| Clean migration/seed replay, 00–18 | **Passed**, including final replay after upgrade/bootstrap testing. |
| Repaired `schema.sql`, repaired `pairing.sql`, `weekly.sql`, `admin_calendar.sql` | **Passed**, exit 0 and rollback for each; final logs `task20-qa-artifacts/11-*.log`. |
| Repaired `bootstrap.sql` on fully migrated, empty disposable database | **Passed**, defaults and rerun preservation, including all four presets and edited schedule/template. Commits test data, then final seeded reset removed it. |
| `analytics.sql` | **Failed**, exit 3 after rollback: **59/61 assertions passed**, two missing-child write requirements failed; no unexpected fixture failures. |
| `device_sessions.sql` | **Failed**, exit 3 after rollback: **5/15 passed**, ten deleted/expired-session denial requirements failed. |
| `notifications.sql` | **Failed**, exit 3 after rollback: baseline **94/94 passed**; additional required-behavior probes **1/8 passed, 7 failed**. |
| `notifications_concurrency.py` | **Passed**, exit 0; **6/6** including observed lock contention, plus **2 cleanup postconditions**. Repeated after final seeded reset. |
| `pwa/checks/acceptance.mjs` against the final source build's worker | **Failed**, exit 1: **26 passed**, three dirty-control requirements failed. |

**Populated upgrade:** in the isolated copy only, reset seeded migrations 00–08, bootstrapped DADO, edited settings/custom field, child name and evening reminder name/title/body/time/enabled, then applied 09–18 in order. All three original completion rows matched full JSON before/after; settings, child name and edited reminder fields survived; evening's template retained custom copy and all four preset identities existed without duplicates. Logs are in `task20-qa-artifacts/04-before-snapshot.log`, `05-apply-*.log` and `06-preservation-result.log`. Direct SQL upgrade did not populate CLI history for 09–18; the subsequent full reset restored correct migration history. Bootstrap runtime log: `task20-qa-artifacts/09-bootstrap-runtime.log`.

Browser artifacts in the disposable directory include `daily-historical.json`, `offline-rollover.json`, `offline-daily-rollover.json`, `denied-read.json`, `denied-read-offline-reload.json`, `ended-device-session.json`, `ended-device-writes.json`, `revoked-reconnect.json`, `update-dirty-waits.json`, `update-discard-reloads.json`, and `public-caches.json`. They contain bounded DOM/result evidence, not private session tokens. The original `source-fingerprints.json` binds 83 source/spec/package files; only the three repaired existing SQL fixtures changed from that initial snapshot.

Final application/source comparison at **2026-12-10T14:46:57.867Z** confirmed no application implementation changes. `source-fingerprints-final.json` additionally fingerprints the new tests; final command logs are `*-final.log`. This manifest is source provenance, not a workflow READY/approval packet.

**Cleanup:** terminated only this run's preview/pairing processes and stopped `dado-acceptance-20` with `stop --no-backup`. Final container listing retained the original `dado`, `dado-infra-16` and Qdrant resources. Disposable source, build and log evidence were retained; SQL/browser test state was not retained as an acceptance environment.

## Errors and remaining scope

- The first isolated application build omitted `assets/` from the test copy and failed to resolve the logo. Copying that existing directory fixed the setup; both actual source and completed disposable builds passed. This was not an application regression.
- Initial schema/pairing failures were reproduced before fixture repair, not silently discarded. Final results below distinguish repaired checks.
- Two notification test-development runs had fixture mistakes; the corrected baseline passed before required-behavior probes exposed actual defects.
- Context7 returned a monthly-quota error; current external library/CLI documentation could not be checked. Existing project commands and APIs were used.
- No fresh recovery/MFA UI cycle, unattended expiry/sleep soak, browser-process restart, actual midnight/DST wait, hosted deployment, physical installation or real push delivery was run.
- Task 18's uncertain calendar retry, dated icon, default-date clock, visual/localization and other unexercised findings remain open; absence of a new reproduction is not clearance.
- No new product decision is needed. Device/transport availability is a validation dependency, not an unanswered behavior question.

## Acceptance disposition

Calendar/history, aggregate/reward calculations, ordinary synchronization, bounded offline replay and several notification database guarantees have passing local evidence. **Protected/offline authority, child-specific writes, rollover presentation, update safety and notification timing/opt-out/cancellation still fail requirements. Standalone installation and physical closed-app push remain unverified on both platform families. No phase is accepted as complete.**

## Architect closeout — `task-21-closeout`

**Decision: close the evidence reconciliation; withhold acceptance of all four scoped phases.** The [continuation audit](phase-audit.md#continuation-audit--phases-47) covers §11 phases 4–7 and inherited dependencies from phases 1–3. Phase 8 deployment is outside scope. The task 18 [code review](blokers.md#integrated-code-review--task-18-code-review), [task 19 security review](security-review.md), and task 20 results above agree on the outstanding holds. At closeout, all 89 files listed in task 20's final fingerprint manifest matched the checkout by SHA-256. No runtime suite was rerun for this reconciliation.

| Phase | Implemented in the integrated application | Verified in the recorded local environment |
| --- | --- | --- |
| 4 — Dashboard | Protected task, date, device, analytics, history and notification panels; dated mutations, correction receipts and reporting queries. | Dated changes preserve history; inclusive masks block writes and clearing restores values. SQL verifies raw-count aggregation, period comparisons and historical drilldown. Task 17 exercised mounted panels; full admin workflow acceptance remains open. |
| 5 — PWA/offline | Public shell worker, update handling, private binding-scoped snapshots and persistent edit queue on both paired routes. | Two isolated browser principals synchronized in both directions. Offline reload retained intent, reconnect rejected a stale edit, replay recovered a committed receipt without undoing a later correction, and confirmed revocation purged private records. |
| 6 — Identity/rewards | Logo, mascot, themes, stars, streaks, milestones and completion presentation. | SQL verifies masked/zero-due exclusions, correction and withdrawal, closed-week awards and selected milestones. Two paired clients observed the streak increase and withdraw. |
| 7 — Notifications | Rule, template, device and history controls; subscriptions, reservations, completion event, worker and dated click handling. | SQL verifies DST slot selection, target/skip rules, bounded retry state and one reservation under concurrent final writes. Handler authorization and synthetic click routing passed separately. No provider receipt was observed. |

**Earlier holds resolved or narrowed.** Task 03 verified ended **admin** session denial, continued access for an independent admin session and correct multi-membership discovery in SQL. Task 20 repaired the admin-session and four-preset fixtures; clean 00–18 migration/seed, bootstrap reruns and populated 08→18 preservation passed. These close the fixture and upgrade blockers. They do not clear the distinct paired-session failure. Task 17's passing offline denial scenario is superseded for the explicit week-read denial sequence below. Task 17 recorded local password recovery; task 20 did not repeat it.

### Blocked: tasks to reopen and evidence required to clear them

These are reopen assignments, not changes to a remote task tracker. `task-17-integrate` is the integration task for cross-component changes. Each retest applies to the affected branch; keep its acceptance stopped until it passes.

| Reopen task and correction | Required retest |
| --- | --- |
| `task-03-authority` — enforce paired session liveness across discovery, private reads, writes, receipts, pairing and revisions. **Highest priority; confirmed by tasks 19 and 20.** | On a disposable stack, pass `device_sessions.sql` for deleted and expired sessions. Verify an ended device cannot access any private path or receive revisions while another valid session can. Repeat task 19's isolation checks. |
| `task-17-integrate` — lock private storage immediately on an explicit read denial. | Repeat task 20's denial, failed access recheck and offline reload: no private render or editing; retain pending intent during temporary denial, unlock only after a fresh grant, purge on confirmed revocation. |
| `task-17-integrate` — enforce child configuration in both completion paths and reward presentation. | Pass the two outstanding `analytics.sql` assertions: no new writes or awards without the profile. Preserve existing exact receipts and verify the UI suppresses unavailable rewards. |
| `task-17-integrate` — correct cached progress after midnight and protect dirty forms during shell updates. | Repeat the controlled Belgrade rollover in both paired views: dates, eligibility and totals agree, pending edits earn no reward. Pass all three outstanding worker-harness checks; on actual admin forms verify checkbox, icon select and textarea edits hold activation until save/discard. |
| `task-17-integrate` — correct scheduler activation, invalid-rule isolation, cancellation and device preference updates. | Pass the seven outstanding `notifications.sql` probes: no pre-activation catch-up; invalid zone isolated while valid work proceeds; disable/delete immediately cancel unsent work with reasons, preserving in-flight uncertainty; permission refresh respects intervening opt-out. Exercise the whole worker with queued work and an invalid rule on an isolated transport. Repeat concurrent celebration deduplication. |
| `task-17-integrate` — retain uncertain admin calendar mutations/corrections across resume; source-review finding. | Lose a committed response, background/resume, retry: same request and receipt, one mutation and audit entry. Check rename/revoke retry slots similarly; do not infer UI recovery from database deduplication. |
| `task-17-integrate` — fix server-default dates, dated icons and presentation findings from task 18. | With a skewed client clock, untouched task/mask dates match server today. After a midweek icon change, Monday retains its original icon and label. Check push controls on primary Devices, exact celebration copy, Serbian demo loading/errors, and zero fill for 0%. |
| `task-18-code-review` — reconcile the contract's reserved migration map with actual 09–18 responsibilities. | Check the documented rollout against the ordered filenames and the populated-upgrade evidence; preserve applied migration identities. Re-review implementation fixes before clearing each source finding. |

**Unverified and stopped branches.** `task-20-acceptance` retains full admin/UI and theme coverage, remaining milestone thresholds, fresh end-to-end Auth/MFA/logout, long sleep/expiry and real midnight, process restart, concurrent pairing failure-budget boundary and multi-tab dependent-queue fault tests. Extend the bounded checks above on the corrected build. `task-16-local-infrastructure` retains the physical delivery dependency: no usable enrolled Android or iOS/iPadOS device, device-reachable trusted HTTPS origin or authorized push transport/subscription was available. Stop physical acceptance there. Once provided, task 20 must observe standalone launch, restart, closed/locked receipt and dated taps on both platform families, confirm opt-out/revocation, and verify automatic scheduler-to-provider operation independently of the development machine. SQL reservations and synthetic events cannot clear that gate.

**Release boundary.** This closeout changed only the acceptance record. No production migration, deployment, cloud resource change or real-account provisioning was performed or authorized. Each requires explicit owner approval.

---

# Corrected local PWA/admin acceptance — `local-pwa-admin-acceptance`

Run: **2026-12-10**. **Bounded local checks pass; complete acceptance remains withheld for the unrun cases below.** This section supersedes earlier failures only where a fresh retest is explicitly recorded. It does not accept notification delivery, deployment or physical-device behavior.

## Target and build provenance

- Rechecked the running disposable container **`supabase_db_dado-validation-local`**, API **57321**, app **`http://localhost:5773`**, pairing **5877**. The original `dado` and `dado-infra-16` stacks were not reset, migrated or stopped.
- The prepared target contained migration history **00–18**. Applied current forward migrations **19–22** directly through container `psql -X -v ON_ERROR_STOP=1`; all four succeeded. This validates their SQL contents, **not** CLI history registration, a clean 00–22 reset, or a populated-upgrade preservation exercise.
- Built current source with this target's **public** API configuration and pairing URL, then served its separate `app-build` using production preview. No privileged key entered browser configuration. Existing checkout `dist/` was preserved.
- All **16 files in the final independent production rebuild** matched their served counterparts byte-for-byte, including the restored worker. Preview's existing output directory was not emptied; older unused asset files may remain, but are not referenced by this shell's precache manifest. Worker shell version: `09fb6aca5e576d00e54a09b0418e25bf5d4f9387034845f7b1cc9f38b86966f6`.
- Evidence directory: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local/pwa-admin-qa`. `source-build-fingerprints.json` fingerprints 95 source/test/asset files and the build at **2026-12-10T16:31:42.847Z**. This is a provenance manifest, not a workflow READY packet. No Git identity is available.

## Executed checks

| Check | Actual outcome |
| --- | --- |
| `pnpm run lint`; `pnpm run build --outDir <separate target>` | **Passed**, including typecheck and final rebuild. |
| `schema.sql` before browser mutations | **Passed**, exit 0 on the prepared fixtures after migrations 19–22. |
| `pairing.sql`, `weekly.sql`, `admin_calendar.sql` | **Passed**, initially and in final reruns; each rolled back. |
| Extended `analytics.sql` | **104/104 passed**, final exit 0 and rollback. |
| Current `device_sessions.sql` | **67/67 passed**, final exit 0 and rollback; deleted/expired-session denial and independent valid-session access included. Database-session expiration is not expired-JWT verification. |
| Extended `pwa/checks/acceptance.mjs <final-build>/service-worker.js` | **57 passed**, exit 0: worker boundaries, dirty controls, links, public precache integrity and calendar/DST assertions. Push/click events here are synthetic. |
| `pwa/checks/verify-browser-evidence.mjs <evidence-directory>` | **48 passed**, exit 0 against freshly saved observations. This verifies recorded browser observations, not an unattended end-to-end browser runner. |
| `node --check pwa/checks/browser-fixture.js` | **Passed**. Fault injection is restricted to this disposable origin. |

Changes for this task are tests and this report only: extended milestone boundaries in `supabase/checks/analytics.sql`, added calendar assertions to `pwa/checks/acceptance.mjs`, and added the browser fault fixture and saved-evidence verifier under `pwa/checks/`. No application fix was made.

## Fresh browser and database results

| Scenario | Result and limits |
| --- | --- |
| First-use access and independent pairing | **Passed:** fresh `qa-local-phone` and `qa-local-tablet` contexts showed pairing only. Admin-issued challenges were consumed through the actual local pairing server. Different anonymous principals were confirmed; these were not shared-storage tabs. |
| Fresh administrator MFA | **Passed:** administrators A and B enrolled through email/password and TOTP UI. A wrong enrollment code returned HTTP 422 without opening the dashboard; valid codes opened protected panels. After logout, both returned to an existing-factor challenge; B completed that challenge successfully. `mfa-challenge-b.json` and `mfa-verified-b.json` verify the protected-panel gate. |
| Ended administrator session | **Passed:** after real UI logout, replay of B's old token returned `forbidden` for both discovery and analytics. RPC HTTP status was 200 with an error body, not a successful authorization. Temporary test token/key storage and the B enrollment secret were removed. |
| Autosave and live synchronization | **Passed:** checking on phone propagated without manual refresh to tablet, with weekly **33%**, daily **100%**, streak **1** and first-day award. Reverse changes propagated and withdrew awards. `paired-2.json` and `paired-3.json` record independent identities and matching confirmed state. This is desktop Chrome against actual Auth/RPC/revision services, not two physical devices. |
| Task lifecycle | **Passed, browser:** create, archive, restore, reorder and dated deletion of a dedicated B task. A separate A task label/icon edit propagated to paired views. `task-*.json` records each transition. **SQL** additionally covers effective intervals, retained history, stale revisions and exact correction receipts. |
| Historical correction and dated icons | **Passed:** Thursday displayed **📚 QA dated reading** after the edit; Monday retained **book Read for 15 minutes** and no editable checkbox. An admin Monday correction propagated to the locked daily view with **1 complete / 0 remaining / 100%** and a star. See `dated-*.json`, `historical-corrected.json`. |
| Inclusive masking | **Passed:** selecting Monday–Tuesday masked **both endpoints**, alongside the pre-existing Wednesday mask. All three cells were disabled and hidden from counts/awards. Clearing the selected range restored retained history. Browser evidence is `inclusive-mask.json`; SQL verifies preserved values, write denial and stale-token fencing after unmasking. |
| Raw-count analytics | **Passed, SQL:** unequal denominators aggregate **2/4 = 50%**, not an average of daily rates; day/week/month/year, comparison, partial coverage, exclusions and null denominators pass. **Browser smoke:** B's week showed **0/4**, comparison **0/7**, four actual zero-width fills, and three future bars without a fill (`analytics-zero-bars.json`). All nonzero chart states were not visually reviewed. |
| Every milestone threshold | **Passed, controlled SQL dates:** exact milestone sets and counts at **0, 1, 2, 3, 4, 6, 7, 8, 13, 14, 15, 29, 30, 31, 99, 100, 101** successful daily completions. Covers first-day, three-day, 7/14/30-day streaks and 100-task thresholds before/at/after activation. Correction from 100 to 99 withdraws the task milestone; restoration restores it. No long-running real-time soak is implied. |
| Offline durability and restart | **Passed, bounded:** offline reload retained **one pending edit** and confirmed 33%/100% totals. A settled worker also restored an editable cached view after the app tab was closed and reopened offline (`offline-tab-reopened-settled.json`). The browser process remained alive; this is **not** a browser-process, OS or installed-app restart. |
| Explicit denial, failed revalidation, offline reload | **Passed:** injected private-read `forbidden`, then failed access revalidation. Binding persisted `needsValidation=true`; private render disappeared. Offline reload exposed **no private task and zero editable controls**. A later real online grant restored access. This sequence did not additionally test retaining a nonempty queue during temporary denial. |
| Stale edit | **Passed:** phone queued an offline uncheck; tablet changed the cell twice. Reconnect rejected stale intent, drained it and retained authoritative `true` with a conflict message (`stale-replay.json`). |
| Lost response after commit | **Passed:** fault fixture awaited a real committed response, dropped it, switched offline and retained the dispatched operation. Another device corrected the value. After offline reload and reconnect, exact receipt replay drained the queue without undoing the correction. Database confirmed **one** receipt for operation `76f3a998-0253-4ff8-bea6-2fc05adc2fe4`. This is deliberate fetch fault injection, not radio failure. |
| Same-principal multi-tab edit | **Passed, bounded:** a second phone tab observed shared pending intent and cancelled an **unsent** change back to baseline. Both views converged with an empty outbox (`multitab-cancelled.json`). Dispatched-predecessor/dependent-successor concurrency and tab termination at each write window remain unrun. |
| Revoked-cache purge | **Passed:** queued one offline edit, revoked that binding through admin UI, then reconnected. Phone became pairing-only with **zero private IndexedDB records** (`prerevoked-queue.json`, `revoked-purged.json`). This does not claim remote erasure while disconnected or a repeat of the earlier raw already-open-socket delivery test. |
| Belgrade rollover | **Passed, controlled browser clock:** reopened cached weekly and daily routes at **2026-12-11 00:05 Europe/Belgrade**. Friday was editable; due count was one, progress was explicitly provisional **0%**, and daily rewards were suppressed. See `rollover-weekly.json` and `rollover-daily-controlled.json`. Ten controlled calendar instants separately test midnight on both sides of DST and New Year. No system/database clock changed; **no real midnight was observed**. |
| Dirty-form update activation | **Passed, real worker lifecycle:** a comment-only change to the disposable built worker installed a waiting worker. Actual admin weekday checkbox, icon select and notification textarea edits each held it in `installed`, preserving the page marker. Reverting all edits activated the worker and reloaded. `update-{checkbox,icon,textarea,activated}.json`. The comment was removed afterward. This tests reversion, not every save/conflict/uncertain-save activation path or a different asset-generation deployment. |
| Themes and responsive states | **Passed, measured browser emulation:** light/dark/system selections applied, dark-system colors matched emulated preference, and documents fit **390×844, 844×390, 768×1024, 1024×768**. Daily interactive targets measured **48×48**, weekly **67×48** CSS pixels. Reduced-motion preference was emulated; animation behavior was not exhaustively inspected. Geometry/color checks are not a complete visual or physical-device review. |

## Errors, limitations and disposition

- `schema.sql` explicitly requires reset/seed state. Its post-browser rerun failed a household-B fixture-count assertion because the newly deleted task correctly retains its stable task/history rows. An attempted rollback-only fixture normalization encountered receipt/audit and task/version foreign keys; those transactions aborted and **committed no cleanup**. The initial clean-fixture pass stands; the final dirty-fixture run is **not** reported as passing.
- The first added milestone fixture lacked admin membership and hit the completion guard. Adding that **test fixture membership**, not changing application authority, resolved it; final assertions all pass.
- The first browser evidence verification captured weekly layout during revalidation, with no editable controls, and failed its target-size prerequisite. Fresh **settled** weekly evidence passes; the original observations remain retained. A comment-only worker activation also reloaded a page and removed the one-document `navigator.onLine` override; that first offline-tab observation was read-only. Explicit offline emulation/override was repeated after the worker settled and the reopened tab passed. No application failure is inferred from those setup windows.
- One initial daily navigation discarded the controlled clock. Its `rollover-daily.json` is **not rollover evidence**; the corrected, explicitly clocked `rollover-daily-controlled.json` is used instead.
- Still **unrun**: full browser-process/OS restart, physical installed Android/iOS lifecycle, real midnight/DST waiting, unattended expiry/sleep, password-recovery round trip in this run, broader multi-tab dependent-queue/crash windows, all nonzero chart visual states, all admin update save/retry paths, and fresh post-revocation raw-stream delivery checks. Current notification transport/scheduler acceptance is outside this task.
- Preview and pairing processes started by this run were terminated. The pre-existing disposable database stack remains running, with browser test fixtures/history retained; no shared stack was reset. No production/hosted resources or real push provider requests were used.

**Disposition:** fresh local evidence clears the retested denial-lock, missing-child write, ended-session, rollover, dirty-control, dated-icon and zero-fill failures in this bounded environment. The remaining physical/lifecycle and fault-matrix gaps prevent declaring complete acceptance or a release-ready phase.

## Sections 7–16 local acceptance closeout

**Local reconciliation complete; §15 production acceptance withheld.** This is a documentation closeout, not another test run. The [section audit](sections-07-16-audit.md) identifies the requirements. The corrected PWA/admin run above, [notification acceptance](notification-acceptance.md), [independent code review](blokers.md#integrated-fixes-and-migration-compatibility--independent-code-review), [security review](security-review.md) and [release runbook](release-operations.md) establish the results below. No physical results were supplied. Each verified result applies only to the named layer; an unrun check is not a failed test.

| Requirement | Implemented and verified locally | Failed, or blocked and unrun |
|---|---|---|
| §7 Install, launch, offline data and sync | Built public shell and precache integrity passed. Two independently paired Chrome clients synchronized. Offline reload and tab reopen, queued edit, stale rejection, exact post-commit replay, denial lock and confirmed revocation purge passed. | **Unrun:** physical installation, icon/splash and standalone launch, process/OS restart, temporary denial with a nonempty queue through the full UI, dependent multi-tab replay and crash windows. |
| §7 Updates and refresh | A real waiting worker held activation for mounted checkbox, select and textarea edits; reverting them allowed activation and reload. | **Failed (source review):** hiding the dashboard unmounts the unsaved draft. **Unrun:** hide/resume with a waiting worker, manual refresh and save/conflict/uncertain-save paths. |
| §§8–8.2 Identity, Serbian UI, themes and mascot | Logo and mascot implemented; light/dark/system colors and touch geometry checked in four emulated orientations/sizes. Demo loading/error path now uses localized copy. | **Unrun:** full visual/state and copy review, reduced-motion behavior, child usability and physical layouts. |
| §§9–9.1 Rewards | SQL verified masked/empty exclusions, current/longest streak calculations, weekly awards, correction/withdrawal and all six milestone boundaries; browser clients saw the first award appear and withdraw. | **Unrun:** complete visual reward transitions (see §13.4). |
| §§10.1–10.3 Ownership, hosting and provisioning | Isolated local targets; clean seeded and empty 00–22 replay, idempotent authorized bootstrap, four presets and populated 08→22 preservation passed on `dado-notification-qa`. | **Blocked/unrun:** private repository/release identity, approved hosted target, plan/region, HTTPS routes, pairing ingress, real account and independent operation. |
| §§10.4–10.5 Secrets, backup and monitoring | Bounded public-build and service-log scans passed. Backup/restore and monitoring procedures now exist. | **Failed on inspected validation target:** credential-bearing startup log and unsafe effective queue/Vault grants; guard withheld credentialed dispatch. **Unrun:** operational encrypted off-project backup, isolated restore drill, hosted secrets and redacted monitoring/alerts. |
| §11 Phases 1–3 | Locked install/build, schema/upgrade, passwordless pairing, admin MFA and logout, session-aware household isolation, weekly/daily navigation, autosave and responsive layout have local evidence. Recovery passed in task 17. | **Unrun on current build:** recovery, signed paired-session termination/expiry with an already-open subscriber, sleep/expiry and concurrent fifth-failure boundary. Database `device_sessions.sql` passed 67/67; it does not exercise gateway expiry. |
| §11 Phase 4 | Browser task create/edit/archive/restore/reorder/delete, historical correction, inclusive masks, dated daily icons and zero chart fills passed. SQL verifies raw-count analytics, comparison and historical data. | **Failed:** historical correction offered without child configuration; confirmed rejection occupies retry slot. Drilldown omits occurrence icon. **Unrun:** mounted uncertain-write/resume and remaining chart/form cases. |
| §11 Phases 5–8 | PWA, identity and notification results are in §§7–9 and 12–13. Local SQL, browser, worker and concurrency checks ran; final PWA/admin harness checks were 57/57, recorded browser assertions 48/48 and analytics 104/104. | **Blocked/unrun:** remaining lifecycle, physical and release tests. Build success and deployment preparation do not complete phase 8. |
| §§12.1–12.2 Permission, targets and scheduler CRUD | SQL verified permission-only refresh preserves opt-out, management reads/writes, preview, test reservation, cancellation and invalid-zone isolation in dispatch. | **Failed (source review):** dashboard hides Delete for timed presets. **Unrun:** mounted invalid-zone repair, form/preview and actual device permission/renewal flows. |
| §§12.3–12.5 Conditions, presets and evening reminder | Four bootstrap presets/reruns passed, including enabled 21:00 Belgrade evening reminder. SQL checked condition/target, skip, activation boundary, pre-send changes and winter/summer offsets. | **Unrun:** real scheduled provider/device receipt. |
| §§12.6–12.7 Personalization and history | RPC template validation, variable preview, generic lock-screen payload, filtered history, reasons and immediate unsent cancellation passed. | **Unrun:** mounted token substitutions in both fields, history filters/pagination and physical lock-screen copy. |
| §§12.8–12.10 Execution, storage and security | Clean schema/upgrade, RLS and cross-household denial passed. On separately restricted `dado-notification-qa`, an actual minute Cron invoked Edge; encrypted requests reached a controlled local HTTP endpoint. Invalid-zone isolation, retries, uncertainty, retirement, auth denial and pre-send revoke passed. | **Blocked:** credentialed use on the independently inspected validation target. **Unrun:** real provider, hosted gateway and development-machine-off operation. |
| §§12.11–12.14 Panels, platforms, testing and acceptance | Local SQL **96/96 baseline + 31/31 required**; concurrent reservation **6/6 plus cleanup**. Worker click routing passed synthetically. These supersede task 20’s seven failed backend probes. | **Failed:** timed-preset deletion in dashboard. **Unrun:** complete five-panel workflow, device/desktop receipt in supported app states, physical taps, offline TTL and end-to-end delivery. |
| §§13.1–13.3, 13.5–13.6 Completion notification | Confirmed final write woke Edge before the minute tick; one selected recipient reached controlled transport. Concurrent finishes, receipt replay and undo/redo preserved one reservation. Configuration, targets, skip and recovery checked in SQL. | **Unrun:** full mounted event configuration, device receipt, timing and tap after app closure. Controlled `sent` records endpoint acceptance only. |
| §§13.4, 13.6 In-app celebration | Confirmed daily 100%, star and streak observed; provisional rollover suppresses rewards. | **Unrun:** complete happy mascot, confetti, gold star, progress and exact motivation together, including reduced motion. |
| §§14–14.1 Common rules | Weekly/calendar/analytics checks cover Monday–Sunday, Belgrade boundaries, future writes, historical schedules and masks. Controlled offline rollover passed on both routes. Notification tests covered all six reminder/celebration outcomes by state ordering. | **Unrun:** real midnight/DST and real 21:00 receipt; pending/crash and admin-correction exceptions above still apply. |
| §15 Global acceptance | Local evidence covers passwordless pairing/revoke, isolation/RLS, two-client sync/replay, task management, statistics, masks, reminder eligibility, celebration deduplication and emulated layout. | **Withheld:** open UI/security findings; installation, device receipt, backup restoration, secure production configuration and independence from local server/VPN remain unverified. |
| §§16–16.1 Authorization and deferred values | Recorded work used local fixtures and controlled transport. Release preparation documents the public/server configuration boundary and owner approval steps. | **Blocked/unrun:** production provisioning, migration and deployment require verified owner-supplied configuration and explicit approval under [Supabase Decisions](implementation.md#supabase-decisions--dado). |

The [remaining requirements and resume conditions](blokers.md#sections-716-remaining-acceptance-work) apply independently. No new local product decision was identified.

## Backlog reconciliation — `reconcile-backlog-closeout`

**Disposition at the original closeout:** 2/13 checkbox tasks closed locally; 11/13 and all seven verification rows remained open. For subsequent changes by ID, use the [execution matrix](execution-matrix.md). No phase or release was accepted.

### Current checks and provenance

Target: root checkout `/Users/dusanmilenkovic/Desktop/private-projects/dado`, existing installed dependencies, local Node/pnpm commands only. There is no Git metadata or owner-selected release revision. The post-check source observation at **2026-12-11T08:27:47.977Z** fingerprints 106 application, test, database, public/asset and build-input files. Source-tree SHA-256: `9eb9d183bbe66375326790577f740c7fccc3b1d982215a0fa6b959f24cc3df4f`.

Exact paths, per-file hashes and link results are retained in `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/reconcile-backlog-closeout-evidence-20261211.json` (file SHA-256 `3160bbff48227a90ac0c96efe18403b285a242a5f547b2455439f8e1eebd1fa2`). Its tree digest uses sorted relative path + NUL + lowercase file SHA-256 + LF, UTF-8; it is a source manifest, not a JCS context packet. The manifest was read back successfully. No pre-test fingerprint was captured, so concurrent source changes during commands cannot be ruled out; do not transfer these passes to another revision or a release target. Earlier acceptance manifests were not revalidated or renewed.

Current source includes `supabase/migrations/20261210000023_align_admin_correction_eligibility.sql` and new `admin_calendar.sql` assertions. Historical 00–22 database/upgrade passes do **not** cover migration 23; the runbook's opening 00–22 inventory is historical and must be reconciled by release preparation. No SQL suite or new migration was executed in this QA run.

| Check actually executed | Result and limit |
|---|---|
| `pnpm run typecheck` | PASS, exit 0. Root `tsconfig.json` includes `src` and `vite.config.ts`; compiler did not print help. |
| `pnpm run lint` | PASS, exit 0. |
| `pnpm run build --outDir /private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/reconcile-backlog-closeout-build-20261211` | PASS, exit 0, including root typecheck and production bundling. Existing checkout `dist/` preserved. The external-output warning was non-fatal; no output-directory deletion was requested. |
| `node --experimental-strip-types pwa/checks/acceptance.mjs <that-build>/service-worker.js` | PASS, 57 assertions, zero unexpected failures. Synthetic worker/DOM, calendar, links and precache tests only; not mounted admin, installation or receipt acceptance. |
| Local file/heading checks for `todo.md`, `README.md`, `docs/release-operations.md` | PASS, 36 links, zero missing files/anchors. Includes README → runbook and runbook → README Auth/bootstrap/worker links, resolved relative to each document. Does not attest operator execution. |

Post-edit validation at **2026-12-11T08:29:36.203Z** passed **54 links** across the backlog, README and four updated acceptance/runbook documents; confirmed exactly 13 checkboxes (2 closed, 11 open), all 20 B/V ledger rows in order, and all **106 source fingerprints unchanged** from the post-check manifest. Results were written/read back at `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/reconcile-backlog-closeout-doc-validation-20261211.json`. This verifies documentation consistency, not any previously unrun acceptance scenario.

### Checkbox ledger

Historical ledger from the original reconciliation. IDs follow checkbox order in `todo.md`; see the [current acceptance ledger](#current-acceptance-ledger) for later dispositions. “Open — retest” records insufficient evidence at that point, not a newly executed runtime failure.

| ID / backlog task | Implementation and decision authority | Evidence, disposition and responsible follow-up |
|---|---|---|
| B01 Root type checking | Root `tsconfig.json` includes both required paths; existing README/package commands define acceptance. | **CLOSED locally:** typecheck and root build script passed above. Reopen build task if either fails on the required next revision. |
| B02 Operator navigation | README routes link to `docs/release-operations.md#deployment-checklist`; runbook uses `../README.md` for Auth, bootstrap and worker. No new owner decision required. | **CLOSED locally:** all four navigation destinations resolve. This closes navigation only, not the procedures’ operational gates. |
| B03 Required dependencies | `package.json` still lacks TanStack Query, Zod and Recharts; `frontend-dependency-alignment.md` describes integration, not completed code or an approved substitution. Baseline remains binding. | **OPEN — implementation/approval:** route to dependency-alignment task. Integrate specified roles and pass boundary, access/cache, offline/replay and chart checks, or obtain explicit owner approval and align baseline/audit before QA retest. |
| B04 Header/key menu | `src/AppHeader.tsx`, `App.tsx` and `ThemePicker.tsx` implement key/menu, auth branches, dismissal and theme persistence. `redesign.md` supplies behavior. | **OPEN — retest:** source presence and build pass do not test authenticated actions, dismissal/persistence or phone/tablet/desktop layout. Route to header redesign task; run mounted signed-out/admin, selection/outside-click and viewport checks on the same build before closure. |
| B05 Typography | [`redesign.md`](redesign.md#typography-acceptance--proposal-v1) records the calculated baseline and the v1 role sizes, five viewports and readability/touch checks adopted on 2026-12-11 under owner delegation. | **OPEN — implementation and UI acceptance:** check computed sizes, zoom, contrast, readability and touch targets on the implemented UI. |
| B06 `Kod Oca` precedence | The owner selected [option B](redesign.md#kod-oca--approved-behavior) on 2026-12-11: scheduled occurrences through household today count as completed while masked. | **Implemented; local SQL checks passed.** The behavior contract reflects the decision. Weekly, analytics/rewards, admin calendar and notification checks ran with migration 24 in rollback transactions on the disposable database. Browser and physical push acceptance were not part of this validation. |
| B07 Missing-profile correction eligibility | Migration 23 now gates `canEdit` on a child profile; `AdminDates.tsx` uses it. `admin_calendar.sql` now asserts missing-profile eligibility and original-receipt replay. This supersedes the historical source omission, not its runtime acceptance hold. | **OPEN — implemented, correction task retest required:** apply/test migration 23 on a verified disposable target; no-profile read must be non-editable, Dates must offer no correction, and an already-committed exact retry must recover its receipt. Execute new assertions and mounted Dates checks; do not close from older write-denial passes. |
| B08 Definitive correction rejection | Independent review records `configuration_unavailable` falling through uncertain-retry handling. Existing behavior requires definite rejection to release its slot. | **OPEN — correction retry task/retest:** remove profile between load/submit; explain rejection, refresh eligibility and release slot/update hold. Separately lose a genuinely uncertain response and preserve exact retry. |
| B09 Draft on foreground validation | Independent review records private dashboard unmount discarding an unsaved draft. Earlier waiting-worker tests covered edited controls/reversion, not hide/resume. | **OPEN — draft lifecycle task/retest:** with waiting worker and changed icon/weekday, hide/resume; hide private content until grant, recover same-session draft and hold activation until save/discard. Cover scope loss without leaking another session’s draft. |
| B10 Dated analytics icons | `src/admin/AdminAnalytics.tsx` now renders `entry.icon` beside `entry.label`. The historical source omission is corrected; earlier dated **daily-view** icon acceptance is still a different view. | **OPEN — implemented, analytics drilldown retest required:** inspect a mounted history range spanning a midweek icon change and confirm both dated icon/label versions on correct dates. |
| B11 Timed-preset Delete | `src/notifications/NotificationEditors.tsx` now permits Delete for morning/afternoon/evening presets. Historical backend delete/cancellation evidence does not prove the combined mounted scenario. | **OPEN — implemented, Scheduler retest required:** delete one timed preset from mounted Scheduler, inspect cancellation reason and retained prior history, then rerun bootstrap on the verified disposable target and confirm it remains absent. See notification acceptance cross-reference. |
| B12 Startup credential output | README now describes `supabase/start-disposable.sh`, output suppression and operator-only logs. Procedure presence is not fresh target/log/rotation evidence. | **OPEN — startup-security task/operator:** verify restricted retained logs and fresh credential-free startup output on the affected target. Inventory recipients privately; if copies crossed the boundary, rotate and verify dependents. Unknown boundary/rotation keeps it open. |
| B13 Queue/Vault privileges | README grants procedure and guarded worker exist; independent security review found unsafe effective grants on the inspected validation target. A separately restricted notification target is not this target. | **OPEN — grants task/authorized operator:** preserve required owner/worker privileges, inspect effective grants, prove application-role denial and worker operations, reject unauthorized invocation, then observe Cron dispatch after the documented procedure. Do not provision worker credentials first. |

### Verification ledger

This is the historical verification ledger. The full acceptance scenarios and current routes are in the [backlog](../todo.md#verification-disposition) and [execution matrix](execution-matrix.md#verification-workstreams).

| ID / verification row | Evidence and governing requirement | Disposition / route / required retest |
|---|---|---|
| V01 Admin forms and updates | Corrected local acceptance recorded ordinary lifecycle and dirty-control/revert passes. B07–B09 and the full remaining-acceptance matrix still apply. | **OPEN:** admin correction/draft tasks first, then admin acceptance. Run save/discard/manual refresh/conflict/uncertain save with waiting worker; drop committed calendar/correction/rename/revoke responses, resume/retry and verify one original receipt/mutation. |
| V02 Authentication and offline sync | Historic 67/67 session SQL, controlled rollover, denial lock and bounded queue replay are not live signed-token expiry, queued-denial restart or process/crash acceptance. | **OPEN:** Auth/offline acceptance on a current authorized disposable stack; recovery/sleep, signed logout/expiry with already-open subscriber and live control, concurrent fifth failure, queued denial/regrant, dependent multi-tab/crash windows, process restart and real midnight/DST. |
| V03 Presentation | Historic zero-width chart, theme/color and geometry checks are bounded. Header changes and typography proposal do not establish full visual acceptance. | **OPEN:** presentation acceptance; nonzero charts, skewed-clock defaults, Serbian copy, themes/mascot/reduced motion/child usability and all specified celebration elements together only after confirmed completion. |
| V04 Notification management | `notification-acceptance.md` records backend/RPC/controlled transport passes, explicitly excluding mounted forms. B11 is still a prerequisite. | **OPEN:** Scheduler task then mounted five-panel notification acceptance; primary Devices, invalid-zone repair plus valid rule, both-field substitutions, conditions/targets/event config, preview/test, paginated filtered history and deletion. |
| V05 Installation and delivery | `physical-pwa-push-acceptance.md` records no usable enrolled devices/authorized HTTPS delivery setup in its discovery run. No new physical discovery or sends occurred here. | **OPEN — access/devices:** physical acceptance task requires enrolled Android/iOS phones/tablets, approved revision/HTTPS/subscriptions and independent sender. Execute the full installation/lifecycle/tap/TTL/opt-out matrix, supported desktop push, and real 21:00/final-completion receipt while development machine is disconnected. |
| V06 Backup and monitoring | Release runbook is preparation only; no operational encrypted off-project restore/monitoring sign-off is recorded. | **OPEN — owner/operator access:** recovery task needs approved storage/key custody and isolated outbound-disabled destination; record checksum, comparisons, duration/sign-off, weekly/pre-destructive schedules, repeat drills and redacted alert receipt. Migration replay is not restoration. |
| V07 Hosted release | The owner deferred the [hosted release](release-operations.md#hosted-release-authorization-record) on 2026-12-11. The exact revision, production targets, operator and execution scope are unconfirmed. Migration-22 data preservation does not establish old-shell preference compatibility. | **DEFERRED — owner must resume the release:** then confirm approval scope and pass the release gates, including HTTPS routes, recovery/MFA, peer-IP pairing, grants/monitoring and independent operation. Verify the cached pre-22 shell against the upgraded backend, document the refresh/support policy, and verify preference recovery after refresh. |

### Failure routing and closure rule

The B03–B13 task names identify the responsible backlog work; historic `task-17-integrate` cross-component and `task-20-acceptance` retest assignments remain applicable where documented above. These are local routes, not assertions that a remote tracker was updated. A code change, proposal, backend-only pass or historic result cannot close a mounted UI or target-specific gate. After each responsible task finishes, append its exact source revision/fingerprint, target, approved decision (where needed), command/scenario, expected/actual outcome and retained evidence to the relevant acceptance document; update this ledger and `todo.md` only after that retest passes. Failed retests return to the same task; missing approval/access/devices remain explicitly open. No old evidence timestamp is renewed merely by this reconciliation.

## Current acceptance ledger

**December 11, 2026 evidence reconciliation: partial; acceptance withheld.** The
[final local retest](final-retest.md#executed-results) passed lint, root typecheck,
isolated build and 57/57 synthetic worker checks. Seven SQL suites passed with
migrations 25–26 applied inside rollback-only transactions on a target persistently
through 24. Clean startup through 26 and populated rollout of 24–26 remain
unverified. The live Auth target was persistently through 23. This documentation
reconciliation adds no runtime result or release approval.

The workflow-specific owner skip remains recorded in [the backlog](../todo.md).
Read each status at its stated scope; see the [execution matrix](execution-matrix.md)
for owners, full scenarios and resume criteria.

| ID | Verified disposition and remaining gate |
| --- | --- |
| B01 | **Closed locally.** Root typecheck and isolated build passed again in the final retest. |
| B02 | **Closed locally.** README/runbook navigation to the deploy checklist, Auth, bootstrap and worker is verified; operating those procedures has separate gates. |
| B03 | **Bounded integration verified.** [Dependency alignment](frontend-dependency-alignment.md) covers normal application paths, scoped reads, input validation, offline/replay and chart periods. |
| B04 | **Owner disposition recorded.** No further header/key menu redesign in the skipped workflow; [mounted behavior](presentation-qa.md#executed-checks) has bounded evidence. Frozen and physical checks remain in V03/V05. |
| B05 | **Adopted, implemented and locally measured.** [Typography v1](redesign.md#measured-implementation) has browser measurements; real zoom and physical use remain in V03/V05. |
| B06 | **Approved behavior implemented with bounded verification.** [Option B](redesign.md#kod-oca--approved-behavior) credits scheduled masked occurrences through today, still blocks writes, leaves zero-due neutral and restores saved values when unmasked. The final SQL overlay passed; clean seeded and populated rollout evidence is still required. |
| B07 | **Bounded SQL and mounted verification.** [Through-23 preparation](current-disposable-acceptance.md) and [mounted Dates](admin-lifecycle-qa.md#executed-scenarios) cover missing-profile editability. The authorized exact receipt retry must remain covered in V01. |
| B08 | **Open for signed waiting-worker retest.** [Controlled mounted checks](final-retest.md#executed-results) passed definitive rejection and uncertain closure; verify hold release and exact genuine uncertainty on the aligned build. |
| B09 | **Open for signed waiting-worker retest.** [Integrated](integrated-local-acceptance.md) and [final mounted checks](final-retest.md#executed-results) passed draft navigation, remount/discard and original date/revision cases within their controlled scope. |
| B10 | **Bounded mounted verification.** [Presentation QA](presentation-qa.md#executed-checks) showed both dated icon/label pairs in analytics drilldown with controlled reads. |
| B11 | **Verified locally.** [Mounted Scheduler QA](notification-management-qa.md#executed-scope) observed deletion, immediate cancellation, retained history and bootstrap non-recreation. Carry forward into V04. |
| B12 | **Open; operator evidence needed.** [Defensive retest](final-retest.md#fresh-defensive-security-verification) verified wrapper suppression, exit codes and log permissions with a substitute CLI. Fresh affected-target startup and historical-copy disposition remain open. |
| B13 | **Open; affected-target endpoint blocked.** [Defensive retest](final-retest.md#fresh-defensive-security-verification) verified effective grants on `dado-validation-local`; missing and invalid authorization still returned 503. Verify 401/no work before provisioning and authorized Cron dispatch afterward on that target. |
| V01 | **Open.** Final controlled admin/notification checks passed 32/32. The signed frozen-build matrix with a canonical waiting worker and all four committed-response-loss/original-receipt cases remains unverified. |
| V02 | **Open; signed gates failed.** Controlled MFA privacy and 46/46 offline adapter checks passed. Live Auth passed 36/37 with subscriber controls but logged-out `get_access` returned HTTP 500; the mounted signed fixture did not render. Rerun signed lifecycle and the remaining live/physical scenarios. |
| V03 | **Open; frozen demo failure.** Controlled skew checks passed in [earlier integration](integrated-local-acceptance.md); final CSS-preserving mounted checks passed 30/30. The frozen demo lacked confetti and confirmation copy. Protected frozen completion, reduced motion, theme combinations, actual zoom and full screen coverage remain open. |
| V04 | **Open for current authenticated matrix.** [Earlier mounted management](notification-management-qa.md) passed on 00–24; later controlled checks and rollback SQL cover rejection/retry, draft navigation and legacy repair. Repeat the complete five-panel and primary Devices flow after real login on a persistently aligned target. |
| V05 | **Blocked/unrun.** [Physical acceptance](physical-pwa-push-acceptance.md) records zero real sends, receipts or taps. Requires authorized enrolled devices, reachable trusted HTTPS and independent sender/scheduler operation. |
| V06 | **Blocked/unrun.** The [recovery runbook](release-operations.md#backup-and-restoration-runbook) exists; approved encrypted off-project storage, key custody, isolated outbound-disabled restore, monitoring evidence and sign-off remain outstanding. |
| V07 | **Hosted release owner-deferred; cached-shell compatibility open.** [Hosted QA](hosted-release-behavior-qa.md) remains unrun. [Cached-shell QA](cached-shell-upgrade-qa.md) verified data preservation and current-client behavior without an authentic paired pre-22 shell; the old-client failure/refresh/preference recovery case remains unverified. |
