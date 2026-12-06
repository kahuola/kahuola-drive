#!/usr/bin/env python3
"""Tests for demo.sh scene starts (UI review, live-scene clock): every scene start sets the target clock to the host's
UTC before Kahu Ola starts, and says so when it cannot. Runs demo.sh against a stub ssh; nothing reaches the target.
Run: python3 -I scripts/test_demo_clock.py  -> 'N checks, 0 failures'."""
import os, subprocess, sys, tempfile, time
HERE = os.path.dirname(os.path.abspath(__file__))
checks = fails = 0
def check(c, msg):
    global checks, fails
    checks += 1
    if not c: fails += 1; print("FAIL", msg)

def run(scene, offset=0, setclock_ok=True):
    d = tempfile.mkdtemp()
    log = os.path.join(d, "ssh.log")
    stub = os.path.join(d, "ssh")
    with open(stub, "w") as f:   # last argument is the remote command; the target's clock answers host time + offset
        f.write(f"""#!/bin/bash
cmd="${{@: -1}}"; echo "$cmd" >> {log}
case "$cmd" in
  *setclock*) {'exit 0' if setclock_ok else 'exit 1'} ;;
  *EPOCHSECONDS*) echo $(( $(date -u +%s) + {offset} )) ;;
  *) exit 0 ;;
esac
""")
    os.chmod(stub, 0o755)
    env = dict(os.environ, PATH=d + ":" + os.environ["PATH"], OUT=d)
    out = subprocess.run(["bash", os.path.join(HERE, "demo.sh"), scene], env=env, capture_output=True, text=True, timeout=60).stdout
    return out, open(log).read().splitlines() if os.path.exists(log) else []

for scene in ("ca", "live"):
    t0 = int(time.time())
    out, cmds = run(scene)
    sc = [i for i, c in enumerate(cmds) if "setclock" in c]
    st = [i for i, c in enumerate(cmds) if "kahuola-start.sh" in c]
    check(sc and st and sc[0] < st[0], f"{scene}: clock set before Kahu Ola starts ({cmds})")
    if sc:
        epoch = int(cmds[sc[0]].split()[-1])
        check(abs(epoch - t0) <= 5, f"{scene}: clock set to the host's UTC ({epoch} vs {t0})")
    check("FAIL" not in out, f"{scene}: no failure when the clock matches ({out!r})")

out, _ = run("live", offset=-675)           # the drift seen on 2026-12-05: target 675 s behind
check("FAIL target clock does not match the host" in out, f"a clock that stays wrong is reported ({out!r})")
out, _ = run("live", setclock_ok=False)
check("FAIL could not set the target clock" in out, f"setclock failure is reported ({out!r})")
print(f"{checks} checks, {fails} failures")
sys.exit(1 if fails else 0)
