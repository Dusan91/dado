"""Bind local QA observations to source, build and evidence content."""
import datetime
import hashlib
import json
from pathlib import Path

root = Path(__file__).resolve().parents[2]
out = root / "docs/integrated-local-evidence"


def files_hash(paths):
    digest = hashlib.sha256()
    for path in sorted(paths, key=lambda p: p.relative_to(root).as_posix()):
        digest.update(path.relative_to(root).as_posix().encode())
        digest.update(b"\0")
        digest.update(hashlib.sha256(path.read_bytes()).digest())
    return "sha256:" + digest.hexdigest()


paths = [p for folder in ("src", "public", "supabase/migrations", "supabase/functions")
         for p in (root / folder).rglob("*") if p.is_file()]
paths += [root / name for name in (
    "pwa/service-worker.js", "supabase/bootstrap.sql", "supabase/seed.sql", "supabase/config.toml",
    "supabase/pairing-server.mjs", "supabase/start-disposable.sh", "package.json",
    "pnpm-lock.yaml", "index.html", "vite.config.ts", "tsconfig.json"
)]
application = files_hash(paths)
build = files_hash([p for p in (root / "dist").rglob("*") if p.is_file()])
records = []
for path in sorted(out.iterdir()):
    if not path.is_file() or path.name == "evidence-index.json":
        continue
    browser = path.suffix == ".json" and path.name != "manifest.json"
    target = ("http://127.0.0.1:5198" if path.name.startswith("frozen-") else
              "http://127.0.0.1:5197" if browser else
              "supabase_db_dado-qa-25" if path.name.startswith(("sql-", "timed-", "migration-", "final-database")) else
              str(root))
    records.append({
        "scenario": path.stem, "target": target, "evidence": path.name,
        "evidence_sha256": "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest(),
        "application_fingerprint": application, "build_fingerprint": build,
        "evidence_written_at": datetime.datetime.fromtimestamp(
            path.stat().st_mtime, datetime.timezone.utc).isoformat(),
    })
result = {
    "task": "task-verify-local", "status": "PARTIAL_NOT_ACCEPTED",
    "indexed_at": datetime.datetime.now(datetime.timezone.utc).isoformat(),
    "hash_algorithm": "Sorted relative UTF-8 path, NUL, binary SHA-256(content); SHA-256 of concatenation",
    "application_fingerprint": application, "build_fingerprint": build,
    "application_files": {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(paths)},
    "scope": "Local acceptance only. Source modules use controlled adapters; frozen shell uses local demo data. SQL uses real functions with claims inside rollback-only transactions.",
    "records": records,
}
(out / "evidence-index.json").write_text(json.dumps(result, indent=2) + "\n")
print(json.dumps({"application": application, "build": build, "records": len(records)}))
