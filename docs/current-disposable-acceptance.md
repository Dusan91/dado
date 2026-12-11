# Current disposable acceptance preparation

Prepared 2026-12-11. This checkout has no Git metadata, so a commit identifier
is unavailable. The stack is available for local integrated QA, subject to the
limitations and serialization rules below.

- Candidate: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-accept-current`,
  project ID `dado-accept-current`, database container
  `supabase_db_dado-accept-current`. Configured shadow/API/database/Studio/mail/
  analytics ports: `58320/58321/58322/58323/58324/58327`. The ports were free
  and no matching container existed before startup. Existing stacks were not
  reset or modified.
- Source fingerprint: `sha256:16defa97bbbac1efce331f5f777d3c0b0bda736835aa8980fe27e92e08d9dade`.
  Hash input is the concatenation, in sorted path order, of each UTF-8 relative
  path, a NUL byte, and the binary SHA-256 of its contents, for all files under
  `src`, `public`, `pwa`, and `supabase`, plus `package.json`, `pnpm-lock.yaml`,
  `index.html`, `vite.config.ts`, and `tsconfig.json`. This is a source
  fingerprint, not a Git revision or a deployed build identifier.
- The copied migration set contains versions `20261210000000` through
  `20261210000023`, inclusive. Using the same path/NUL/binary-digest algorithm
  over `supabase/migrations/*.sql` alone, its fingerprint is
  `sha256:a64bed1fe3610aef182c77ddf31e22011c6b282a45a0d087d95d8f59511dab91`.
  Config in the copy was changed only to isolate its project ID and ports.
- Fresh startup using the status-only wrapper succeeded. The named containers
  and configured ports were verified; the database reported 24 distinct
  migration versions from 00 through 23, six users and two households. A full
  local reset and seed after the upgrade check succeeded with the same counts.
  `schema.sql`, `pairing.sql`, `weekly.sql`, `admin_calendar.sql`,
  `analytics.sql`, `device_sessions.sql`, and `notifications.sql` all passed
  on the clean seed, both before and after the upgrade check.
- For the populated upgrade, migrations 19–23 were temporarily held outside
  the candidate's migrations directory, and **only this candidate** was reset
  and seeded through 18. A marker was added to household A's settings.
  Migrations 19–23 were restored and applied directly in order using `psql`;
  snapshots of seeded households, tasks, task versions, completions and settings
  matched afterward. This checks those rows only; it does not verify preservation
  of populated notification schedules, subscriptions, or every table. Direct
  application did not update CLI migration history; the subsequent full reset
  restored the history and clean seed, discarding the upgrade marker.
- `pnpm run typecheck` and a production build configured with the candidate's
  public API settings passed. The build is served at `http://localhost:5173`;
  the separate loopback pairing server is at `http://127.0.0.1:5877/pair`.
  The app returned HTTP 200 and pairing preflight HTTP 204. End-to-end browser
  authentication, pairing and physical-device acceptance were not verified.
  The original agent-managed listeners were stopped to let the preparation
  task finish. Their replacements run outside that session and were rechecked
  after the task completed on 2026-12-11: app HTTP 200, pairing preflight HTTP
  204. This supersedes the agent's final restart warning. The database was
  not restarted or reset.

The seed provisions fixture households A and B and their separate
administrators; see the README for credentials. Assign one household and its
administrator to each of two QA streams.
Serialize tests that reset, change shared state, or otherwise span households.
Use separate browser profiles. Do not configure worker credentials, Vault
entries, subscriptions, or external delivery unless a specific dispatch fixture
and destination are explicitly authorized. Docker's published ports may be
reachable beyond loopback; use only on a trusted host and network.
The two scheduler Vault entries were absent and the HTTP request queue was
empty after the final reset; no worker or external dispatch was exercised.
Keep all server credentials private. The startup log containment comparison
described in the README has not been verified for this run.

The Context7 documentation service returned a quota error, so current external
CLI documentation was not checked; preparation followed the existing
repository instructions.
