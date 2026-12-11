# DADO documentation retention decision

Scope: 31 project-authored Markdown files present before this decision, including the root README and backlog. Dependency documentation is outside scope. This decision record is itself retained. Decisions authorize documentation cleanup only.

## Outcomes used

- [Final local retest](final-retest.md): partial, not accepted. Preserve earlier reports by candidate and target. Mounted checks and rollback-only SQL through migration 26 do not establish frozen-build acceptance on a persistently aligned stack.
- [Security review](security-review.md): B12 log containment and B13 database permission checks have bounded local evidence. Historical-copy disposition, affected-target endpoint authorization and authorized Cron dispatch remain operator work.
- [Physical delivery](physical-pwa-push-acceptance.md): reviewed, blocked. No provider request, observed device receipt, tap or disconnected scheduler observation. [Recovery](release-operations.md#backup-and-restoration-runbook): reviewed, blocked on operator resources and sign-off. [Hosted release](hosted-release-behavior-qa.md): reviewed, owner-deferred. The [cached-shell check](cached-shell-upgrade-qa.md) lacks an authentic pre-22 client. Keep all four evidence trails and resume criteria open; none is a release pass.

## File decisions

Paths below are relative to `docs/` unless prefixed with `../`. **Keep** and **Update** both retain the existing path and inbound links, including cited heading anchors. **Merge** means transfer the specified material and retarget its references before retiring the source. **Remove** means the content already has a verified destination; repair references in the same cleanup change. No source is deleted by this decision.

| File | Decision | Reason and disposition |
| --- | --- | --- |
| `../README.md` | Keep | Entry point for development, Auth, bootstrap and worker operators; retain runbook cross-links. |
| `../todo.md` | Update | Preserve the owner’s workflow-specific skip and historical checkbox ledger; point current readers to the matrix and final retest. Label the 17-source inventory as historical. |
| `implementation.md` | Keep | Canonical requirements, authorization boundary and production decisions. Preserve original wording and section links. |
| `behavior-contract.md` | Update | Retain behavioral invariants and acceptance examples; replace the obsolete questions pointer with the pairing contract and blocker register. |
| `local-integration.md` | Update | Preserve phase 1–3 interfaces, five-minute fixture assignment and migration ownership; remove the obsolete questions-file ownership reference. |
| `continuation-contract.md` | Update | Retain shared interfaces; distinguish original migration reservations from the actual forward sequence through 26 and link the approved masked-day behavior. |
| `redesign.md` | Keep | Contains owner decisions on typography and `Kod Oca`, measured results, and deferred design scope. Retain decision anchors; deferred orientation is not an approved change. |
| `execution-matrix.md` | Update | Keep B/V owners and scenario routing; reconcile older fix requests and through-24 target descriptions with the later follow-up and final retest, without closing whole rows. |
| `blokers.md` | Update | Keep dated findings, release gate and section anchors. Cross-reference subsequent fixes and indicate which retests are still outstanding. |
| `release-operations.md` | Update | Active deployment, recovery, monitoring and cached-shell instructions. Update migration scope while preserving prerequisites and owner authorization. |
| `questions.md` | Remove | No unanswered local contract decision. Pairing lifetime is already in `implementation.md` §3.2, seed ownership in `local-integration.md` under “Ownership and migration order,” and physical prerequisites in `blokers.md`. See reference repairs below. |
| `acceptance-report.md` | Keep | Original acceptance and backlog reconciliation record; later checks supersede individual observations only. |
| `phase-audit.md` | Keep | Dated phase baseline and continuation audit; needed to interpret the later integration assignments. |
| `sections-07-16-audit.md` | Keep | Requirement-level findings and downstream assignments give traceability beyond the matrix’s workstream summaries. |
| `current-disposable-acceptance.md` | Keep | Through-23 target provenance, bounded upgrade evidence and fixture serialization limits; do not treat the preparation record as current target health. |
| `infrastructure-validation.md` | Keep | Distinguishes historical disposable targets and controlled worker outcomes; needed to avoid attributing dispatch success to the wrong stack. |
| `local-validation-target.md` | Keep | Target-specific handoff, controlled worker setup and log containment record; retain alongside current README instructions. |
| `security-review.md` | Keep | Target-specific B12/B13 retests and historical security baseline are required for operator follow-up. |
| `admin-lifecycle-qa.md` | Keep | Mounted-build failures and receipt evidence distinguish observed replay from missing waiting-worker coverage. |
| `auth-offline-qa.md` | Update | Keep live and mounted findings, including unsuccessful controls; absorb the V02 historical reproduction below and link the later fix and retest. |
| `auth-offline-v02-fix-handoff.md` | Merge | Fix handoff is superseded by `local-followup.md`. Preserve the failing source hash, reproduction, raw evidence links, harness caveats and retest criteria as a historical subsection in `auth-offline-qa.md`; its “Open” label applies to the old candidate. Do not remove until the transfer is verified. |
| `frontend-dependency-alignment.md` | Keep | B03’s bounded integration evidence ties library use to actual application paths; the backlog checkbox alone does not. |
| `presentation-qa.md` | Keep | Source manifest, screenshots, dated analytics and limits of child/visual coverage give context to the raw assets. |
| `notification-acceptance.md` | Keep | Contains isolated Cron/Edge checks and independent pre-provisioning failure on the affected target; both matter for B13. |
| `notification-management-qa.md` | Keep | Separate mounted management, scheduler deletion and rejection/retry observations; controlled runs are not delivery evidence. |
| `integrated-local-acceptance.md` | Keep | Earlier integrated candidate has its own evidence directory and coverage corrections; cannot substitute final-build results. |
| `local-followup.md` | Keep | Fix-to-file mapping, candidate fingerprints and mixed live Auth results explain the transition between integrated and final retests. |
| `final-retest.md` | Keep | Latest local disposition and index for candidate-bound evidence; remaining gates are explicit. |
| `cached-shell-upgrade-qa.md` | Keep | Separates data preservation and current-client refresh from the missing paired pre-22 upgrade. |
| `physical-pwa-push-acceptance.md` | Keep | Blocked attempt, scenario ledger, zero real sends and required physical resume inputs. |
| `hosted-release-behavior-qa.md` | Keep | Records deferred authorization, unexecuted hosted scenarios and exact resume requirements. |

## Reference repairs before removal

- **`questions.md`:** Retarget the links in `behavior-contract.md` and `phase-audit.md` by topic: [pairing requirement](implementation.md#32-device-pairing) for decided behavior, [blocker register](blokers.md) for validation dependencies. Remove the obsolete ownership mention in `local-integration.md`. Preserve the historical mentions in `acceptance-report.md` and `../todo.md` as dated inventory, identifying the file as retired.
- **V02 handoff:** Once the material is present, change the citation in `blokers.md` and the handoff link in `auth-offline-qa.md` to the new historical subsection. Check that both land on the *failed* candidate and its two JSON artifacts, with a separate onward link to subsequent results.
- Before deleting either source, re-scan project files for its basename (including plain-text references), open every replacement link and fragment, and compare destination content with the source. Keep the source if any check fails. All non-Markdown evidence remains in place.

## Cleanup record — December 11, 2026

- `questions.md`: pairing lifetime remains in [Device Pairing](implementation.md#32-device-pairing), fixture ownership in the [integration handoff](local-integration.md#ownership-and-migration-order), and physical dependencies in the [blocker register](blokers.md#sections-716-remaining-acceptance-work). Historical inventory mentions are marked retired.
- `auth-offline-v02-fix-handoff.md`: the failing fingerprint, reproduction, evidence links, harness caveats and retest criteria are retained in [Historical V02 enrollment privacy failure](auth-offline-qa.md#historical-v02-enrollment-privacy-failure), with separate links to the later fix and final retest.
- The [backlog](../todo.md) and [current acceptance ledger](acceptance-report.md#current-acceptance-ledger) reflect the verified local scope and open gates. Both original files were copied outside the checkout and compared byte-for-byte before removal.
