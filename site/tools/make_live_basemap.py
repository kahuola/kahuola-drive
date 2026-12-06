#!/usr/bin/env python3
"""Basemap for the "Try it live" page, from Natural Earth 1:10m (public domain), with the same reader, clipping and
simplification as target/scripts/make_basemap.py (imported, not copied).
   python3 -I site/tools/make_live_basemap.py NE_DIR OUTDIR
OUTDIR/<w>_<s>.json: one 2 x 2 degree chunk (west and south edges in whole degrees) in the HMI area format
{bbox, roads, admin, coast, rivers, lakes, places}; the page loads the chunks around the chosen point and joins them.
Only chunks with something to draw are written. OUTDIR/overview.json: a coarse US + Canada map for the location picker
(coast, lakes, state and province lines, large places). Run once; the output is committed (site/live/basemap)."""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "target", "scripts"))
from make_basemap import clip_parts, layer  # noqa: E402

COVER = (-170, 18, -52, 72)     # US (Alaska and Hawaii included) and Canada; the Worker's tiles cover the same countries
STEP = 2
TOL = 0.003                     # same as the demo areas ("full")


def chunk(L, bb, tol, roads_major_only=False, river_rank=9, place_rank=99):
    a = {"bbox": list(bb), "roads": [], "admin": [], "coast": [], "rivers": [], "lakes": [], "places": []}
    for (t, parts), r in L["ne_10m_roads"]:
        if not r or t != "line": continue
        major = "Major" in r.get("type", "")
        if roads_major_only and not major: continue
        for seg in clip_parts(parts, bb, tol): a["roads"].append({"c": "major" if major else "minor", "n": r.get("label") or r.get("name") or "", "p": seg})
    for key, lname in [("admin", "ne_10m_admin_1_states_provinces_lines"), ("coast", "ne_10m_coastline"), ("rivers", "ne_10m_rivers_lake_centerlines")]:
        for (t, parts), r in L[lname]:
            if not r or t not in ("line", "poly"): continue
            if key == "rivers" and (r.get("scalerank") or 99) > river_rank: continue
            a[key].extend(clip_parts(parts, bb, tol))
    for (t, parts), r in L["ne_10m_lakes"]:
        if not r or t != "poly": continue
        a["lakes"].extend(s for s in clip_parts(parts, bb, tol) if len(s) >= 4)
    for (t, parts), r in L["ne_10m_populated_places_simple"]:
        if not r or t != "point": continue
        x, y = parts[0]
        if not (bb[0] <= x < bb[2] and bb[1] <= y < bb[3]) or (r.get("scalerank") or 99) > place_rank: continue
        a["places"].append({"n": r.get("name", ""), "p": [round(x, 4), round(y, 4)], "r": int(r.get("scalerank") or 10)})
    return a


def prefilter(L, bb):
    """Keeps only the records with a vertex inside bb (+ margin): one pass per chunk over all of North America is slow."""
    w, s, e, n = bb
    def inb(x, y): return w - 1 <= x <= e + 1 and s - 1 <= y <= n + 1
    def hit(g): return inb(*g[1][0]) if g[0] == "point" else any(inb(x, y) for p in g[1] for x, y in p)
    return {k: [(g, r) for g, r in v if g[1] and hit(g)] for k, v in L.items()}


def main():
    ne, out = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    L = {k: layer(ne, k) for k in ["ne_10m_roads", "ne_10m_admin_1_states_provinces_lines", "ne_10m_populated_places_simple",
                                    "ne_10m_lakes", "ne_10m_coastline", "ne_10m_rivers_lake_centerlines"]}
    L = prefilter(L, COVER)
    n = total = 0
    for w in range(COVER[0], COVER[2], STEP):
        band = prefilter(L, (w, COVER[1], w + STEP, COVER[3]))
        for s in range(COVER[1], COVER[3], STEP):
            bb = (w, s, w + STEP, s + STEP)
            a = chunk(prefilter(band, bb), bb, TOL)
            if not (a["roads"] or a["admin"] or a["coast"] or a["places"]): continue
            js = json.dumps(a, separators=(",", ":"), ensure_ascii=False)
            open(os.path.join(out, f"{w}_{s}.json"), "w", encoding="utf-8").write(js)
            n += 1; total += len(js)
    ov = chunk(L, COVER, 0.1, roads_major_only=True, river_rank=0, place_rank=2)
    ov["roads"] = []                                       # the picker shows where, not how to get there
    def big(seg):                                          # small islands, lakes and line pieces are invisible at this scale
        xs, ys = [p[0] for p in seg], [p[1] for p in seg]
        return max(xs) - min(xs) + max(ys) - min(ys) >= 0.8
    for k in ("admin", "coast", "lakes"):
        ov[k] = [[[round(x, 2), round(y, 2)] for x, y in seg] for seg in ov[k] if big(seg)]
    js = json.dumps(ov, separators=(",", ":"), ensure_ascii=False)
    open(os.path.join(out, "overview.json"), "w", encoding="utf-8").write(js)
    print(f"{out}: {n} chunks, {total // 1024} KiB; overview {len(js) // 1024} KiB")


if __name__ == "__main__":
    main()
