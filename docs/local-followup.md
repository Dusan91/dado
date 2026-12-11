# Local regression fixes — `task-local-followup`

Fixed seven confirmed defects and the reviewed same-household time-zone edge case. The candidate is local; the notification changes require migration `20261210000026` on a matching target.

## Candidate

- Application and database inputs (95 files): `sha256:ec31988e940549bc655c729214661968f9179c1ec72f80f1a3186dcad19abca2`
- Isolated production build (18 files): `sha256:737dc8e11b8a9b43a685cc30a3360a91e88defdf283c352eb2a086932223f1bb`
- Readback verified at `2026-12-11T11:04:40.542Z`. No Git metadata is available. The provenance manifest hashes sorted relative paths, a NUL byte, and each binary content digest. Its inputs include the logo, service-worker source and all migrations through 26.
- Evidence directory: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-local-followup.Gj21ne/`. See `candidate-manifest.json` for exact file hashes and `dist-final/` for the production build.

## Changes and fix evidence

| Fix | Changed application files | Verification |
| --- | --- | --- |
| Conceal the MFA setup key on suspension and through revalidation. Restore it only for the same current session and pending factor. | `src/auth/AdminAuth.tsx`, `src/auth/auth.ts` | Mounted coverage includes delayed validation, offline/reconnect, temporary failure, denial, same-session restore, and replaced sessions and factors. |
| Pin dirty task drafts to their original civil date, field defaults and revision. | `src/admin/AdminTasks.tsx` | Mounted coverage keeps a rolled-over draft on its now-read-only date and sends the original revision after refresh, producing conflict review without clearing the draft. |
| Release the retry hold on a definitively inactive **Disable push** target; preserve exact replay and Auth denial. Keep dirty rule/template drafts behind a discard confirmation. Make legacy out-of-range rule dates editable and reject new unsupported dates. | `src/notifications/adminData.ts`, `src/notifications/NotificationEditors.tsx`, `supabase/migrations/20261210000026_notification_config_boundaries.sql` | Mounted coverage covers the replacement target, decline/confirm choices and legacy date repair. SQL proves rejection without writes, one audit effect with exact receipt replay after target deactivation, authorization denial, and legacy read/repair. |
| Validate Monday–Sunday columns and cell alignment before caching weeks. Drop already-cached malformed snapshots without dropping queued edits. Replace a stale-zone adapter while preserving its authorized partition and outbox. | `src/weekly/data.ts`, `src/weekly/privateStorage.ts`, `src/weekly/liveData.ts`, `src/auth/DeviceSession.tsx` | Chrome adapter checks cover malformed response rejection, confirmed-cache preservation, legacy icon-less cells, queue preservation, and the old-zone storage boundary. |

Changed test files: `supabase/checks/auth_lifecycle_integration.mjs`, `supabase/checks/auth_offline_browser.mjs`, `supabase/checks/auth_offline_mounted.mjs`, `supabase/checks/integrated_browser.js`, and `supabase/checks/notifications.sql`.

## Validation scope and remaining prerequisites

- Root lint, typecheck and production build passed. Synthetic PWA: **57/57** (`pwa.txt`). Mounted admin/notification: **32/32** with controlled adapters (`admin-notifications-mounted.json`). Chrome offline adapter: **46/46** with real browser storage and controlled RPCs (`auth-offline.json`). Mounted Auth: **28/28** with live signed device sessions and controlled admin enrollment (`auth-mounted-final.json`).
- The live Auth run confirmed that the local user endpoint returns the matching pending TOTP factor. The final diagnostic passed **36/37**, including both open-stream denial checks with positive controls. The logged-out `get_access` check returned HTTP 500; the local REST service logged statement timeouts during the runs. Earlier runs had inconsistent gateway/Realtime controls (`auth-live*.json`). The full signed-session gate remains open.
- Seven SQL suites passed on `supabase_db_dado-qa-25` with migrations 25–26 loaded inside each rollback-only transaction. Analytics passed **110/110** and notifications passed **100/100 baseline** plus **40/40 required** (`sql-notifications-final.txt`). An earlier notification run hit a fixture clock mismatch; the expiry fixture now uses the same SQL statement clock as recipient selection. The target still reported migrations 00–24 afterward.
- An aligned disposable stack with migrations 00–26 persistently applied is needed for authenticated frozen-build acceptance, including the waiting-worker/exact-receipt matrix and real enrolled-admin recovery/TOTP. The Auth tests here use `dado-accept-current` (00–23). Synthetic lifecycle events do not establish physical sleep, wall-clock rollover, or provider delivery.
- Defensive infrastructure prerequisites remain operator work: inventory historical startup logs and rotate affected credentials if they left the operator boundary; restore the controlled local worker endpoint, verify missing/invalid authorization returns 401 before provisioning, then verify authorized Cron dispatch. The previous affected-target result was 503. No hosted settings were changed.
