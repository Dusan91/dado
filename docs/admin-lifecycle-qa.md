# Admin lifecycle QA — 2026-12-11

## Result: acceptance failed on the currently served build

Tested the existing disposable `dado-accept-current` stack, API/database ports
58321/58322, using household A and its real password + TOTP administrator session.
No reset, production changes, notification credentials, or push delivery.

The browser loaded `/assets/index-BJwoNts1.js` from `http://localhost:5173`.
Its SHA-256 is
`fce2cd5812b4ecb14b687154044b3a4fb49f4afdcd583fd36b892328d1b435a2`.
This is **not acceptance of the current source**: the served bundle lacks
the draft retention/discard implementation now present in
`src/admin/AdminTasks.tsx` and `src/auth/AdminAuth.tsx`.

## Findings

1. **High — unsaved task draft lost on hide/resume.** Entered
   `QA preserve this unsaved draft`, installed a waiting worker, requested manual
   refresh, hid the document, then resumed with access revalidation held.
   Private content was removed during the hold. After releasing it, the new-task
   name was empty, without save or discard. The worker then attempted activation.
   `admin-lifecycle-draft-evidence.json` records the typed value, installed
   waiting worker, hidden/revalidation states, and final empty name.
2. **High — waiting update interrupts conflict review.** A competing calendar
   request committed revision 10 before the original revision-9 submission.
   The original returned `{"error":"conflict","revision":10}`. The UI displayed
   the conflict explanation and review acknowledgment control, but automatically
   reloaded **655 ms later**, without acknowledgment. The losing draft was empty
   by reload. See `admin-lifecycle-conflict-evidence.json`.
3. **Blocked — explicit discard path unavailable.** No discard controls appeared
   for the dirty new-task form; the deployed bundle does not contain
   `Odbaci novu obavezu` or `Odbaci izmene obaveze`. This path needs a rebuilt,
   redeployed candidate before it can be accepted.

## Executed scenarios

| Scenario | Observation |
| --- | --- |
| Profile removed between history load and correction submit | Clear rejection: `Ispravka nije sačuvana jer profil deteta nije podešen.` History remained visible; correction controls disappeared after refresh. |
| Profile missing before history read | Manual fresh read offered zero correction buttons, including historical scheduled rows; app-refresh control remained available. |
| Profile restored, then refreshed | Correction controls returned and a subsequent correction committed. Original profile name and creation timestamp were restored. |
| Hide/resume with held access revalidation | Only the public admin heading/introduction and access-check message remained; task names, history, device content and unsaved private draft were absent from rendered main content. |
| Dirty form + installed waiting worker + manual refresh | Refresh was deferred with the pending-changes explanation; typed name initially remained intact. |
| Successful save + installed waiting worker | Save committed, waiting worker activated, page reloaded and new task was visible. |
| Conflict + installed waiting worker | Backend correctly rejected the stale write; frontend review was interrupted by reload as described above. |
| Uncertain save + installed waiting worker | Committed response was dropped; uncertainty and exact-retry controls appeared. Manual refresh and hide/resume retained the waiting worker and retry. Exact retry returned the original receipt, then activation/reload completed. |
| Calendar, correction, rename, revoke lost-response retries after resume | All four reused identical request arguments and operation IDs, and returned identical original receipts. One audit effect each. |

## Exactly-once evidence

The fetch fault injector awaited a real successful backend response, copied only
its non-secret request arguments/receipt, then threw a transport error instead
of delivering the first response to the app. It did not fabricate RPC success.
All retries were initiated through the UI after hide/resume.

| Operation | Operation ID | Original and retry revision | Audit rows |
| --- | --- | --- | --- |
| Historical correction | `f2672f44-1090-4443-820a-4e72ea2642a0` | 4 | 1 |
| Calendar create | `09877d22-f361-4119-af6e-9bd686770154` | 5 | 1 |
| Device rename | `256bb626-2f21-4311-b87c-403acc016523` | 6 | 1 |
| Device revoke | `f40b5514-df97-493a-8587-901834795c2f` | 7 | 1 |
| Additional canonical-worker uncertain create | `e45f7972-1b75-4f29-a042-880a12c340d8` | 11 | 1 |

Household revision advanced once per committed operation, not per retry.
The correction has one completion row; each created QA task has one version row.
The losing conflict operation has no audit row. The device has the renamed value
and one revoked state. Browser receipt equality assertions passed for all five
retried operations.

Artifacts:

- `admin-lifecycle-rpc-evidence.json` — all four original/retry pairs.
- `admin-lifecycle-waiting-evidence.json` — additional same-URL waiting-worker
  uncertain-save pair, hidden state and eventual reload.
- `admin-lifecycle-conflict-evidence.json` — real competing commit, rejection,
  conflict UI and subsequent reload timestamps.
- `admin-lifecycle-draft-evidence.json` — draft loss and revalidation privacy.
- `admin-lifecycle-db-evidence.txt` — database audit, revision and row checks.

## Method, scope and remaining limits

- Visibility transitions used overridden `document.hidden`/`visibilityState`
  and dispatched visibility events; these are deterministic lifecycle checks,
  not physical-device background/resume validation.
- Initial waiting-worker exploration used a query-suffixed script registration.
  It was superseded for save/conflict/uncertain/draft tests by actual byte changes
  at the normal `/service-worker.js` URL: a temporary comment only, retaining
  the real install/cache/message/activation implementation. The served worker
  file was restored afterward; its body matches `pwa/service-worker.js`.
  Restored file SHA-256:
  `d8a9633adcce1e77f2b515ed59de65cb9606c7b51c90b81f52de9fb9dbdba55a`.
- The correction retry preceded waiting-worker installation. Rename/revoke
  retries ran with the exploratory waiting registration. Only the additional
  calendar retry was repeated against the canonical same-URL update fixture;
  do not infer complete cross-product coverage.
- An attempted run of `supabase/checks/admin_calendar.sql` **failed** at its
  seeded reorder assertion (inline block line 87, source line 92) on the already
  augmented QA database. The connection rolled back its transaction.
  This seed-dependent suite was not counted as passing; no clean reset was
  performed to rerun it.
- Household A intentionally retains five QA tasks, the completed 2026-12-07
  occurrence, renamed/revoked fixture tablet, audit/receipt records and test
  administrator TOTP enrollment. Final verified household revision: 11.
  Household B and all other stacks were outside the mutation scope.
- No application-source fixes were made. Acceptance remains failed until a
  source-aligned deployment is tested again, including explicit discard and
  all four retries under the canonical waiting-worker fixture.
- Final browser-registration cleanup could not be confirmed: the reload tool
  returned `No page found`. The served worker file restoration was independently
  verified on disk; this does not prove the final browser registration state.
