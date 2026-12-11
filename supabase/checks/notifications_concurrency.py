"""Run SQL companion in two real connections; no network push and exact cleanup.

Set NOTIFICATION_TEST_CONTAINER to the verified disposable database container.
"""
from pathlib import Path
import os
import subprocess

SQL = Path(__file__).with_suffix(".sql").read_text()
PHASES = ("setup", "writer1", "writer2", "verify_cleanup")
CONTAINER = os.environ.get("NOTIFICATION_TEST_CONTAINER", "supabase_db_dado-acceptance-20")


def command(phase):
    return [
        "docker", "exec", "-i", "-e", f"PGAPPNAME=qa20-notification-{phase}",
        CONTAINER, "psql", "-X", "-v", "ON_ERROR_STOP=1",
        "-U", "postgres", "-d", "postgres",
        *[item for name in PHASES for item in ("-v", f"{name}={'true' if name == phase else 'false'}")],
    ]


def run(phase):
    result = subprocess.run(command(phase), input=SQL, text=True, capture_output=True, timeout=30)
    print(f"--- {phase} ---\n{result.stdout}{result.stderr}", flush=True)
    result.check_returncode()


run("setup")
first = None
second = None
failure = None
try:
    first = subprocess.Popen(command("writer1"), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                             stderr=subprocess.STDOUT, text=True)
    first.stdin.write(SQL)
    first.stdin.close()
    # Deterministic barrier: first completion already holds household row lock.
    while True:
        line = first.stdout.readline()
        if not line:
            raise RuntimeError("writer1 exited before the lock-ready barrier")
        print(line, end="", flush=True)
        if "QA_LOCK_READY" in line:
            break
    second = subprocess.Popen(command("writer2"), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                              stderr=subprocess.STDOUT, text=True)
    second.stdin.write(SQL)
    second.stdin.close()
    observer = subprocess.run(
        ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-At",
         "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "postgres"],
        input="select pg_sleep(0.5);\nselect count(*) from pg_stat_activity where application_name='qa20-notification-writer2' and wait_event_type='Lock';",
        text=True, capture_output=True, timeout=10,
    )
    observer.check_returncode()
    observed_lock = observer.stdout.strip() == "1"
    print(f"ASSERT real overlapping lock wait: {observed_lock}", flush=True)
    if not observed_lock:
        failure = RuntimeError("Concurrent writer lock wait not observed")
finally:
    for name, process in (("writer1", first), ("writer2", second)):
        if process is not None:
            print(f"--- {name} ---\n{process.stdout.read()}", flush=True)
            if process.wait(timeout=20) != 0:
                failure = RuntimeError(f"{name} SQL failed")
    # Also runs and commits exact cleanup if any acceptance assertion fails.
    run("verify_cleanup")
if failure is not None:
    raise failure
print("Concurrency: 6/6 assertions passed, plus 2 cleanup postconditions.")
