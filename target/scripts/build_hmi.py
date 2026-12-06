#!/usr/bin/env python3
"""Builds the single-file HMI page: web/src/* + routes + basemap + labels -> build/www/index.html (served by hmi-bridge).
   build_hmi.py [OUT]   (run from target/)"""
import glob, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

def conf(path):
    d = {}
    for line in open(path):
        line = line.split("#", 1)[0]
        if "=" in line: k, v = line.split("=", 1); d[k.strip()] = v.strip()
    return d

def csv_pts(path):
    pts = []
    for line in open(path):
        line = line.split("#", 1)[0].strip()
        if line:
            lat, lon = map(float, line.split(",")); pts.append([round(lon, 5), round(lat, 5)])
    return pts

def options(path):
    out, cur = [], None
    if not path or not os.path.exists(path): return out
    for line in open(path):
        line = line.split("#", 1)[0].strip()
        if line.startswith("option "):
            _, oid, *label = line.split(" "); cur = {"id": oid, "label": " ".join(label), "pts": []}; out.append(cur)
        elif line and cur is not None:
            lat, lon = map(float, line.split(",")); cur["pts"].append([round(lon, 5), round(lat, 5)])
    return out

FONTS = [("Barlow", 400, "Barlow-400.woff2"), ("Barlow", 500, "Barlow-500.woff2"), ("Barlow", 600, "Barlow-600.woff2"),
         ("Barlow Semi Condensed", 600, "BarlowSemiCondensed-600.woff2"), ("Barlow Semi Condensed", 700, "BarlowSemiCondensed-700.woff2")]

def fonts_css():
    """Bundled Barlow / Barlow Semi Condensed (SIL OFL 1.1, web/fonts/OFL.txt), Latin subset, as data URIs: no external URLs."""
    import base64
    out = []
    for fam, w, f in FONTS:
        b64 = base64.b64encode(open(os.path.join(ROOT, "web", "fonts", f), "rb").read()).decode()
        out.append(f"@font-face{{font-family:'{fam}';font-weight:{w};font-style:normal;font-display:block;src:url(data:font/woff2;base64,{b64}) format('woff2')}}")
    return "\n".join(out)

def local(p):   # target paths (/data/kahuola/routes/x) -> repo paths (routes/x)
    return os.path.join(ROOT, "routes", os.path.basename(p)) if p else ""

def main():
    out = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "build", "www", "index.html")
    basemap = json.load(open(os.path.join(ROOT, "web", "data", "basemap.json")))
    labels = json.load(open(os.path.join(ROOT, "web", "data", "labels.json"))); labels.pop("_note", None)
    by = {}
    for c in sorted(glob.glob(os.path.join(ROOT, "config", "riskd*.conf"))):
        d = conf(c); rid = d.get("route_id")
        if rid and rid not in by and d.get("route"):
            by[rid] = {"pts": csv_pts(local(d["route"])), "options": options(local(d.get("options", "")))}
    names = json.load(open(os.path.join(ROOT, "web", "data", "route_names.json"))); names.pop("_note", None)
    option_names = json.load(open(os.path.join(ROOT, "web", "data", "option_names.json"))); option_names.pop("_note", None)   # route option labels EN/FR/ES
    ui = {"frame_brightness": float(conf(os.path.join(ROOT, "config", "hmi-ui.conf")).get("frame_brightness", "1.0"))}
    data = {"routes": {"byRouteId": by, "route_area": basemap["route_area"]}, "basemap": basemap, "labels": labels, "route_names": names, "option_names": option_names, "ui": ui}
    src = os.path.join(ROOT, "web", "src")
    js = "\n".join(open(os.path.join(src, f)).read() for f in ["i18n.js", "i18n_ambient.js", "i18n_hazards.js", "model.js", "map.js", "ambient.js", "app.js"])
    html = open(os.path.join(src, "index.tpl.html")).read()
    html = html.replace("/*@@CSS@@*/", open(os.path.join(src, "style.css")).read() + "\n" + open(os.path.join(src, "ambient.css")).read())
    html = html.replace("/*@@FONTS@@*/", fonts_css())
    html = html.replace("/*@@DATA@@*/", json.dumps(data, separators=(",", ":"), ensure_ascii=False).replace("</", "<\\/"))
    html = html.replace("/*@@JS@@*/", js.replace("</script", "<\\/script"))
    os.makedirs(os.path.dirname(out), exist_ok=True)
    open(out, "w").write(html)
    print(f"{out}: {len(html) / 1024:.0f} KiB, routes {sorted(by)}")

if __name__ == "__main__":
    main()
