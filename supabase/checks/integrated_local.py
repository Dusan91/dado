"""Bounded local acceptance runner; never resets a database or provisions delivery."""
import datetime
import hashlib
import json
import pathlib
import subprocess

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT = ROOT / "docs" / "integrated-local-evidence"
OUT.mkdir(exist_ok=True)
TARGET = "supabase_db_dado-qa-25"


def fingerprint(paths):
    digest = hashlib.sha256()
    for path in sorted(paths, key=lambda path: path.relative_to(ROOT).as_posix()):
        digest.update(path.relative_to(ROOT).as_posix().encode())
        digest.update(b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return "sha256:" + digest.hexdigest()


sources = [
    path for folder in ("src", "public", "pwa", "supabase")
    for path in (ROOT / folder).rglob("*") if path.is_file()
]
sources += [ROOT / name for name in (
    "package.json", "pnpm-lock.yaml", "index.html", "vite.config.ts", "tsconfig.json"
)]
manifest = {
    "task": "task-verify-local",
    "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "repository": str(ROOT),
    "source_fingerprint": fingerprint(sources),
    "migration_fingerprint": fingerprint(list((ROOT / "supabase/migrations").glob("*.sql"))),
    "built_assets_fingerprint": fingerprint([p for p in (ROOT / "dist").rglob("*") if p.is_file()]),
    "target": TARGET,
    "scope": "Local SQL and synthetic PWA only; no reset, hosted deployment or push delivery.",
    "results": [],
}
commands = [
    ("migration-history", ["docker", "exec", TARGET, "psql", "-U", "postgres", "-d", "postgres",
                           "-X", "-At", "-c",
                           "select version from supabase_migrations.schema_migrations order by version;"], None),
    ("build", ["pnpm", "run", "build"], None),
    ("lint", ["pnpm", "run", "lint"], None),
    ("pwa-synthetic", ["node", "--experimental-strip-types", "pwa/checks/acceptance.mjs",
                       "dist/service-worker.js"], None),
]
migration = (ROOT / "supabase/migrations/20261210000025_distinguish_notification_test_rejection.sql").read_text()
for name in ("schema", "pairing", "weekly", "admin_calendar", "analytics", "device_sessions", "notifications"):
    # Each checked-in suite ends in ROLLBACK. Forward migration 25 is applied
    # inside that same transaction, never persisted on this shared candidate.
    sql = "\\set ON_ERROR_STOP on\nbegin;\n" + migration + "\n" + (ROOT / f"supabase/checks/{name}.sql").read_text()
    commands.append(("sql-" + name, ["docker", "exec", "-i", TARGET, "psql", "-U", "postgres",
                                     "-d", "postgres", "-X", "-v", "ON_ERROR_STOP=1"], sql))
for name, command, stdin in commands:
    try:
        result = subprocess.run(command, input=stdin, text=True, cwd=ROOT,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
        output, code = result.stdout, result.returncode
    except subprocess.TimeoutExpired:
        output, code = "Timed out after 180 seconds; not counted as passing.\n", 124
    (OUT / (name + ".txt")).write_text(output)
    manifest["results"].append({"scenario": name, "exit_code": code,
                                "evidence": name + ".txt"})
    print(name, "PASS" if code == 0 else "FAIL", flush=True)
manifest["finished_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
manifest["source_fingerprint_after"] = fingerprint(sources)
manifest["built_assets_fingerprint_after"] = fingerprint([p for p in (ROOT / "dist").rglob("*") if p.is_file()])
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
