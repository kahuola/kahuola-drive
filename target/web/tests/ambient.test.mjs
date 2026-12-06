// Ambient overlay presentation tests. Expected screen states were written BEFORE the first run (table in the report).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const T0 = new URL("../../", import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const { buildView } = require("../src/model.js");
const { presentation, ambMinimize, ambTrack, AMB_COLORS, AMB_ICON } = require("../src/ambient.js");
const routeNames = JSON.parse(readFileSync(new URL("web/data/route_names.json", T0), "utf8"));
const ROUTES = { byRouteId: {}, route_area: {} };

const fire = (km, age, where = "vehicle") => ({ id: "f", kind: "fire", severity: 2, level: "WATCH", reason: "FIRE_NEARBY", where, distance_km: km, along_km: km, issued: "2026-12-02T09:00:00Z", age_min: age });
const alert = (level, extra = {}) => ({ id: 3, kind: "ESCALATION", alert: true, priority: level === "WARNING" || level === "EVACUATE" ? "urgent" : "caution", sound: true,
  level, last_known: false, data: "ok", data_reason: "", reason: "FIRE_NEARBY", message: { en: "x" }, recent: [], ...extra });
const threat = (level, extra = {}) => ({ level, reason: "FIRE_NEARBY", data_state: "fresh", data_age_s: 120, route_planned: "us93-north", route_km: 30,
  hazards: level === "NONE" ? [] : [fire(12, 125)], route: { id: "us93-north", label: "Continue on current route", status: "NOT_NEEDED" }, sources_degraded: [], ...extra });
const hz = (extra = {}) => ({ state: "fresh", stale: false, online: true, source: "network", age_s: 120, ...extra });
function P(snap, opts = {}) {
  const v = buildView(snap, null, ROUTES, opts.lang || "en", opts.conn || "ok", I18N, opts.ages || null);
  return presentation(v, snap, opts.conn || "ok", opts.ui || { minimizedRank: -1 }, { routeNames });
}

test("P1/P2: no threat -> quiet pill; offline variant when hazardd is offline", () => {
  const p = P({ threat: threat("NONE"), alert: alert("NONE"), hazards: hz() });
  assert.equal(p.mode, "pill"); assert.equal(p.variant, "ok"); assert.equal(p.icon, "shield"); assert.equal(p.frame, null);
  assert.equal(p.title, "Kahu Ola"); assert.equal(p.sub, "Monitoring · data 2 min old"); assert.equal(p.sound, "none");
  const o = P({ threat: threat("NONE"), alert: alert("NONE"), hazards: hz({ online: false, source: "cache" }) });
  assert.equal(o.mode, "pill"); assert.equal(o.variant, "offline"); assert.equal(o.sub, "Offline · using data 2 min old");
});

test("P3: ADVISORY -> small silent card, no frame, all four rows, official + prototype", () => {
  const p = P({ threat: threat("ADVISORY", { hazards: [{ ...fire(45, 125), level: "ADVISORY", reason: "FIRE_IN_REGION" }] }), alert: alert("ADVISORY", { reason: "FIRE_IN_REGION" }), hazards: hz() });
  assert.equal(p.mode, "card"); assert.equal(p.icon, "circle"); assert.deepEqual(p.colors, AMB_COLORS.ADVISORY); assert.equal(p.frame, null); assert.equal(p.sound, "none");
  assert.equal(p.headline, "Fire detected 45 km from you"); assert.deepEqual(p.rows, ["Satellite detection: 2 h 5 min ago"]); assert.equal(p.routeRow, "Your route: Clear ahead");   // headline like the other cards since the visual check
  assert.match(p.official, /Official evacuation orders/); assert.match(p.prototype, /Prototype/);
});

test("P4: WATCH -> card with headline, big distance, rows, caveat, 10 px frame, one tone", () => {
  const p = P({ threat: threat("WATCH"), alert: alert("WATCH"), hazards: hz() });
  assert.equal(p.mode, "card"); assert.equal(p.icon, "diamond"); assert.deepEqual(p.frame, { width: 10, color: "#F2B233", dashed: false }); assert.equal(p.sound, "tone");
  assert.equal(p.headline, "Fire detected nearby"); assert.equal(p.big, "12 km from you");
  assert.deepEqual(p.rows, ["Satellite detection: 2 h 5 min ago"]); assert.equal(p.routeRow, "Your route: Clear ahead");
  assert.match(p.caveat, /satellites/); assert.deepEqual(p.buttons.map((b) => b.label), ["Details", "Minimize"]);
});

test("P5/P6: WARNING / EVACUATE -> right panel, 18 px frame, urgent sound, action from the route status", () => {
  const w = P({ threat: threat("WARNING", { hazards: [{ ...fire(8, 22), level: "WARNING", reason: "FIRE_NEAR_VEHICLE" }], route: { id: "us93-north", label: "Continue on current route", status: "CURRENT_ROUTE_CLEAR" } }),
               alert: alert("WARNING"), hazards: hz() });
  assert.equal(w.mode, "panel"); assert.equal(w.icon, "triangle"); assert.deepEqual(w.frame, { width: 18, color: "#F07C2A", dashed: false }); assert.equal(w.sound, "urgent");
  assert.equal(w.headline, "Fire detected 8 km from you"); assert.equal(w.action, "Stay on US-93 north");
  assert.equal(w.count, "1 satellite fire detection · 22 min ago"); assert.deepEqual(w.buttons.map((b) => b.label), ["Details", "Minimize"]);
  const e = P({ threat: threat("EVACUATE", { hazards: [{ ...fire(1.5, 30), level: "EVACUATE", reason: "FIRE_AT_VEHICLE" }], route: { id: "south-return", label: "Return south to Kalispell", status: "ALTERNATIVE" } }),
               alert: alert("EVACUATE"), hazards: hz() });
  assert.equal(e.mode, "panel"); assert.equal(e.icon, "octagon"); assert.equal(e.frame.color, "#C8281E"); assert.equal(e.action, "Recommended route: Return south to Kalispell");
  assert.equal(e.headline, "Fire detected 1.5 km from you");
});

test("P7/P8: Minimize collapses to the card, never hides; escalation re-opens; dropping below forgets", () => {
  const snapW = { threat: threat("WARNING", { hazards: [{ ...fire(8, 22), level: "WARNING" }], route: { status: "CURRENT_ROUTE_CLEAR" } }), alert: alert("WARNING"), hazards: hz() };
  let ui = ambMinimize({ minimizedRank: -1 }, "WARNING");
  const m = P(snapW, { ui });
  assert.equal(m.mode, "card"); assert.equal(m.compact, true); assert.equal(m.level, "WARNING"); assert.equal(m.frame.width, 18);
  assert.deepEqual(m.buttons.map((b) => b.id), ["details", "expand"]);
  const ev = P({ ...snapW, threat: { ...snapW.threat, level: "EVACUATE" }, alert: alert("EVACUATE") }, { ui });
  assert.equal(ev.mode, "panel", "escalation re-opens the panel");
  ui = ambTrack(ui, "WATCH");
  assert.equal(ui.minimizedRank, -1);
  const wa = P({ threat: threat("WATCH"), alert: alert("WATCH"), hazards: hz() }, { ui });
  assert.equal(wa.mode, "card"); assert.equal(!!wa.compact, false);
});

test("P9-P13, P16, P17: grey states - dashed frame, never a level colour, last known only for ADVISORY+", () => {
  const unav = (lvl, reason) => P({ threat: { level: "UNKNOWN", reason }, alert: alert(lvl, { data: "unavailable", data_reason: reason, last_known: true }), hazards: hz() });
  const g = unav("WARNING", "RISKD_SILENT");
  assert.equal(g.mode, "grey"); assert.equal(g.icon, "slash"); assert.deepEqual(g.frame, { width: 8, color: "#9AA3AD", dashed: true });
  assert.deepEqual(g.colors, AMB_COLORS.UNAVAILABLE); assert.equal(g.lastKnown, "Last known: Warning"); assert.equal(g.reason, "Threat system not responding");
  assert.equal(g.title, "Kahu Ola cannot confirm it is safe"); assert.equal(g.sound, "grey");   /* owner choice 2026-12-05: one neutral tone on entering grey (U26) */
  assert.equal(unav("NONE", "NO_HAZARD_DATA").lastKnown, "", "no 'last known: no hazard' reassurance");
  assert.equal(P({ threat: threat("NONE"), alert: alert("NONE"), hazards: hz() }, { conn: "lost" }).reason, "Connection to vehicle system lost");
  const off = P({ threat: threat("NONE", { off_route: true, route: { status: "OFF_ROUTE" } }), alert: alert("NONE"), hazards: hz() });
  assert.equal(off.mode, "grey"); assert.equal(off.reason, "Off the planned route — route ahead not checked");
  const st = P({ threat: threat("NONE", { data_state: "stale" }), alert: alert("NONE", { data: "stale" }), hazards: hz({ state: "stale" }) });
  assert.equal(st.mode, "grey");
  assert.equal(P({ threat: threat("WATCH"), alert: alert("WATCH"), hazards: hz() }, { ages: { threat: 500, hazards: 1000, alert: 7000 } }).reason, "Alert system not responding");
  assert.equal(P({ threat: threat("WATCH"), alert: alert("WATCH"), hazards: hz() }, { ages: { threat: 500, hazards: 1000, alert: 500, state_available: false } }).reason, "Vehicle system unavailable");
});

test("P14/P15: a known threat with degraded/stale data keeps its level and shows a notice", () => {
  const d = P({ threat: threat("ADVISORY", { sources_degraded: ["nws"] }), alert: alert("ADVISORY"), hazards: hz() });
  assert.equal(d.mode, "card"); assert.equal(d.level, "ADVISORY"); assert.ok(d.notices.includes("Some hazard sources unavailable: NWS"));
  const s = P({ threat: threat("WATCH", { data_state: "stale" }), alert: alert("WATCH", { data: "stale" }), hazards: hz() });
  assert.equal(s.mode, "card"); assert.equal(s.level, "WATCH"); assert.ok(s.notices.some((n) => n.startsWith("Data out of date")));
});

test("Fault matrix F1-F16: no fault leaves the pill looking normal", () => {
  const base = () => ({ threat: threat("NONE"), alert: alert("NONE"), hazards: hz() });
  const F = {
    F1: [{ threat: { level: "UNKNOWN", reason: "STALE_DATA_NO_KNOWN_THREAT", data_state: "stale" }, alert: alert("NONE", { data: "unavailable", data_reason: "STALE_DATA_NO_KNOWN_THREAT" }), hazards: hz({ state: "fresh" }) }, {}],
    F2: [base(), { ages: { threat: 17000, hazards: 1000, alert: 500 } }],
    F3: [base(), { ages: { threat: 500, hazards: 1000, alert: 7000 } }],
    F4: [base(), { conn: "lost" }],
    F5: [base(), { ages: { threat: 500, hazards: 1000, alert: 500, state_available: false } }],
    F6: [{ ...base(), hazards: hz({ online: false, source: "cache" }) }, {}],
    F7: [{ threat: { level: "UNKNOWN", reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT", sources_degraded: ["nws"] }, alert: alert("NONE", { data: "unavailable", data_reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT" }), hazards: hz() }, {}],
    F8: [{ threat: { level: "UNKNOWN", reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT", sources_degraded: ["firms"] }, alert: alert("NONE", { data: "unavailable", data_reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT" }), hazards: hz() }, {}],
    F9: [{ threat: { level: "UNKNOWN", reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT", sources_degraded: ["hms"] }, alert: alert("NONE", { data: "unavailable", data_reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT" }), hazards: hz() }, {}],
    F10: [{ ...base(), hazards: hz({ online: false, source: "cache", error: "HTTP 404" }) }, {}],
    F11: [{ ...base(), hazards: hz({ online: false, source: "cache", error: "invalid JSON" }) }, {}],
    F12: [{ threat: { level: "UNKNOWN", reason: "NO_HAZARD_DATA", data_state: "missing" }, alert: alert("NONE", { data: "unavailable", data_reason: "NO_HAZARD_DATA" }), hazards: hz({ state: "empty", online: false }) }, {}],
    F13: [{ threat: { level: "UNKNOWN", reason: "CLOCK_NOT_PLAUSIBLE" }, alert: alert("NONE", { data: "unavailable", data_reason: "CLOCK_NOT_PLAUSIBLE" }), hazards: hz() }, {}],
    F14: [{ threat: { level: "UNKNOWN", reason: "NO_GPS_FIX" }, alert: alert("NONE", { data: "unavailable", data_reason: "NO_GPS_FIX" }), hazards: hz() }, {}],
    F15: [{ threat: { level: "UNKNOWN", reason: "NO_HAZARD_DATA_FOR_POSITION" }, alert: alert("NONE", { data: "unavailable", data_reason: "NO_HAZARD_DATA_FOR_POSITION" }), hazards: hz() }, {}],
    F16: [base(), { conn: "lost" }],
  };
  for (const [name, [snap, opts]] of Object.entries(F)) {
    const p = P(snap, opts);
    const normalPill = p.mode === "pill" && p.variant !== "offline";
    assert.ok(!normalPill, `${name} must not show the normal pill (got ${p.mode}/${p.variant})`);
    if (p.mode === "grey") assert.ok(p.reason, `${name}: grey state must name the reason`);
  }
});

test("Icons differ by shape for every level; colours >= 4.5:1", () => {
  assert.deepEqual(AMB_ICON, { MONITOR: "shield", ADVISORY: "circle", WATCH: "diamond", WARNING: "triangle", EVACUATE: "octagon", UNAVAILABLE: "slash" });
  const L = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
  const cr = (a, b) => { const [x, y] = [L(a), L(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  for (const k of ["ADVISORY", "WATCH", "WARNING", "EVACUATE", "UNAVAILABLE"]) assert.ok(cr(AMB_COLORS[k].fg, AMB_COLORS[k].bg) >= 4.5, k);
  assert.ok(cr(AMB_COLORS.MONITOR.accent, "#11181D") >= 4.5);
});

test("FR/ES text fits: no word wider than the 420 px card / 600 px panel line at its font size", () => {
  // Conservative widths (Barlow ~0.56 em average incl. capitals; Semi Condensed ~0.50 em). Wrapping is allowed (CSS), so only a
  // single word longer than a line could overflow; we also cap the estimated card height.
  const cardInner = 420 - 36, panelInner = 600 - 60;
  const fits = (text, px, em, width) => String(text).split(/\s+/).every((w) => w.length * px * em <= width);
  for (const lang of ["en", "fr", "es"]) {
    const A = I18N[lang].amb, T = I18N[lang];
    const head = [...Object.values(A.head), ...Object.values(A.headDist), ...Object.values(A.headAhead), ...Object.values(A.headHere)].map((s) => s.replace("{D}", "88.8"));
    for (const s of head) { assert.ok(fits(s, 24, 0.5, cardInner), `${lang} card headline: ${s}`); assert.ok(fits(s, 32, 0.5, panelInner), `${lang} panel headline: ${s}`); }
    for (const s of [A.fromYou, A.ahead].map((x) => x.replace("{D}", "88.8"))) assert.ok(fits(s, 34, 0.5, cardInner), `${lang} big: ${s}`);
    for (const s of [A.actStay, A.actClear, A.actAlt, A.actBest, A.actOff, A.actNone].map((x) => x.replace("{R}", "Hwy 5 (Coquihalla) to Kamloops").replace("{L}", "Return west to Vancouver")))
      assert.ok(fits(s, 34, 0.5, panelInner), `${lang} action: ${s}`);
    const body = [A.rowSat, A.rowIssued, A.rowRoute, A.cannotConfirm, A.lastUpdate, A.offline, A.dataAge, A.stale, A.offRoute, T.fireNote, T.official, T.prototype, T.degraded,
                  ...Object.values(T.reason)];
    for (const s of body) assert.ok(fits(s, 18, 0.56, cardInner), `${lang} body: ${s}`);
    for (const s of [A.details, A.minimize, A.expand, A.back]) assert.ok(s.length * 20 * 0.56 <= 380, `${lang} button: ${s}`);
    // estimated WATCH card height (headline + big + 2 rows + caveat + official + prototype + buttons) stays on screen
    const lines = (s, px, em, w) => Math.ceil((String(s).length * px * em) / w);
    const h = 60 + lines(A.head.fire, 24, 0.5, cardInner) * 30 + 44 + 2 * lines(A.rowSat + "88 h 88 min", 18, 0.56, cardInner) * 25 +
              lines(T.fireNote, 16, 0.56, cardInner) * 22 + lines(T.official, 16, 0.56, cardInner) * 22 + lines(T.prototype, 16, 0.56, cardInner) * 22 + 2 * 70 + 40;
    assert.ok(h <= 720 - 60, `${lang} WATCH card estimated height ${h} px`);
  }
});
