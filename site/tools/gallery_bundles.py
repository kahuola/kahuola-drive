#!/usr/bin/env python3
"""Hazard category gallery for a run ON THE QNX TARGET: one synthetic bundle per scene, from the same scene list as
target/scripts/make_category_gallery.py (synthetic alerts, MOCK issuer, around Kalispell on the Montana demo route).
Every timestamp is moved by the same amount so the bundle is current when the target loads it (riskd checks expiry and
data age against the target's clock). The target then computes everything itself: hazardd loads the bundle from its
disk cache (network off), riskd applies the rules, alertd raises the alert, hmi-bridge serves the screen.
   gallery_bundles.py OUTDIR [NOW_EPOCH]   (NOW_EPOCH: the TARGET clock, `ssh qnx python3 -c "import time; print(int(time.time()))"`; default: this host)
                -> OUTDIR/NN/bundle.json, OUTDIR/NN/meta.json, OUTDIR/NN/pos.csv, OUTDIR/scenes.json"""
import datetime, json, os, re, sys, time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.abspath(os.path.join(HERE, "..", "..", "target", "scripts")))
import make_category_gallery as g   # noqa: E402  (module-level code only builds the scene list)

ISO = re.compile(r"^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$")


def parse(s):
    return datetime.datetime.strptime(s[:19], "%Y-%m-%dT%H:%M:%S").replace(tzinfo=datetime.timezone.utc)


def shift(o, delta):
    if isinstance(o, dict): return {k: shift(v, delta) for k, v in o.items()}
    if isinstance(o, list): return [shift(v, delta) for v in o]
    if isinstance(o, str) and ISO.match(o):
        ms = ".000" if "." in o else ""
        return (parse(o) + delta).strftime("%Y-%m-%dT%H:%M:%S") + ms + "Z"
    return o


def main():
    out = sys.argv[1]
    now = (int(sys.argv[2]) if len(sys.argv) > 2 else int(time.time())) - 5   # a few seconds old, by the target clock
    delta = datetime.datetime.fromtimestamp(now, datetime.timezone.utc) - parse(g.base["generated"])
    delta = datetime.timedelta(seconds=int(delta.total_seconds()))
    scenes = []
    for i, (f, pos) in enumerate(g.SCENES):
        feats = g.FIRES if f == "fire" else [f] if f else []
        b = shift(g.bundle_with(feats), delta)
        d = os.path.join(out, f"{i:02d}"); os.makedirs(d, exist_ok=True)
        raw = json.dumps(b, separators=(",", ":"))
        open(os.path.join(d, "bundle.json"), "w").write(raw)
        open(os.path.join(d, "meta.json"), "w").write(json.dumps({"last_success_epoch": now, "mode": "fixture", "tiles": "gallery", "bytes": len(raw)}) + "\n")
        open(os.path.join(d, "pos.csv"), "w").write(f"# gallery scene {i:02d} (parked)\n0,{pos[0]:.6f},{pos[1]:.6f},0\n")
        name = f["id"] if isinstance(f, dict) else (f or "none")
        cat = f["properties"].get("hazard_category") if isinstance(f, dict) else ("wildfire" if f == "fire" else "none")
        scenes.append({"n": f"{i:02d}", "id": name, "category": cat})
    json.dump(scenes, open(os.path.join(out, "scenes.json"), "w"), indent=1)
    print(f"{len(scenes)} gallery scenes in {out}")


if __name__ == "__main__":
    main()
