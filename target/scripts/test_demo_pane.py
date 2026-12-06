#!/usr/bin/env python3
"""Tests for demo_pane.py (release review E12). Run: python3 -I scripts/test_demo_pane.py  -> 'N checks, 0 failures'."""
import importlib.util, os, sys
spec = importlib.util.spec_from_file_location("demo_pane", os.path.join(os.path.dirname(os.path.abspath(__file__)), "demo_pane.py"))
P = importlib.util.module_from_spec(spec); spec.loader.exec_module(P)
checks = fails = 0
def check(c, msg):
    global checks, fails
    checks += 1
    if not c: fails += 1; print("FAIL", msg)
sv = lambda up: {"backend": "watchdog", "services": [{"name": "riskd", "state": "running", "restarts": 0, "up_s": up}]}
snap = lambda up: {"supervisor": sv(up)}
check("riskd:running" in P.fmt(snap(10), now=0), "fresh section shows the services")
check("riskd:running" in P.fmt(snap(40), now=30), "rewritten section (up_s changed) stays fresh")
check("riskd:running" in P.fmt(snap(40), now=100), "unchanged 70 s: still within the limit")
out = P.fmt(snap(40), now=110)
check("not updated" in out and "riskd:running" not in out, "unchanged > 75 s: reported as not updated, never 'running'")
check("riskd:running" in P.fmt(snap(140), now=111), "section rewritten again: fresh")
for word in ("mono", "deadline", "ms"):
    check(f" {word} " not in P.fmt(snap(150), now=112), f"no '{word}' in the pane")
print(f"{checks} checks, {fails} failures")
sys.exit(1 if fails else 0)
