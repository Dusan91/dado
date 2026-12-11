# Final local candidate retest — task-final-retest

## Outcome: partial; not accepted

Executed on December 11, 2026 in
`/Users/dusanmilenkovic/Desktop/private-projects/dado` (no Git metadata).
Evidence is retained under [`final-retest-evidence/`](final-retest-evidence/).
Only QA harnesses and evidence were added; application code, persistent
migrations, credentials, grants and existing release/backlog statuses were not changed.

## Candidate and evidence policy

Application fingerprint:
`sha256:2baeb44198ae6ea301053700cf3b03ff2f98278c45f2e77257ea01b60d2bc170`.
The runner manifest lists exact file hashes and checks source stability.
Nine application files changed and migration 26 was added relative to the
earlier integrated evidence. Earlier aggregate acceptance results are **not**
carried forward as current integrated acceptance. New logs do not overwrite
the earlier integrated or Auth/offline reports.

The production build uses isolated output; existing `dist/` and listeners were
not replaced. Mounted tests use current source at `http://127.0.0.1:5199`,
controlled adapters where explicitly stated, and isolated Chrome profiles.
QA-file additions triggered stylesheet HMR/page-reload notices; mounted results
are bounded source-component observations, not frozen-CSS visual acceptance.
The live Auth target is `dado-accept-current` (persistently through migration 23);
SQL regression uses `dado-qa-25` (persistently through 24).
Neither target name proves that all checkout migrations are installed.

## Executed results

| Check | Result and evidence |
| --- | --- |
| Root typecheck, lint, production build | PASS; `typecheck.txt`, `lint.txt`, `build.txt`. |
| Built PWA synthetic boundaries | PASS 57/57; `pwa-synthetic.txt`. Not installation/delivery. |
| Admin/notification mounted regressions | PASS 32/32; `admin-notifications-mounted.json`. Includes draft retention/discard, original revision after remount, midnight draft date, persistent conflict review, uncertain closure retry, definitive rejection, date-range skew, malformed-date repair and dirty editor navigation. Controlled adapters; no signed admin or waiting worker. |
| Offline adapter/restart regressions | PASS 46/46; `auth-offline-adapters.json`. Includes queue retention/regrant, dependent tabs, frozen dispatch/receipt restart, corrected-zone partition denial and revocation purge. Real browser storage/locks; controlled RPC/feed and clocks. |
| Presentation | PASS 30/30 with CSS preserved; `presentation-mounted-css.json`. All five completion signals and negative controls passed. Initial `presentation-mounted.json` failed animation because the reused transport removed CSS; invalid visual setup, superseded only by the corrected CSS-preserving run. Normal-motion/current-source only. |
| Mounted MFA defensive regression | PASS bounded enrollment privacy checks; `auth-mounted.json`: immediate hiding, delayed/failed/denied checks, persisted-page events, offline/reconnect, matching restoration, replacement session and replacement factor. Synthetic non-secret enrollment and controlled authority; not actual enrolled-admin recovery/TOTP. |
| Mounted signed-device lifecycle | FAIL: private fixture did not render; `get_access` HTTP 500, status unavailable. Subsequent logout/expiry UI assertions did not run. Exact tracked fixture cleanup passed. Cause not established; old passing evidence does not close this path. |
| Signed Auth/live-stream integration | 36 passed, 1 failed; `auth-live-integration.json`. Open-stream logout/expiry isolation had passing subscription and live-delivery controls. Logout `get_access` returned HTTP 500 rather than the expected structured denial; other private reads denied. Throttle race, PKCE recovery and pending-factor matching passed. Exact fixture cleanup passed. Overall FAIL, not carried forward as a full live pass. |
| Full-candidate SQL regression | PASS all seven suites with migrations 25 and 26 transactionally: schema, pairing, weekly, calendar, analytics, device sessions and notifications. Notifications: 100/100 baseline + 40/40 additional assertions. See `current-migrations/manifest.json` and its SQL logs. |
| Frozen demo completion | FAIL reproduced; `frozen-completion.json`: four checkboxes reached 100%, happy mascot and gold star, but no confetti or confirmation message. Demo-adapter scope only; not proof of a protected-API regression. Initial attempt was interrupted by target navigation; the settled rerun produced this observation. |

### SQL alignment correction

The first runner inherited the earlier harness's hardcoded migration-25-only
overlay. Schema, pairing, weekly, calendar, analytics and device-session suites
passed; notifications passed 100 baseline assertions and 37/40 additional
assertions, failing date rejection, legacy date overview and inactive
Disable-push error classification. That run did **not** load migration 26 and
cannot establish a final-candidate regression or final-candidate pass.
Its original logs remain in the evidence root. The corrected runner discovers
all unapplied migration identities and stores its separate results in
`current-migrations/`. All SQL writes remain rollback-only.
The complete aligned rerun passed, including all three previously failing
notification assertions. Typecheck, lint, isolated production build and 57/57
PWA synthetic checks also passed again. Source fingerprint remained unchanged.
No persistent migration was applied; this does not close clean-startup or
populated-upgrade acceptance.

## Fresh defensive security verification

Fresh QA defensive checks are in `security-defensive.json` and
`security-effective-grants.txt`; no secrets or raw credential-bearing logs
were retrieved or attached.

- **B12 remains OPEN.** A substitute CLI emitted stdout/stderr markers with
  exit codes 0 and 7. Both were suppressed from public streams and retained
  logs; exit codes were preserved; logs/directories were 0600/0700.
  This is not actual affected-stack startup, historical-copy accounting,
  credential rotation, or dependent-service validation.
- **B13 remains OPEN.** On `dado-validation-local`, the effective privilege
  queries returned no prohibited application-role table/column grants and
  30/30 required operator grants. Missing and invalid bearer requests both
  returned **503**, not the required **401**. Endpoint denial/no-work and
  authorized Cron dispatch remain unverified. No credentials were provisioned,
  no grants changed, and no push was sent.
- The fresh mounted MFA tests above defensively verify the bounded setup-key
  concealment fix. **V02 is not closed.** No separate security-auditor signoff
  was supplied; no credential/grant acceptance row is recorded as closed.
- A fresh pattern scan of all 18 isolated public-build files found no JWT-shaped
  token, private-key header or secret-API-key pattern
  (`public-build-security.json`). This is not an exhaustive comparison against
  actual credentials, nor a scan of historical operational logs.

## Remaining gates

- V01: real password/TOTP, aligned frozen assets/API, canonical waiting worker,
  suspended-session privacy and all four committed-response-loss/original-receipt
  cases together. Controlled remount/closure checks are not that evidence.
- V02: resolve the live HTTP 500/render failure, rerun live subscriber controls
  and rendered logout/expiry; actual recovery/TOTP, sleep, natural JWT expiry,
  real in-flight termination and wall-clock midnight/DST remain unverified.
- V03: frozen protected completion, reduced-motion retest, actual zoom, theme
  cross-product and complete sign-in/notification screens remain unverified.
- V04: all five mounted panels plus primary Devices, recipient rejection,
  alternate target/exact retry, deletion/bootstrap/reload together after real
  login on a persistently current target remain unverified.
- Clean startup and populated migration-24–26 rollout are not proven by
  rollback-only SQL. Physical installation/push, independent delivery,
  backup/restore and owner-authorized hosted release remain blocked/deferred
  under their existing documented prerequisites.

No overall B/V row or release gate is closed by this report.
The two QA listeners were stopped and the isolated Chrome processes closed.
Existing stacks/listeners were not stopped or reset. Disposable browser profiles
remain in the approved temporary directory and may contain local test sessions.
The [final evidence index](final-retest-evidence/final-index.json) binds source/evidence hashes and actual validation/expiry
timestamps; its status remains `PARTIAL_NOT_ACCEPTED`, not READY.
