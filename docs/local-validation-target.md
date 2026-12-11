# Disposable local validation target

Prepared 2026-12-10 from this checkout. This is test infrastructure, not a production deployment.

- Working copy: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local`
- Project: `dado-validation-local`; database container: `supabase_db_dado-validation-local`.
- Shadow/API/database/Studio/mail/analytics ports: `57320/57321/57322/57323/57324/57327`. The ports were free before startup; the existing `dado` and `dado-infra-16` stacks were not reset or migrated. Several Docker ports bind all interfaces: use only on a trusted host and network.
- App: `http://localhost:5773`, served from the separate `app-build` directory. Auth callback: `http://localhost:5773/admin/reset-password`. Pairing server: `http://127.0.0.1:5877/pair`. The app is built with this stack's public configuration and disposable VAPID public key. Existing `dist/` was not touched.
- `status.env` and `worker.env` in the working copy contain local secrets and have mode 600. Do not publish them, put server secrets in browser configuration, or reuse them outside this disposable stack.

## Verified

The CLI start applied migrations 00–18 and seed. Database migration history contains all 19 versions; the isolated seed contains six Auth users, including both fixture admins, and two households. The Auth health endpoint returned 200. The checked-in `schema.sql`, `pairing.sql` and `weekly.sql` passed with `ON_ERROR_STOP`; each was executed against the named disposable container. The app build and typecheck passed. A fresh Chrome context reported a secure context, an active service worker and `PushManager` at the loopback app origin. Pairing CORS preflight returned 204; this is not an end-to-end pairing test.

## Controlled worker

Only the disposable copy of `supabase/functions/notification-worker/index.ts` is modified: its provider `fetch` is replaced by a local synthetic HTTP 201 response. The worker retains its normal destination validation, payload construction and database RPCs, but this copy **never sends a push provider request**. It does not simulate actual browser delivery or prove provider behavior. An authenticated empty-work invocation returned 204; a queued delivery through the synthetic response has not yet been verified. Do not replace this copy with the unmodified production worker while running transport tests. Avoid real user subscriptions and production data.

The worker is served using the disposable `worker.env`; no scheduler Vault secrets were configured by this preparation. Fake acceptance should not be treated as evidence of actual delivery. `status.env` also contains the disposable service-role credential.

## Handoff commands

Use the following from the repository root, after checking that the container and ports still identify the disposable project. Never point a reset or fixture command at an existing stack.

```sh
TARGET=/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local
docker ps --filter name=dado-validation-local
docker exec -i supabase_db_dado-validation-local psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < supabase/checks/schema.sql
docker exec -i supabase_db_dado-validation-local psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < supabase/checks/pairing.sql
docker exec -i supabase_db_dado-validation-local psql -U postgres -d postgres -X -v ON_ERROR_STOP=1 < supabase/checks/weekly.sql
```

If processes stop, restart them in separate terminals:

```sh
TARGET=/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local
pnpm exec vite preview --outDir "$TARGET/app-build" --host 127.0.0.1 --port 5773 --strictPort
```

```sh
TARGET=/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local
set -a; . "$TARGET/status.env"; set +a
SUPABASE_URL="$API_URL" SUPABASE_PUBLIC_KEY="$PUBLISHABLE_KEY" \
  SUPABASE_SERVICE_ROLE_KEY="$SERVICE_ROLE_KEY" PAIRING_HOST=127.0.0.1 \
  PAIRING_PORT=5877 PAIRING_ORIGIN=http://localhost:5773 node supabase/pairing-server.mjs
```

```sh
cd /private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-validation-local
npx --yes supabase@2.122.1 functions serve notification-worker --env-file worker.env
```

The stack and fixtures are mutable; recheck their identity and state before running further tests. Use separate browser profiles for independent principals. A fresh stack or a verified reset of **this disposable copy only** is needed for destructive tests. Changes to repository migrations after preparation are not automatically copied into this stack. Context7 was unavailable due to its quota; CLI usage followed the checked-in instructions.

## Startup log containment follow-up

Use the status-only startup wrapper in [local setup](../README.md#local-supabase-database) for any subsequent authorized disposable startup; do not capture the raw CLI streams. On 2026-12-11 the documented `start.log`, `status.env`, and `worker.env` were not present in the working copy, while the named stack's containers were running. Their absence does not establish deletion of other copies or whether any crossed the operator boundary. An authorized operator must inventory copies and rotate affected credentials if any left that boundary. A fresh-start log and credential comparison on this target remain unverified; do not treat an invocation against an already-running stack as a fresh-start test.
