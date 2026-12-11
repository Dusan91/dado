# Local integration contract — phases 1–3

This is the implementation handoff for the gaps in the [phase audit](phase-audit.md). It covers online household access only. The demo remains a fixture, never a fallback after authorization or network failure. PWA, offline replay, analytics, notification delivery and production rollout are separate work.

## Sessions and household access

| Entry point | Client and server contract |
| --- | --- |
| `/` | Restore and automatically refresh the persisted device session, or create an anonymous session if none exists. `getAccess()` takes no IDs: from the verified session return `unpaired`, `revoked`, or `paired {householdId, deviceId, timeZone}` for that principal only. Show the grid only after online validation. Session loss or confirmed revocation requires a fresh anonymous identity and new pairing. A transient failure is not revocation. |
| `/admin/login`, `/admin` | Use a separate persisted admin session so admin login/logout cannot promote or replace a device. Support verified email/password, reset via an explicitly allowed local callback, TOTP enrollment/challenge and explicit logout. Require strong passwords of at least 12 characters and disable public email registration. Until verified non-anonymous identity, database administrator membership and TOTP assurance (AAL2 for local acceptance) all hold, show only login/recovery/MFA or access denied. `getAccess()` then returns `admin {householdId, timeZone}` for the provisioned local household. |

Every household operation takes `householdId` except pairing and self access discovery. Bind reads, writes and notices to live database membership, the active device for anonymous callers, or verified admin status and assurance. Scope referenced IDs to that household. Never trust a claimed role, device ID or client metadata. Apply the same checks to direct reads; browser roles get no direct mutation grants. On auth expiry suspend private access until refresh and revalidation. On logout, revocation or identity change discard prior private state, subscriptions and outstanding responses.

## Device operations

Admin mutations take `{householdId, operationId, expectedRevision}` plus the fields below. Serialize the revision check with the mutation; commit its receipt, audit entry and revision together. `listDevices(householdId)` returns `{revision, devices:[{deviceId, name, lastSeenAt, revokedAt}]}`; timestamps are server UTC instants, nullable until the corresponding event. Record last activity on authorized device contact.

| Operation | Result and invariants |
| --- | --- |
| `issueCode` | Return `{challengeId, code, expiresAt, revision}`. Generate six random decimal digits including leading zeros. Atomically replace the household's unresolved challenge. Keep the secret out of storage, logs and retry receipts; store only a keyed verifier scoped to the challenge. If the response is lost, issue a replacement. |
| `pair(challengeId, code, deviceName, requestId)` | Carry the opaque challenge ID in a pairing link supplied by the admin; the only secret the user types is the code. The ID alone reveals no household data. This identifies which challenge to charge even for a wrong guess. Only an unpaired anonymous principal may create a binding. Validate the name and compare the verifier server-side; require server time strictly before `issuedAt + 5 minutes`. Commit consumption, membership, device and receipt in one transaction. Return `{householdId, deviceId, timeZone}`. Exact retries by the same still-bound principal return the original result; another principal or a revoked binding cannot reuse it. |
| `renameDevice(deviceId, name)` / `revokeDevice(deviceId)` | Return `{deviceId, revision}`. Rename only the label. Revoke the database binding without deleting history. Once committed, even an existing session cannot read, write, receive new revision notices or retrieve old receipts. A new code cannot revive this identity. |

Serialize guesses and redemption on the challenge. Commit each incorrect attempt even when the caller receives `invalid_code`; invalidate on the fifth failure. Concurrent attempts must not exceed that budget. Independently limit both the session and trusted ingress IP to five failures per rolling fifteen minutes, including unknown challenge IDs. Enforce counters server-side across workers; a throttled response contains `retryAfterSeconds`, never challenge state. Replacement challenges do not reset these limits.

## Weekly adapter and revisions

Use the field names and shapes in [`src/weekly/data.ts`](src/weekly/data.ts). Household context belongs to one adapter instance and session. Request dates are civil `YYYY-MM-DD`; use server time in `Europe/Belgrade` for today.

- `readWeek(householdId, anchor)` returns one consistent `WeekSnapshot` from the protected service; the adapter wraps it in `WeekState`. Return Monday through Sunday even for empty weeks, dated task versions and ordered cells, including scheduled rows on masked days. Masked/unscheduled cells display `completed: null`; absent eligible completions display `false`. Calculate counts from scheduled unmasked dates through today; zero due has no percentage. Return server editability, opaque cell tokens, derived rewards and the same snapshot's monotonic household revision.
- `setCompletion(CompletionRequest)` returns `CompletionReceipt` on commit. Under one transaction serialize with revocation, task-version edits, mask changes and other completions. After live authorization check for an exact committed retry by household, principal and operation UUID **before** checking token or date. Changed payload under the same ID is a conflict. For new writes check server today (device: today; admin: today or earlier), schedule, mask and observed token. Commit the desired boolean, new token, revision, receipt and any admin audit together. An eligibility generation must survive mask/unmask and schedule reversals even for never-written cells; an explicit same-value correction also changes the token. Never silently rebase a stale write.
- `subscribeRevision(householdId, onNotice)` emits only `{householdId, revision}` for committed changes; the adapter exposes `WeeklyData.subscribe` as an invalidation callback with unsubscribe. Use a database-authorized revision-only feed with current access checked at delivery, including already-open subscriptions. No public topic or raw task/completion payloads. Subscribe before fetching, remember the highest observed revision, discard stale snapshots and refetch if a newer notice arrived during a read. Revalidate and refetch on reconnect, resume, stream gap and household midnight (today may change without a write).
- Errors shared by callers: `unauthenticated` requires session recovery; `forbidden` (including revoked/cross-household) stops access; `invalid_input` requires correction; `invalid_code` is deliberately generic; `throttled` carries retry delay; `conflict` and `ineligible` require refresh and a deliberate new edit. On `temporary_failure` show unavailable or unsynced; an uncertain online write can retry the identical request. Map conflict/ineligible to the existing completion result. `queued` and `cancelled` are fixture behavior, not server outcomes.

## Ownership and migration order

For remaining phases see the [continuation interfaces, fixtures and forward migration order](continuation-contract.md). The assignments below describe phases 1–3.

One writer per shared file. Roles below name workstreams; a contributor needing another stream's file requests the edit from its owner.

| Owner | Files and integration responsibility |
| --- | --- |
| Foundation/integration | `package.json` and lockfiles, Vite/TS config, `.env.example`, `src/vite-env.d.ts`, `supabase/config.toml`, `supabase/seed.sql`, bootstrap, README and `src/App.tsx`/`src/main.tsx`. Wires routes/providers once features are exported. Align the invalidated seed expiry to five minutes. Keep operator bootstrap separate from fixtures. |
| Auth/devices | Session and device modules under `src/auth/`, pairing server functions and migration `20261210000002`. Own live access checks reused by the data stream. |
| Weekly data | `src/weekly/data.ts`, protected adapter and migrations `20261210000003` and `20261210000004`. Preserve the existing UI interface; coordinate adapter signature changes here first. |
| UI | Weekly/daily components, `src/styles.css`, `src/copy/sr-Latn.ts`; integrates screens through exported components. Auth/devices supplies auth/device components and requests shared copy/style edits from UI. |
| Validation | `supabase/checks/` and integration checks. Architect owns this contract and `behavior-contract.md`. |

Leave `20261210000000` (schema) and `20261210000001` (calendar/access) intact. Apply forward migrations in numeric order:

1. **02 — authority and pairing:** strengthen existing read policies as well as function checks; add challenge counters, throttles, binding and device administration. Invalidate outstanding legacy challenges before enforcing new issuance rules; retain historical consumed/invalidated records.
2. **03 — snapshots and writes:** build on 02's principal checks and existing revision/trigger serialization; initialize eligibility generations for existing data and implicit unchecked cells. Add protected snapshot, completion and durable retry receipts.
3. **04 — revision delivery:** expose the revision-only feed under 02's live access rules, driven by 03's committed revision. Verify post-revocation delivery denial before connecting the UI to it.

Frontend streams may work against these shapes while migrations are authored. For integration, apply the whole chain to a disposable local database, then seed and run the existing schema checks plus two-household session, concurrent redemption/fifth-failure, stale-token, lost-response and live two-client revocation/notice checks. Also exercise forward migration on data from the baseline migrations. The audit's unavailable local stack affects runtime verification only; no owner answer is needed to implement these contracts.
