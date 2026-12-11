"""Final bounded retest; preserves earlier evidence and uses rollback-only SQL."""
import datetime
import hashlib
import json
from pathlib import Path
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / (sys.argv[1] if len(sys.argv) > 1 else "docs/final-retest-evidence")
OUT.mkdir(exist_ok=True)
TARGET = "supabase_db_dado-qa-25"


def fingerprint():
    paths = [p for folder in ("src", "public", "supabase/migrations", "supabase/functions")
             for p in (ROOT / folder).rglob("*") if p.is_file()]
    paths += [ROOT / name for name in (
        "pwa/service-worker.js", "supabase/bootstrap.sql", "supabase/seed.sql",
        "supabase/config.toml", "supabase/pairing-server.mjs",
        "supabase/start-disposable.sh", "package.json", "pnpm-lock.yaml",
        "index.html", "vite.config.ts", "tsconfig.json")]
    hashes = {p.relative_to(ROOT).as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
              for p in sorted(paths)}
    digest = hashlib.sha256()
    for name, value in hashes.items():
        digest.update(name.encode() + b"\0" + bytes.fromhex(value))
    return "sha256:" + digest.hexdigest(), hashes


before, files = fingerprint()
prior = json.loads((ROOT / "docs/integrated-local-evidence/evidence-index.json").read_text())
manifest = {
    "task": "task-final-retest", "status": "PARTIAL_NOT_ACCEPTED",
    "repository": str(ROOT), "target": TARGET,
    "started_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "application_fingerprint": before, "application_files": files,
    "changed_since_integrated": [p for p in sorted(set(files) | set(prior["application_files"]))
                                 if files.get(p) != prior["application_files"].get(p)],
    "results": [],
}
commands = [
    ("migration-history", ["docker", "exec", TARGET, "psql", "-U", "postgres",
                           "-d", "postgres", "-X", "-At", "-c",
                           "select version from supabase_migrations.schema_migrations order by version;"], None),
    ("typecheck", ["pnpm", "run", "typecheck"], None),
    ("lint", ["pnpm", "run", "lint"], None),
    ("build", ["pnpm", "run", "build", "--outDir", str(OUT / "build")], None),
    ("pwa-synthetic", ["node", "--experimental-strip-types", "pwa/checks/acceptance.mjs",
                       str(OUT / "build/service-worker.js")], None),
]
history = subprocess.run(
    commands[0][1], text=True, capture_output=True, check=True,
).stdout.splitlines()
missing = [p for p in sorted((ROOT / "supabase/migrations").glob("*.sql"))
           if p.name.split("_")[0] not in history]
manifest["transactional_migrations"] = [p.name for p in missing]
migration = "\n".join(p.read_text() for p in missing)
for name in ("schema", "pairing", "weekly", "admin_calendar", "analytics", "device_sessions", "notifications"):
    sql = "\\set ON_ERROR_STOP on\nbegin;\n" + migration + "\n"
    sql += (ROOT / f"supabase/checks/{name}.sql").read_text()
    commands.append(("sql-" + name, ["docker", "exec", "-i", TARGET, "psql",
                                    "-U", "postgres", "-d", "postgres", "-X",
                                    "-v", "ON_ERROR_STOP=1"], sql))
for name, command, stdin in commands:
    try:
        result = subprocess.run(command, input=stdin, text=True, cwd=ROOT,
                                stdout=subprocess.PIPE, stderr=subprocess.STDOUT, timeout=180)
        output, code = result.stdout, result.returncode
    except subprocess.TimeoutExpired:
        output, code = "Timed out after 180 seconds; not passing.\n", 124
    path = OUT / (name + ".txt")
    path.write_text(output)
    manifest["results"].append({
        "scenario": name, "exit_code": code, "evidence": path.name,
        "evidence_sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
    })
    print(name, "PASS" if code == 0 else "FAIL", flush=True)
manifest["finished_at"] = datetime.datetime.now(datetime.timezone.utc).isoformat()
manifest["application_fingerprint_after"], _ = fingerprint()
manifest["source_stable"] = before == manifest["application_fingerprint_after"]
(OUT / "manifest.json").write_text(json.dumps(manifest, indent=2) + "\n")
raise SystemExit(0 if manifest["source_stable"] and all(
    result["exit_code"] == 0 for result in manifest["results"]
) else 1)
