# DADO backlog

**Current status: partial local evidence; acceptance withheld.** The [acceptance ledger](docs/acceptance-report.md#current-acceptance-ledger) records verified statuses, the [execution matrix](docs/execution-matrix.md) routes each B/V ID, and the [final retest](docs/final-retest.md) records the latest candidate and target limits. A checked item here may mean an owner disposition or a bounded local pass; neither implies release acceptance.

**Workflow `aed947cb-4826-4c2c-a3e4-27d7fc5f9aed`:** the owner directed us to skip `docs/redesign.md` and all testing in this run. Verification tasks are closed in this backlog as **skipped by owner direction**; no test result or hosted-release approval is implied. Prior evidence is in the [backlog reconciliation](docs/acceptance-report.md#backlog-reconciliation--reconcile-backlog-closeout).

## Build and operator documentation

- [x] Restore root type checking. Root [`tsconfig.json`](tsconfig.json) now includes `src/` and `vite.config.ts`; `pnpm run typecheck` and the root build script with isolated output passed. [B01 evidence](docs/acceptance-report.md#backlog-reconciliation--reconcile-backlog-closeout).
- [x] Repair operator navigation between the [README](README.md#routes) and the [release runbook](docs/release-operations.md#deployment-checklist). README opens the runbook; return links resolve to production Auth, bootstrap and worker instructions from the runbook’s actual directory. [B02 evidence](docs/acceptance-report.md#backlog-reconciliation--reconcile-backlog-closeout).
- [x] B03 — Required libraries are integrated on the normal paths with [bounded integration evidence](docs/frontend-dependency-alignment.md). Lifecycle defects have separate owners in the execution matrix.

## Requirement decisions

- [x] Header and key-menu redesign — no further work in this run, per owner direction.
- [x] Typography redesign — implemented in `apply-typography-targets`; [measured browser evidence](docs/redesign.md#measured-implementation).
- [x] Apply owner-approved option B for `Kod Oca` and align the [behavior contract](docs/behavior-contract.md). Local SQL regression checks cover derived progress and rewards, blocked writes, restored values, and notification safeguards. See the [approved behavior](docs/redesign.md#kod-oca--approved-behavior).

## Admin dashboard

The [blocker follow-up](docs/blokers.md#later-local-fixes-and-remaining-retests) links the historical review findings to the later fixes and outstanding acceptance paths.

- [x] B07 — Migration 23 aligns historical eligibility with the write guard; clean SQL and mounted Dates cover missing-profile behavior. Keep original-receipt replay in V01 regression coverage. [Disposable preparation](docs/current-disposable-acceptance.md) · [Admin QA](docs/admin-lifecycle-qa.md)
- [ ] B08 — Controlled mounted checks passed definitive rejection and uncertain retry. Verify release of the waiting-worker hold after `configuration_unavailable` and preservation of the exact request for a genuinely unknown outcome on the matching signed build. [Final retest](docs/final-retest.md#executed-results)
- [ ] B09 — Controlled mounted checks passed same-date submission, Edit toggle, draft restoration/discard, original revision and midnight draft date. Verify matching-session concealment, restoration and the save/discard activation hold with a waiting worker. [Integrated checks](docs/integrated-local-acceptance.md) · [Final retest](docs/final-retest.md#executed-results)
- [x] B10 — Mounted analytics history showed the two dated icon/label pairs on their respective dates with controlled reads. [Presentation QA](docs/presentation-qa.md)
- [x] B11 — Mounted Scheduler deletion, immediate cancellation, retained history and bootstrap non-recreation passed together. [Notification management QA](docs/notification-management-qa.md)

## Disposable validation infrastructure

- [ ] B12 — Bounded wrapper suppression and log permissions passed, including the final substitute-CLI check. Verify fresh credential-free startup on `dado-validation-local` and inventory historical copies; rotate affected credentials and verify dependents if copies crossed the operator boundary. [Final defensive retest](docs/final-retest.md#fresh-defensive-security-verification)
- [ ] B13 — Effective restrictions and required grants passed on `dado-validation-local`; the final missing/invalid authorization probes still returned 503. Restore the controlled endpoint and verify 401/no work **before provisioning worker credentials**; then demonstrate authorized Cron dispatch there. [Operator procedure](README.md#local-notification-worker) · [Final defensive retest](docs/final-retest.md#fresh-defensive-security-verification)

## Verification disposition

Closed as skipped **for the workflow identified above**. The table retains the acceptance scenarios; later evidence is in the [verification matrix](docs/execution-matrix.md#verification-workstreams) and [final retest](docs/final-retest.md#remaining-gates). V01–V04 remain open on current acceptance paths, V05–V06 are blocked on prerequisites, and V07 hosted release is owner-deferred with cached-shell compatibility still open.

| Area | Evidence needed and prerequisites |
| --- | --- |
| Admin forms and updates | With signed password/TOTP and aligned frozen assets/API, exercise save, discard, manual refresh, conflict acknowledgment and uncertain save with a waiting worker. Drop committed calendar, correction, rename and revoke responses; retry after resume and confirm one original receipt and one mutation. [Acceptance conditions](docs/blokers.md#sections-716-remaining-acceptance-work) |
| Authentication and offline sync | Resolve the final signed `get_access` HTTP 500 and render failure. On a current disposable stack, check enrolled-admin recovery/TOTP, long sleep, signed paired-session logout/expiry with an open subscriber and live control, and concurrent fifth-failure throttling. Check temporary denial with queued intent through offline restart and regrant; exercise dependent multi-tab edits, termination around dispatch/receipt, full process restart and live Belgrade midnight/DST. [Lifecycle conditions](docs/blokers.md#sections-716-remaining-acceptance-work) |
| Presentation | Follow up the frozen demo's missing confetti and confirmation copy. Verify frozen protected completion shows happy mascot, confetti, gold star, 100% progress and the specified message together only after confirmation. Inspect nonzero charts, skewed-clock defaults, Serbian copy, themes, mascot states, reduced motion, actual zoom and child usability. [Visual conditions](docs/blokers.md#sections-716-remaining-acceptance-work) |
| Notification management | After real login on a persistently aligned stack, exercise all five panels and primary Devices, malformed legacy-zone repair alongside a valid rule, both-field substitutions, conditions, targets, event configuration, preview/test and filtered, paginated history. Verify recipient rejection, exact retry with an alternate target, and deletion/bootstrap/reload together. [Mounted QA](docs/notification-management-qa.md) · [Final retest](docs/final-retest.md#remaining-gates) |
| Installation and delivery | Requires enrolled Android and iOS/iPadOS phones/tablets, trusted reachable HTTPS, authorized disposable subscriptions and an independently hosted sender/scheduler. Record installation, splash, standalone restart, consent/renewal, foreground/background/closed/locked receipt, offline expiry, dated taps and opt-out/revocation. Verify the 21:00 reminder and final-completion delivery with the development machine disconnected; cover supported desktop push too. [Device acceptance](docs/physical-pwa-push-acceptance.md) |
| Backup and monitoring | With approved encrypted off-project storage, key custody and a fresh isolated destination, restore with outbound delivery disabled; compare data, history and permissions and record checksum, elapsed time and sign-off. Verify weekly and pre-destructive backups, periodic drills and redacted alerts. [Recovery runbook](docs/release-operations.md#backup-and-restoration-runbook) |
| Hosted release | Requires preceding acceptance gates and explicit owner authorization for the exact private revision, project, region, plan, domain, operator, admin and secret stores. Verify hosted HTTPS routes, recovery/MFA, peer-IP-preserving pairing, grants, monitoring and independent scheduler/provider operation on the approved target. Exercise a cached pre-migration-22 shell against the upgraded backend, document the refresh/support policy for the retired preference operation, and verify recovery of working notification preferences after refresh; data preservation alone does not establish old/new client compatibility. [Release gate](docs/blokers.md#owner-authorized-release--owner-authorized-release) · [Compatibility finding](docs/blokers.md#integrated-fixes-and-migration-compatibility--independent-code-review) |

## Backlog QA scope

The original QA reviewed 17 source Markdown files, plus this backlog: `README.md` and these 16 documents under `docs/`: `acceptance-report.md`, `behavior-contract.md`, `blokers.md`, `continuation-contract.md`, `implementation.md`, `infrastructure-validation.md`, `local-integration.md`, `local-validation-target.md`, `notification-acceptance.md`, `phase-audit.md`, `physical-pwa-push-acceptance.md`, `questions.md` (retired), `redesign.md`, `release-operations.md`, `sections-07-16-audit.md`, and `security-review.md`. Dependency and generated directories were excluded.

The reconciliation superseded the original B01 typecheck/build failure: lint, root typecheck/build and 57 synthetic worker checks passed; 36 local links across the backlog, README and release runbook resolved at that time. The final candidate repeated the build and synthetic passes. These checks do not establish device, hosted-release, database-security or recovery acceptance.

At the original reconciliation only B01 and B02 closed. Typography v1 was subsequently adopted and measured, and the owner selected option B for `Kod Oca`; neither choice awaits a product decision. See the current matrix for their validation limits.
