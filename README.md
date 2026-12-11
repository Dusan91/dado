# DADO

## Local development

Use Node.js 20.19+ (20.x) or 22.12+ and pnpm 9.12.2. Install with `pnpm install --frozen-lockfile`; `pnpm-lock.yaml` is the sole dependency lockfile.

| Command | Purpose |
| --- | --- |
| `pnpm run dev` | Start the development server |
| `pnpm run lint` | Lint the app and build configuration |
| `pnpm run typecheck` | Check TypeScript without emitting files |
| `pnpm run build` | Type-check and build into `dist/` |
| `pnpm run preview` | Serve the production build locally |

## Routes

- `/` — device pairing and the protected weekly overview
- `/daily` and `/daily?date=YYYY-MM-DD` — protected daily overview; a valid date opens that day, and invalid or legacy links open household today
- `/demo` and `/demo/daily` — local fixture views
- `/admin` — protected task management, date statuses and corrections, analytics, devices, and notifications
- `/admin/login` — administrator sign-in
- `/admin/reset-password` — password recovery callback

For static hosting, configure a fallback to `index.html` for application routes so direct visits and password recovery links work.

For release preparation, hosting, backups, restore drills, monitoring and owner-controlled gates, see [release operations](docs/release-operations.md#deployment-checklist).

To pair a device, generate a link and six-digit code in Devices. Open the link on the target device and enter the code and a name. The weekly and daily routes verify the active pairing before loading household data.

Use the production build on a secure origin for the service worker and offline launch. The worker caches the public app shell. A previously validated paired device can reopen weeks saved in its private local storage and queue edits for today; reconnecting revalidates the device before sending edits. A cache miss shows unavailable. Fixture data is available only on the two `/demo` routes.

## Public configuration

Copy `.env.example` to `.env.local` and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` from `supabase status` on a disposable local stack. Run the app at **`http://localhost:5173`** so the recovery callback matches the Auth allowlist. Leave `VITE_TURNSTILE_SITE_KEY` blank for the rate-limited local setup. `VITE_PAIRING_URL` is the full pairing endpoint; configure it for the target deployment, or serve `/pair` on the app origin. All `VITE_` values are browser-visible. Set production public values in the hosting environment at build time.

### Server-only configuration

Keep Supabase secret/service-role credentials, VAPID configuration, and any scheduler invocation secret in server-side secret storage, never in a `VITE_` variable or the committed example. The pairing migration generates its verifier key inside the database. Use disposable local credentials for local development.

### Pairing server

Apply the migrations, then run `node supabase/pairing-server.mjs` with `SUPABASE_URL`, `SUPABASE_PUBLIC_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` (the server-only service-role JWT) in its environment. It listens on `127.0.0.1:8787` by default and allows browser requests from `http://localhost:5173`. Set `PAIRING_HOST`, `PAIRING_PORT`, and `PAIRING_ORIGIN` to override these defaults. For a non-loopback listener, set `PAIRING_TLS_CERT` and `PAIRING_TLS_KEY` to PEM file paths.

Send `POST /pair` with an anonymous session's bearer token and JSON `{challengeId, code, deviceName, requestId}`. The server uses the connection's peer IP for throttling; deploy it directly or behind a network path that preserves the peer IP. It ignores forwarded IP headers. Keep request and response bodies and credentials out of access logs, tracing and database parameter logs.

With a TOTP-authenticated AAL2 administrator session, use the Supabase RPCs `list_devices`, `issue_code`, `rename_device`, and `revoke_device`. Mutations use `p_household_id`, `p_operation_id`, and `p_expected_revision` from the latest device list; rename/revoke also use `p_device_id`, and rename uses `p_name`. `issue_code` returns the secret once. If the response is lost, refresh the revision and issue a replacement with a new operation ID. Use `get_access` with the device session to revalidate the binding and record server-observed activity.

## Local Supabase database

Migration checks require a running Docker daemon, the Supabase CLI, and `psql`. The CLI can be invoked locally as `npx --yes supabase@2.122.1`; no Supabase login, cloud project link, or production credentials are needed. **Do not run `db reset` against an existing local stack:** it replaces its database. First prepare a fresh disposable copy of this project's `supabase/` directory with a distinct project ID and unused ports, confirm its Docker resources and database are isolated from all existing stacks, and run the local start, reset and SQL checks only against that copy. Use its actual local database URL rather than assuming port 54322. Preserve any existing local data.

For an authorized, verified disposable target, run `sh supabase/start-disposable.sh <disposable-workdir>` instead of capturing raw CLI startup output. The wrapper discards both CLI output streams before they reach a log and creates a private directory and status-only log; a failure requires private investigation, not rerunning with raw output captured. Keep all retained logs and copies operator-only, exclude them from exports, and verify the fresh log locally against the target's server credentials without printing either matches or values. Do not attach raw startup output to diagnostics. Ask the authorized operator to inventory existing copies and recipients; if any copy crossed the operator boundary, the operator must rotate the affected credentials and verify dependent services. If the boundary or rotation is unknown, keep this finding open.

Reset applies the versioned SQL in `supabase/migrations/`, followed by `supabase/seed.sql`. Run `supabase/checks/schema.sql` and `supabase/checks/pairing.sql` with `psql -X -v ON_ERROR_STOP=1` against the disposable database. The SQL checks roll back their changes and cover household isolation, pairing limits and retries, revocation, completion uniqueness, masked writes, and task history. Add future schema changes in new timestamped migration files and rerun the checks on a fresh disposable stack before sharing them.

| Seed identity | Household | Auth user ID suffix |
| --- | --- | --- |
| `admin-a@example.test` | A | `0001` |
| Paired tablet | A | `0002` |
| Revoked tablet | A | `0003` |
| Unpaired anonymous user | None | `0004` |
| `admin-b@example.test` | B | `0005` |
| Paired tablet | B | `0006` |

Both local admin accounts use the fixture password `Dado-Local-Only-2026!`. The anonymous rows are for SQL role checks; they have no pre-issued browser sessions. The seed also includes a renamed task, an archived task with a retained completion, and a masked day with a retained completion.

Task IDs are stable. `dado_private.task_schedule` derives each exclusive end from the next dated version or the permanent deletion date, whichever comes first. The backend SQL functions `dado_private.set_task_version` and `dado_private.end_task` enforce effective dates. Completions are keyed to the task and civil date, so task and day-status changes preserve the stored result. Browser roles have no direct write grants.

## Verify authentication locally

1. Start and seed a disposable stack as described above. Run the SQL checks and launch the app with `pnpm run dev`.
2. Open `/` in a fresh browser profile. Confirm an anonymous user appears in the local Auth users list. Reload and open `/daily`; the same device session should be reused. To exercise rotation quickly, set `auth.jwt_expiry = 120` in the disposable config, restart the stack, and repeat in a fresh browser profile. Leave the page open and confirm refresh requests succeed without creating another user.
3. In the same profile, visit `/admin/login` and sign in with a fixture administrator. Add the setup key to an authenticator as a time-based account. An incorrect code must leave access locked; a correct code must unlock it. Reload to check persistence. Sign out and confirm the anonymous session is still present, then sign in again to challenge the existing factor.
4. Use the password-recovery option and open the email link from the local mail catcher in the same browser profile. Verify TOTP if enrolled. Check that a weak password is rejected, then set a strong password and sign in with it and the same authenticator.
5. Attempt public email signup with a new address and a strong password; the hook must reject it. Use the local Auth admin interface to create a verified account without household membership and confirm `/admin` denies it. An unconfirmed account must be refused at email/password sign-in. `supabase/checks/schema.sql` checks that AAL1, non-TOTP AAL2, and unverified accounts cannot read admin data.
6. Generate a pairing link and code from Devices. In a separate browser profile, open the link, enter the code and a name, and verify that the weekly and daily views survive reload. Refresh the device list to check the name and last activity, then rename and revoke the device. Reload the device view and verify that it requires fresh pairing. Clearing that profile’s device session should also require fresh pairing.

## Production Auth configuration

Apply the migrations and enable the `public.allow_anonymous_signup` **Before User Created** hook before making public Auth available. Keep email enabled for verified password login and recovery; the hook blocks public creation of non-anonymous accounts. Provision verified administrators through the operator Auth interface and grant membership through bootstrap. Keep manual linking, unused OAuth/SSO providers, phone auth, Web3, passkeys, and non-TOTP MFA disabled. Leave TOTP enrollment and verification enabled. The database requires a verified administrator membership and a TOTP-authenticated AAL2 token in every environment.

Set the site URL to the HTTPS app origin and allowlist only its exact `/admin/reset-password` callback. Configure SMTP and keep the recovery email's confirmation link pointed at the Auth verification endpoint to complete PKCE. Enforce the password rules in `supabase/config.toml`. Enable Turnstile in Auth with the server-side secret, set the matching public site key in `VITE_TURNSTILE_SITE_KEY`, and retain an anonymous signup limit per IP. If using a content security policy, allow the Turnstile script and frame origin.

Administrative endpoints must check the verified caller's JWT against the same database authorization rules. Keep the service-role key in trusted server/operator code, where it bypasses row-level security.

## Operator bootstrap

Apply the versioned migrations first. In the target project's Auth dashboard, create or locate the administrator account the project owner explicitly authorized. Confirm that it has a verified email, and copy its **Auth user UUID**. Run from the project root with a database-owner connection; supply the connection settings through the `PG*` environment variables and keep the password in a password file or enter it when prompted.

```sh
psql -X -v admin_user_id="${DADO_ADMIN_USER_ID:?Set the authorized Auth user UUID}" \
  -f supabase/bootstrap.sql
```

The script provisions DADO in `Europe/Belgrade`, Danilo's profile, Serbian Latin and system-theme defaults, and the enabled 21:00 Evening Reminder configuration. It verifies the supplied administrator's membership through the database read policies using a simulated AAL2 context. The administrator still signs in and enrolls in TOTP separately. Delivery requires the local worker setup below.

Rerun with the same UUID to verify the existing association without resetting edits or restoring removed rows. A different UUID, a removed association, or a pre-existing DADO household without a bootstrap record causes the script to stop. Bootstrap is separate from `supabase/seed.sql` and is never run by a database reset.

From the verified **disposable stack's working directory**, use the following check to exercise a clean migration, bootstrap twice, and verify that edits survive. Set `DADO_DISPOSABLE_DB_URL` to that same stack's verified database URL before running the reset. The check commits local test data.

```sh
npx --yes supabase@2.122.1 db reset --local --no-seed &&
  psql "${DADO_DISPOSABLE_DB_URL:?Set the verified disposable database URL}" \
    -X -v ON_ERROR_STOP=1 -f supabase/checks/bootstrap.sql
```

## Local notification worker

On the disposable stack, apply the migrations and complete the grant restriction and checks below **before provisioning worker credentials or Vault entries**. Then serve `notification-worker` using `supabase functions serve notification-worker --env-file <local-secret-file>`. Put `VAPID_SUBJECT` (a `mailto:` contact or HTTPS URL), a disposable matching `VAPID_PUBLIC_KEY` and `VAPID_PRIVATE_KEY`, and a random `NOTIFICATION_WORKER_SECRET` of at least 32 characters in the server-only file. The Edge runtime supplies its own Supabase URL and service-role credential. Set `VITE_VAPID_PUBLIC_KEY` to the matching public key when building the frontend. Serve the built app on a trusted secure origin, pair the test device, and choose **Uključi obaveštenja**. On iOS and iPadOS, open DADO from the Home Screen before pairing and enabling notifications.

An authorized database operator must verify the disposable target and identify the actual object owners, wake function owner, Cron username, and `net.http_post` owner before changing grants. Record existing ACLs and any column ACLs; identify every operator or worker role that relies on inherited `PUBLIC` privileges. For example:

```sql
select n.nspname, c.relname, pg_get_userbyid(c.relowner) as owner, c.relacl
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where (n.nspname, c.relname) in (('net','http_request_queue'), ('net','_http_response'), ('vault','decrypted_secrets'));
select n.nspname, c.relname, a.attname, a.attacl
from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
where (n.nspname, c.relname) in (('net','http_request_queue'), ('net','_http_response'), ('vault','decrypted_secrets'))
  and a.attacl is not null;
select n.nspname, p.proname, pg_get_userbyid(p.proowner) as owner, p.prosecdef
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where (n.nspname, p.proname) in (('dado_private','wake_notification_worker'), ('net','http_post'));
select jobname, username, active from cron.job where jobname = 'dado-notification-worker';
```

Connect as each relevant object owner (locally commonly `supabase_admin`) and perform the revokes and necessary owner-specific grants in one transaction. The following example applies only when that owner owns all three objects and `postgres` is the verified operator and worker/Cron role needing the previously inherited queue and response access. Preserve its existing Vault access; do not grant decrypted access to application roles. For other targets, determine and grant only the privileges required by their actual operator and worker owners instead.

```sql
begin;
revoke all on net.http_request_queue, net._http_response
    from public, anon, authenticated, authenticator, service_role;
revoke all on vault.decrypted_secrets
    from public, anon, authenticated, authenticator, service_role;
grant all on net.http_request_queue, net._http_response to postgres;
-- Run the effective checks below before committing; rollback if any fail.
commit;
```

Check effective privileges, including inherited role membership and column grants, not just ACL text. The first query must return **no rows**; the second must return the required access for each identified operator and worker role. Adapt its role list and requirements to the target. Also inspect role memberships and remove any alternate grant path or column grant responsible for a failure before proceeding; never remove a required operator grant without replacing it safely.

```sql
select r.role_name, o.object_name, p.privilege
from unnest(array['anon','authenticated','authenticator','service_role']) r(role_name)
cross join unnest(array['net.http_request_queue','net._http_response','vault.decrypted_secrets']) o(object_name)
cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(privilege)
where has_table_privilege(r.role_name, o.object_name, p.privilege)
union all
select r.role_name, format('%I.%I.%I', n.nspname, c.relname, a.attname), p.privilege
from unnest(array['anon','authenticated','authenticator','service_role']) r(role_name)
cross join pg_class c join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
cross join unnest(array['SELECT','INSERT','UPDATE','REFERENCES']) p(privilege)
where (n.nspname, c.relname) in (('net','http_request_queue'), ('net','_http_response'), ('vault','decrypted_secrets'))
  and has_column_privilege(r.role_name, c.oid, a.attnum, p.privilege);

select r.role_name, o.object_name, p.privilege, has_table_privilege(r.role_name, o.object_name, p.privilege) as allowed
from unnest(array['postgres','supabase_admin']) r(role_name)
cross join unnest(array['net.http_request_queue','net._http_response']) o(object_name)
cross join unnest(array['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) p(privilege)
union all
select r.role_name, 'vault.decrypted_secrets', 'SELECT', has_table_privilege(r.role_name, 'vault.decrypted_secrets', 'SELECT')
from unnest(array['postgres','supabase_admin']) r(role_name);
```

The wake function also refuses to enqueue credentials when its application-role queue/header or decrypted Vault checks fail. After restriction and before treating the setup as accepted, verify authorized operator/worker operation, unauthorized invocation denial and actual Cron dispatch on this same target with disposable credentials and a controlled destination. Do not print secrets, headers or raw startup logs.

As the local database operator, create these two entries in Vault (update them in place when rotating values):

| Vault entry | Value |
| --- | --- |
| `notification_worker_base_url` | The local API gateway base URL **as seen from Postgres**, without `/functions/v1`. On the default CLI Docker network this is `http://supabase_kong_dado:8000`; use the gateway for the disposable project's actual ID. |
| `notification_worker_secret` | The same value as `NOTIFICATION_WORKER_SECRET`. |

The migration installs the `dado-notification-worker` job, which calls the function every minute. Completion and authorized test reservations also wake it after commit. Clock work can catch up within five minutes; missing spring-forward slots are skipped and repeated fall-back slots use the first occurrence. Test sends use the existing audited `request_notification_test` RPC. Use only an authorized, disposable subscription to test real delivery.

The protected `preview_notification` RPC renders personalized text and the next clock occurrence for administrators. Push payloads and delivery history use approved lock-screen copy or a generic Serbian fallback for custom text. A `sent` history row means a push provider accepted the request. An unconfirmed attempt is recorded as `delivery_uncertain`; only explicit retryable provider responses are retried, up to three attempts within the validity window.
