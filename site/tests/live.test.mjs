// "Try it live" page (site/live/): the live engine, the HMI feeder, alertd's policy in WebAssembly, the built page.
//   node --test site/tests/live.test.mjs      (gcc required for L3)
// Expected:
//  L1 grey, never "no hazard", when the data cannot be trusted: network failure, HTTP 429 (rate limit), HTTP error, a bundle
//     hazardd's checks reject, no bundle yet, data older than 900 s. Checked on the screen itself: the engine's state message
//     goes through the real HMI code (target/web buildView + presentation) and the overlay must be grey.
//  L2 fresh data: the level on the screen is the decision core's level (core.evaluate on the same inputs), every level seen.
//  L3 alertd in WebAssembly: same alert sections as a native build of the same glue for a sequence of threats (escalation,
//     hold, de-escalation, data loss, restore); the glue's message texts and alert layout are alertd.c's (drift check).
//  L4 load and privacy: one request per new area, none while the bundle covers the new point, then one per 5 minutes and
//     only while visible; at most 6 a minute; nothing before a 429's Retry-After; the request holds only tile ids and the
//     mode (no position), corridor tiles + 4 padding tiles, no cookies, no referrer.
//  L5 the feeder: the HMI's WebSocket receives the engine's messages, /hazards.json is the engine's bundle,
//     window.KAHUOLA_LIVE gives the chosen point (read only by the HMI's no-route mode).
//  L6 the built site: /live/ may call only our Worker (config.json live_worker_url, never workers.dev) and may use
//     geolocation; the replay keeps connect-src 'self' and no geolocation; live/hmi.html is fed by livefeed.js, not the
//     replay; the replay pages contain no Worker address; every page has an inline (data:) favicon; the two pages link to each other in their headers.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadCore } = require("../src/core.js");
const { createEngine } = require("../src/live_engine.js");
const { KahuolaLiveFeed } = (require("../src/livefeed.js"), globalThis);

const SITE = new URL("..", import.meta.url).pathname, TARGET = new URL("../../target/", import.meta.url).pathname;
const WASM = readFileSync(SITE + "core/kahuola_core.wasm");
const WEB = TARGET + "web/src/";
const { I18N } = require(WEB + "i18n.js"), { I18N_AMB } = require(WEB + "i18n_ambient.js"), { I18N_HZ } = require(WEB + "i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const { buildView } = require(WEB + "model.js");
const AMB = require(WEB + "ambient.js");

/* a live bundle: the Montana fixture with mode "live", tiles = what was asked for (the Worker answers for those tiles) */
const MT = JSON.parse(readFileSync(TARGET + "tests/data/bundle_mt_fixture.json", "utf8"));
function liveBundle(tiles, generatedMs) {
  const b = JSON.parse(JSON.stringify(MT)); b.mode = "live"; delete b.fixture;
  Object.assign(b.sources, { wfigs: { status: "ok" }, nifc: { status: "ok" }, bcws: { status: "ok" } });   /* as in every live bundle */
  if (tiles) b.tiles = tiles; if (generatedMs) b.generated = new Date(generatedMs).toISOString();
  return JSON.stringify(b);
}
const T0 = Date.parse(MT.generated) + 30000;
const PLACES = { NONE: [47.2, -113.2], ADVISORY: [48.0, -115.0], WATCH: [48.15, -114.675], WARNING: [48.325, -114.575], EVACUATE: [48.4, -114.525] };

function harness(opts = {}) {
  const h = { t: opts.t0 || T0, requests: [], responder: opts.responder || ((url) => ({ status: 200, body: liveBundle(tilesOf(url), h.t - 5000) })), visible: true, msgs: [] };
  h.fetch = async (url, init) => {
    h.requests.push({ url, init });
    const r = h.responder(url, init);
    if (r === "throw") throw new TypeError("Failed to fetch");
    return { ok: r.status >= 200 && r.status < 300, status: r.status, headers: { get: (k) => (r.headers || {})[k] ?? null }, text: async () => r.body || "" };
  };
  return h;
}
function tilesOf(url) { return new URL(url).searchParams.get("tile").split(","); }
async function engineWith(h, core) {
  const e = createEngine({ core, workerUrl: "https://hazards.example.org", fetch: h.fetch, now: () => h.t, mono: () => h.t - T0 + 1000,
                          visible: () => h.visible, random32: () => 0x1234567 });
  e.attach((m) => h.msgs.push(m));
  return e;
}
const settle = () => new Promise((r) => setTimeout(r, 0));
async function step(h, e, s = 1) { for (let i = 0; i < s; i++) { h.t += 1000; e.tick(); if (e.status().nextMs <= 0) await e.refresh(); await settle(); } }
const lastState = (h) => h.msgs.filter((m) => m.type === "state").pop().data;
/* what the car screen shows for the engine's latest state: the real HMI code */
function screen(h, e, lang = "en") {
  const d = lastState(h), snap = { threat: d.threat, alert: d.alert, hazards: d.hazards };
  const v = buildView(snap, e.bundle(), { byRouteId: {}, route_area: {} }, lang, "ok", I18N, d.ages_ms ? { ...d.ages_ms, state_available: true } : null,
                      { heading: "unknown", livePos: e.position() });
  return { v, p: AMB.presentation(v, snap, "ok", { minimizedRank: -1 }, {}), d };
}

test("L1: failed, rate-limited, refused, missing or old data -> grey on the car screen, never 'no hazard'", async () => {
  const core = await loadCore(WASM);
  const failures = {
    network: () => "throw",
    rateLimited: () => ({ status: 429, body: '{"error":"rate limited"}', headers: { "Retry-After": "60" } }),
    http500: () => ({ status: 500, body: "{}" }),
    refused: () => ({ status: 200, body: JSON.stringify({ ...MT }) }),            /* fixture mode: hazardd would not take it */
    garbage: () => ({ status: 200, body: "<html>not json" }),
  };
  for (const [name, responder] of Object.entries(failures)) for (const place of ["NONE", "WARNING"]) {
    const h = harness({ responder }), e = await engineWith(h, core);
    e.setLocation(...PLACES[place]); await settle(); await step(h, e, 2);
    const { p, d, v } = screen(h, e);
    assert.equal(d.threat.level, "UNKNOWN", `${name} ${place}: riskd's rules give UNKNOWN`);
    assert.equal(d.alert.data, "unavailable", `${name} ${place}: alertd shows data unavailable`);
    assert.equal(p.mode, "grey", `${name} ${place}: grey screen`);
    const db = AMB.detailBanner(v, { threat: d.threat, alert: d.alert, hazards: d.hazards }, {});
    assert.equal(db.cls, "UNKNOWN", `${name} ${place}: detail view grey too`);
    assert.notEqual(db.title, I18N.en.level.NONE); assert.notEqual(db.title, I18N.en.noneTitle);
    assert.ok(h.requests.length >= 1, name);
  }
  /* no bundle yet (request still pending): grey */
  { const h = harness({ responder: () => "throw" }); const e = await engineWith(h, core);
    h.fetch = () => new Promise(() => {}); e.setLocation(...PLACES.NONE); await step(h, e, 1);
    assert.equal(screen(h, e).p.mode, "grey", "pending: grey"); }
  /* fresh first, then older than 900 s (the refresh keeps failing): grey from 901 s on */
  { let ok = true; const h = harness({ responder: (u) => (ok ? { status: 200, body: liveBundle(tilesOf(u), h.t - 5000) } : "throw") });
    const e = await engineWith(h, core);
    e.setLocation(...PLACES.NONE); await settle(); await step(h, e, 2);
    assert.equal(screen(h, e).p.mode, "pill", "fresh data, no hazard: the quiet screen (monitoring pill)");
    assert.equal(screen(h, e).d.alert.level, "NONE");
    ok = false; h.visible = false;                                   /* hidden tab: no refresh, the data only ages */
    h.t = e.status().lastSuccess + 889 * 1000; await step(h, e, 1);     /* the bundle was generated 5 s before it was fetched */
    assert.equal(e.status().ageS, 890);
    assert.equal(e.dataState(), "fresh", "890 s: still fresh");
    { const s9 = screen(h, e); assert.notEqual(s9.p.mode, "grey", JSON.stringify([s9.p.reason, s9.d.threat.level, s9.d.threat.reason, s9.d.alert.data, s9.d.hazards.state])); }
    h.t += 5000; await step(h, e, 1);
    assert.equal(screen(h, e).p.mode, "grey", "900 s after the bundle was generated: the core itself calls the data stale (risk.c)");
    h.t += 5000; await step(h, e, 1);
    assert.equal(e.dataState(), "missing", "901 s: the page tells the core the data is missing");
    assert.equal(screen(h, e).p.mode, "grey", "older than 900 s: grey");
    assert.equal(screen(h, e).d.hazards.state, "stale"); }
  /* a failed refresh of fresh data: grey straight away, and the page says why (status) */
  { let ok = true; const h = harness({ responder: (u) => (ok ? { status: 200, body: liveBundle(tilesOf(u)) } : { status: 429, headers: { "Retry-After": "120" } }) });
    const e = await engineWith(h, core);
    e.setLocation(...PLACES.WARNING); await settle(); await step(h, e, 2);
    assert.equal(screen(h, e).d.alert.level, "WARNING");
    ok = false; h.t += 5 * 60 * 1000; await step(h, e, 1);
    assert.equal(e.status().fetch.state, "limited");
    const s = screen(h, e);
    assert.equal(s.p.mode, "grey", "rate limited after a WARNING: grey");
    assert.equal(s.d.alert.last_known, true, "the last known level stays, marked as such (alertd)"); }
});

test("L2: fresh data -> the screen shows the decision core's own level, every level", async () => {
  const core = await loadCore(WASM), ref = await loadCore(WASM);
  for (const [level, [lat, lon]] of Object.entries(PLACES)) {
    const h = harness(), e = await engineWith(h, core);
    e.setLocation(lat, lon); await settle(); await step(h, e, 2);
    const { d, p } = screen(h, e);
    const tiles = tilesOf(h.requests[0].url);
    ref.load(liveBundle(tiles, h.t - 5000));
    const direct = JSON.parse(ref.evaluate(lat, lon, h.t / 1000, "fresh", d.threat.data_age_s));
    assert.equal(d.threat.level, direct.level, level);
    assert.equal(d.threat.level, level, `${level}: the place gives ${d.threat.level}`);
    assert.equal(d.alert.level, level, `${level}: alertd raised it (escalation is immediate)`);
    assert.equal(d.threat.route_planned, "", "no planned route");
    assert.equal(d.threat.route.status, "NOT_EVALUATED");
    assert.equal(p.level, level === "NONE" ? "MONITOR" : level);
    if (level !== "NONE") assert.notEqual(p.mode, "grey", level);
  }
});

function nativeGlue(tmp) {
  const exe = tmp + "/live-host";
  const CORE = ["kjson", "hz", "risk", "kgeo", "corridor", "alertpolicy", "summary"].map((f) => TARGET + "common/" + f + ".c");
  execFileSync("gcc", ["-std=c11", "-D_DEFAULT_SOURCE", "-O2", "-o", exe, SITE + "core/tests/live_main.c", SITE + "core/kahuola_core.c", ...CORE, "-lm"]);
  return exe;
}

test("L3: alertd's policy in WebAssembly equals the native build; texts and layout are alertd.c's", async () => {
  const tmp = mkdtempSync(tmpdir() + "/kahuola-live-"), exe = nativeGlue(tmp);
  const core = await loadCore(WASM);
  const B = liveBundle([...new Set(Object.values(PLACES).flatMap(([la, lo]) => core.tiles(la, lo, 1, 90, 0).split(",")))]);
  core.load(B);
  /* a drive through the levels and back, a data loss and a restore, each second; alertd's hold is 60 s */
  const plan = [];
  const path = [["NONE", 5], ["ADVISORY", 5], ["WATCH", 5], ["WARNING", 10], ["EVACUATE", 5], ["WATCH", 65], ["NONE", 65], ["WARNING", 5]];
  let ms = 1000;
  const gen = Date.parse(MT.generated) / 1000;
  for (const [lv, n] of path) for (let i = 0; i < n; i++) plan.push({ ms: ms += 1000, place: PLACES[lv], data: "fresh" });
  for (let i = 0; i < 20; i++) plan.push({ ms: ms += 1000, place: PLACES.WARNING, data: i < 10 ? "missing" : "fresh" });
  for (let i = 0; i < 3; i++) plan.push({ ms: ms += 20000, place: PLACES.WARNING, data: "fresh", silent: true });   /* riskd silent > 15 s */
  const lines = [], snaps = [];
  let seq = 0, lastThreatMs = 0;
  for (const s of plan) {
    if (!s.silent) lastThreatMs = s.ms;
    const th = core.evaluate(s.place[0], s.place[1], gen + 60 + s.ms / 1000, s.data, 60);
    const snap = `{"seq":${++seq},"mono_ns":{"threat":${lastThreatMs * 1e6}},"threat":${th}}`;
    snaps.push([s.ms, snap]);
    lines.push(`a ${s.ms} ${snap}`);
  }
  writeFileSync(tmp + "/b.json", B);
  const out = execFileSync(exe, [tmp + "/b.json"], { input: lines.join("\n") + "\n", encoding: "utf8", maxBuffer: 1 << 26 }).split("\n").filter(Boolean);
  core.alertReset();
  const kinds = new Set(), levels = new Set();
  snaps.forEach(([m, snap], i) => {
    const a = core.alert(snap, m);
    assert.equal(`${Buffer.byteLength(a.json)} ${a.kind} ${a.json}`, out[i], `step ${i}`);
    kinds.add(a.kind); levels.add(JSON.parse(a.json).level);
  });
  for (const k of ["ESCALATION", "DEESCALATION", "ALL_CLEAR", "DATA_UNAVAILABLE", "DATA_RESTORED", "NOTHING"]) assert.ok(kinds.has(k), `the sequence covers ${k}: ${[...kinds]}`);
  /* each reset is alertd starting on a fresh /dev/kahuola: a new epoch, numbering from 1 (the HMI keys its tones on both) */
  assert.equal(JSON.parse(core.alert(snaps[0][1], snaps[0][0]).json).epoch, 1, "first numbering: epoch 1, as the native build's");
  core.alertReset();
  { const a = JSON.parse(core.alert(snaps[0][1], snaps[0][0]).json); assert.deepEqual([a.epoch, a.id], [2, 1], "a reset starts a new epoch from #1"); }
  for (const l of ["NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE"]) assert.ok(levels.has(l), l);
  assert.deepEqual(core.calls, {}, "no WASI call");

  /* drift: the glue's texts and alert layout are alertd.c's */
  const alertd = readFileSync(TARGET + "alertd/alertd.c", "utf8"), glue = readFileSync(SITE + "core/kahuola_core.c", "utf8");
  const block = (src, name) => { const m = src.match(new RegExp(`static const char \\*${name}\\[[^=]*=\\s*(\\{[\\s\\S]*?\\});`)); assert.ok(m, name); return m[1].replace(/\/\*[\s\S]*?\*\//g, "").replace(/\s+/g, " "); };
  for (const n of ["LVL_MSG", "MSG_UNAVAIL", "MSG_STALE", "MSG_CLEAR"]) assert.equal(block(glue, n), block(alertd, n), `${n} differs from alertd.c`);
  const fmtOf = (src) => { const m = src.match(/int n = snprintf\(buf, (?:sizeof buf|cap),\s*([\s\S]*?),\s*s->alerts_raised/); assert.ok(m); return m[1].replace(/"\s*\n\s*"/g, ""); };
  const want = fmtOf(alertd).replace(/^"alert /, '"').replace(/\\n"$/, '"').replace(/\\"deadline_ms\\":%d,\\"deadline\\":\{[^}]*\},/, "");
  assert.equal(fmtOf(glue), want, "alert layout = alertd.c's without the deadline counters");
  const rec = (src) => src.match(/"%s\{\\"id\\":%u,\\"kind\\"[^"]*(?:\\"[^"]*)*"/)[0];
  assert.equal(rec(glue), rec(alertd), "recent entries");
  const parse = (src) => src.slice(src.indexOf("int th = kj_get(buf, t, 0, \"threat\");"), src.indexOf("A.threat_seq = ")).replace(/\s+/g, " ");
  /* one deliberate difference: alertd reads the QNX monotonic clock, the glue is given the page's */
  assert.equal(parse(glue).replace(".now_ms = (uint64_t)now_ms", ".now_ms = mono_ns() / 1000000ULL"), parse(alertd), "the threat fields are read as alertd reads them");
  for (const [k, v] of [["deescalate_hold_s", 60], ["reminder_s", 300], ["threat_timeout_s", 15]])
    assert.match(readFileSync(TARGET + "config/alertd.conf", "utf8"), new RegExp(`^${k}\\s*=?\\s*${v}\\b`, "m"), `alertd.conf ${k} = ${v} (the glue uses it)`);
  assert.match(glue, /static al_config AC = \{ 60000, 300000, 15000 \};/);
});

test("L4: one request per new area, then every 5 minutes while visible; at most 6 a minute; Retry-After kept; tiles only", async () => {
  const core = await loadCore(WASM);
  const h = harness(), e = await engineWith(h, core);
  e.setLocation(48.2, -114.3); await settle(); await step(h, e, 3);
  assert.equal(h.requests.length, 1, "one request for the first place");
  const r0 = h.requests[0];
  const u = new URL(r0.url);
  assert.deepEqual([...u.searchParams.keys()].sort(), ["mode", "tile"], "only tiles and the mode");
  assert.equal(u.searchParams.get("mode"), "live");
  assert.doesNotMatch(r0.url, /48\.2|114\.3|lat|lon/, "no position in the request");
  const tiles = tilesOf(r0.url), corridor = new Set(core.tiles(48.2, -114.3, 1, 90, 0).split(","));
  assert.equal(tiles.length, corridor.size + 4, "corridor tiles + 4 padding tiles");
  assert.ok(tiles.every((t) => /^-?\d+_-?\d+$/.test(t)));
  assert.equal(r0.init.credentials, "omit"); assert.equal(r0.init.referrerPolicy, "no-referrer");
  /* a nearby point inside the same tiles: no request */
  assert.ok(core.tiles(48.21, -114.31, 1, 90, 0).split(",").every((t) => tiles.includes(t)), "precondition: same corridor");
  e.setLocation(48.21, -114.31); await step(h, e, 3);
  assert.equal(h.requests.length, 1, "covered: the bundle is reused");
  /* refresh after 5 minutes */
  h.t += 5 * 60 * 1000 - 15000; await step(h, e, 3);          /* 6 s have passed since the request */
  assert.equal(h.requests.length, 1, "not before 5 minutes");
  await step(h, e, 8);
  assert.equal(h.requests.length, 2, "one refresh at 5 minutes");
  /* hidden: nothing */
  h.visible = false; h.t += 20 * 60 * 1000; await step(h, e, 5);
  assert.equal(h.requests.length, 2, "no requests while hidden");
  h.visible = true; await step(h, e, 1);
  assert.equal(h.requests.length, 3, "back on screen: one refresh");
  /* clicking around: never more than 6 a minute */
  const before = h.requests.length, t0 = h.t;
  for (let i = 0; i < 30; i++) { e.setLocation(30 + i, -100 + (i % 7) * 3); await step(h, e, 1); }
  const inFirstMinute = h.requests.slice(before).length;
  assert.ok(inFirstMinute <= 6, `${inFirstMinute} requests in ${(h.t - t0) / 1000} s`);
  /* 429: nothing before Retry-After */
  const h2 = harness({ responder: () => ({ status: 429, headers: { "Retry-After": "90" } }) }), e2 = await engineWith(h2, core);
  e2.setLocation(48.2, -114.3); await settle(); await step(h2, e2, 89);
  assert.equal(h2.requests.length, 1, "no request during Retry-After");
  await step(h2, e2, 2);
  assert.equal(h2.requests.length, 2, "one try after it");
  /* a failure is retried after a minute, not in a loop */
  const h3 = harness({ responder: () => "throw" }), e3 = await engineWith(h3, core);
  e3.setLocation(48.2, -114.3); await settle(); await step(h3, e3, 59);
  assert.equal(h3.requests.length, 1);
  await step(h3, e3, 2);
  assert.equal(h3.requests.length, 2);
});

test("L5: the feeder gives the HMI the engine's messages, bundle and chosen point", async () => {
  const core = await loadCore(WASM), h = harness(), e = await engineWith(h, core);
  e.setLocation(...PLACES.WATCH); await settle(); await step(h, e, 2);
  const win = {}, timers = [];
  const page = { engine: e, hook: () => ({ pos: e.position(), area: null, areaKey: "", labels: [] }) };
  KahuolaLiveFeed.install(win, page, { setTimeout: (f) => timers.push(f) });
  const got = [];
  const ws = new win.WebSocket("ws://x/ws"); ws.onmessage = (m) => got.push(JSON.parse(m.data)); ws.onopen = () => got.push("open");
  timers.shift()();
  assert.equal(got[0], "open");
  assert.equal(got[1].type, "state", "the current state on connect, without waiting");
  await step(h, e, 2);
  assert.ok(got.length >= 3);
  const r = await win.fetch("/hazards.json", { cache: "no-store" });
  assert.equal(r.ok, true); assert.deepEqual(await r.json(), e.bundle());
  assert.equal((await win.fetch("/other")).ok, false);
  assert.deepEqual(win.KAHUOLA_LIVE.pos, [PLACES.WATCH[1], PLACES.WATCH[0]]);
  ws.close(); const n = got.length; await step(h, e, 2);
  assert.equal(got.length, n, "nothing after close");
});

test("L6: built site: /live/ may call only our Worker and use geolocation; the replay stays closed", () => {
  const out = mkdtempSync(tmpdir() + "/kahuola-site-") + "/public";
  execFileSync("python3", ["-I", SITE + "tools/build_site.py", out], { stdio: "pipe" });
  const cfg = JSON.parse(readFileSync(SITE + "config.json", "utf8")), W = cfg.live_worker_url;
  assert.match(W, /^https:\/\/[a-z0-9.-]+$/); assert.doesNotMatch(W, /workers\.dev/);
  const hd = readFileSync(out + "/_headers", "utf8");
  const rules = Object.fromEntries(hd.trim().split(/\n\s*\n/).map((b) => { const [p, ...l] = b.split("\n"); return [p.trim(), l.map((x) => x.trim())]; }));
  const csp = (lines) => lines.filter((l) => l.startsWith("Content-Security-Policy:")).map((l) => l.slice(24).trim());
  const site = csp(rules["/*"]), live = csp(rules["/live/*"]);
  assert.equal(site.length, 1); assert.match(site[0], /connect-src 'self';/); assert.doesNotMatch(site[0], /https:|wasm/);
  assert.ok(rules["/*"].includes("Permissions-Policy: geolocation=(), camera=(), microphone=()"));
  assert.ok(rules["/live/*"].includes("! Content-Security-Policy") && rules["/live/*"].includes("! Permissions-Policy"), "the site-wide values are detached first");
  assert.equal(live.length, 1);
  assert.match(live[0], new RegExp(`connect-src 'self' ${W.replace(/\./g, "\\.")};`), "exactly our Worker");
  assert.equal((live[0].match(/https?:\/\//g) || []).length, 1, "no other address");
  assert.match(live[0], /script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval';/);
  assert.match(site[0], /media-src 'self';/, "the replay plays the demo video from this site only");
  assert.match(live[0], /media-src 'none';/, "the live page plays no media");
  assert.equal(live[0].replace(` ${W}`, "").replace(" 'wasm-unsafe-eval'", "").replace("media-src 'none'", "media-src 'self'"), site[0], "otherwise the same policy");
  assert.ok(rules["/live/*"].includes("Permissions-Policy: geolocation=(self), camera=(), microphone=()"));
  /* pages */
  const liveHmi = readFileSync(out + "/live/hmi.html", "utf8"), liveIdx = readFileSync(out + "/live/index.html", "utf8");
  assert.match(liveHmi, /KahuolaLiveFeed\.boot\(window\)/); assert.doesNotMatch(liveHmi, /KahuolaReplay/);
  assert.ok(liveIdx.includes(JSON.stringify(W)), "the page calls the configured Worker");
  for (const f of ["index.html", "hmi.html"]) {
    const s = readFileSync(out + "/" + f, "utf8");
    assert.ok(!s.includes(W) && !/workers\.dev/.test(s), `${f}: no Worker address in the replay`);
  }
  for (const f of ["index.html", "hmi.html", "live/index.html", "live/hmi.html"]) {   // no request for a missing /favicon.ico
    const head = readFileSync(out + "/" + f, "utf8").split("</head>")[0];
    assert.equal((head.match(/<link rel="icon" type="image\/svg\+xml" href="data:image\/svg\+xml,[^"]+">/g) || []).length, 1, `${f}: one inline favicon`);
  }
  assert.ok(readFileSync(out + "/live/kahuola_core.wasm").equals(WASM));
  assert.ok(existsSync(out + "/live/basemap/overview.json"));
  assert.ok(readdirSync(out + "/live/basemap").length > 500);
  /* the visible notice, EN/FR/ES */
  const TX = JSON.parse(readFileSync(SITE + "src/live_text.json", "utf8"));
  for (const l of ["en", "fr", "es"]) for (const k of ["n1", "n2", "n3"]) assert.ok(TX[l][k] && liveIdx.includes(JSON.stringify(TX[l][k]).slice(1, -1)), `${l} ${k}`);
  for (const l of ["en", "fr", "es"]) assert.match(TX[l].back || "", /^← .*QNX 8\.0$/, `${l} back`);
  assert.match(liveIdx.split("</header>")[0], /<a href="\.\.\/" data-t="back"><\/a>/, "the live page links back to the replay, in its header");
  assert.match(readFileSync(out + "/index.html", "utf8").split("</header>")[0], /<a class="primary" href="live\/">Try it live[^<]*<\/a>/, "the replay links to the live page, in its header");
  assert.match(TX.en.n1, /not for driving decisions\. Do not use while driving/);
  assert.match(TX.en.n2, /in your browser .*not the QNX system/);
  assert.match(TX.en.n3, /QNX system is shown in the replay and in the source code/);
  assert.match(readFileSync(SITE + "src/live.tpl.html", "utf8"), /<div id="notice" class="notice" role="note">[\s\S]*data-t="n1"[\s\S]*data-t="n2"[\s\S]*data-t="n3"/);
});

test("L7: the demo video is played from this site only (browser player, nothing loaded before play), else the YouTube link", () => {
  const cfg = JSON.parse(readFileSync(SITE + "config.json", "utf8")), Y = cfg.video_url;
  const build = (videoDir) => {
    const out = mkdtempSync(tmpdir() + "/kahuola-site-") + "/public";
    execFileSync("python3", ["-I", SITE + "tools/build_site.py", out], { stdio: "pipe", env: { ...process.env, KAHUOLA_VIDEO_DIR: videoDir } });
    return out;
  };
  /* with the files: a stand-in video and poster (the real ones stay out of git and out of this test) */
  const vd = mkdtempSync(tmpdir() + "/kahuola-video-");
  writeFileSync(vd + "/kahuola-drive-final.mp4", "mp4 stand-in"); writeFileSync(vd + "/kahuola-drive-poster.jpg", "jpg stand-in");
  const out = build(vd), page = readFileSync(out + "/index.html", "utf8");
  assert.equal(readFileSync(out + "/video/kahuola-drive.mp4", "utf8"), "mp4 stand-in", "the video is copied to the site");
  assert.equal(readFileSync(out + "/video/kahuola-drive-poster.jpg", "utf8"), "jpg stand-in");
  const vids = page.match(/<video\b[^>]*>/g) || [];
  assert.equal(vids.length, 1);
  const v = vids[0];
  assert.match(v, /\bcontrols\b/); assert.match(v, /preload="none"/); assert.doesNotMatch(v, /autoplay/);
  assert.match(v, /src="video\/kahuola-drive\.mp4"/); assert.match(v, /poster="video\/kahuola-drive-poster\.jpg"/);
  /* network: every address the page can load is on this site; YouTube only as a link the visitor may follow */
  const loads = [...page.matchAll(/\b(?:src|poster|data)="([^"]*)"/g)].map((m) => m[1]).filter((u) => !u.startsWith("data:"));
  for (const u of loads) assert.doesNotMatch(u, /^(https?:)?\/\//, `loads only from this site: ${u}`);
  assert.doesNotMatch(page, /<(iframe|embed|object)\b[^>]*(youtube|youtu\.be|vimeo|https?:)/i, "no embed from another host");
  assert.ok(page.includes(`<a href="${Y}" rel="noopener">Watch on YouTube</a>`), "the YouTube link stays under the player");
  assert.equal((page.match(/youtu/g) || []).length, 1, "YouTube appears only in that link");
  /* without the files (a fresh clone of the public repository): the link only, no player, no video folder */
  const out2 = build(mkdtempSync(tmpdir() + "/kahuola-novideo-")), page2 = readFileSync(out2 + "/index.html", "utf8");
  assert.doesNotMatch(page2, /<video\b/); assert.ok(!existsSync(out2 + "/video"));
  assert.ok(page2.includes(`<a href="${Y}" rel="noopener">Watch the demo video</a>`));
});
