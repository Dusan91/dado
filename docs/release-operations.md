# Release operations and recovery

**Status: preparation only; not release approval.** No cloud resources, production credentials, backups or schedules were created or verified in this task. The [requirements audit](sections-07-16-audit.md) and [blockers](blokers.md) contain additional acceptance and security gates. Current checkout migrations run through 26; see the [actual migration map](continuation-contract.md#single-writers-and-forward-order). Revalidate the inventory and prior acceptance against the exact release revision.

## Deployment checklist

1. The owner identifies the private repository, authorizes its hosting integration and limits access to approved operators. This directory has no Git metadata; privacy, source provenance and the selected revision are not verified. Protect production deployment access and ensure no fixture seed or secret is included in the build. Confirm hosting rights and private-repository eligibility under the actual plan.
2. Build with the locked dependencies and `pnpm run build`; publish `dist/` as a static Vercel application. Configure a rewrite of application routes to `/index.html`, preserving existing static assets, and verify direct navigation and refresh at `/`, `/daily`, `/admin`, `/admin/login` and `/admin/reset-password`. Do not rewrite the hosted pairing endpoint to the SPA. Use the assigned HTTPS origin; test certificate, redirects, service worker and recovery links on the actual origin. Preview origins need their own explicitly approved Auth and pairing configuration; do not broaden the production allowlist for convenience.
3. Use the owner-approved **dedicated** production Supabase project and European region, separate from all local/test stacks. Confirm project identity, migration history, plan, extensions and backups before any owner-approved migration; never run the fixture seed in production. Apply migrations in recorded timestamp order, never rewrite applied history. Take and verify a backup before destructive changes. Follow [production Auth configuration](../README.md#production-auth-configuration): enable anonymous sign-in and the before-user-created hook, restrict non-anonymous signup, provision the authorized verified administrator, require TOTP, and configure SMTP, Turnstile, exact HTTPS site URL and `/admin/reset-password` redirect. Verify recovery and unauthorized signup denial.
4. Bootstrap only after migrations, with the owner's verified Auth UUID, using [operator bootstrap](../README.md#operator-bootstrap). Rerunning the same association verifies it without resetting edits; conflicting or missing association stops rather than silently replacing data. Enroll and challenge TOTP separately. Never substitute fixture accounts.
5. Host `supabase/pairing-server.mjs` on an independently available secure service, not on an operator laptop. Set `VITE_PAIRING_URL` to its complete HTTPS `/pair` URL, and set its exact allowed `PAIRING_ORIGIN` to the app origin. The server uses the socket peer and ignores forwarded headers: the deployment must preserve the real client IP at the server or pairing throttling is not valid. A conventional reverse proxy or Vercel rewrite may instead make all requests share the proxy IP; do not approve that topology without a reviewed trusted-IP design and tests. Non-loopback listeners require the server's TLS certificate and key settings. Validate CORS, rate limits and pairing with distinct external clients; do not log bodies, credentials or codes. Hosting choice, TLS termination and ingress are owner decisions and unverified.
6. Migration 14 installs the notification Cron job and uses `pg_cron`, `pg_net` and Vault. Configure the hosted `notification-worker` Edge Function with server-only `NOTIFICATION_WORKER_SECRET` (random, at least 32 characters), `VAPID_SUBJECT`, `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`. Its runtime also needs its server-side Supabase URL and service-role credential. Configure Vault `notification_worker_base_url` as the Supabase API base URL reachable from Postgres, without `/functions/v1`, and `notification_worker_secret` to the same invocation secret. Restrict queue and decrypted Vault access as in [local worker setup](../README.md#local-notification-worker), verifying hosted privileges rather than assuming local ownership applies. The function is configured with JWT verification disabled because it validates its dedicated secret; verify the deployed gateway honors that contract and rejects invalid invocations. Coordinate secret rotations on both sides and check for failed or missed invocations.
7. With explicitly authorized test devices and subscriptions, exercise the complete Cron → gateway → Edge → provider → device chain, notification click, revoke and opt-out. Confirm operation with the development computer off. Provider acceptance is not proof of device receipt. The local SQL and browser evidence is not this hosted test.

## Configuration boundary

`.env.example` contains **public browser** placeholders only: `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`, `VITE_TURNSTILE_SITE_KEY`, `VITE_PAIRING_URL`, `VITE_VAPID_PUBLIC_KEY`, and non-secret app metadata. The local pairing URL is not a production value. Set deployment-specific public values at build time, and inspect built assets and public logs for accidental secrets.

Server-only values belong in the pairing host, Edge secret store or Vault as appropriate: service-role credentials, database credentials, Turnstile secret, private VAPID key, worker invocation secret, TLS private key, backup encryption keys and storage credentials. Never use a `VITE_` prefix for these, commit them, paste them into tickets, or expose them in request/SQL logs. Restrict access, document owners and rotate after suspected exposure. The database-generated pairing verifier must be included in the recovery design; losing it may invalidate existing pairing behavior.

## Backup and restoration runbook

**Required but not yet operational:** take encrypted database backups at least weekly and immediately before any destructive migration. Store encrypted copies outside the production Supabase project and separately from the encryption keys, with restricted access, integrity checks, retention and deletion policy approved by the owner. An independent scheduler must alert on missed or failed backups and stale copies. A provider-managed backup, if available, does not by itself establish an encrypted off-project copy. Record time, source project identifier, migration revision, encrypted artifact checksum, storage location reference, encryption key identifier, operator, and restore-test result without recording credentials.

1. Define recovery point and time objectives, backup retention and the supported provider-specific export/restore method with the owner. Ensure a consistent snapshot covers application tables, Auth users and relevant metadata, migration history, roles/grants, functions, extensions and the pairing verifier; identify what the chosen export excludes. Vault encryption material, Auth configuration, JWT/signing keys, Edge secrets, Cron configuration and any external resources may require separate secure recovery procedures. Do not assume a database-only dump restores a complete Supabase project or that secrets can safely be transferred to another project.
2. Export using an authorized read-only operator connection and a method validated for the selected Supabase/Postgres versions. Encrypt before the artifact leaves the protected machine using authenticated encryption and an owner-controlled key; avoid persistent plaintext exports, shell history and command-line passwords. Check the export succeeded, transfer the ciphertext to independent protected storage, read it back, verify its checksum and periodically authenticate/decrypt it. Back up before destructive migration; abort the migration if backup or verification fails.
3. Restore drills must target a **new, explicitly verified disposable project/database**, never production or an existing developer stack. Record its unique project ID, host, port, container/resource identity and version, verify there are no production credentials, routes, live recipients or network links, and independently confirm the destination immediately before restoration. Disable Cron, external delivery and outbound integrations before importing; do not allow restored real subscriptions to send. Restore only with an approved compatible method, in dependency order, and resolve role/extension/Auth conflicts without modifying production.
4. Verify decryption and restoration success, expected migration history and representative row counts, household/task/completion relationships, bootstrap association, RLS and admin/device authorization. Test Auth recovery only with isolated test identities and independently configured test secrets; do not expose production identities or keys. Check notification schedules and pairing-verifier recovery without sending. Compare selected non-sensitive invariants to the source snapshot, log elapsed time and failures, and have an operator review the result. Securely dispose of the test environment and decrypted material only after confirming their identities and owner authorization.
5. Record drill date, backup identifier/checksum, verified disposable target, recovery scope, exclusions, assertions, duration and sign-off. Repeat periodically on an owner-approved cadence and after material backup or schema changes. A successful test is evidence only for the specific backup, versions and recovery scope tested.

**Evidence:** no encrypted off-project backup, pre-migration backup, restore or restore drill was performed or validated here. The existing local stacks belong to other ongoing work and were not reset or used as restore targets. A new verified disposable target, approved backup method and encryption/storage access remain required. Migration replay and seed reset are not a restore drill.

## Monitoring and incident response

Restrict log and alert access, set retention and alert destinations, and test alert delivery. Alert on sustained or unusual failures and investigate without collecting payloads. Never log passwords, tokens, pairing links/codes, subscription endpoints or keys, private task history, email contents, VAPID secrets, SQL parameters or full request/response bodies; use aggregated counts, coarse timestamps, status categories and non-reversible or access-controlled correlation identifiers. Review provider defaults, traces and error reporting for accidental leakage.

| Area | Minimum signal and response |
|---|---|
| Auth | Failure and rate-limit spikes, recovery failures, unusual administrator sign-ins and hook errors; investigate abuse, verify authorized accounts and rotate/revoke when warranted. |
| Pairing and revocation | Aggregate attempts, throttles, errors and revocations; investigate spikes or failed revocation and verify peer-IP integrity. |
| Admin | Audited mutation successes/failures and unexpected changes; review with owner, without logging request contents. |
| Edge Functions | Invocation errors, authorization failures, timeouts and latency; inspect redacted status and verify secrets. |
| Scheduler | Missing/failed minute runs, stale queue or failed gateway calls; check Cron, Vault, worker and catch-up behavior. |
| Push | Failed, skipped, uncertain and expired counts, invalid subscriptions and delayed outbox; `sent` means provider acceptance, not receipt. Avoid blind retries of uncertain deliveries. |
| Database and Realtime | Availability, connection/resource pressure, failed queries, replication/subscription errors and reconnect gaps; investigate and verify resynchronization without logging data. |
| Backups | Missing, failed, stale, unreadable or untested artifacts and failed restore assertions; alert owner and suspend destructive changes. |

Signals, dashboards, alert thresholds, retention, on-call contact and actual coverage are **not configured or verified**. Monitor plan quotas and project inactivity/availability as well as scheduler and backup eligibility.

## Owner inputs and release gates

- Approved private repository and release revision; Vercel account/project, production HTTPS origin and hosting plan.
- Dedicated Supabase project reference, region, plan and authorized operator; current limits and terms for project availability, Cron/Edge execution, database, Realtime, Auth, backups, log retention and bandwidth. Verify current provider terms and free-plan suitability before release; no numeric limits or availability guarantees are asserted here.
- Approved pairing host and peer-IP-preserving network design; exact public URL and TLS ownership.
- Verified administrator identity, SMTP and Turnstile configuration, public and server credentials, VAPID contact and key management; provide secrets only via authorized secret stores.
- Backup method, encryption key custody, off-project storage, cadence, retention, RPO/RTO, drill target and sign-off; monitoring destinations, thresholds and response owner.
- Owner approval for cloud changes, production migration, deployment and any paid service. Physical-device tests, actual hosted routing/Auth/pairing, independent scheduling and push delivery, redacted monitoring, and a successful restore drill remain release gates.

Current external provider documentation was not checked: Context7 returned a monthly quota error. Recheck provider documentation and actual account limits before carrying out this runbook.

### Hosted release authorization record

**Current decision: hosted release deferred by the owner on 2026-12-11.** Do not deploy, apply production migrations, provision production resources, or run hosted verification for this workflow until the owner explicitly resumes the release. Local implementation and validation may continue.

The owner approved the release conditions in the workflow conversation for `aed947cb-4826-4c2c-a3e4-27d7fc5f9aed` (recorded 2026-12-11 at 08:42 UTC). The statement refers to a named revision, targets and operator; those details have not been bound to the approval. The current checkout has no Git metadata. The [older phase audit](phase-audit.md) identifies `mlwtjhearkpkqgrmkxnt` as an existing hosted DADO project, but does not confirm it as this release's dedicated production target. After the owner resumes the release, complete and verify the record before any production action.

| Field | Required entry |
|---|---|
| Approval | Owner identity, date/time, approval channel and verifiable record reference |
| Source | Private repository URL and exact commit SHA, or owner-approved source artifact and verifiable digest |
| Web | Vercel team/account, project, production HTTPS origin and plan |
| Database | Dedicated production Supabase project reference, exact European region and plan |
| Pairing | Host/project, exact HTTPS `/pair` URL, TLS owner and reviewed ingress that preserves client IP |
| People and access | Authorized deployment/database operator, verified administrator and approved secret-store references; no secret values |
| Delivery and recovery | Auth/SMTP/Turnstile, worker/scheduler and push provider references; approved off-project backup and key custody, restore-drill evidence and monitoring owner |
| Operations and cost | Deployment, named migrations, administrator provisioning and bootstrap, and required hosted service configuration; explicitly list any approved paid services and spending caps |
| Evidence and rollback | Links to the required acceptance evidence, approved release window, rollback owner and procedure |

Owner statement, verbatim:

> Odobravam imenovanom operateru da objavi isključivo navedenu reviziju na navedenim produkcijskim projektima, primeni navedene migracije, provisionira imenovanog administratora, izvrši odobreni bootstrap i podesi navedene servise. Odobrenje važi samo za evidentirani domen, region, planove, lokacije tajni i limite troškova. Pre objave operater mora da potvrdi reviziju, cilj, rezultate prihvatnih provera, rezervnu kopiju i uspešnu probu vraćanja. Pre otvaranja korisnicima mora da proveri HTTPS, prijavu i MFA, uparivanje, dozvole, monitoring i nezavisnu isporuku obaveštenja. Ako bilo koja provera ne prođe, zaustavlja puštanje korisnicima i primenjuje odobreni plan povratka.

## Backlog reconciliation follow-up

[Current acceptance ledger](acceptance-report.md#current-acceptance-ledger): B02 navigation is **CLOSED locally**. V06 backup/monitoring remains blocked on recovery resources and operational evidence. V07 hosted release remains owner-deferred pending explicit resumption for the exact authorized revision and target.

The [final local retest](final-retest.md#sql-alignment-correction) passed rollback-only SQL through 26 on a target persistently through 24. Clean startup through 26 and populated migration-24–26 rollout still need verified target evidence. Preserve applied migration identities. Cached pre-22 shell/preference compatibility still requires the explicit failure/refresh/recovery check with an authentic paired pre-22 shell; see the policy below.

## Cached-shell upgrade and notification preference support

**Support boundary:** migration 22 deliberately retires `set_push_enabled`;
pre-22 notification preference writes are not supported after this migration.
Do not restore an alias or silently retry the old combined operation: it could
replay a stale enabled value over an administrator's opt-out. The current
shell uses `set_push_preference` for explicit choices and
`report_push_permission` for permission-only synchronization. Deploy the matching
current shell with the backend upgrade and retain its source/build identity.
This procedure does not authorize a hosted deployment or clear the owner deferral.

### User recovery and operator response

1. Treat a preference error from an old shell as **not saved**. Confirm actual
   backend preference state through authorized tooling; do not infer it from
   the old UI, retry repeatedly or promise notification delivery.
2. Ask the user to reconnect and use **Osveži aplikaciju** (Refresh application).
   Finish or cancel pending edits first. The current implementation checks for
   an update, activates a waiting worker and reloads when pending changes permit.
   Offline refresh may keep the cached shell; it is not proof of an upgrade.
3. Confirm the supported script/build and active worker are loaded, then retry
   the intended notification choice and verify readback. Browser permission
   denial requires the user's browser/OS settings; do not bypass it or equate
   saved preferences with provider/device receipt.
4. If still stale, reconnect, close all DADO tabs/installed windows and reopen
   the same app origin; repeat the in-app refresh and check build identity.
   Do **not** routinely clear site data, uninstall, reset a household or re-pair.
   Those actions can lose local identity or pending work and are not a migration
   recovery strategy. Escalate persistent failures before any destructive remedy.
5. Support should collect only timestamp, coarse error/status category,
   app/build and worker/cache generation, origin and browser/OS version.
   Never request tokens, pairing codes, subscription endpoints/keys or private
   task data. Route persistent failures on the verified current shell to the
   release operator; pause affected rollout approval and investigate shell
   publication, worker update and API/schema alignment. Preserve stored data
   and administrator opt-outs; do not downgrade migrations as a shortcut.

### Evidence and release gate

[Cached-shell QA](cached-shell-upgrade-qa.md) records separate
[data/RPC evidence](cached-shell-upgrade-data-evidence.json) and
[client evidence](cached-shell-upgrade-client-evidence.json).
The 2026-12-11 database-only transactional replay preserved all public-table
rows and verified current preference RPCs; an unpaired current-shell refresh
also worked. **An authentic cached pre-22 shell was unavailable.** Its actual
visible failure, retired HTTP response, old-to-new refresh and paired preference
UI recovery remain unverified. The policy above is the required recovery
procedure, not a claim that the historical client followed it successfully.
Keep this acceptance gate open until the missing artifact is supplied and the
documented end-to-end scenario passes. Backend row preservation alone must not
close the client-behavior gate.
