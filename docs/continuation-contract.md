# DADO phases 4–7: shared interfaces

Based on the [continuation audit](phase-audit.md#continuation-audit--phases-47). These are worker-facing contracts, not claims that endpoints exist. Names below identify application operations; transport wrappers can map them to SQL or server functions. Keep the [calendar, retry and counting rules](behavior-contract.md) and [paired adapter types](../src/weekly/data.ts). The [original JSON examples](../continuation-fixtures.json) are historical where mask counting differs from the [approved `Kod Oca` behavior](redesign.md#kod-oca--approved-behavior).

## Whose completion is it?

[§6.1 and §10 / Supabase Decisions](implementation.md) distinguish the tracked child from the person or device making a write. Initial scope is one child per household. Migration 05 enforces this: `child_profiles.household_id` **is the profile primary key**. Thus `(household_id, task_id, civil_date)` identifies one occurrence for that child, even when two devices and an administrator edit it. Preserve this key, completion receipts and historical rows. Resolve the child through the household profile, never by display name, Auth user or the first row of a query. If the profile is missing, report configuration unavailable for child-specific operations; do not synthesize a child.

`childKey` below means that profile key. A second tracked child is outside this release. Before accepting one, introduce independent child IDs, explicitly map existing history to the original child, and scope assignments, completions, tokens, analytics, rewards, cache and delivery uniqueness to that child. Reject ambiguous historical ownership rather than combining histories.

## Admin operations and reads

All operations carry `householdId`. Check live, non-anonymous admin membership, required assurance and an unended session on every call, including receipt lookup. Discovery returns the provisioned household only if authorized; otherwise return no access or an explicit ambiguity error. Never pick the first membership. On resume, hide admin content until revalidated. Protected admin acceptance depends on the ended-session and multi-membership checks in the audit.

| Interface | Contract |
|---|---|
| `readTasks(householdId, effectiveDate)` | Return `{revision,tasks}` including stable task ID, effective label/icon/order/weekdays, active/archive/deletion state and effective interval. Include inactive/archived tasks for management. |
| `mutateCalendar({householdId, operationId, expectedRevision, kind, payload})` | `create` takes effective date, label, icon, weekdays (ISO 1–7), active and order; `edit` takes task ID, effective date and changed fields; `archive/restore/delete` take ID and effective date; `reorder` takes effective date and ordered IDs (complete applicable set, no duplicates); `setDayStatus` takes firstDate, lastDate and status (`kod_oca` or null). Return `{revision,taskIds,firstDate,lastDate}` (null last date for open-ended impact). Inclusive mask ranges; dated task edits preserve history. Atomic audit, revision and exact-request receipt. |
| Correction and Devices | Use existing `setCompletion` with the observed **cell token**, and existing issue/list/rename/revoke operations. Freeze rename/revoke request and ID across uncertain retries. No general-purpose table editor. |
| `readAnalytics({householdId,firstDate,lastDate,group,taskId?,compare?})` | Inclusive civil dates; `group` = day/week/month/year; `compare` = explicit second range. Return `{revision,today,totals,buckets,comparison,byTask,days,history}`. Each bucket/comparison includes actual covered dates and raw `{done,due}`. `comparison` null when absent. `days` distinguishes future, masked, zero-due and due; includes counts and status for heatmaps/special days. Group by stable task ID; for task drilldown return dated schedule labels, eligibility and confirmed cell values/tokens with `history`. Derive unfinished, percentages and percentage-point changes from raw counts per behavior contract. |
| `readRewards({householdId,firstDate,lastDate})` | Paired or admin read. Return `{childKey,revision,today,starDates,awardedWeeks,currentStreak,longestStreak,successfulDays,milestones}`. Dates and Monday week keys are filtered to requested period; scalar totals and milestones use all eligible history through today. Milestones are earned keys `first_day`, `three_days` (total), `streak_7/14/30` (three distinct keys), `tasks_100`. Compute from confirmed occurrences at one snapshot; corrections can withdraw or restore awards. Use the same aggregation for dashboard streaks. Local animation is a confirmed incomplete→complete transition, never a cache load, pending overlay or receipt replay. |

## Paired session and offline adapter

`DeviceSession` owns access decisions; the adapter owns confirmed weeks, outbox and revision subscription. One adapter per binding. Preserve `WeeklyData.readWeek/setCompletion/subscribe` for both views. Add lifecycle commands at the owner boundary: `open(binding, mode)` → adapter, `suspend()` → stop network/replay, `resume(validatedBinding)` → refresh and drain, `close({purge})` → cancel callbacks, unsubscribe and optionally erase the partition before identity replacement. Make teardown repeatable; late reads or receipts from a closed instance cannot update UI or recreate purged storage.

| Session outcome | Adapter behavior |
|---|---|
| Cold offline, same locally restored previously validated identity | Open only that environment/household/Auth principal/device partition, without waiting for a stream. `online:false`; cache miss is `week:null`. Pairing and admin access are online only. |
| Reconnect, foreground, stream gap or expired credential | Suspend replay, revalidate session and active binding. A temporary denial/network failure retains storage; an indeterminate identity cannot unlock a partition. Once validated, subscribe, refresh affected weeks and drain. Recheck server today across midnight. |
| Confirmed logout, revoke or changed identity | Hide private state, close with purge. Never drain the old queue into the new binding. |

Use `WeekState.pending[cellKey(taskId,date)]` as a display overlay only. Persist intent before returning `queued`; coalesce never-dispatched edits, returning `cancelled` when intent returns to baseline. Freeze dispatched requests, including ID/token, across process restart. Replay for a receipt even if the refreshed cell differs. Only its confirmed predecessor supplies a dependent edit's token. Conflict/ineligible drops that cell's dependent chain; unrelated cells continue. Temporary failure backs off without losing intent. Public shell cache contains no private responses.

## Notification configuration, delivery and click

Provision stable preset identities once. Preserve the existing evening row, its identity and operator edits on upgrade; use bootstrap provenance for matching, and flag ambiguous existing rows for reconciliation rather than guessing or inserting a duplicate. Seed missing presets for existing provisioned households and new bootstrap; reruns never reset choices.

| Preset | Trigger | Initial policy |
|---|---|---|
| Morning / afternoon | Daily 08:00 / 16:00, Europe/Belgrade | Disabled; use §12.4 copy. |
| Evening Reminder | Daily 21:00, Europe/Belgrade | Enabled; exact existing bootstrap copy and condition: unmasked, nonzero due, incomplete; all authorized active subscriptions. Other timed schedules default off. |
| Daily Completion Celebration | Confirmed transition to fully complete **today** | Enabled, §13.1 copy, all authorized active subscriptions. No clock time or next scheduled occurrence. |

Supabase Decisions disables additional **schedules**; §§12.4 and 13 require the **event** enabled. No owner decision is outstanding. Neither configuration nor preview sends a push.

| Caller | Interfaces and results |
|---|---|
| Paired device | `registerPush(householdId,subscription)` upserts/replaces its own endpoint and keys after permission; `setPushEnabled(householdId,enabled)` toggles only its own preference. Resolve device from session. Return own enabled/subscription state. No cross-device endpoint reads. |
| Verified admin | `readNotificationConfig(householdId)` returns overview counts, next send, rules, templates and device summaries (permission as last reported/unknown, enabled, subscribed, last accepted). `saveRule`, `deleteRule`, `saveTemplate`, `disableDevicePush` use the admin mutation envelope and return affected ID and revision. Rule has ID, name, enabled, trigger (`clock` or `completion`), template ID, condition and all/selected household device IDs. Clock adds local time, zone, weekdays, once/repeat and inclusive start/end; reject clock fields on event. Templates have title/body and only §12.6 variables. |
| Preview, test and history | `preview(householdId,rule,date)` returns rendered title/body, eligibility reason and next occurrence or null. `testSend(householdId,deviceId,templateId,operationId)` reserves a rate-limited, audited test; still checks active authorized subscription and preference. Test IDs never consume a production occurrence. `readDeliveryHistory(householdId,{dateRange,status,deviceId,type,cursor})` returns paged rows: rule/name, rendered text, scheduled/actual instant, recipient, attempts, status and reason; no subscription secrets. |
| Server only | Minute tick resolves due clock occurrences by local date/time (one per local slot on fall-back, skip nonexistent spring-forward time). Completion commit atomically records an event only for a confirmed incomplete→complete transition today. Wake dispatch immediately after commit; periodic drain recovers missed wakes. Historical corrections, pending edits and receipt replay do not create events. |

Reserve each delivery atomically: clock key `(household,rule,localDate,localSlot,device)`; celebration key `(household,childKey,localDate,celebration,device)` survives undo/redo and template edits. Use a durable unique key and a single processing claim. Before each send re-read rule/version, date/freshness, mask, due/done, condition, target, live binding, preference and subscription; render from this confirmed state. Ignore stale events from prior days. Record scheduled → processing → sent (push service accepted), skipped (reason), failed, or cancelled. Bound retry count and validity window, retire invalid endpoints, recover abandoned claims; a lost transport acknowledgement is uncertain, not proof of non-delivery. Do not blindly resend an ambiguous accepted push. Send lock-screen-safe text and a fixed route, never credentials or private task history.

**Click contract:** payload `url` is `/daily?date=YYYY-MM-DD` using the reserved delivery’s household civil date. Focus or navigate an existing same-origin overview, or open the validated daily link. Legacy `/daily` links and invalid destinations fall back to household today. Normal pairing, revalidation, offline-cache and edit restrictions still apply.

## Single writers and forward order

Owners below are exclusive workstream roles. Request shared edits from the named owner. Deliver components, copy keys, style requirements and worker event handlers separately for assembly.

| Writer | Files |
|---|---|
| Foundation/integration | `src/App.tsx`, `src/main.tsx`, `index.html`, package manifest/lock, Vite/TS config, `src/vite-env.d.ts`, `.env.example`, `supabase/config.toml`, `supabase/bootstrap.sql`, `supabase/seed.sql`, README. Owns route and configuration assembly. |
| Presentation | `src/styles.css`, `src/copy/sr-Latn.ts`, theme, mascot, weekly/daily presentation and shared visual assets. |
| Authority | `src/auth/` including `DeviceSession`, admin guard and Devices composition, pairing server. Mount exported admin panels; call offline lifecycle at session boundary. |
| Offline | `src/weekly/{data,liveData,revisionFeed,useWeekView}.ts`, private storage/outbox, manifest and single service-worker entry/cache lifecycle. Import push handlers supplied by Notifications. |
| Dashboard | New admin task/date/analytics panels and operations; shared confirmed calendar aggregates. |
| Rewards | Reward read and isolated achievement components; Presentation mounts them. |
| Notifications | Notification panels, device subscription client, worker push/click handlers and server dispatcher. |
| Validation / Architect | Validation alone writes `supabase/checks/` and integration tests. Architect alone writes the continuation contract, fixtures and questions. |

All existing migration filenames and contents are immutable once applied. The [original reservations](phase-audit.md#continuation-audit--phases-47) were planning assignments. After the foundation sequence 00–07, the actual forward sequence is 08–26; apply in timestamp order, without renaming 09 or reusing an applied version:

| Version | Actual filename |
|---|---|
| 08 | `20261210000008_admin_session_scope.sql` |
| 09 | `20261210000009_admin_calendar.sql` |
| 10 | `20261210000010_reward_reads.sql` |
| 11 | `20261210000011_notification_configuration.sql` |
| 12 | `20261210000012_notification_dispatch.sql` |
| 13 | `20261210000013_admin_management_reads.sql` |
| 14 | `20261210000014_notification_worker.sql` |
| 15 | `20261210000015_notification_admin_reads.sql` |
| 16 | `20261210000016_local_completion_reward.sql` |
| 17 | `20261210000017_completion_celebration.sql` |
| 18 | `20261210000018_dated_notification_links.sql` |
| 19 | `20261210000019_enforce_paired_session_authority.sql` |
| 20 | `20261210000020_notification_scheduler_reliability.sql` |
| 21 | `20261210000021_confirmed_calendar_and_rewards.sql` |
| 22 | `20261210000022_separate_push_permission_reporting.sql` |
| 23 | `20261210000023_align_admin_correction_eligibility.sql` |
| 24 | `20261210000024_credit_kod_oca_in_reads.sql` |
| 25 | `20261210000025_distinguish_notification_test_rejection.sql` |
| 26 | `20261210000026_notification_config_boundaries.sql` |

This is a checkout inventory, not proof of any target's migration history. Compare versions and checksums against the target and stop on divergence; use a new migration for changes. Validate clean and populated upgrades locally, including preservation of edited defaults and completions. Gate end-to-end push on an authorized device and configured transport. See [release operations](release-operations.md) for deployment and recovery gates.
