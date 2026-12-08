#!/usr/bin/env python3
"""Public-release checks for the tracked files (docs, licence and wording rules).

Run from anywhere:  python3 -I scripts/check_public.py
Prints one line per check and ends with "N checks, M failures". Exit status 1 on any failure.
Never prints file contents that could be secret: findings are reported as path:line only.
"""
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CHECKS = []
FAILS = []


def check(fn):
    CHECKS.append(fn)
    return fn


def tracked():
    out = subprocess.run(["git", "-C", ROOT, "ls-files"], capture_output=True, text=True, check=True).stdout
    return [p for p in out.splitlines() if p]


def read(path):
    try:
        with open(os.path.join(ROOT, path), encoding="utf-8") as f:
            return f.read()
    except (UnicodeDecodeError, FileNotFoundError, IsADirectoryError):
        return None


def text_files(exts=(".md", ".c", ".h", ".js", ".mjs", ".py", ".sh", ".conf", ".svg", ".toml", ".txt", ".html", ".css")):
    for p in tracked():
        if p.endswith(exts):
            t = read(p)
            if t is not None:
                yield p, t


def hits(pattern, files, flags=re.I):
    rx = re.compile(pattern, flags)
    out = []
    for p, t in files:
        for i, line in enumerate(t.splitlines(), 1):
            if rx.search(line):
                out.append(f"{p}:{i}")
    return out


# --- B1/B2: no QNX measurements, no PLMS use beyond the stub (QNX licence notes) -------------------------------------
@check
def no_qnx_measurements():
    """Measured QNX timing (latency, lateness, restart times) and the PLMS spike are internal-only."""
    bad = [p for p in tracked() if p == "PHASE0_REPORT.md" or p.startswith(("spikes/D/", "spikes/E/"))]
    meas = hits(r"(latency|lateness|jitter|restart(ed)? in|avg|max)\b[^|\n]{0,40}\b\d+(\.\d+)?\s?(ms|µs|us)\b",
                [(p, t) for p, t in text_files() if not p.startswith("target/tests/") and p != "scripts/check_public.py"])
    margin = hits(r"(wide|large) margin", text_files(), flags=re.I)
    return bad + meas + margin


@check
def plms_only_stub():
    """PLMS binaries are never copied or run by a tracked script."""
    return hits(r"\b(plmsctrl|libplms)\b", [(p, t) for p, t in text_files((".sh", ".py", ".mjs")) if p != "scripts/check_public.py"])


PUBLIC_DOCS = ["README.md", "SETUP.md", "docs/TUTORIAL.md", "docs/DEVPOST.md", "docs/VIDEO_SHOT_LIST.md", "docs/ARCHITECTURE.md",
               "docs/KNOWN_LIMITATIONS.md", "docs/HAZARD_COVERAGE.md", "docs/DETECTION_LATENCY.md", "worker/docs/CONTRACT.md",
               "docs/SAFETY_REQUIREMENTS.md", "docs/DEMO_SCRIPT.md", "target/README.md", "worker/README.md", "docs/architecture.svg",
               "docs/JUDGING_MAP.md", "docs/UI_REVIEW.md"]


def public():
    return [(p, read(p)) for p in PUBLIC_DOCS if read(p) is not None]


# --- L1: no QNX pipeline timing figure in public documents --------------------------------------------------------------
@check
def no_pipeline_figure():
    """Public documents give no seconds figure for riskd/alertd processing."""
    return hits(r"(riskd|alertd)[^.\n]{0,30}\(about \d", public() + [("docs/RELEASE_REVIEW.md", read("docs/RELEASE_REVIEW.md"))])


# --- D3: alertd's priority is the highest of OUR processes, not of the system --------------------------------------------
@check
def priority_not_overstated():
    """'highest priority' for alertd always says 'of our processes'."""
    return [h for h in hits(r"highest[^.\n]{0,25}priorit(y|ies)(?![^.\n]{0,15}of our)", public())]


# --- L8: wording rule. Never "real-time", "instant" or "at once" for the system (quoted rule statements are allowed) -------
@check
def wording_rule():
    """No 'real-time', 'instant(ly)' or 'at once' in public documents, except quoted inside the rule itself."""
    rx = re.compile(r"(?<![\"'“])\b(real[- ]time|instant(ly|aneous)?|at once)\b(?![\"'”])", re.I)
    out = []
    for p, t in public() + [(q, read(q)) for q in ("docs/VIDEO_SHOT_LIST.md", "docs/RELEASE_REVIEW.md")]:
        for i, line in enumerate(t.splitlines(), 1):
            if rx.search(line):
                out.append(f"{p}:{i}")
    return sorted(set(out))


# --- D1/D9: public documents cite the current rules version and do not describe closed gaps as open ----------------------
def rules_version():
    m = re.search(r'RISK_RULES_VERSION\s+"kahuola-rules/(\d+)"', read("target/common/risk.h"))
    return int(m.group(1))


@check
def rules_version_current():
    """Statements of the current rules ('Levels follow ... kahuola-rules/N', 'Rules /N ... awaiting') name the current version."""
    v = rules_version()
    out = []
    for p, t in public():
        for i, line in enumerate(t.splitlines(), 1):
            if re.search(r"Levels follow the documented rules table \(`kahuola-rules/(\d+)`", line) and f"rules/{v}`" not in line:
                out.append(f"{p}:{i}")
            if re.search(r"^- Rules /\d+ were decided", line) and f"/{v} " not in line:
                out.append(f"{p}:{i}")
    out += hits(r"riskd knows the planned route, not the direction of travel|EVACUATE is only produced by a fire within 2 km\.", public())
    return out


# --- D4: privacy wording matches what riskd publishes (progress, distances, route line; never coordinates) ---------------
@check
def privacy_wording_exact():
    """No claim that riskd publishes 'only progress' or that 'the position never leaves riskd'."""
    return hits(r"position never leaves riskd|publishes only progress", public())


# --- D5: corridor width in documents = radius_km of the hazardd configs -------------------------------------------------
@check
def corridor_width():
    """Every 'corridor ... N km' figure in public documents equals radius_km in target/config/hazardd*.conf."""
    radii = set()
    for p in tracked():
        if re.match(r"target/config/hazardd.*\.conf$", p):
            m = re.search(r"^radius_km\s*=\s*(\d+)", read(p), re.M)
            if m:
                radii.add(int(m.group(1)))
    out = [f"configs disagree: {sorted(radii)}"] if len(radii) != 1 else []
    rx = re.compile(r"corridor[^|\n.]{0,12}?\(?~?(\d+) km", re.I)
    for p, t in public():
        for i, line in enumerate(t.splitlines(), 1):
            for m in rx.finditer(line):
                if int(m.group(1)) not in radii:
                    out.append(f"{p}:{i}")
    return out


# --- D6: the CONTRACT names every adapter the Worker emits ----------------------------------------------------------------
@check
def contract_sources_complete():
    """worker/docs/CONTRACT.md lists every adapter id of worker/src/adapters/index.js (feature 'source' and 'sources')."""
    ids = re.search(r"ADAPTERS = \[([^\]]+)\]", read("worker/src/adapters/index.js")).group(1).replace(" ", "").split(",")
    c = read("worker/docs/CONTRACT.md")
    feat = re.search(r'"source": "\w+",\s*//\s*([^\n]+)', c).group(1)
    srcs = c[c.index('"sources": {'):c.index('"features"', c.index('"sources": {'))]
    return [f"feature source list misses {i}" for i in ids if not re.search(rf"\b{i}\b", feat)] + \
           [f"sources example misses {i}" for i in ids if f'"{i}"' not in srcs]


# --- L3/L4: licence statements and attribution for data, fonts and basemap ----------------------------------------------
@check
def attribution_complete():
    """README and worker/README carry the OGL statements, ECCC data source line, fonts (OFL), basemap and road geometry."""
    need = ["Open Government Licence – Canada.", "Open Government Licence – British Columbia.",
            "Data Source: Environment and Climate", "Barlow", "Open Font Licence", "Natural", "NTAD"]
    out = []
    for p in ("README.md", "worker/README.md"):
        flat = re.sub(r"\s+", " ", read(p))
        out += [f"{p}: missing '{n}'" for n in need if n not in flat]
    if not os.path.exists(os.path.join(ROOT, "target/web/fonts/OFL.txt")):
        out.append("target/web/fonts/OFL.txt missing")
    return out


# --- D2: HAZARD_COVERAGE audit sections are marked as a superseded snapshot ---------------------------------------------
@check
def coverage_snapshot_marked():
    """HAZARD_COVERAGE sections 1-5 are marked as the 2026-12-02 snapshot; no heading claims rules/1 is current."""
    t = read("docs/HAZARD_COVERAGE.md")
    out = [] if "superseded" in t.split("## 1.")[0] else ["no reading guide before section 1"]
    return out + hits(r"^#+ .*(unchanged\)|today)", [("docs/HAZARD_COVERAGE.md", t)])


# --- D8: the tutorial's error codes are the ones kahuolafs returns -------------------------------------------------------
@check
def tutorial_error_codes():
    """Every errno named in TUTORIAL's kahuolafs troubleshooting is returned by kahuolafs.c; EMSGSIZE is explained."""
    src = read("target/kahuolafs/kahuolafs.c")
    tut = read("docs/TUTORIAL.md")
    line = next((l for l in tut.splitlines() if l.startswith("**Troubleshooting:** a `write`")), "")
    named = re.findall(r"`(E[A-Z]+)`", line + tut.split(line, 1)[-1].split("\n", 1)[0] if line else "")
    out = [f"TUTORIAL names {e}, kahuolafs.c never returns it" for e in named if f"return {e}" not in src]
    return out + ([] if "EMSGSIZE" in named else ["TUTORIAL does not explain EMSGSIZE"])


# --- D10: the DEVPOST delay table matches the delays shown on screen -----------------------------------------------------
@check
def devpost_delays_match_screen():
    """Each Kahu Ola delay on screen ('+ up to X in Kahu Ola', English) appears in the DEVPOST delay table."""
    src = read("target/web/src/i18n_hazards.js")
    en = src[src.index("delays: {"):src.index("covTitle")]
    dev = read("docs/DEVPOST.md")
    table = dev[dev.index("| Source | Typical delay |"):]
    table = table[:table.index("\n\n")]
    out = []
    for m in re.finditer(r"\+ up to ([0-9][^\"]*?) in Kahu Ola", en):
        if f"plus up to {m.group(1)}" not in table:
            out.append(f"DEVPOST delay table lacks 'plus up to {m.group(1)}'")
    return sorted(set(out))


# --- D13 / shot 9: narration word counts are right; claims in the narration match the build -----------------------------
@check
def narration_counts():
    """Each [N] in VIDEO_SHOT_LIST equals the narration's word count; the totals quoted agree; no 'heartbeat rules' claim."""
    t = read("docs/VIDEO_SHOT_LIST.md")
    out, total = [], 0
    for i, line in enumerate(t.splitlines(), 1):
        m = re.search(r"\| \[(\d+)\] \"(.*)\" \|\s*$", line)
        if m:
            n = len(re.findall(r"[\w'’./-]+", m.group(2)))
            total += n
            if n != int(m.group(1)):
                out.append(f"docs/VIDEO_SHOT_LIST.md:{i}: bracket {m.group(1)}, actual {n}")
    for q in re.findall(r"about (\d+) words", t):
        if abs(int(q) - total) > 10:
            out.append(f"quoted 'about {q} words' vs actual total {total}")
    return out + hits(r"heartbeat rules", [("docs/VIDEO_SHOT_LIST.md", t)])


# --- D7: README's expectations for the gallery are backed by the gallery data --------------------------------------------
@check
def gallery_claims():
    """README promises no grey state or MOCK label from the gallery unless the gallery data has them."""
    import json
    states = [json.loads(l) for l in read("target/web/mock/gallery-states.jsonl").splitlines() if l.strip()]
    grey = any(json.dumps(s).find('"data_state": "stale"') >= 0 or json.dumps(s).find('"degraded"') >= 0 for s in states)
    r = read("README.md")
    out = []
    if not grey and re.search(r"gallery cycles[^\n]*\n?[^\n]*grey \"cannot confirm\" state;", r):
        out.append("README: gallery grey state promised, none in gallery-states.jsonl")
    if "(labelled MOCK)" in r:
        out.append("README: gallery 'labelled MOCK' but no visible MOCK label")
    return out


# --- D12: config comments describe the code (one comment per line, retry cap as in hazardd.c) ------------------------------
@check
def config_comments():
    """No config line carries two comments; hazardd retry comment states the 4 x retry_s cap."""
    out = []
    for p in tracked():
        if p.startswith("target/config/") and p.endswith(".conf"):
            for i, line in enumerate(read(p).splitlines(), 1):
                if re.search(r"#.*\S\s{4,}#", line):
                    out.append(f"{p}:{i}: two comments")
                if line.startswith("retry_s") and "4 x retry_s" not in line:
                    out.append(f"{p}:{i}: retry cap not stated")
    return out


# --- D11/D14: no home-folder paths in public commands; status list in the picture is complete -----------------------------
@check
def no_home_paths_and_status_list():
    """Public docs never 'cd ~/kahuola-drive' or source ~/.nvm; architecture.svg lists all six source statuses."""
    out = hits(r"cd ~/kahuola-drive|~/\.nvm", public())
    svg = read("docs/architecture.svg")
    out += [f"architecture.svg lacks status {s}" for s in ("ok", "cached", "partial", "stale", "error", "skipped") if s not in svg]
    return out


# --- I8: alertd message templates are correct in every language ---------------------------------------------------------
@check
def alertd_messages():
    """alertd's WARNING text covers route-ahead warnings in EN/FR/ES; Spanish EVACUATE is spelled 'EVACÚE'."""
    src = read("target/alertd/alertd.c")
    tbl = src[src.index("LVL_MSG[5][3]"):src.index("};", src.index("LVL_MSG[5][3]"))]
    out = [] if "EVACÚE" in tbl else ["Spanish EVACUATE not 'EVACÚE'"]
    for need in ("on your route", "sur votre itinéraire", "en su ruta"):
        if need not in tbl:
            out.append(f"WARNING message lacks '{need}'")
    return out


# --- Q1: hazardd's TLS and protocol options are checked (a refused option means no fetch) --------------------------------
@check
def hazardd_tls_checked():
    """VERIFYPEER, VERIFYHOST, PROTOCOLS_STR and FOLLOWLOCATION are set with their return checked in hazardd.c."""
    src = read("target/hazardd/hazardd.c")
    out = []
    for opt in ("CURLOPT_SSL_VERIFYPEER, 1L", "CURLOPT_SSL_VERIFYHOST, 2L", 'CURLOPT_PROTOCOLS_STR, "https"', "CURLOPT_FOLLOWLOCATION, 0L"):
        if not re.search(r"curl_easy_setopt\(h, " + re.escape(opt) + r"\) != CURLE_OK", src):
            out.append(f"unchecked or missing: {opt}")
    out += hits(r"VERIFYPEER, 0|VERIFYHOST, 0", [("target/hazardd/hazardd.c", src)])
    return out


# --- P1/P2: privacy claims match what leaves the target and what is logged -----------------------------------------------
@check
def privacy_claims_exact():
    """No 'position never leaves/stays on the target', 'cannot recover the route' or km values in hazardd's window log."""
    files = public() + [(p, read(p)) for p in tracked() if p.startswith("target/config/") or p.endswith((".c", ".h"))]
    out = hits(r"vehicle position (never leaves|stays on)|cannot recover the route|vehicle position never leaves the car", files)
    out += hits(r'VLOG\("window refresh:[^;]*km', [("target/hazardd/hazardd.c", read("target/hazardd/hazardd.c"))])
    return out


# --- Security limits that are not fixed are stated in KNOWN_LIMITATIONS -------------------------------------------------
@check
def security_limits_documented():
    """KNOWN_LIMITATIONS states root services, unauthenticated screen link, unsigned bundles, no rate limit, coarse location."""
    t = read("docs/KNOWN_LIMITATIONS.md")
    need = ["Services run as root", "screen link is not authenticated", "Bundles are not signed", "no rate limit", "Coarse location"]
    return [f"missing: {n}" for n in need if n not in t]


# --- QA W2/W3: tutorial steps work in order; the CPU-hog claim matches the observed behaviour ----------------------------
@check
def tutorial_steps_runnable():
    """Step 4 starts the services before reading /dev/kahuola; step 5 does not claim alerts reach the HMI under a hog above 21."""
    t = read("docs/TUTORIAL.md")
    s4 = t[t.index("## Step 4"):t.index("## Step 5")]
    st, rd = s4.find("kahuola-start.sh"), s4.find("cat /dev/kahuola'")
    out = [] if 0 <= st < rd else ["step 4 reads /dev/kahuola before starting services"]
    for m in re.finditer(r"cpuhog \d+ (\d+) \d+'`\. Watch the HMI[^\n]*: alerts keep", t):
        if int(m.group(1)) > 20:
            out.append(f"step 5 claims alerts reach the HMI with a hog at priority {m.group(1)}")
    return out


# --- QA W4: the first boot creates the QEMU overlay before run_target.sh needs it ----------------------------------------
@check
def setup_first_boot_overlay():
    """SETUP §4 creates qemu/target-overlay.qcow2 before the first run_target.sh."""
    t = read("SETUP.md")
    s4 = t[t.index("## 4."):t.index("## 5.")]
    c, r = s4.find("qemu-img create"), s4.find("run_target.sh")
    return [] if 0 <= c < r else ["SETUP §4 runs run_target.sh without creating the overlay"]


# --- QA S-n2/S-n4: fault output never prints a measured time; sanitizer findings fail make test ---------------------------
@check
def test_tooling_rules():
    """supervisor-faults.sh masks ms values in printed log lines; make test's ASan/UBSan build uses -fno-sanitize-recover."""
    out = []
    s = read("target/scripts/supervisor-faults.sh")
    line = next((l for l in s.splitlines() if '"$OUT/$n.sup"' in l and "grep -vE" in l), "")
    if "<n> ms" not in line:
        out.append("supervisor-faults.sh prints supervisor log lines with ms values")
    mk = read("target/Makefile")
    if not re.search(r"-fsanitize=address,undefined -fno-sanitize-recover=all[^\n]*test_main_asan", mk):
        out.append("make test ASan build recovers from UBSan findings")
    return out


# --- QA W7: every test command exists in the README quick start ----------------------------------------------------------
@check
def readme_lists_all_tests():
    """README step 1 runs make test, make fuzz, make test-web, the Worker tests, check_public.py and test_demo_pane.py."""
    r = read("README.md")
    return [f"README lacks '{c}'" for c in ("make test)", "make fuzz", "make test-web", "node --test", "check_public.py", "test_demo_pane.py") if c not in r]


# --- Owner item 1: Apache-2.0 LICENSE (verbatim) and a NOTICE that names every third-party item ---------------------------
@check
def licence_and_notice():
    """LICENSE is the verbatim Apache-2.0 text; NOTICE states no QNX software and lists fonts, basemap, roads, data sources."""
    import hashlib
    out = []
    lic = os.path.join(ROOT, "LICENSE")
    if not os.path.exists(lic) or hashlib.md5(open(lic, "rb").read()).hexdigest() != "e3fc50a88d0a364313df4b21ef20c29e":
        out.append("LICENSE missing or not the verbatim Apache-2.0 text")
    n = read("NOTICE") or ""
    for need in ("NO QNX SOFTWARE IS INCLUDED", "Barlow", "OFL.txt", "Natural Earth", "NTAD", "NASA FIRMS", "National Weather Service",
                 "Hazard Mapping System", "AirNow", "Interagency Fire Center", "Environment and Climate Change Canada", "CWFIS",
                 "BC Wildfire Service", "Open Government Licence - British Columbia."):
        if need not in n:
            out.append(f"NOTICE lacks '{need}'")
    return out


# --- Owner item 3: no personal names in tracked text (names are compared as hashes so this file names nobody) -------------
NAME_HASHES = {"e5b01cccc6e4fec1", "5de871e277d32102", "1a08b6ac36bf48fc", "04db248bd13040d5", "828b95a54a436bf4"}
CAP_ONLY_HASH = "fc66f021c67d064c"   # a first name that is also an English word: flagged only capitalised, not before these words
CAP_ONLY_OK_NEXT = ("runs", "Island", "Term", "-duration", "Beach")


def name_hits(files):
    import hashlib
    out = []
    rx = re.compile(r"[A-Za-zÀ-ỹ]+")
    for p, t in files:
        for i, line in enumerate(t.splitlines(), 1):
            for m in rx.finditer(line):
                w = m.group(0)
                h = hashlib.sha256(w.lower().encode()).hexdigest()[:16]
                if h in NAME_HASHES:
                    out.append(f"{p}:{i}")
                elif h == CAP_ONLY_HASH and w[0].isupper():
                    rest = line[m.end():].lstrip(" ")
                    if not rest.startswith(CAP_ONLY_OK_NEXT) and not line[m.end():].startswith("-duration"):
                        out.append(f"{p}:{i}")
    return sorted(set(out))


@check
def no_personal_names():
    """No team member's name in tracked docs, code, comments or tests (recorded upstream data excluded)."""
    files = [(p, t) for p, t in text_files() if not p.startswith(("worker/fixtures/", "spikes/G/"))]
    return name_hits(files)


# --- Owner item 8: QNX-side timeouts appear only as labelled configuration values, never as measurements ---------------
QNX_TIMING_DOCS = ["docs/KNOWN_LIMITATIONS.md", "docs/SAFETY_REQUIREMENTS.md", "docs/DEMO_SCRIPT.md", "target/README.md",
                   "docs/FAULT_MATRIX.md", "docs/TUTORIAL.md", "docs/ARCHITECTURE.md"]


@check
def timeouts_labelled():
    """Timeout/hold/deadline/heartbeat/budget figures carry 'configured'/'configuration'/'check limit'; no 'about/under/~N s' measurements."""
    out = []
    unit = r"\b\d+(\.\d+)?\s?(ms|s)\b"
    kw = re.compile(r"(timeout|silent|hold\b|deadline|heartbeat|budget|reminder|restarts? in|SIGKILL after|retr(y|ies)|stale_after_s|within)", re.I)
    label = re.compile(r"configur|check limit|test schedule", re.I)
    meas = re.compile(r"(about|under|~|took)\s*~?\d+(\.\d+)?\s?(ms|s)\b", re.I)
    for p in QNX_TIMING_DOCS:
        t = read(p) or ""
        for i, line in enumerate(t.splitlines(), 1):
            if re.search(unit, line) and kw.search(line) and not label.search(line):
                out.append(f"{p}:{i}: unlabelled timing value")
            if meas.search(line):
                out.append(f"{p}:{i}: measurement-like timing")
    return out


# --- Owner item 4: files left out of the public export are not referenced by the files that ship -------------------------
def public_excludes():
    return [l.strip() for l in (read("scripts/public_exclude.txt") or "").splitlines() if l.strip() and not l.startswith("#")]


@check
def no_refs_to_excluded():
    """No shipped file names a document left out of the public export (the review record and this lint excepted)."""
    ex = public_excludes()
    if not ex:
        return ["scripts/public_exclude.txt missing or empty"]
    stems = [os.path.splitext(os.path.basename(e))[0] for e in ex]
    files = [(p, t) for p, t in text_files() if p not in ex and p not in ("docs/RELEASE_REVIEW.md", "scripts/check_public.py",
                                                                          "scripts/public_exclude.txt")]
    return hits(r"\b(" + "|".join(map(re.escape, stems)) + r")\b", files, flags=0)


# --- Owner item 7: QEMU forwards only on localhost; non-root services recorded as planned -------------------------------
@check
def target_exposure():
    """Every QEMU hostfwd binds 127.0.0.1; KNOWN_LIMITATIONS records non-root services as planned after the hackathon."""
    out = []
    q = read("qemu/run_target.sh")
    fw = re.findall(r"hostfwd=tcp:([^:]*):\d+-:\d+", q)
    if not fw or any(a != "127.0.0.1" for a in fw):
        out.append(f"qemu/run_target.sh forwards on {fw}")
    if "Planned after the hackathon" not in read("docs/KNOWN_LIMITATIONS.md"):
        out.append("KNOWN_LIMITATIONS lacks the non-root plan")
    return out


# --- Replay site (site/): built into a temporary folder and checked with everything it serves ------------------------------
_SITE_BUILD = {}


def site_built():
    """{relative path: text or None (binary)} of the built site (site/tools/build_site.py into a temporary folder)."""
    if "files" not in _SITE_BUILD:
        import tempfile
        files = {}
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, "public")
            r = subprocess.run([sys.executable, "-I", os.path.join(ROOT, "site", "tools", "build_site.py"), out], capture_output=True, text=True)
            if r.returncode != 0:
                _SITE_BUILD["files"] = None
                return None
            for dp, _, fs in os.walk(out):
                for f in fs:
                    p = os.path.join(dp, f)
                    raw = open(p, "rb").read()
                    try:
                        files[os.path.relpath(p, out)] = raw.decode("utf-8") if not raw.startswith(b"\x7fELF") and not p.endswith(".woff2") else None
                    except UnicodeDecodeError:
                        files[os.path.relpath(p, out)] = None
        _SITE_BUILD["files"] = files
    return _SITE_BUILD["files"]


def site_tracked():
    return [(p, read(p)) for p in tracked() if p.startswith("site/")]


SITE_FONTS = {"fonts/Barlow-400.woff2", "fonts/Barlow-600.woff2"}


@check
def no_qnx_files():
    """No QNX software anywhere in the repository: no executables, libraries, object files, archives or disk/boot images
    (by name and by their first bytes), no SDP install paths, no header carrying QNX or BlackBerry copyright."""
    out = []
    bad_ext = re.compile(r"\.(so(\.\d+)*|a|o|ifs|img|qcow2|vmdk|vdi|iso|elf|run|bin\.gz)$", re.I)
    magic = {b"\x7fELF": "ELF executable/library", b"!<arch>": "ar archive", b"QFI\xfb": "qcow2 image", b"MZ": "PE executable"}
    for p in tracked():
        if bad_ext.search(p): out.append(f"{p}: file type not allowed")
        if re.search(r"(^|/)(qnx800|qnxsdp|host/linux|target/qnx)(/|$)", p): out.append(f"{p}: QNX SDP path")
        try:
            with open(os.path.join(ROOT, p), "rb") as f: head = f.read(8)
        except (FileNotFoundError, IsADirectoryError): continue
        out += [f"{p}: {what}" for m, what in magic.items() if head.startswith(m)]
        if p.endswith(".h") and re.search(r"QNX Software Systems|BlackBerry|Copyright.{0,40}QNX", read(p) or "", re.I):
            out.append(f"{p}: QNX/BlackBerry header")
    return out


SITE_VIDEO = {"video/kahuola-drive.mp4": "kahuola-drive-final.mp4", "video/kahuola-drive-poster.jpg": "kahuola-drive-poster.jpg"}


@check
def site_no_qnx_files():
    """The site holds no QNX files: no binaries, images or SDP paths (tracked site/ files and the built site)."""
    out = []
    built = site_built()
    if built is None:
        return ["site/tools/build_site.py failed"]
    for p, t in list(built.items()) + [(p, t) for p, t in site_tracked()]:
        if t is None and p not in SITE_FONTS and not p.endswith("kahuola_core.wasm") and p not in SITE_VIDEO:
            out.append(f"{p}: binary file")
        if re.search(r"\.(so|a|o|ifs|qcow2|img|elf)$", p) or (t and re.search(r"qnx800|qnxsdp|/system/lib", t)):
            out.append(p)
    # The demo video and its poster (copied from git-ignored internal/video/ when present): an MP4 and a JPEG, nothing else,
    # with no path, e-mail address, account subdomain or encoder library tag in their bytes.
    for p, src in SITE_VIDEO.items():
        if p not in built:
            continue
        with open(os.path.join(ROOT, "internal", "video", src), "rb") as f:
            raw = f.read()
        if (p.endswith(".mp4") and raw[4:8] != b"ftyp") or (p.endswith(".jpg") and raw[:3] != b"\xff\xd8\xff"):
            out.append(f"{p}: not an MP4 / JPEG")
        if re.search(rb"/mnt/|/home/|[A-Za-z]:\\Users|AppData|[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z]{2,}|\.workers\.dev|Lavf|LAME", raw):
            out.append(f"{p}: personal or tool text in the file's bytes")
    # The one other binary: the decision core for the live page, WebAssembly built from target/common by site/core/build.sh
    # (site/tests/core.test.mjs K1 rebuilds it and compares). It must be a WebAssembly module, never anything else.
    wasm = os.path.join(ROOT, "site/core/kahuola_core.wasm")
    if os.path.exists(wasm):
        with open(wasm, "rb") as f:
            if f.read(8) != b"\0asm\x01\0\0\0":
                out.append("site/core/kahuola_core.wasm: not a WebAssembly module")
        if not os.path.exists(os.path.join(ROOT, "site/core/build.sh")) or not os.path.exists(os.path.join(ROOT, "site/core/kahuola_core.c")):
            out.append("site/core/kahuola_core.wasm: its sources and build script are missing")
    return out


@check
def no_workers_dev_address():
    """No Cloudflare account subdomain (<worker>.<account>.workers.dev) in any tracked file; the Worker is hazards.kahuola.org."""
    rx = re.compile(rb"[a-z0-9-]+\.[a-z0-9-]+\.workers\.dev", re.I)
    out = []
    for p in tracked():
        try:
            with open(os.path.join(ROOT, p), "rb") as f:
                if rx.search(f.read()): out.append(p)
        except OSError:
            pass
    return out


def headers_rules(h):
    """Cloudflare _headers -> {path pattern: [header lines]}."""
    return {b.split("\n")[0].strip(): [x.strip() for x in b.split("\n")[1:] if x.strip()] for b in h.strip().split("\n\n") if b.strip()}


@check
def site_offline_no_worker():
    """The replay calls no hazard Worker and no other host (CSP connect-src 'self'); only /live/ may call our Worker, nothing else."""
    built = site_built() or {}
    out = []
    cfg = json.loads(read("site/config.json") or "{}")
    worker = cfg.get("live_worker_url", "")
    if not re.fullmatch(r"https://[a-z0-9.-]+", worker or "") or "workers.dev" in worker:
        out.append("site/config.json live_worker_url: must be https://<our own domain> (never a workers.dev address)")
    links = {u for k, u in cfg.items() if k.endswith("_url") and k != "live_worker_url" and u} | {"http://www.w3.org/2000/svg", "http://www.w3.org/1999/xlink"}
    for p, t in built.items():
        if not t:
            continue
        live = p.startswith("live/") or p == "_headers"       # _headers: its rules are checked below
        if re.search(r"workers\.dev", t):
            out.append(f"{p}: workers.dev address")
        if not live and (re.search(r"hazards\.kahuola\.org", t) or (worker and worker in t)):
            out.append(f"{p}: hazard Worker address outside the live page")
        if not p.endswith((".html", ".js")):
            continue          # recorded hazard data (source links inside alerts) and the font licence are text, not requests
        code = "\n".join(re.findall(r"<script>(.*?)</script>", t, re.S))
        if "/v1/hazards" in code and p != "live/index.html":
            out.append(f"{p}: hazard Worker path in a script")
        for u in re.findall(r"https?://[^\s\"'<>)]+", re.sub(r"<script type=\"application/json\"[^>]*>.*?</script>", "", t, flags=re.S)):
            if u not in links and not (p == "live/index.html" and u == worker):
                out.append(f"{p}: external URL {u[:60]}")
    rules = headers_rules(built.get("_headers", ""))
    site = [l for l in rules.get("/*", []) if l.startswith("Content-Security-Policy:")]
    if len(site) != 1 or "default-src 'none'" not in site[0] or "connect-src 'self';" not in site[0] or "https:" in site[0]:
        out.append("_headers /*: CSP must have default-src 'none' and connect-src 'self' only")
    if "Permissions-Policy: geolocation=(), camera=(), microphone=()" not in rules.get("/*", []):
        out.append("_headers /*: geolocation must be off for the replay")
    lv = rules.get("/live/*", [])
    lcsp = [l for l in lv if l.startswith("Content-Security-Policy:")]
    if "! Content-Security-Policy" not in lv or len(lcsp) != 1:
        out.append("_headers /live/*: must detach the site CSP and set its own")
    elif f"connect-src 'self' {worker};" not in lcsp[0] or len(re.findall(r"https?://", lcsp[0])) != 1 or "default-src 'none'" not in lcsp[0]:
        out.append(f"_headers /live/*: connect-src must be 'self' and {worker} only")
    if set(rules) - {"/*", "/live/*"}:
        out.append(f"_headers: unexpected rules {sorted(set(rules) - {'/*', '/live/*'})}")
    return sorted(set(out))


@check
def site_live_page():
    """The live page shows the notice (prototype, not while driving, runs in the browser not QNX, QNX in replay and code), EN/FR/ES."""
    out = []
    built = site_built() or {}
    idx, hmi = built.get("live/index.html") or "", built.get("live/hmi.html") or ""
    if not idx or not hmi:
        return ["live/index.html or live/hmi.html not built"]
    tx = json.loads(read("site/src/live_text.json") or "{}")
    need = {"en": [r"[Pp]rototype", r"not for driving decisions", r"[Dd]o not use while driving", r"in your browser", r"not the QNX system", r"replay", r"source code"],
            "fr": [r"[Pp]rototype", r"décisions de conduite", r"en conduisant", r"navigateur", r"pas le système QNX", r"relecture", r"code source"],
            "es": [r"[Pp]rototipo", r"decisiones de conducción", r"mientras conduce", r"navegador", r"no el sistema QNX", r"repetición", r"código fuente"]}
    for l, words in need.items():
        notice = " ".join((tx.get(l) or {}).get(k, "") for k in ("n1", "n2", "n3"))
        out += [f"live_text.json {l}: notice lacks '{w}'" for w in words if not re.search(w, notice)]
        out += [f"live/index.html: {l} {k} not in the page" for k in ("n1", "n2", "n3") if json.dumps((tx.get(l) or {}).get(k, ""), ensure_ascii=False)[1:-1] not in idx]
    tpl = read("site/src/live.tpl.html") or ""
    if not re.search(r'<div id="notice" class="notice" role="note">\s*<p class="n1" data-t="n1"></p>\s*<p data-t="n2"></p>\s*<p><span data-t="n3"></span>', tpl):
        out.append("site/src/live.tpl.html: the notice is not at the top of the page")
    if "KahuolaLiveFeed.boot(window)" not in hmi or "KahuolaReplay" in hmi:
        out.append("live/hmi.html: must be fed by livefeed.js, not the replay")
    if built.get("live/kahuola_core.wasm", "x") is not None:
        out.append("live/kahuola_core.wasm missing")
    return out


@check
def site_wording_and_names():
    """Built site and site/ sources: no 'real-time' / 'instant' / 'at once', and no team member's name (recordings included)."""
    rx = re.compile(r"(?<![\"'“])\b(real[- ]time|instant(ly|aneous)?|at once)\b(?![\"'”])", re.I)
    files = [(f"site/public/{p}", t) for p, t in (site_built() or {}).items() if t] + [(p, t) for p, t in site_tracked() if t]
    out = [f"{p}:{i}" for p, t in files for i, line in enumerate(t.splitlines(), 1) if rx.search(line)]
    return sorted(set(out)) + name_hits(files)


@check
def site_privacy_claims():
    """Site privacy text says only what holds: no 'no tracking' claim (Cloudflare adds Network Error Logging headers to every
    response, so browsers report failed requests to Cloudflare); both pages name Cloudflare and Network Error Logging."""
    rx = re.compile(r"\b(no tracking|untracked|pas de suivi|sans suivi|sin seguimiento)\b", re.I)
    files = [(f"site/public/{p}", t) for p, t in (site_built() or {}).items() if t] + [(p, t) for p, t in site_tracked() if t]
    out = [f"{p}:{i}: absolute 'no tracking' claim" for p, t in files for i, line in enumerate(t.splitlines(), 1) if rx.search(line)]
    tx = json.loads(read("site/src/live_text.json") or "{}")
    for l in ("en", "fr", "es"):
        v = (tx.get(l) or {}).get("privacy", "")
        if "Cloudflare" not in v or "Network Error Logging" not in v:
            out.append(f"live_text.json {l}.privacy: must name Cloudflare and Network Error Logging")
    fine = re.findall(r'<p class="fine">(.*?)</p>', read("site/src/index.tpl.html") or "", re.S)
    if not any("Cloudflare" in f and "Network Error Logging" in f for f in fine):
        out.append("site/src/index.tpl.html: the privacy line must name Cloudflare and Network Error Logging")
    return out


@check
def site_labels():
    """Every scene carries the label: run on QNX 8.0 in QEMU, hazard data real/synthetic with its date, drive simulated, prototype."""
    out = []
    sc = json.loads(read("site/src/scenes.json") or "{}")
    L = sc.get("labels", {})
    need = {"rec": ("QNX 8.0", "QEMU"), "drive": (), "proto": (), "event": ("{E}",), "recorded": ("{D}",), "synthetic": ("{D}",)}
    for k, words in need.items():
        for l in ("en", "fr", "es"):
            s = (L.get(k) or {}).get(l, "")
            if not s or any(w not in s for w in words):
                out.append(f"labels.{k}.{l}")
    if not re.search(r"simul", " ".join((L.get("drive") or {}).values()), re.I):
        out.append("labels.drive: not 'simulated'")
    if not all(re.search(r"prototyp|prototip", v, re.I) for v in (L.get("proto") or {}).values()):
        out.append("labels.proto: not 'prototype'")
    for s in sc.get("scenes", []):
        if s.get("data") not in ("event", "recorded", "synthetic"):
            out.append(f"scene {s.get('id')}: data must be event, recorded or synthetic")
        if s.get("data") == "event" and not all((s.get("event") or {}).get(l) for l in ("en", "fr", "es")):
            out.append(f"scene {s.get('id')}: event name missing")
    if not all((L.get("syntheticAlert") or {}).get(l) for l in ("en", "fr", "es")):
        out.append("labels.syntheticAlert missing")
    if not all((L.get("syntheticShort") or {}).get(l) for l in ("en", "fr", "es")):
        out.append("labels.syntheticShort missing")
    pj = read("site/src/player.js") or ""
    for k in ("L.rec[", "L.drive[", "L.proto[", "L.event[", "L.recorded[", "L.synthetic[", "L.syntheticNote["):
        if k not in pj:
            out.append(f"site/src/player.js does not render {k}")
    return out


@check
def site_no_timing():
    """Site text has no timing figures; recordings have whole-second times, whole-second ages, no monotonic or deadline fields."""
    out = []
    unit = re.compile(r"\b\d+(\.\d+)?\s?(ms|s|sec|secs|seconds?|minutes?|min|µs|us)\b", re.I)
    sc = json.loads(read("site/src/scenes.json") or "{}")

    def strings(o):
        if isinstance(o, dict): return [x for v in o.values() for x in strings(v)]
        if isinstance(o, list): return [x for v in o for x in strings(v)]
        return [o] if isinstance(o, str) else []
    for s in strings(sc) + strings(json.loads(read("site/config.json") or "{}")):
        if unit.search(s):
            out.append(f"site/src/scenes.json or config.json: '{s[:50]}'")
    lt = json.loads(read("site/src/live_text.json") or "{}")
    for l in ("en", "fr", "es"):
        for k, v in (lt.get(l) or {}).items():
            if k != "lt1" and any(unit.search(s) for s in strings(v)):          # lt1: "less than 1 min", the HMI's own data-age words
                out.append(f"site/src/live_text.json {l}.{k}")
    for tf in ("site/src/index.tpl.html", "site/src/live.tpl.html"):
        tpl = re.sub(r"<style>.*?</style>|<script.*?</script>", "", read(tf) or "", flags=re.S)
        out += [f"{tf}:{i}" for i, line in enumerate(tpl.splitlines(), 1) if unit.search(re.sub(r"<[^>]+>", " ", line))]
    ui = re.search(r"const UI = \{(.*?)\n  \};", read("site/src/player.js") or "", re.S)
    if ui and unit.search(ui.group(1)):
        out.append("site/src/player.js: UI text has a timing figure")
    for p in tracked():
        if p.startswith("site/recordings/") and p.endswith(".json") and not p.endswith("gallery-scenes.json"):
            t = read(p) or ""
            if re.search(r'"(mono_ns|mono_ms|deadline_ms|deadline)"', t):
                out.append(f"{p}: monotonic or deadline field")
            rec = json.loads(t)
            for e in rec.get("events", []):
                ages = (e.get("m") or {}).get("ages_ms") or {}
                if not isinstance(e.get("t"), int) or any(isinstance(v, (int, float)) and v > 0 and v % 1000 for v in ages.values()):
                    out.append(f"{p}: time or age finer than a second"); break
    return out


def main():
    for fn in CHECKS:
        bad = fn()
        status = "ok  " if not bad else "FAIL"
        print(f"{status} {fn.__name__}: {fn.__doc__.strip().splitlines()[0]}")
        for b in bad[:20]:
            print(f"       {b}")
        if bad:
            FAILS.append(fn.__name__)
    print(f"{len(CHECKS)} checks, {len(FAILS)} failures")
    return 1 if FAILS else 0


if __name__ == "__main__":
    sys.exit(main())
