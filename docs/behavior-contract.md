# DADO behavior and integration contract

[implementation.md](implementation.md), including [Supabase Decisions — DADO](implementation.md#supabase-decisions--dado), is the acceptance baseline, with the later [owner decision on Kod Oca](redesign.md#kod-oca--approved-behavior) taking precedence for progress and rewards. The [local integration contract](local-integration.md) fixes the interfaces and delivery order for phases 1–3. Later-phase behavior below does not expand that scope. Operation names describe behavior, not deployed endpoints.

## Authority and pairing

Every protected operation takes a household ID. The server derives the principal from the session and checks current membership in that household. A device also needs an active device record bound to that principal and household. Validate all referenced IDs against the same household, including in joins, writes, subscriptions, and audit reads. Enforce this through database policies, constraints, and protected mutation functions; do not expose a direct write path around the checks.

| Principal | Allowed access |
| --- | --- |
| No session | Public app shell and sign-in only |
| Unpaired anonymous session | Redeem a code; no household discovery or household reads |
| Paired device | Read its weekly views, derived rewards and sync notices; set eligible completions |
| Household administrator | Read household analytics, manage tasks, dates, devices, codes and settings; correct eligible historical completions |

Administrator sign-in is separate, by email/password with MFA support. Sign-in alone grants no role. Provision administrators outside public registration. Use HTTPS and keep privileged keys server-side.

- `issueCode` returns a random six-digit decimal string once, an opaque challenge ID and a server expiry exactly five minutes after issue. Replace any unused code for this household. Store a keyed digest, never log the secret, and expose neither codes nor digests to paired clients.
- `pair(challengeId, code, deviceName, requestId)` requires an online anonymous session. Resolve the household from the challenge; atomically consume the unused, unexpired code and bind membership and device. Concurrent consumers cannot both succeed. A retry of the same successful request by the same principal returns the existing active binding. Reject attempts to replace an existing binding. Return household ID, device ID and time zone; persist the session locally.
- Invalidate the challenge on its fifth failed attempt, even across different sessions or IPs. Return the same invalid-code error for unknown, expired, invalidated and spent challenges or incorrect codes. Additionally throttle after five failures per fifteen minutes independently by session and network source; return a retry delay. Pairing never works from cached credentials alone.
- `listDevices` returns IDs, names, last server-observed activity and revocation state. `renameDevice` changes only the label. `revokeDevice` invalidates the binding, including for existing sessions, subsequent writes and protected stream delivery. A fresh pairing after revocation requires a new session and code. Revalidation cannot remotely erase a disconnected device.

## Calendar and obligations

Use one household IANA time zone (local fixture: `Europe/Belgrade`). The server's instant determines household **today**. Store obligation keys as civil dates (`YYYY-MM-DD`); use UTC instants for audit, expiry and last activity. Weeks run Monday through Sunday inclusive, including across month/year and daylight-saving boundaries. Navigate by calendar days rather than 24-hour intervals. Provisionally fix the zone once household history exists; changing it then needs a migration decision.

A task has a stable ID and dated versions with inclusive start and exclusive end dates. A date owes one occurrence if the task exists, is active, is not archived/deleted, and its effective weekday mask includes that date. Record the effective label, icon and order too. A week spanning versions uses the latest applicable row label/order in that week (stable ID breaks ties); cell details and history use the date's version.

Task creation and schedule, presentation or lifecycle edits default to household today; allow future effective dates, reject backdating before today. Apply until the next scheduled version, preserving later changes. Never overwrite earlier intervals. Archiving stops obligations from its effective date until explicitly restored; deletion ends the schedule permanently and cancels future versions. Retain the ID, versions and completions; do not cascade-delete history. Effective-date changes may change today's denominator. Keep completions masked if a date becomes unscheduled, and reveal them if that occurrence becomes eligible again.

`setDayStatus(firstDate, lastDate, status)` sets or clears “Kod Oca” atomically for an inclusive range of household-local civil dates, including historical dates. This is an overlay: show the label, distinguish the column, disable every cell, and forbid **all** completion writes there at the database boundary, even admin corrections. Do not clear saved completion values or change task versions. Clearing the overlay immediately restores the schedule and the saved completion values applicable on those dates; a missing value is unchecked. Recompute affected statistics and downstream streaks. Removing the status does **not** replay rejected or stale pending edits.

## Operations and concurrency

| Operation | Input and result |
| --- | --- |
| `readWeek` | Household and anchor date. Return canonical Monday, seven dated columns, household zone/today, ordered rows scheduled at least once that week (even if masked), and per-cell scheduled state, mask, displayed completion, edit permission and opaque version token. Include daily/weekly counts, rewards and a consistent household snapshot revision. An empty week still has seven columns. |
| `setCompletion` | Household, task ID, civil date, desired boolean, observed cell token, operation ID. Devices may check or uncheck **today only**; administrators may correct today or earlier. Both require a scheduled, unmasked occurrence. Validate against server today at commit, including for offline replay. Return committed value, fresh token and revision. |
| Admin mutations | Household, operation ID, expected revision and typed payload: task create/edit/archive/restore/delete, ordered task IDs with effective date, day-status range, device/code operations or settings patch. Validate fields, date bounds, IDs and expected revision; reject stale edits for review. Commit multi-row edits, revision and admin audit entry together. Return affected IDs/date ranges and new revision. Code secrets are never in the audit. |
| `readAnalytics` | Admin only: household, inclusive local date range, day/week/month/year grouping and optional task ID. Return buckets, totals, per-task counts, dated history and comparison periods with coverage dates. Use the same occurrence rules as the grid; expose raw counts for charts and heatmap. |

Keep one completion per `(household, task, date)`; an absent row means false. Serialize eligibility checks with concurrent schedule, date-status and completion updates. The cell token must change when its completion is written or its eligibility changes, **even if a later change restores the old value**. An explicit admin correction fences prior device edits even when the boolean is unchanged. An admin editing a stale view must refresh and confirm before overwriting. A new eligible device edit based on the corrected token is allowed.

Deduplicate writes by household, principal and operation ID; bind the ID to its exact request. After checking live authorization, recognize a committed retry before checking preconditions and return its receipt without repeating effects. Reject ID reuse with changed input. For one-time secret issuance a duplicate receipt need not contain the secret; issue a replacement if delivery was lost. Retain completion receipts for the supported queue lifetime (provisionally no automatic expiry). Distinguish unauthenticated, forbidden/revoked, invalid input, ineligible, conflict, throttled and temporary failure. Return current state for conflicts only when authorized. Never resolve conflicts by device timestamp.

## Online and offline synchronization

1. Online, restore the session, validate its binding, subscribe to authorized household revision notices and fetch a consistent week. Notices invalidate data; they are not authoritative cell writes. If a newer notice arrives during a fetch, fetch again. Ignore older snapshots. Revalidate and refetch on reconnect, resume, manual refresh or a stream gap, even without a notice.
2. Store confirmed snapshots and an outbox in IndexedDB partitioned by environment, household and principal/device. Cache the public shell separately. Offline, a previously paired device can open cached weeks; show an uncached week as unavailable, never as zero progress. Admin mutations and pairing require connectivity. Estimate today in the cached household zone for provisional checks only.
3. Persist an eligible edit's desired state, base token and operation ID before showing it as pending; derive the grid from snapshot plus overlay. Coalesce unsent changes to one cell against its original token. Once dispatched, freeze the request; serialize later edits to that cell behind its receipt. Display offline, pending, synced and rejected states distinctly. Do not present pending achievements as confirmed.
4. On reconnect, validate access **before** displaying fresh private data or draining the queue. Refresh affected weeks, then replay frozen requests unchanged (a lost response may already have committed). Never rebase stale intent onto a new token automatically. For a subsequent edit behind an acknowledged request, use its predecessor's committed token, not the latest observed token. On a conflict or ineligible response discard the affected overlay and dependent edits, show the authoritative value and reason, and require a new deliberate edit. Continue unrelated cells. On temporary errors retain requests and retry with backoff; on expired authentication suspend replay pending revalidation.
5. On confirmed revocation, logout or identity change, unsubscribe, hide private views and purge the old partition including pending writes. Do not transfer cached data to a new pairing. A disconnected device may still see its last authorized snapshot until revalidation.

## Counting and rewards

Use the household-local civil date as the boundary: count scheduled occurrences through and including household today. Future cells remain visible as plans but contribute neither due nor done and do not change rewards or streaks. For daily, weekly and analytics progress, `due` counts all scheduled occurrences through today. `done` counts those with a true completion or an active “Kod Oca” status. Display masked occurrences through today as credited and read-only, regardless of saved value. `unfinished = due − done`. Use `100 × done / due`, rounded to the nearest whole percent for display only. Aggregate counts before dividing; never average daily percentages. Compare weeks using their own denominators, label partial weeks, and report percentage-point change only when both have a denominator.

For zero due, return null percentage, show no progress value, and award no star or confetti; a zero-obligation date is neutral. Heatmaps distinguish future, masked and unscheduled dates from a due day with zero completions. A successful day requires `due > 0` and `done = due`, irrespective of display rounding. Award exactly one derived star for each successful household-local date, regardless of how many tasks were completed that day.

A streak counts consecutive successful household-local dates with obligations. Increment it once per successful date, including a masked date with at least one scheduled occurrence. Skip future and zero-obligation dates without increment or reset. A closed incomplete day with obligations resets the count; today can extend it once when complete but does not break it before household-local midnight. Provisionally grant one weekly achievement per household/week once Sunday has ended, if the week had at least one obligation and every obligation was completed or credited. Stars, streaks and achievements are derived: historical corrections and status changes can add or remove them.

Applying or clearing “Kod Oca” does not generate a completion event, confetti, a celebration push or a catch-up push. Unfinished-task reminders still skip a masked day with `masked_day`. After clearing the status, evaluate later reminders against the restored obligations.

## Local acceptance examples

- Two sessions redeem one code concurrently: exactly one device gains access. Its session cannot read another household by changing a task or household ID.
- Monday has 1/1 done and Tuesday 1/3. The elapsed week's progress is 2/4 (50%). Mask Tuesday: 4/4 (100%), zero unfinished, one Tuesday star and a one-day streak extension. Clear the mask: Tuesday returns to 1/3, the week returns to 2/4 and Tuesday loses its derived star without a completion write.
- Archive a daily task effective Wednesday: Tuesday still appears in history and counts; Wednesday has no obligation. Deleting the task later cannot change Tuesday.
- Queue a check offline. An admin explicitly corrects the same cell to unchecked or sets then clears “Kod Oca”. Reconnection shows the committed value and rejects the stale intent. If the original check already committed before response loss, replay returns its receipt and does not undo a later correction.
- Queue a check before household midnight, reconnect after midnight: a previously uncommitted device write is ineligible. Reconnect after revocation: no queued write is sent.
- Future dates and dates with no obligations are neutral, even when masked. A closed week with no obligations has no percentage and no achievement. A closed week with one scheduled day fully completed or credited and six neutral days earns one achievement and one star; that successful date increments the streak once.

See the [device pairing requirement](implementation.md#32-device-pairing) for the decided pairing behavior and the [blocker register](blokers.md) for live validation dependencies. These examples can run against a local adapter without a live project.
