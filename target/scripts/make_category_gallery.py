#!/usr/bin/env python3
"""Builds a MOCK feed that steps through hazard categories, for the HMI visual check without QEMU:
     python3 scripts/make_category_gallery.py      -> web/mock/gallery-bundle.json, web/mock/gallery-states.jsonl
     python3 scripts/mock_bridge.py --port 8090 --states web/mock/gallery-states.jsonl --bundle web/mock/gallery-bundle.json --loop
The alerts are SYNTHETIC (ids "mock:…", MOCK issuer, around Kalispell on the Montana demo route). Their severities follow the
Worker's real mapping (NWS CAP severity, R5: Unknown = 2, R4: urgency/certainty) and every scene's threat is computed by the REAL rules: riskd
built for the host (build/host/riskd, kahuola-rules/4) evaluates the vehicle position against that scene's bundle
(riskd -a lat,lon). The mock bundle declares its own neighbourhood as covered (it is synthetic data, not a coverage test)."""
import copy, json, os, subprocess, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
MOCK = os.path.join(ROOT, "web", "mock")
HOLD = 6   # states per scene (x --interval seconds)
RISKD = os.path.join(ROOT, "build", "host", "riskd")
CAP = {"Extreme": 4, "Severe": 3, "Moderate": 2, "Minor": 1, "Unknown": 2}       # worker/src/adapters/nws.js (R5)
R3_EVENTS = ("Evacuation Immediate", "Tsunami Warning")
def nws_sev(cap, event, urgency="Expected", certainty="Likely"):                      # nwsAlertSeverity (R4, R5)
    base = CAP.get(cap, 2)
    if cap not in CAP or cap == "Unknown" or event in R3_EVENTS: return base
    return max(1, base - 1) if urgency == "Future" or certainty in ("Possible", "Unlikely") else base

def build_riskd():
    srcs = "riskd/riskd.c common/supervisor.c common/kjson.c common/kconf.c common/corridor.c common/summary.c common/kgeo.c common/hz.c common/risk.c".split()
    os.makedirs(os.path.dirname(RISKD), exist_ok=True)
    subprocess.run(["gcc", "-std=c11", "-D_DEFAULT_SOURCE", "-O1", "-o", RISKD] + srcs + ["-lm"], cwd=ROOT, check=True)

base = json.load(open(os.path.join(MOCK, "montana-bundle.json")))
states = [json.loads(l) for l in open(os.path.join(MOCK, "montana-states.jsonl")) if l.strip()]
template = next(s for s in states if s["threat"]["level"] == "WARNING")
FIRES = [f for f in base["features"] if f["properties"]["kind"] == "fire"]
TILES = [f"{lo}_{la}" for lo in range(-117, -110) for la in range(46, 51)]           # declared covered (synthetic)
KALISPELL, WHITEFISH_ROAD = (48.1958, -114.3129), (48.47, -114.47)
SQ = 0.15
AHEAD = (48.4106, -114.3375)            # on US-93, about 24 km north of Kalispell (route-ahead scene)
def square(c, h):
    return {"type": "Polygon", "coordinates": [[[c[1] - h, c[0] - h], [c[1] - h, c[0] + h], [c[1] + h, c[0] + h], [c[1] + h, c[0] - h], [c[1] - h, c[0] - h]]]}
POLY = square(KALISPELL, SQ)

def alert(fid, source, event, category, sev, event_fr=None, issuer="MOCK issuer (synthetic alert)", expires="2026-12-02T23:00:00.000Z", centre=KALISPELL, half=SQ):
    p = {"kind": "weather_alert", "severity": sev, "source": source, "country": "US" if source == "nws" else "CA",
         "issued": "2026-12-01T10:20:00.000Z", "expires": expires,   # just before the base bundle time (riskd ages are relative to it) "text": {"en": f"MOCK {event}", "fr": None, "es": None},
         "event": event, "hazard_category": category, "mock": True}
    if event_fr: p["event_fr"] = event_fr
    if issuer: p["issuer"] = issuer
    return {"type": "Feature", "id": fid, "bbox": [centre[1] - half, centre[0] - half, centre[1] + half, centre[0] + half], "geometry": square(centre, half), "properties": p}

def perimeter(fid, centre, half):   # synthetic NIFC WFIGS perimeter (stage 3), as the Worker normalises it
    return {"type": "Feature", "id": fid, "bbox": [centre[1] - half, centre[0] - half, centre[1] + half, centre[0] + half], "geometry": square(centre, half),
            "properties": {"kind": "fire_perimeter", "severity": 3, "source": "wfigs", "country": "US", "issued": "2026-12-01T08:00:00.000Z", "expires": None,
                           "text": {"en": 'MOCK Fire perimeter "Synthetic" ~800 ha (NIFC WFIGS)', "fr": None, "es": None}, "incident_name": "MOCK Synthetic",
                           "area_ha": 800, "percent_contained": 5, "hazard_category": "wildfire", "mock": True}}

def report(fid, centre, sev, name, source="nifc"):   # synthetic fire REPORTED by fire agencies (kahuola-rules/4), as the Worker normalises it
    planned = sev <= 1
    txt = (f'MOCK Planned burn (prescribed fire) "{name}", reported by fire agencies (NIFC/IRWIN)' if planned
           else f'MOCK Wildfire "{name}", reported by fire agencies (NIFC/IRWIN)')
    return {"type": "Feature", "id": fid, "bbox": [centre[1], centre[0], centre[1], centre[0]], "geometry": {"type": "Point", "coordinates": [centre[1], centre[0]]},
            "properties": {"kind": "fire_report", "severity": sev, "source": source, "country": "US", "issued": "2026-12-01T09:40:00.000Z", "expires": None,
                           "text": {"en": txt, "fr": None, "es": None}, "incident_name": f"MOCK {name}", "incident_type": "RX" if planned else "WF",
                           "planned": planned, "time_basis": "reported", "hazard_category": "wildfire", "mock": True}}

def goes_det(fid, centre):   # synthetic GOES via FIRMS detection (E, 2026-12-04), as the Worker normalises it: fire, severity 1, provisional
    return {"type": "Feature", "id": fid, "bbox": [centre[1], centre[0], centre[1], centre[0]], "geometry": {"type": "Point", "coordinates": [centre[1], centre[0]]},
            "properties": {"kind": "fire", "severity": 1, "source": "goes", "country": "US", "issued": "2026-12-01T10:00:00.000Z", "expires": "2026-12-02T10:00:00.000Z",
                           "text": {"en": "MOCK Possible fire from a geostationary satellite (GOES-18), provisional and unconfirmed", "fr": None, "es": None},
                           "sensor": "GOES-18", "platform": "geostationary", "provisional": True, "goes_class": 30, "hazard_category": "wildfire", "mock": True}}

SCENES = [  # (feature or "fire" or None, vehicle position)
    (alert("mock:tornado", "nws", "Tornado Warning", "tornado", nws_sev("Extreme", "Tornado Warning")), KALISPELL),                # R1: no route
    (alert("mock:evac", "nws", "Evacuation Immediate", "evacuation", nws_sev("Extreme", "Evacuation Immediate")), KALISPELL),      # R3: EVACUATE, labelled route
    (alert("mock:evac-ahead", "nws", "Evacuation Immediate", "evacuation", nws_sev("Unknown", "Evacuation Immediate"),
           centre=AHEAD, half=0.03), KALISPELL),                                                                                     # /3 (d): WARNING, area ahead
    ("fire", WHITEFISH_ROAD),
    (perimeter("wfigs:MOCK-2026-MT-1", (48.10, -114.25), 0.02), KALISPELL),                                                    # stage 3: WFIGS perimeter ~9 km
    (report("nifc:MOCK-2026-MT-2", (48.2400, -114.3300), 2, "Synthetic Ridge"), KALISPELL),                                     # rules/4: reported wildfire ~5 km -> WARNING
    (report("nifc:MOCK-2026-MT-3", (48.2150, -114.3000), 1, "Synthetic Piles RX"), KALISPELL),                                  # rules/4: planned burn ~2 km -> WATCH
    (goes_det("goes:G18:MOCK-1", (48.2450, -114.2600)), KALISPELL),                                                            # E: GOES ~6 km -> WATCH POSSIBLE_FIRE_NEAR
    (alert("mock:civil", "nws", "Civil Danger Warning", "civil", nws_sev("Extreme", "Civil Danger Warning")), KALISPELL),          # /3 (c): labelled route
    (alert("mock:flood", "nws", "Flood Warning", "flood", nws_sev("Severe", "Flood Warning"), issuer=None), KALISPELL),           # no issuer: feed-name fallback
    (alert("mock:floodwatch", "nws", "Flood Watch", "flood", nws_sev("Severe", "Flood Watch", "Future", "Possible")), KALISPELL),  # R4: 3 -> 2
    (alert("mock:unknown", "nws", "Unlisted Event Statement", "other", nws_sev("Severe", "Unlisted Event Statement")), KALISPELL),
    (alert("mock:winter", "nws", "Winter Weather Advisory", "winter", nws_sev("Moderate", "Winter Weather Advisory"), expires=None), KALISPELL),   # no end time
    (alert("mock:aq", "nws", "Air Quality Alert", "air_quality", nws_sev("Unknown", "Air Quality Alert")), KALISPELL),            # R5: Unknown -> 2
    (alert("mock:rain", "eccc", "rainfall warning", "flood", 3, "avertissement de pluie"), KALISPELL),
    (alert("mock:tsunami", "nws", "Tsunami Warning", "tsunami", nws_sev("Extreme", "Tsunami Warning"), expires="2026-12-03T04:10:00.000Z"), KALISPELL),  # no route
    (None, KALISPELL),
]

def bundle_with(features):
    b = {k: v for k, v in base.items() if k != "features"}
    b.update(tiles=TILES, features=features, fixture="MOCK category gallery (synthetic alerts, not real)")
    b["sources"] = {**b.get("sources", {}), "wfigs": {"label": "NIFC WFIGS fire perimeters", "status": "ok", "fetched": b.get("generated"), "count": 1},
                    "nifc": {"label": "NIFC incident reports (IRWIN)", "status": "ok", "fetched": b.get("generated"), "count": 2},
                    "goes": {"label": "GOES via NASA FIRMS (provisional)", "status": "ok", "fetched": b.get("generated"), "count": 1}}
    return b

def evaluate(features, pos):
    with tempfile.TemporaryDirectory() as d:
        bp = os.path.join(d, "bundle.json"); json.dump(bundle_with(features), open(bp, "w"))
        cp = os.path.join(d, "riskd.conf")
        open(cp, "w").write(f"route = {ROOT}/routes/montana-us93.csv\nroute_id = us93-north\noptions = {ROOT}/routes/montana-us93.options\n"
                            f"bundle = {bp}\nlookahead_km = 100\nescape_km = 3\nsafe_km = 5\noff_route_km = 5\nstale_after_s = 900\n")
        out = subprocess.run([RISKD, "-c", cp, "-a", f"{pos[0]},{pos[1]}", "-s", "fresh"], capture_output=True, text=True, check=True).stdout
    return json.loads(out[out.index("{"):])

if __name__ == "__main__":
    build_riskd()
    all_feats = FIRES + [f for f, _ in SCENES if isinstance(f, dict)]
    json.dump(bundle_with(all_feats), open(os.path.join(MOCK, "gallery-bundle.json"), "w"), separators=(",", ":"))
    out, seq, aid = [], 1, 100
    for f, pos in SCENES:
        feats = FIRES if f == "fire" else [f] if f else []
        th = evaluate(feats, pos)
        s = copy.deepcopy(template)
        th["route_planned"] = "us93-north"; th["ts"] = s["threat"].get("ts")
        s["threat"] = th
        lvl = th["level"]
        aid += 1
        s["alert"].update(id=aid, level=lvl, alert=True, sound=True, kind="ESCALATION", data="ok", data_reason="", last_known=False,
                          priority="urgent" if lvl in ("WARNING", "EVACUATE") else "caution" if lvl == "WATCH" else "info", reason=th["reason"])
        name = f["id"] if isinstance(f, dict) else (f or "none")
        print(f"  {name:16s} -> {th['level']:8s} {th['reason']:26s} route {th['route']['status']}{' (not official)' if th['route'].get('not_official') else ''}")
        for _ in range(HOLD):
            seq += 1; s2 = copy.deepcopy(s); s2["seq"] = seq; out.append(json.dumps(s2, separators=(",", ":")))
    open(os.path.join(MOCK, "gallery-states.jsonl"), "w").write("\n".join(out) + "\n")
    print(f"gallery: {len(SCENES)} scenes x {HOLD} states, {len(all_feats)} features; levels from riskd ({RISKD})")
