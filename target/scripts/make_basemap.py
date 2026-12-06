#!/usr/bin/env python3
"""Builds the offline HMI basemap from Natural Earth 1:10m (public domain, naturalearthdata.com).
   make_basemap.py NE_DIR OUT.json
NE_DIR holds the extracted ne_10m_* shapefiles (roads, admin_1 lines, populated places simple, lakes, coastline,
rivers). Output: one small JSON per demo area (clipped by bbox, simplified, 4-decimal coordinates), embedded in the HMI page.
Stdlib only (own minimal .shp/.dbf reader). Run with python3 -I."""
import json, math, os, struct, sys

AREAS = {   # id: bbox [w,s,e,n], detail ("full" | "coarse")
    "montana-us93": ([-116.0, 47.7, -113.4, 49.3], "full"),
    "bc-vancouver-kamloops": ([-124.6, 48.7, -119.4, 51.3], "full"),
    "i5-la-seattle": ([-124.8, 32.5, -116.5, 48.6], "coarse"),
    "wa-chelan": ([-121.6, 47.25, -119.2, 48.3], "full"),   # real past event: Chelan Hills Fire (US-97), 2026-07-04; west to Skykomish (US-2) since 2026-12-04
}
ROUTE_AREA = {"us93-north": "montana-us93", "hwy5-coquihalla": "bc-vancouver-kamloops", "i5-north": "i5-la-seattle", "us97-chelan": "wa-chelan"}

def read_dbf(path):
    b = open(path, "rb").read()
    n, hl, rl = struct.unpack("<IHH", b[4:12])
    fields, o = [], 32
    while b[o] != 0x0D:
        fields.append((b[o:o + 11].split(b"\0")[0].decode("latin1"), chr(b[o + 11]), b[o + 16])); o += 32
    rows = []
    for i in range(n):
        p = hl + i * rl
        if b[p] == 0x2A: rows.append(None); continue
        p += 1; r = {}
        for name, t, ln in fields:
            s = b[p:p + ln].decode("utf-8", "replace").strip(); p += ln
            r[name.lower()] = (float(s) if s and s.replace(".", "", 1).replace("-", "", 1).isdigit() else None) if t in "NF" else s
        rows.append(r)
    return rows

def read_shp(path):
    b = open(path, "rb").read()
    o, out = 100, []
    while o + 8 <= len(b):
        ln = struct.unpack(">i", b[o + 4:o + 8])[0] * 2; c = o + 8
        t = struct.unpack("<i", b[c:c + 4])[0]
        if t == 1:
            out.append(("point", [struct.unpack("<2d", b[c + 4:c + 20])]))
        elif t in (3, 5):
            nparts, npts = struct.unpack("<2i", b[c + 36:c + 44])
            parts = list(struct.unpack(f"<{nparts}i", b[c + 44:c + 44 + 4 * nparts])) + [npts]
            p0 = c + 44 + 4 * nparts
            pts = [struct.unpack("<2d", b[p0 + 16 * k:p0 + 16 * k + 16]) for k in range(npts)]
            out.append(("line" if t == 3 else "poly", [pts[parts[i]:parts[i + 1]] for i in range(nparts)]))
        else:
            out.append((None, []))
        o = c + ln
    return out

def dp(pts, tol):
    if len(pts) < 3: return pts
    keep = [False] * len(pts); keep[0] = keep[-1] = True; stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop(); (ax, ay), (bx, by) = pts[a], pts[b]; dx, dy = bx - ax, by - ay; l2 = dx * dx + dy * dy
        best, idx = -1, -1
        for i in range(a + 1, b):
            px, py = pts[i]; t = ((px - ax) * dx + (py - ay) * dy) / l2 if l2 else 0; t = max(0, min(1, t))
            d = (ax + t * dx - px) ** 2 + (ay + t * dy - py) ** 2
            if d > best: best, idx = d, i
        if best > tol * tol: keep[idx] = True; stack += [(a, idx), (idx, b)]
    return [p for p, k in zip(pts, keep) if k]

def clip_parts(parts, bb, tol):
    """Keeps the runs of vertices inside bbox (+1 neighbour each side) — enough for drawing; simplifies and rounds."""
    w, s, e, n = bb; out = []
    for ring in parts:
        inside = [w <= x <= e and s <= y <= n for x, y in ring]
        run = []
        for i, p in enumerate(ring):
            near = inside[i] or (i > 0 and inside[i - 1]) or (i + 1 < len(ring) and inside[i + 1])
            if near: run.append(p)
            elif run: out.append(run); run = []
        if run: out.append(run)
    res = []
    for r in out:
        r = dp(r, tol)
        if len(r) >= 2: res.append([[round(x, 4), round(y, 4)] for x, y in r])
    return res

def layer(ne, name):
    shp = os.path.join(ne, name, name + ".shp")
    return list(zip(read_shp(shp), read_dbf(shp[:-4] + ".dbf")))

def main():
    ne, out = sys.argv[1], sys.argv[2]
    L = {k: layer(ne, k) for k in ["ne_10m_roads", "ne_10m_admin_1_states_provinces_lines", "ne_10m_populated_places_simple",
                                    "ne_10m_lakes", "ne_10m_coastline", "ne_10m_rivers_lake_centerlines"]}
    result = {"source": "Natural Earth 1:10m (public domain), clipped and simplified for Kahu Ola Drive", "areas": {}, "route_area": ROUTE_AREA}
    for aid, (bb, detail) in AREAS.items():
        tol = 0.003 if detail == "full" else 0.01
        a = {"bbox": bb, "roads": [], "admin": [], "coast": [], "rivers": [], "lakes": [], "places": []}
        for (t, parts), r in L["ne_10m_roads"]:
            if not r or t != "line": continue
            typ = r.get("type", ""); major = "Major" in typ
            if detail == "coarse" and not major: continue
            for seg in clip_parts(parts, bb, tol): a["roads"].append({"c": "major" if major else "minor", "n": r.get("label") or r.get("name") or "", "p": seg})
        for key, lname in [("admin", "ne_10m_admin_1_states_provinces_lines"), ("coast", "ne_10m_coastline"), ("rivers", "ne_10m_rivers_lake_centerlines")]:
            for (t, parts), r in L[lname]:
                if not r or t not in ("line", "poly"): continue
                if key == "rivers" and (r.get("scalerank") or 99) > (9 if detail == "full" else 5): continue
                for seg in clip_parts(parts, bb, tol): a[key].append(seg)
        for (t, parts), r in L["ne_10m_lakes"]:
            if not r or t != "poly": continue
            for seg in clip_parts(parts, bb, tol):
                if len(seg) >= 4: a["lakes"].append(seg)
        for (t, parts), r in L["ne_10m_populated_places_simple"]:
            if not r or t != "point": continue
            x, y = parts[0]
            if not (bb[0] <= x <= bb[2] and bb[1] <= y <= bb[3]): continue
            if detail == "coarse" and (r.get("scalerank") or 99) > 4: continue
            a["places"].append({"n": r.get("name", ""), "p": [round(x, 4), round(y, 4)], "r": int(r.get("scalerank") or 10)})
        result["areas"][aid] = a
        print(f"{aid}: roads {len(a['roads'])}, admin {len(a['admin'])}, coast {len(a['coast'])}, rivers {len(a['rivers'])}, lakes {len(a['lakes'])}, places {len(a['places'])}")
    js = json.dumps(result, separators=(",", ":"), ensure_ascii=False)
    open(out, "w").write(js)
    print(f"{out}: {len(js) / 1024:.0f} KiB")

if __name__ == "__main__":
    main()
