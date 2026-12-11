# Disposable infrastructure validation — task 16

Run date: 2026-12-10. This directory has no Git metadata. The disposable copy contains the migrations and seed present at preparation time, through `20261210000008`; it is not automatically synchronized with later changes.

## Local targets

- Disposable copy: `/private/var/folders/jm/l_4dh00141d_j_nrfmjydtsr0000gn/T/opencode/dado-infra-16`.
- Project ID `dado-infra-16`; database container `supabase_db_dado-infra-16`; shadow/API/database/Studio/mail/analytics ports `56320/56321/56322/56323/56324/56327`. These were checked for existing listeners before startup. The project ID, configured ports and database container/port were checked again before each reset. Existing projects `dado` and `dado-authority-03` were not reset or migrated.
- The stack is running with a clean fixture seed. Its local database and service credentials are disposable secrets: do not use them in production or expose server credentials to the browser. Docker publishes several ports on all interfaces, so use only on a trusted local host/network.
- A production build was served on `http://127.0.0.1:5673/demo` by a loopback-bound preview process. The process subsequently stopped; restart it with `pnpm run preview --host 127.0.0.1 --port 5673 --strictPort` when needed. In an isolated Chrome context, `isSecureContext`, service worker and `PushManager` were available, and the active worker URL was `/service-worker.js`. Notification permission remained `default`; no subscription or delivery was tested. This preview was not configured with disposable Supabase client credentials and does not establish a protected paired-device flow.

## Results

1. `npx --yes supabase@2.122.1 start` in the copy applied migrations 00–08 and the seed. A subsequent `db reset --local` in the same verified copy replayed both successfully.
2. For a populated forward upgrade, migration 08 was temporarily removed **only from the disposable copy**, the verified local stack was reset with migrations 00–07 and seed, and the fixture administrator was used to bootstrap a household. Its settings were edited to dark theme with a custom field, and its reminder was renamed, moved to 20:30 and disabled. The full JSON values of three completion rows, three settings rows and one reminder were recorded in a temporary database table.
3. Migration 08 was restored and applied through the disposable container's `psql -X -v ON_ERROR_STOP=1`; a database assertion confirmed all recorded rows remained identical. This direct application did not update CLI migration history. A final verified `db reset --local` restored the complete migration history and clean seed, so the upgrade's edited data no longer remains in the running stack.
4. `pnpm run build` passed in the source directory and generated the preview bundle. The build and browser check do not validate installation, offline replay, or push delivery.

Migration files 09–12 reserved by `continuation-contract.md` were not present when copied. Re-copy current migrations into a new isolated stack and repeat both replay and populated upgrade after those files land; in particular, this run cannot establish preservation across notification upgrade mapping.

## Notification and device handoff

No local push transport endpoint or explicitly permitted external test credentials were available in the checkout. No notification sender, scheduler, or subscription transport was exercised, and an ordinary HTTP receiver would not establish Web Push delivery. See `blokers.md`. Use only explicitly authorized test subscriptions and server-only disposable VAPID credentials when the notification implementation and a permitted transport are available; do not send to real users or production endpoints.

Physical-device acceptance remains unrun: on supported enrolled phone/tablet devices verify installation and permission prompts, foreground/background and closed-app receipt, notification click/deep-link behavior, reconnect/restart and subscription lifecycle, and revocation/opt-out preventing later delivery. For a physical device, provide a trusted HTTPS origin and reachable isolated backend; this host's loopback origin is not reachable as the same origin on another device. Browser emulation does not replace those checks.

The Context7 documentation service returned a quota error, so current external CLI documentation was not checked. The commands above follow the existing local project instructions and prior acceptance report.
