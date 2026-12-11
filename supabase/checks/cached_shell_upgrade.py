"""Run the rollback-only migration-22 regression on the named disposable stack."""
import hashlib
import json
from pathlib import Path
import subprocess
import sys
from datetime import datetime, timezone


root = Path(__file__).resolve().parents[2]
container = "supabase_db_dado-accept-current"
sql_path = root / "supabase/checks/cached_shell_upgrade.sql"
migration_path = root / "supabase/migrations/20261210000022_separate_push_permission_reporting.sql"


def run(arguments, **kwargs):
    return subprocess.run(arguments, text=True, capture_output=True, check=True, **kwargs).stdout.strip()


identity = run(["docker", "inspect", "--format", "{{.Name}} {{.Id}}", container])
assert identity.startswith("/" + container + " "), "Unexpected container identity"
psql = ["docker", "exec", "-i", container, "psql", "-X", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1"]
inventory = run(psql + ["-Atc", "select count(*),min(version),max(version) from supabase_migrations.schema_migrations"])
assert inventory == "24|20261210000000|20261210000023", "Revalidate target migration inventory"
sql = sql_path.read_text().replace(
    r"\ir ../migrations/20261210000022_separate_push_permission_reporting.sql",
    migration_path.read_text(),
)
result = run(psql, input=sql)
assert "CLEANUP: fixture writes and endpoint reconstruction rolled back" in result
cleanup = run(psql + ["-Atc", """select
    to_regprocedure('public.set_push_enabled(uuid,boolean,text)') is null,
    to_regprocedure('public.set_push_preference(uuid,boolean,text)') is not null,
    to_regprocedure('public.report_push_permission(uuid,text)') is not null,
    not exists(select from public.households where name='Cached shell rollback QA')"""])
assert cleanup == "t|t|t|t", "Post-rollback verification failed"
evidence = {
    "task": "verify-cached-shell-upgrade",
    "recorded_at": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
    "scope": "Database-only transactional reconstruction of the pre-22 endpoint names on a through-23 backend; not an original pre-22 backend or browser.",
    "container": identity,
    "migration_inventory": inventory,
    "source_sha256": {
        str(path.relative_to(root)): hashlib.sha256(path.read_bytes()).hexdigest()
        for path in [Path(__file__).resolve(), sql_path, migration_path]
    },
    "data_preservation": "PASS: exact JSON snapshots of every row of every public table matched before/after migration-22 replay and after the rejected retired call.",
    "rpc_behavior": "PASS: authenticated retired call raised 42883; current read/enable/disable/permission-only/read passed, including preserving opt-out.",
    "cleanup": cleanup,
    "transcript": result,
    "browser_acceptance": "NOT VERIFIED by this test",
}
serialized = json.dumps(evidence, indent=2) + "\n"
if len(sys.argv) == 2:
    Path(sys.argv[1]).write_text(serialized)
print(serialized)
