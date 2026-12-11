#!/bin/sh
# CLI startup output can contain server credentials. Never capture either stream.
set -eu

if [ "$#" -ne 1 ] || [ ! -f "$1/supabase/config.toml" ]; then
  printf '%s\n' "Usage: sh supabase/start-disposable.sh <verified-disposable-workdir>" >&2
  exit 2
fi

target=$(cd "$1" && pwd -P)
umask 077
log_dir=$(mktemp -d "${TMPDIR:-/tmp}/dado-start.XXXXXXXX")
log="$log_dir/start.log"
printf '%s\n' 'Disposable startup initiated; CLI output suppressed.' > "$log"
if (cd "$target" && npx --yes supabase@2.122.1 start) >/dev/null 2>&1; then
  printf '%s\n' 'Startup command succeeded.' >> "$log"
  printf 'Startup command succeeded. Restricted log: %s\n' "$log"
else
  status=$?
  printf 'Startup command failed (exit %s); CLI output suppressed.\n' "$status" >> "$log"
  printf 'Startup command failed (exit %s). Restricted log: %s\n' "$status" "$log" >&2
  exit "$status"
fi
