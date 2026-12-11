# Dashboard notification management QA

Task: `verify-notification-management` · **2026-12-11**

**Result: 39 distinct mounted-dashboard assertions passed across resumed runs.** Final evidence/source comparison: **2026-12-11T09:58:52.892Z**; all 32 fingerprinted source files still matched. No application code or migrations were changed.

## Executed scope

The actual `/admin` dashboard was exercised in isolated headless Chrome against a separate local backend, not mocked RPCs or a component-only harness. Password login and real TOTP verification unlocked the administrator dashboard.

| Dashboard scenario | Result |
| --- | --- |
| All five notification panels | Overview, Scheduler, Templates, Devices and History mounted and loaded. |
| Malformed legacy zone beside a valid rule | Overview and Scheduler remained usable with an enabled `Legacy/Not_A_Zone` rule. The valid evening rule retained its 21:00 editor and eligible preview. The malformed rule was repaired through Scheduler to `Europe/Belgrade`; persistence was checked in the database. |
| Template variables | Exact expected values for all eight supported variables were verified in **both title and body**. An unknown variable was rejected without creating a template. The valid template saved successfully. Preview created no delivery reservation. |
| Conditions and targets | The existing incomplete-task rule preview was eligible. Always, no-completed-tasks and all-completed conditions were saved. A partially completed day displayed the unmet-condition reason. Selected-device targeting required a recipient; switching to all active devices cleared saved selections. |
| Clock and event configuration | A one-time rule saved its date and selected recipient. Editing to recurrence preserved the inclusive date range and selected weekdays. A completion-event rule forced `all_tasks_completed` and stored no clock/time-zone/recurrence data; clock controls disappeared from the form. |
| Notification Devices | Permission, preference and subscription state displayed. The test action created one audited reservation. Repeating it showed the rate-limit message without creating another reservation. |
| Primary Devices push controls | The separate Devices → Push interface mounted, queued a test for the second device, and disabled that device after confirmation. The opt-out persisted while permission and subscription remained; test/disable controls disappeared for the opted-out device. |
| History pagination | First page had 30 rows; second had the remaining eight. Previous returned the identical first page in the same order. |
| History filters | Combined inclusive date, status, device and type filters selected only the intended test request. Empty results were explicit; a reversed date range was rejected. |
| Timed preset deletion | Scheduler's Delete action removed the morning preset from the mounted list. Its unattempted pending reservation immediately became `cancelled / schedule_deleted`. All **36** existing preset history rows were retained. |
| Bootstrap preservation | Rerunning the actual `supabase/bootstrap.sql` with the same administrator retained exactly one disabled, deleted morning-preset row. A fresh dashboard reload still omitted it while retaining the valid evening rule. Filtered history continued to show the deleted preset and its readable cancellation reason. |
| Disable cancellation and overview refresh | Disabling the repaired legacy rule through its editor immediately cancelled a separate pending reservation with `schedule_disabled`. Mounted filtered history displayed both distinct disable and deletion reasons. Overview then showed one remaining active push recipient. |

## Isolation and evidence

- Disposable project: `dado-notification-management`; database container: `supabase_db_dado-notification-management`.
- API/database/Studio/mail/analytics ports: **59321/59322/59323/59324/59327**; shadow port **59320**. Source app: `http://127.0.0.1:5191/admin`.
- Migrations **00–24**, seed and bootstrap were applied to this new target. Existing stacks were not reset, migrated or used for destructive scenarios.
- Device preferences/subscriptions, partially completed tasks, malformed legacy rule and historical delivery rows were controlled SQL fixtures. History fixture `sent` rows are synthetic, not evidence of provider acceptance.
- Restricted evidence directory: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/verify-notification-management` (mode 700). It contains the executable browser driver/scenarios, fixture scripts, per-run JSON results, redacted HTTP outcomes, DOM snapshots and source fingerprints.
- Browser actions used mounted DOM controls and their real handlers. SQL was used for fixture setup and persistence assertions; bootstrap was rerun as the local operator.
- Cleanup completed at **2026-12-11T09:59:49.382Z**: this run's Chrome and app-server processes were terminated, and `stop --no-backup` exited successfully for `dado-notification-management` only. Evidence/scripts were retained; no worker credentials or Vault wake secrets were provisioned.

## Checks and limitations

- `pnpm run lint`, `pnpm run typecheck` and `pnpm run build --outDir <restricted-evidence>/static-build` passed. Existing `dist/` was preserved.
- The notification SQL regression suite passed **100/100 baseline** and **31/31 required-behavior** assertions. Its initial invocation correctly refused the non-idle queue left by the browser tests. A rerun temporarily finalized those fixtures inside the suite's same rollback-only transaction; all changes rolled back, and both original test reservations were verified restored afterward. The nested `BEGIN` warning and intentional invalid-zone warning were expected. Log: `notifications-regression.log`.
- The shared browser tool was unavailable because another session owned its browser profile; this run used its own Chrome profile and debugger.
- The initial stack start timed out. A retry with the cached CLI **2.122.1** succeeded, with both startup output streams suppressed. Fixture setup initially looked for the public key in the wrong container environment; reading CLI status privately resolved that setup error.
- Initial TOTP verification did not unlock the dashboard; a fresh-code retry passed. Later backend timeouts briefly replaced the dashboard with its unavailable/retry state. The retry recovered access and the remaining scenarios passed. Unused services belonging only to this disposable stack were stopped to reduce load.
- Two initial harness assertions were corrected: checkbox automation needed a native click, and a rule switched from once to daily retained its once-date weekday rather than selecting every weekday. Corrected mounted scenarios passed. These are test-harness corrections, not application fixes.
- Acceptance was executed across resumed browser runs, **not one uninterrupted clean run**. No application regression has been confirmed by these scenarios.
- Context7 was unavailable due to its monthly quota. No new dependency was introduced.
- Test actions were verified as **queued reservations**, not real-provider delivery. Physical devices, browser permission prompts, push receipt/decryption, visual presentation and physical notification taps were not tested. This report grants no whole-feature or production acceptance.

## `task-notifications` reconciliation

The original 39 assertions retain their scope and timestamp. The morning preset's mounted deletion, immediate cancellation, retained history and bootstrap persistence meet B11; Scheduler still offers Delete on all three timed presets. No cancellation, history, or bootstrap logic needed a change. The original run deleted only the morning preset.

Two separate gaps were found in the current code:

- A recipient revoked after Devices loaded was returned as `forbidden`, the same result as lost administrator access. The dashboard could retain an exact retry indefinitely even though the server rejected the request before reservation. Migration `25` gives an authorized administrator a distinct recipient-rejection result; the panel refreshes its protected data and releases the retry hold. Committed requests still replay before recipient validation, and ambiguous responses still keep the original operation ID. Apply the migration before deploying the client change.
- Switching notification panels or leaving Notifications via the dashboard tabs unmounted dirty rule/template forms. These navigation actions now ask before discarding the draft.

**Targeted verification:** Headless Chrome passed 12 assertions across Notifications → Devices, primary Devices → Push, and draft navigation. The mounted components used a local HTTP fixture that truncated its response after recording a reservation. Both Devices paths rejected stale recipients without retaining the retry hold, then retried the interrupted alternative with the exact same operation ID and one simulated reservation. Navigation tests covered declining and confirming discard and switching with no dirty draft. The final run completed at **2026-12-11T10:36:52.915Z**. This transport simulated the RPC and response loss; no push provider or Edge worker was contacted.

Migration `25` also passed targeted checks in a fresh local PostgreSQL cluster with minimal authorization and recipient fixtures: a revoked recipient produced no reservation or audit; an eligible alternative reserved once; exact replay found that reservation after revocation; and an unauthorized administrator could not replay it. Lint, typecheck and the production build passed. The isolated Supabase stack never served Auth, including after a retry with fewer services; it was stopped. The full notification SQL suite and the authenticated `/admin` regression on migrations `00–25` were not rerun. Evidence and source fingerprints are in the restricted `opencode/task-notifications/` directory alongside the original evidence directory. Context7 was unavailable due to its monthly quota.

**Still to rerun:** On a fresh `00–25` target, run the full SQL suite and exercise revoked-recipient rejection, selecting another recipient, an interrupted response after commit, and dirty rule/template navigation after real administrator login and TOTP. Repeat the five-panel smoke test on the same frozen build; the earlier mounted preset deletion/history/bootstrap pass remains valid for its original source. Use the controlled worker destination if exercising dispatch. B13 still needs authorization and Cron evidence on `dado-validation-local`; V05 still needs actual provider and physical-device evidence.
