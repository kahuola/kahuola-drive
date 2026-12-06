#!/usr/bin/env python3
"""Test for scripts/export_public.sh (owner item 2). Run: python3 -I scripts/test_export_public.py -> 'N checks, 0 failures'.
Exports HEAD into a temporary folder outside the project and checks: excluded files absent, one commit by Kahu Ola Team,
no remote, same file list as HEAD minus the exclusions; refuses a destination inside the project or one that exists."""
import os, subprocess, sys, tempfile
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
checks = fails = 0
def check(c, msg):
    global checks, fails
    checks += 1
    if not c: fails += 1; print("FAIL", msg)
def run(*a, cwd=ROOT): return subprocess.run(a, cwd=cwd, capture_output=True, text=True)
excl = [l.strip() for l in open(os.path.join(ROOT, "scripts/public_exclude.txt")) if l.strip() and not l.startswith("#")]
with tempfile.TemporaryDirectory(prefix="kahuola-export-test-") as tmp:
    dest = os.path.join(tmp, "public")
    r = run("scripts/export_public.sh", dest)
    check(r.returncode == 0, f"export ran: {r.stderr}")
    head_files = set(run("git", "ls-tree", "-r", "--name-only", "HEAD").stdout.split("\n")) - {""}
    want = {p for p in head_files if not any(p == e or p.startswith(e.rstrip("/") + "/") for e in excl)}
    got = set(run("git", "ls-files", cwd=dest).stdout.split("\n")) - {""}
    check(got == want, f"file list differs: missing {sorted(want - got)[:5]} extra {sorted(got - want)[:5]}")
    for e in excl: check(not os.path.exists(os.path.join(dest, e)), f"excluded {e} absent")
    check(run("git", "rev-list", "--count", "HEAD", cwd=dest).stdout.strip() == "1", "exactly one commit")
    check(run("git", "log", "-1", "--format=%an <%ae>|%cn <%ce>", cwd=dest).stdout.strip() ==
          "Kahu Ola Team <noreply@kahuola.org>|Kahu Ola Team <noreply@kahuola.org>", "author and committer Kahu Ola Team")
    check(run("git", "remote", cwd=dest).stdout.strip() == "", "no remote")
    check(run("scripts/export_public.sh", dest).returncode != 0, "refuses an existing destination")
    check(run("scripts/export_public.sh", os.path.join(ROOT, "build-export-test")).returncode != 0, "refuses a folder inside the project")
    check(not os.path.exists(os.path.join(ROOT, "build-export-test")), "nothing created inside the project")
print(f"{checks} checks, {fails} failures")
sys.exit(1 if fails else 0)
