#!/usr/bin/env python3
"""frame_at.py SESSION SECONDS... : the captured frame shown at each time (seconds from the capture start)."""
import json, sys, os
d = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "internal", "video", "capture", sys.argv[1])
t0 = json.load(open(os.path.join(d, "meta.json")))["t0"]
fr = [json.loads(l) for l in open(os.path.join(d, "frames.jsonl"))]
for s in sys.argv[2:]:
    t = t0 + float(s); best = fr[0]
    for f in fr:
        if f["ts"] <= t: best = f
        else: break
    print(os.path.normpath(os.path.join(d, "frames", best["f"])))
