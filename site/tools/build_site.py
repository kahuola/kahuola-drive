#!/usr/bin/env python3
"""Builds the static replay site: site/src + site/recordings + the real HMI page -> site/public/ (what gets deployed).
   python3 -I site/tools/build_site.py [OUTDIR]   (default site/public; scripts/check_public.py builds into a temporary folder)
- hmi.html: the HMI page exactly as target/scripts/build_hmi.py builds it for hmi-bridge, plus two small scripts: the
  replay (site/src/replay.js) before the HMI script, and after it a hook that, for synthetic scenes only, replaces two
  HMI texts: the "Hazard data is real..." line (with the scene's "synthetic" line) and the "Official alert" name of an
  alert (with "Synthetic alert"). The HMI has no wording for synthetic data.
- rec/NAME.json: the recordings, unchanged.
- index.html: landing section + player (site/src/index.tpl.html, style.css, player.js, scenes.json, config.json).
- video/: the demo video and its poster, copied from internal/video/ (kahuola-drive-final.mp4, kahuola-drive-poster.jpg;
  git-ignored, like every video file) when both are there; the Video box then plays it with the browser's own player
  (controls, poster, preload="none", no autoplay) and keeps the YouTube link under it. Without them (a fresh clone of the
  public repository) the Video box shows the YouTube link only.
- _headers: Content-Security-Policy that allows no network access beyond this site (the hazard Worker cannot be called),
  except on /live/ (below), which may call our hazard Worker's address (config.json live_worker_url) and nothing else.
- live/: the "Try it live" page. live/index.html (site/src/live.tpl.html, live_page.js, live_engine.js, core.js,
  live_text.json), live/hmi.html (the same HMI page with site/src/livefeed.js instead of the replay), live/kahuola_core.wasm
  (site/core: target/common decision code compiled unchanged), live/basemap/ (site/live/basemap, Natural Earth chunks).
Recordings are made with site/tools/record_all.sh on the QNX target."""
import html, json, os, re, shutil, subprocess, sys, tempfile

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
SITE = os.path.join(ROOT, "site"); SRC = os.path.join(SITE, "src"); REC = os.path.join(SITE, "recordings"); OUT = os.path.join(SITE, "public")
CSP = ("default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; "
       "font-src 'self' data:; connect-src 'self'; frame-src 'self'; media-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'")
# media-src 'self': the demo video from this site only (no other host); the live page plays no media
VIDEO_DIR = os.environ.get("KAHUOLA_VIDEO_DIR") or os.path.join(ROOT, "internal", "video")   # the tests point it elsewhere
VIDEO_SRC = os.path.join(VIDEO_DIR, "kahuola-drive-final.mp4")
POSTER_SRC = os.path.join(VIDEO_DIR, "kahuola-drive-poster.jpg")
# Favicon, inline (a data: URL, allowed by img-src data:): without one, browsers request /favicon.ico, which does not exist.
ICON_SVG = ("<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><rect width='32' height='32' rx='7' fill='#0e1116'/>"
            "<path d='M16 4 30 28H2z' fill='#ffcc66'/><path d='M16 12v8m0 4v.5' stroke='#0e1116' stroke-width='3.2' stroke-linecap='round'/></svg>")
ICON = '<link rel="icon" type="image/svg+xml" href="data:image/svg+xml,' + ICON_SVG.replace("%", "%25").replace("#", "%23").replace("<", "%3C").replace(">", "%3E").replace(" ", "%20") + '">'
def write_page(path, page):      # every built page gets the favicon, right after its <title>
    head, sep, body = page.partition("</head>")
    if not sep or head.count("</title>") != 1 or 'rel="icon"' in head: raise SystemExit(f"{path}: expected one <title> in <head>, no icon yet")
    open(path, "w", encoding="utf-8").write(head.replace("</title>", "</title>\n" + ICON) + sep + body)
LIVE_HOST_RE = r"https://[a-z0-9.-]+"       # config.json live_worker_url: an https origin, no path (checked below)
def live_csp(worker):            # + the Worker origin; 'wasm-unsafe-eval' lets the page compile its WebAssembly (and nothing else)
    return (CSP.replace("connect-src 'self'", f"connect-src 'self' {worker}").replace("script-src 'self' 'unsafe-inline'", "script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval'")
               .replace("media-src 'self'", "media-src 'none'"))
# Inside the live page only: the HMI's "Live data · simulated drive" lines say there is no drive (texts from live_text.json).
LIVE_HOOK = ("<script>try{var P=parent.KAHUOLA_LIVE_PAGE&&parent.KAHUOLA_LIVE_PAGE.text;if(P){for(var l in P){var a=I18N_AMB[l];"
             "if(a&&P[l]){a.liveSim=P[l].liveSim;a.liveShort=P[l].liveShort;}}}}catch(e){}</script>")
SYNTHETIC_HOOK = ("<script>try{var P=parent.KAHUOLA_PLAY&&parent.KAHUOLA_PLAY.synthetic;if(P){for(var l in P.line){var a=I18N_AMB[l];"
                  "if(a){a.recording=a.recordingNoDate=a.event=a.eventNoDate=P.line[l];if(P.short&&P.short[l]){a.recShort=a.liveShort=P.short[l];}}var h=I18N_HZ[l];if(h&&P.alert[l]){h.officialLabel=P.alert[l];}}}}"
                  "catch(e){}</script>")


def read(p): return open(p, encoding="utf-8").read()


def hmi_raw():
    with tempfile.TemporaryDirectory() as d:
        out = os.path.join(d, "index.html")
        subprocess.run([sys.executable, "-I", "scripts/build_hmi.py", out], cwd=os.path.join(ROOT, "target"), check=True, stdout=subprocess.DEVNULL)
        page = read(out)
    assert page.count("<head>") == 1 and page.count("</body>") == 1, "unexpected HMI page layout"
    return page


def hmi_page(raw):
    page = raw.replace("<head>", "<head><script>" + read(os.path.join(SRC, "replay.js")) + "</script><script>KahuolaReplay.boot(window)</script>", 1)
    return page.replace("</body>", SYNTHETIC_HOOK + "</body>", 1)


def live_hmi_page(raw):
    page = raw.replace("<head>", "<head><script>" + read(os.path.join(SRC, "livefeed.js")) + "</script><script>KahuolaLiveFeed.boot(window)</script>", 1)
    return page.replace("</body>", LIVE_HOOK + "</body>", 1)


def build_live(out, raw, cfg):
    """The "Try it live" page (live/). Returns the Worker origin it may call."""
    worker = cfg.get("live_worker_url", "")
    assert re.fullmatch(LIVE_HOST_RE, worker) and "workers.dev" not in worker, "config.json live_worker_url: https://<our domain>, no path"
    d = os.path.join(out, "live"); os.makedirs(d)
    shutil.copytree(os.path.join(SITE, "live", "basemap"), os.path.join(d, "basemap"))
    shutil.copy(os.path.join(SITE, "core", "kahuola_core.wasm"), os.path.join(d, "kahuola_core.wasm"))
    write_page(os.path.join(d, "hmi.html"), live_hmi_page(raw))
    text = json.load(open(os.path.join(SRC, "live_text.json"), encoding="utf-8"))
    presets = text.pop("presets"); text.pop("_note", None)
    data = {"text": text, "presets": presets, "workerUrl": worker, "repo": cfg.get("repo_url", ""), "cover": [-170, 18, -52, 72], "capPerMin": 6}
    page = read(os.path.join(SRC, "live.tpl.html"))
    css = (read(os.path.join(SRC, "style.css")) + read(os.path.join(SRC, "live.css"))).replace('url("fonts/', 'url("../fonts/')
    for k, v in (("CSS", css), ("DATA", json.dumps(data, ensure_ascii=False).replace("</", "<\\/")), ("CORE", read(os.path.join(SRC, "core.js"))),
                 ("ENGINE", read(os.path.join(SRC, "live_engine.js"))), ("JS", read(os.path.join(SRC, "live_page.js")))):
        assert page.count(f"/*@@{k}@@*/") == 1, k
        page = page.replace(f"/*@@{k}@@*/", v)
    write_page(os.path.join(d, "index.html"), page)
    return worker


def data_date(rec):
    for b in rec.get("bundles", {}).values():
        fx = b.get("fixture")
        if isinstance(fx, dict) and fx.get("recordedAt"): return fx["recordedAt"][:10]
        if b.get("generated"): return b["generated"][:10]
    return rec["recorded"]


def links(cfg):
    out = []
    for key, label in (("repo_url", "Source code"), ("tutorial_url", "Tutorial"), ("devpost_url", "Devpost")):
        u = cfg.get(key, "")
        out.append(f'<a href="{html.escape(u)}" rel="noopener">{label}</a>' if u else f"<span>{label}: link added at submission</span>")
    return " ".join(out)


def video(cfg, local):
    u = cfg.get("video_url", "")
    if local:      # the file is on this site: the browser's own player; nothing loads before "play"
        yt = f'<p class="yt"><a href="{html.escape(u)}" rel="noopener">Watch on YouTube</a></p>' if u else ""
        return ('<div class="player"><video controls preload="none" playsinline width="1280" height="720" '
                'poster="video/kahuola-drive-poster.jpg" src="video/kahuola-drive.mp4">'
                'Your browser cannot play this video here.</video></div>' + yt)
    if u:
        return f'<div class="video"><a href="{html.escape(u)}" rel="noopener">Watch the demo video</a></div>'
    return '<div class="video">Demo video: link added at submission.<br>Until then, the replays above show the same scenes.</div>'


def main():
    global OUT
    if len(sys.argv) > 1: OUT = os.path.abspath(sys.argv[1])
    sc = json.load(open(os.path.join(SRC, "scenes.json")))
    cfg = json.load(open(os.path.join(SITE, "config.json")))
    gallery = json.load(open(os.path.join(REC, "gallery-scenes.json")))
    for g in gallery: g["rec"] = f"gallery-{g['n']}"
    names = sorted({n for s in sc["scenes"] for n in (s["recordings"] if s["recordings"] != "gallery" else [g["rec"] for g in gallery])})
    if os.path.isdir(OUT): shutil.rmtree(OUT)
    os.makedirs(os.path.join(OUT, "rec")); os.makedirs(os.path.join(OUT, "fonts"))
    recs = {}
    for n in names:
        rec = json.load(open(os.path.join(REC, n + ".json")))
        recs[n] = {"recorded": rec["recorded"], "data_date": data_date(rec)}
        shutil.copy(os.path.join(REC, n + ".json"), os.path.join(OUT, "rec", n + ".json"))
    raw = hmi_raw()
    write_page(os.path.join(OUT, "hmi.html"), hmi_page(raw))
    worker = build_live(OUT, raw, cfg)
    local = os.path.isfile(VIDEO_SRC) and os.path.isfile(POSTER_SRC)
    if local:
        os.makedirs(os.path.join(OUT, "video"))
        shutil.copy(VIDEO_SRC, os.path.join(OUT, "video", "kahuola-drive.mp4"))
        shutil.copy(POSTER_SRC, os.path.join(OUT, "video", "kahuola-drive-poster.jpg"))
    for f in ("Barlow-400.woff2", "Barlow-600.woff2", "OFL.txt"):
        shutil.copy(os.path.join(ROOT, "target", "web", "fonts", f), os.path.join(OUT, "fonts", f))
    arch = read(os.path.join(ROOT, "docs", "architecture.svg"))
    arch = re.sub(r"^<\?xml[^>]*>\s*", "", arch)
    data = {"scenes": sc["scenes"], "labels": sc["labels"], "categories": sc["categories"], "gallery": gallery, "recs": recs}
    page = read(os.path.join(SRC, "index.tpl.html"))
    for k, v in (("CSS", read(os.path.join(SRC, "style.css"))), ("PITCH", html.escape(cfg["pitch"])), ("LINKS", links(cfg)),
                 ("VIDEO", video(cfg, local)), ("ARCH", arch), ("DATA", json.dumps(data, ensure_ascii=False).replace("</", "<\\/")),
                 ("JS", read(os.path.join(SRC, "player.js")))):
        assert page.count(f"/*@@{k}@@*/") == 1, k
        page = page.replace(f"/*@@{k}@@*/", v)
    write_page(os.path.join(OUT, "index.html"), page)
    # Cloudflare _headers: every rule matching a path applies; "! Header" in the /live/* rule detaches the site-wide value first.
    open(os.path.join(OUT, "_headers"), "w").write(
        f"/*\n  Content-Security-Policy: {CSP}\n  Referrer-Policy: no-referrer\n  X-Content-Type-Options: nosniff\n  Permissions-Policy: geolocation=(), camera=(), microphone=()\n"
        f"\n/live/*\n  ! Content-Security-Policy\n  ! Permissions-Policy\n  Content-Security-Policy: {live_csp(worker)}\n  Permissions-Policy: geolocation=(self), camera=(), microphone=()\n")
    size = sum(os.path.getsize(os.path.join(dp, f)) for dp, _, fs in os.walk(OUT) for f in fs)
    print(f"{os.path.relpath(OUT, ROOT)}: {len(names)} recordings, {'video on the site' if local else 'video: YouTube link only (no internal/video/)'}, {size // 1024} KiB")


if __name__ == "__main__":
    main()
