// UI and design review (docs/UI_REVIEW.md, 2026-12-05). Presentation only: levels, rules and alertd are unchanged.
// Expected first, one block per fix:
//  U1 (7a/7b) detail banner, no hazard known: the headline claims only what is known ("No hazard known from the monitored
//     sources"), one supporting line points to what is not monitored, no third repetition; neutral monitoring colour, never
//     green; grey ("cannot confirm") whenever the ambient overlay is grey; never "No known hazard" while data is unavailable.
//  U2 (7d) alert log: each entry states what happened, with a level and reason that match; start-up entries read as
//     start-up; a level kept during alertd's hold says so; "No hazard known from the monitored sources" when cleared;
//     whole rows only (the oldest rows that do not fit are left out, never a cut row).
//  U3 (7c) map key in the detail view: only the symbols this map draws (planned burns = amber diamonds, air-quality stations
//     = small squares, …), EN/FR/ES; "Nearby hazards" says "None within the alert distances" and counts hazards in the area's
//     data beyond those distances as such (no alert).
//  U4 (7e) route end: the mock navigation card says "Destination reached" (not "Continue · US-93 north") and "Heading back"
//     on the way back; a place label at the car's position moves clear of the car (left of its dot or below the car)
//     instead of disappearing under it; labels still never sit under a card.
//  U5 (7f) the recorded-data line under the quiet pill is one compact line ("Recorded real data · simulated drive", live:
//     "Live data · simulated drive"), EN/FR/ES; alert cards, panels and grey cards keep the full sentence with the date.
//  U6 during alertd's de-escalation hold the card and panel say "Lowering to <level> after a hold" (the level itself is kept,
//     unchanged); the detail banner shows that line instead of the held reason, which contradicted the headline.
//  U7 detail hazard list: the category name sits next to its icon (a generic "#hz div {justify-content:space-between}" rule
//     pushed it to the far right).
//  U8 detail banner text contrast: the 16 px reason and "last known" lines had 0.85-0.9 opacity and failed 4.5:1 on the
//     EVACUATE, ADVISORY and green banners; every banner text is now solid and >= 4.5:1 (WCAG, computed from the CSS).
//  U9 an alert card or panel never cuts text or runs off the screen: it is shortened in a fixed order (event line to its one-
//     line form, then the satellite caveat, the count/age row, the issuer line); the level, headline, action, safety lines,
//     notices, official-orders line, prototype label and buttons are never removed; the detail view shows the caveat.
//  U10 the detail header's data line is in the screen language (state and source translated), never raw codes.
//  U11 ages under one minute read "less than 1 min" everywhere (online pill already did); never "0 min old" on the offline
//     pill or "Last update 0 min ago" on the grey card.
//  U12 the official-orders line looks the same on the grey card as on alert cards and panels (16 px bold).
//  U13 detail-view touch targets are at least 60 px high (HMI requirement): Back, What we monitor, EN/FR/ES, US/CA and
//     Close; the header grows to 68 px and the map is drawn at the map row's real height (nothing cut at its bottom).
//  U14 "What we monitor" opens the coverage panel: the language-button loop no longer replaces its click handler (it sits in
//     a .langs span; tapping it set the language to undefined and never opened the panel).
//  U15 air-quality station squares on the map have a light outline: the blue fill alone was 2.97:1 against the map
//     (non-text minimum 3:1); the map key draws the same symbol.
//  U16 the detail view's "connection lost" bar sits below the 68 px header (it covered the Back button after U13).
//  U17 motion: no endless animation; the detail banner's urgent pulse runs three times, then stays still.
//  U18 with hazard data unavailable, "Nearby hazards" says it cannot be checked, never "None within the alert distances".
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const { buildView } = require("../src/model.js");
const A = require("../src/ambient.js"), A_ = A;
const css = () => readFileSync(new URL("../src/ambient.css", import.meta.url), "utf8") + readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
const LANGS = ["en", "fr", "es"];

const fire = { id: "wfigs:X", kind: "fire_perimeter", severity: 3, level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", where: "route_ahead", distance_km: 0, along_km: 22.4, age_min: 30 };
const snap = (level, o = {}) => ({
  threat: { level, reason: level === "NONE" ? "NO_THREAT_FOUND" : "FIRE_ON_ROUTE_AHEAD", data_state: "fresh", data_age_s: 30, route_planned: "us97-chelan", route_km: 40,
    hazards: level === "NONE" ? [] : [fire], route: { id: "x", label: "Continue on current route", status: "NOT_NEEDED" }, sources_degraded: [], ...(o.threat || {}) },
  alert: { id: 5, kind: level === "NONE" ? "ALL_CLEAR" : "ESCALATION", alert: true, priority: "info", sound: false, level, last_known: false, data: "ok", data_reason: "",
    reason: level === "NONE" ? "NO_THREAT_FOUND" : "FIRE_ON_ROUTE_AHEAD", pending_deescalation: null,
    message: { en: "All clear: no known hazards", fr: "Fin d'alerte : aucun danger connu", es: "Sin alerta: no hay peligros conocidos" }, recent: [], ...(o.alert || {}) },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30, ...(o.hazards || {}) } });
const view = (s, lang = "en", conn = "ok", ages = null) => buildView(s, null, { byRouteId: {}, route_area: {} }, lang, conn, I18N, ages, { heading: "forward" });
const banner = (s, lang = "en", conn = "ok", ages = null) => A.detailBanner(view(s, lang, conn, ages), s, {});

test("U1 (7a/7b): no hazard known -> one honest headline, one supporting line, neutral colour", () => {
  for (const lang of LANGS) {
    const b = banner(snap("NONE"), lang), T = I18N[lang];
    assert.equal(b.cls, "NONE");
    assert.equal(b.title, T.noneTitle, lang);
    assert.ok(b.msg.includes(I18N_HZ[lang].covButton), `${lang}: supporting line names the coverage button: ${b.msg}`);
    assert.equal(b.why, "", `${lang}: no third line`);
    const all = [b.title, b.msg, b.why].join(" ");
    assert.ok(!(b.msg + b.why).includes(T.level.NONE), `${lang}: the idea is not repeated: ${all}`);
    assert.doesNotMatch(all, /All clear|Fin d'alerte|Sin alerta/, `${lang}: never "all clear"`);
  }
  assert.match(I18N.en.noneTitle, /monitored sources/);
  const c = css();
  assert.doesNotMatch(c, /--NONE:#2f7d4f/, "the green banner colour is gone");
  assert.match(c, /\.NONE\{background:#161e24!important;border:2px solid #4FD1C5\}/, "neutral monitoring look (pill accent)");
});

test("U1 (7a): grey whenever the ambient overlay is grey; never 'No known hazard' while data is unavailable", () => {
  const cases = {
    unavailable: [snap("NONE", { alert: { data: "unavailable", data_reason: "NO_HAZARD_DATA", kind: "DATA_UNAVAILABLE" } })],
    stale: [snap("NONE", { threat: { data_state: "stale" }, alert: { data: "stale" }, hazards: { state: "stale" } })],
    degraded: [snap("NONE", { threat: { sources_degraded: ["nws"] } })],
    offRoute: [snap("NONE", { threat: { off_route: true } })],
    lost: [snap("NONE"), "lost"],
  };
  for (const lang of LANGS) for (const [k, [s, conn]] of Object.entries(cases)) {
    const v = view(s, lang, conn || "ok"), b = A.detailBanner(v, s, {});
    const p = A.presentation(v, s, conn || "ok", { minimizedRank: -1 }, {});
    assert.equal(p.mode, "grey", `${lang} ${k}: ambient is grey`);
    assert.equal(b.cls, "UNKNOWN", `${lang} ${k}`);
    assert.equal(b.title, I18N_AMB[lang].cannotConfirm, `${lang} ${k}`);
    assert.notEqual(b.title, I18N[lang].level.NONE);
  }
  /* a last known level stays visible, marked as such */
  const w = banner(snap("WARNING"), "en", "lost");
  assert.equal(w.cls, "UNKNOWN"); assert.equal(w.title, "Warning"); assert.equal(w.lk, "last known"); assert.equal(w.msg, "Connection to vehicle system lost");
  /* alert levels keep the hazard headline (detail C1) */
  const a = banner(snap("WARNING"));
  assert.equal(a.cls, "WARNING"); assert.equal(a.msg, "Fire area 22 km ahead on your route");
});

/* The alert log of the Montana fixture scene at the route end (alertd's recent list, live target 2026-12-05) */
const RECENT = [{ id: 1, kind: "DATA_UNAVAILABLE", level: "NONE", data: "unavailable", reason: "RISKD_NOT_RUNNING" },
  { id: 2, kind: "DATA_RESTORED", level: "NONE", data: "ok", reason: "NO_THREAT_FOUND" },
  { id: 3, kind: "ESCALATION", level: "WATCH", data: "ok", reason: "PLANNED_BURN_NEAR" },
  { id: 4, kind: "DEESCALATION", level: "ADVISORY", data: "ok", reason: "NO_THREAT_FOUND" },
  { id: 5, kind: "ALL_CLEAR", level: "NONE", data: "ok", reason: "NO_THREAT_FOUND" }];

test("U2 (7d): alert log entries state what happened; start-up reads as start-up", () => {
  const T = I18N.en, start = A.logStartupIds(RECENT);
  assert.deepEqual([...start], [1]);
  const s = snap("NONE", { alert: { recent: RECENT } }), v = view(s);
  const text = Object.fromEntries(v.recent.map((a) => [a.id, A.logEntryText(a, T, start.has(a.id))]));
  assert.deepEqual(text, {
    1: "Start-up — waiting for the threat system",
    2: "Hazard data available — no hazard known",
    3: "Watch — Planned burn close by",
    4: "Lowered to Advisory — stepping down after a hold",
    5: "No hazard known from the monitored sources" });
  for (const t of Object.values(text)) {
    assert.doesNotMatch(t, /\[unavailable\]|Advisory — No known threat|No known hazard/, t);
  }
  /* raw entries (alertd codes) give the same text */
  assert.equal(A.logEntryText(RECENT[3], T, false), text[4]);
  /* later unavailability is not start-up */
  const later = [...RECENT, { id: 6, kind: "DATA_UNAVAILABLE", level: "WARNING", data: "unavailable", reason: "RISKD_SILENT" }];
  assert.ok(!A.logStartupIds(later).has(6));
  assert.equal(A.logEntryText(later[5], T, false), "Hazard data unavailable — Threat system not responding");
  /* the start of the run scrolled out of the list: nothing is called start-up */
  assert.equal(A.logStartupIds(RECENT.slice(1)).size, 0);
  for (const lang of LANGS) {
    const L = I18N[lang].log;
    for (const k of ["startup", "unavailable", "stale", "restored", "noneShort", "raised", "lowered", "held", "reminder"]) assert.ok(L[k], `${lang} log.${k}`);
    for (const k of ["RISKD_NOT_RUNNING", "NO_HAZARD_DATA", "NO_HAZARD_DATA_FOR_POSITION", "NO_GPS_FIX"]) assert.ok(L.wait[k], `${lang} log.wait.${k}`);
    const vl = view(s, lang);
    for (const a of vl.recent) assert.ok(A.logEntryText(a, I18N[lang], start.has(a.id)).length > 3);
  }
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /fitLog\(\);/, "whole log rows only");
  assert.doesNotMatch(app, /" \[" \+ a\.data \+ "\]"/, "no raw [unavailable] tag");
});

test("U3 (7c): map key lists what the map draws; hazards beyond the alert distances are named as such", () => {
  const M = require("../src/map.js");
  const pt = (id, kind, sev, src) => ({ id, kind, sev, src, geom: { type: "Point", coordinates: [-114.3, 48.2] }, top: false });
  const montana = { planned: { pts: [[-114.3, 48.2], [-114.6, 48.7]] }, car: { p: [-114.6, 48.7], heading: 0 }, alt: null,
    features: [pt("nifc:1", "fire_report", 1, "nifc"), pt("nifc:2", "fire_report", 1, "nifc"), pt("airnow:1", "aqi", 1, "airnow"), pt("nifc:3", "fire_report", 3, "nifc")] };
  assert.deepEqual(M.mapLegendItems(montana), ["planned", "car", "fire_report", "planned_burn", "aqi"]);
  assert.deepEqual(M.mapLegendItems({ ...montana, alt: [[0, 0], [1, 1]], altKind: "ALTERNATIVE", features: [] }), ["planned", "alt", "car"]);
  assert.deepEqual(M.mapLegendItems({ features: [{ kind: "smoke", sev: 2, geom: { type: "Polygon", coordinates: [] } }, pt("goes:1", "fire", 1, "goes")] }), ["goes", "smoke"]);
  for (const lang of LANGS) {
    const html = M.mapLegendHtml(montana, I18N[lang].legend);
    for (const k of ["planned", "car", "fire_report", "planned_burn", "aqi"]) assert.ok(html.includes(I18N[lang].legend[k]), `${lang} ${k}`);
    assert.ok(!html.includes(I18N[lang].legend.smoke), `${lang}: nothing that is not drawn`);
    for (const k of ["title", "planned", "alt", "best", "car", "fire", "fire_perimeter", "fire_report", "planned_burn", "goes", "smoke", "aqi", "alert"]) assert.ok(I18N[lang].legend[k], `${lang} legend.${k}`);
  }
  /* the Montana route end: nothing within the alert distances, 21 features on the map */
  const v = { hazards: [], map: { features: Array.from({ length: 21 }, (_, i) => ({ id: i, top: false })) } };
  assert.deepEqual(A.nearbySummary(v, I18N.en), { none: "None within the alert distances", beyond: "21 more in this area, beyond the alert distances (no alert)" });
  const w = { hazards: [{ id: 1 }], map: { features: [{ id: 1, top: true }, { id: 2, top: false }] } };
  assert.deepEqual(A.nearbySummary(w, I18N.fr), { none: "", beyond: "1 autre dans la zone, au-delà des distances d'alerte (sans alerte)" });
  assert.deepEqual(A.nearbySummary({ hazards: [], map: { features: [] } }, I18N.es), { none: "Ninguno dentro de las distancias de alerta", beyond: "" });
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /mapLegendHtml\(v\.map, T\.legend\)/);
  assert.doesNotMatch(app, /d\.textContent = T\.none;/, "the bare 'None' is gone");
  assert.equal((app.match(/hz\.insertBefore\(more, hz\.querySelector\("\.beyond"\)\)/g) || []).length, 2, "+N more rows stay above the beyond line");
});

test("U4 (7e): mock nav card at the route end; place label never under the car", () => {
  for (const lang of LANGS) {
    const a = I18N_AMB[lang];
    assert.equal(A.navMockText(64.3, 64.0, "forward", a), a.mockArrived, `${lang} route end`);
    assert.equal(A.navMockText(30, 64.0, "reverse", a), a.mockBack, `${lang} driving back`);
    assert.equal(A.navMockText(30, 64.0, "forward", a), a.mockGo, `${lang} on the way`);
    assert.equal(A.navMockText(undefined, 0, "unknown", a), a.mockGo);
  }
  assert.equal(I18N_AMB.en.mockArrived, "Destination reached");
  const { renderMap } = require("../src/map.js");
  const end = [-114.66, 48.6866];                      /* us93-north ends at Stryker */
  const m = { planned: { pts: [[-114.3129, 48.1958], end] }, car: { p: end, heading: 340 }, features: [] };
  const svg = renderMap(m, null, [["Stryker", 48.6866, -114.66], ["Kalispell", 48.1958, -114.3129]], 1204, 720, { noHazards: true });
  const car = svg.match(/translate\(([\d.]+) ([\d.]+)\)/), cx = +car[1], cy = +car[2];
  const t = svg.match(/<text x="([\d.]+)" y="([\d.]+)"( text-anchor="end")?[^>]*>Stryker</);
  assert.ok(t, "destination label drawn");
  const x = +t[1], y = +t[2], w = 6 + 7 * 9, x0 = t[3] ? x - w : x;
  assert.ok(x0 + w < cx - 13 || x0 > cx + 13 || y < cy - 13 || y - 16 > cy + 13, `label box clear of the car: label ${x0},${y} car ${cx},${cy}`);
  assert.ok(svg.includes(">Kalispell<"));
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /navMockText\(/); assert.doesNotMatch(app, /\$\("navbig"\)\.textContent = A\.mockGo/);
});

test("U5 (7f): compact recorded-data line on the pill; full sentence elsewhere", () => {
  const ev = { id: "us-wa-chelan-hills-2026-07-04", as_of: "2026-07-05T04:30:00Z", tz: "America/Los_Angeles" };
  for (const lang of LANGS) {
    const a = I18N_AMB[lang];
    const p = A.presentation(view(snap("NONE"), lang), snap("NONE"), "ok", { minimizedRank: -1 }, { event: ev });
    assert.equal(p.mode, "pill"); assert.equal(p.event, a.recShort, lang);
    assert.ok(A.overlayHtml(p).includes(`<div class="evt">${A.ambEsc(a.recShort)}</div>`));
    assert.ok(a.recShort.length <= 45 && a.liveShort.length <= 45, `${lang}: one line`);
    assert.equal(A.eventShort({ id: "live", kind: "live" }, I18N[lang]), a.liveShort);
    const w = A.presentation(view(snap("WARNING"), lang), snap("WARNING"), "ok", { minimizedRank: -1 }, { event: ev });
    assert.equal(w.event, A.eventLine(ev, lang, I18N[lang]), `${lang}: the panel keeps the full sentence`);
  }
  assert.match(css(), /#overlay\[data-mode="pill"\] \.evt\{white-space:nowrap;/);
});

test("U6: de-escalation hold is explained on the card, the panel and the detail banner", () => {
  const far = { ...fire, where: "vehicle", distance_km: 70.5, reason: "FIRE_IN_REGION" };
  for (const lang of LANGS) {
    for (const level of ["WATCH", "WARNING"]) {
      const s = snap(level, { threat: { hazards: [far] }, alert: { pending_deescalation: "ADVISORY" } }), v = view(s, lang);
      const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
      const want = I18N[lang].lowering.replace("{L}", I18N[lang].level.ADVISORY);
      assert.equal(p.level, level, `${lang}: the level is unchanged`);
      assert.ok(p.notices.includes(want), `${lang} ${level}: ${p.notices}`);
      assert.ok(A.overlayHtml(p).includes(`<div class="note">${A.ambEsc(want)}</div>`));
      const b = A.detailBanner(v, s, {});
      assert.equal(b.why, want, `${lang}: no held reason next to a contradicting headline`);
    }
    const s = snap("WARNING"), b = A.detailBanner(view(s, lang), s, {});
    assert.equal(b.why, I18N[lang].reason.FIRE_ON_ROUTE_AHEAD, `${lang}: reason as before without a hold`);
    assert.ok(!A.presentation(view(s, lang), s, "ok", { minimizedRank: -1 }, {}).notices.length);
  }
});

test("U7: detail hazard group header keeps the icon next to the name", () => {
  const c = css();
  assert.match(c, /#hz div\{display:flex;justify-content:space-between/, "the generic row rule this overrides");
  assert.match(c, /#hz \.hzgrp \.nm\{[^}]*justify-content:flex-start/);
});

const lum = (h) => { const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255).map((x) => (x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
test("U8: detail banner text is solid and >= 4.5:1 on every level colour", () => {
  const c = readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  assert.doesNotMatch(c, /#banner \.(why|lk)\{[^}]*opacity/, "no translucent banner text");
  const fg = c.match(/#banner\{[^}]*color:(#[0-9a-fA-F]{6})/)[1];
  const vars = Object.fromEntries([...c.matchAll(/--(NONE|ADVISORY|WATCH|WARNING|EVACUATE|UNKNOWN):(#[0-9a-fA-F]{6})/g)].map((m) => [m[1], m[2]]));
  for (const lv of ["NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE", "UNKNOWN"]) {
    const own = c.match(new RegExp(`\\.${lv}\\{[^}]*color:(#[0-9a-fA-F]{6})`));
    const bgm = c.match(new RegExp(`\\.${lv}\\{background:(#[0-9a-fA-F]{6}|var\\(--${lv}\\))`));
    const bg = bgm[1].startsWith("var") ? vars[lv] : bgm[1];
    const r = ratio(own ? own[1] : fg, bg);
    assert.ok(r >= 4.5, `${lv}: ${own ? own[1] : fg} on ${bg} = ${r.toFixed(2)}:1`);
  }
});

test("U9: card and panel fit: fixed shortening order that never removes safety or label lines", () => {
  assert.deepEqual(A.OVERLAY_FIT_STEPS, ["evt-short", ".cav", ".count", ".row:not(.route)", ".issuer"]);
  for (const keep of [".lv", ".headline", ".action", ".safety", ".note", ".off", ".proto", ".btns"]) {
    assert.ok(A.OVERLAY_FIT_KEEP.includes(keep));
    assert.ok(!A.OVERLAY_FIT_STEPS.some((s) => s === keep || s.startsWith(keep + ":")), `${keep} is never removed`);
  }
  /* every step names something the overlay really renders */
  const s = snap("WARNING", { threat: { hazards: [{ ...fire, id: "firms:N20:1", kind: "fire" }] }, alert: { pending_deescalation: "WATCH" } }), p = A.presentation(view(s), s, "ok", { minimizedRank: -1 }, { event: { id: "x", as_of: "2026-07-05T04:30:00Z" } });
  const html = A.overlayHtml(p);
  for (const c of ["cav", "count", "evt", "off", "proto", "note"]) assert.ok(html.includes(`class="${c}"`), c);
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /fitOverlay\(eventShort\(st\.event, v\.T\)\)/);
  assert.match(app, /d\.className = "note"; d\.textContent = v\.fireNote/, "the detail view shows the satellite caveat");
  assert.match(app, /fitLog\(\);\n\s*fitSide\(T\);/, "detail side column: whole items only, after the log fit");
});

test("U10: detail data line in the screen language", () => {
  const d = { state: "fresh", source: "network", age: 68 };
  assert.equal(A.dataLine(d, I18N.en), "Hazard data: up to date · online · age 68 s");
  assert.equal(A.dataLine(d, I18N.fr), "Données: à jour · en ligne · âge 68 s");
  assert.equal(A.dataLine(d, I18N.es), "Datos: actualizados · en línea · edad 68 s");
  assert.equal(A.dataLine({ state: "stale", source: "cache", age: -1 }, I18N.en), "Hazard data: out of date · cached (offline)");
  for (const lang of LANGS) for (const k of ["fresh", "stale", "missing", "empty"]) assert.ok(I18N[lang].dataState[k], `${lang} dataState.${k}`);
  for (const lang of LANGS) for (const k of ["network", "cache", "none"]) assert.ok(I18N[lang].dataSource[k], `${lang} dataSource.${k}`);
  assert.doesNotMatch(readFileSync(new URL("../src/app.js", import.meta.url), "utf8"), /\$\{hz\.state\}/);
});

test("U11: no '0 min' ages: offline pill and grey card say 'less than 1 min'", () => {
  for (const lang of LANGS) {
    const a = I18N_AMB[lang];
    const off = snap("NONE", { threat: { data_age_s: 20 }, hazards: { online: false, source: "cache", age_s: 20 } });
    const p = A.presentation(view(off, lang), off, "ok", { minimizedRank: -1 }, {});
    assert.equal(p.sub, a.offlineNow, lang); assert.doesNotMatch(p.sub, /\b0 min/);
    const g = snap("NONE", { threat: { data_age_s: 20 }, alert: { data: "unavailable", data_reason: "NO_GPS_FIX" } });
    const q = A.presentation(view(g, lang), g, "ok", { minimizedRank: -1 }, {});
    assert.equal(q.mode, "grey"); assert.equal(q.age, a.lastUpdateNow, lang);
    const old = snap("NONE", { threat: { data_age_s: 180 }, hazards: { online: false, source: "cache", age_s: 180 } });
    assert.equal(A.presentation(view(old, lang), old, "ok", { minimizedRank: -1 }, {}).sub, a.offline.replace("{N}", "3"));
  }
});

test("U12: official-orders line styled the same on grey, card and panel", () => {
  const c = css();
  assert.match(c, /\.card \.off,\.panel \.off\{font-size:16px;font-weight:700;margin-top:8px\}/);
  assert.match(c, /\.grey \.off\{font-size:16px;font-weight:700;margin-top:8px\}/);
});

test("U13: detail-view touch targets >= 60 px; map at the row's real height", () => {
  const c = css();
  assert.match(c, /#detail\{[^}]*grid-template-rows:68px 1fr auto/);
  assert.match(c, /#back\{min-height:60px;/);
  assert.match(c, /#covbtn\{min-height:60px\}/);
  assert.match(c, /#detail header \.langs button\{min-height:60px;min-width:60px\}/);
  assert.match(c, /#coverage \.ctry button\{min-height:60px;min-width:60px;/);
  assert.match(c, /\.btns button\{min-height:60px;/, "overlay buttons unchanged");
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /const mh = Math\.round\(\$\("map"\)\.clientHeight\) \|\| 622;/);
  assert.doesNotMatch(app, /800, 646/);
});

test("U14: What we monitor keeps its own click handler", () => {
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8"), tpl = readFileSync(new URL("../src/index.tpl.html", import.meta.url), "utf8");
  assert.match(tpl, /<span class="langs"><button id="covbtn">/, "covbtn shares the .langs styling");
  assert.doesNotMatch(app, /querySelectorAll\("\.langs button"\)/, "every .langs loop is limited to language buttons");
  assert.equal((app.match(/querySelectorAll\("\.langs button\[data-l\]"\)/g) || []).length, 2);
  /* run the BUILT page script (build/www/index.html, as harness.mjs does) against a tiny DOM: clicking covbtn opens the
   * coverage panel and keeps the language */
  const html = readFileSync(new URL("../../build/www/index.html", import.meta.url), "utf8");
  class El {
    constructor(id) { this.id = id; this.dataset = {}; this.style = {}; this.children = []; this.className = ""; this.textContent = ""; this._h = ""; }
    set innerHTML(h) { this._h = h; this.children = [...h.matchAll(/<(div|span)\b/g)].map(() => new El()); } get innerHTML() { return this._h; }
    get firstChild() { return this.children[0] || (this.children[0] = new El()); } get parentElement() { return new El(); }
    setAttribute() {} remove() {} replaceChildren(...c) { this.children = c; } appendChild(c) { this.children.push(c); }
    getBoundingClientRect() { return { width: 0, height: 0, bottom: 0 }; } querySelector() { return null; } querySelectorAll() { return []; }
  }
  const els = {}, el = (id) => (els[id] ??= new El(id));
  el("hmi-data").textContent = html.match(/<script type="application\/json" id="hmi-data">([\s\S]*?)<\/script>/)[1];
  const langBtns = ["en", "fr", "es"].map((l) => ({ dataset: { l }, className: "" }));
  const all = [el("covbtn"), ...langBtns], root = { lang: "" };
  const ctx = { document: { getElementById: el, createElement: () => el(Math.random()), querySelectorAll: (q) => (q === ".langs button" ? all : q === ".langs button[data-l]" ? langBtns : []), documentElement: root },
    localStorage: { getItem: () => null, setItem() {} }, innerWidth: 1280, innerHeight: 720, addEventListener() {}, setTimeout() {}, setInterval() {}, location: { host: "x" },
    WebSocket: class { constructor() { this.readyState = 0; } close() {} }, fetch: async () => ({ ok: false }), console, Intl, Date, Math, JSON };
  ctx.window = ctx;
  const vm = require("node:vm"); vm.createContext(ctx);
  vm.runInContext(html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/)[1], ctx);
  el("covbtn").onclick();
  assert.equal(el("coverage").className, "open", "coverage panel opened");
  assert.equal(root.lang, "en", "language unchanged");
});

test("U15: air-quality squares outlined for >= 3:1 against the map", () => {
  const { renderMap } = require("../src/map.js");
  const svg = renderMap({ features: [{ id: "a", kind: "aqi", sev: 1, geom: { type: "Point", coordinates: [-114.3, 48.2] } }] }, null, [], 800, 600, {});
  const m = svg.match(/<rect x="[\d.]+" y="[\d.]+" width="7" height="7" fill="(#[0-9a-f]{6})" stroke="(#[0-9a-f]{6})"/);
  assert.ok(m, svg.slice(-400));
  assert.ok(ratio(m[2], "#1b2329") >= 3, `outline ${m[2]}: ${ratio(m[2], "#1b2329").toFixed(2)}:1`);
  assert.ok(ratio(m[1], "#1b2329") < 3, "the fill alone would not be enough (why the outline exists)");
});

test("U16: connection-lost bar below the detail header", () => {
  const c = css(), top = +c.match(/#lost\{[^}]*top:(\d+)px/)[1], head = +c.match(/#detail\{[^}]*grid-template-rows:(\d+)px/)[1];
  assert.ok(top >= head, `bar top ${top}px, header ${head}px`);
});

test("U17: no endless animation on the screen", () => {
  const c = css();
  assert.doesNotMatch(c, /animation:[^;}]*infinite/);
  assert.match(c, /#banner\.urgent\{animation:pulse 1\.2s ease-in-out 3\}/);
});

test("U18: nearby list never says 'none' while hazard data is unavailable", () => {
  for (const lang of LANGS) {
    const s = snap("NONE", { alert: { data: "unavailable", data_reason: "NO_HAZARD_DATA", kind: "DATA_UNAVAILABLE" } }), v = view(s, lang);
    const n = A.nearbySummary(v, I18N[lang]);
    assert.equal(n.none, I18N[lang].nearUnknown, lang);
    assert.notEqual(n.none, I18N[lang].noneNear);
    assert.equal(A.nearbySummary(view(snap("NONE"), lang), I18N[lang]).none, I18N[lang].noneNear, `${lang}: fresh data`);
  }
});

test("U19: detail alert log keeps whole rows above the column's and the card's bottom padding", () => {
  /* run fitLog from app.js on stub boxes: side bottom 700 px, side padding 12, card padding 10 -> last row must end <= 678 */
  const src = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  const fn = src.slice(src.indexOf("function fitLog()"), src.indexOf("function fitSide("));
  const box = (bottom) => ({ getBoundingClientRect: () => ({ bottom }) });
  const card = { style: { display: "" }, pb: "10px" };
  const rows = [588, 611, 634, 657, 680, 703].map((b) => ({ ...box(b), remove() { log.children.splice(log.children.indexOf(this), 1); } }));
  const log = { parentElement: card, children: rows, getBoundingClientRect: () => ({ bottom: 703 }) };
  const side = { clientHeight: 600, pb: "12px", ...box(700) };
  const run = new Function("$", "getComputedStyle", fn + "; fitLog();");
  run((id) => ({ side, log })[id], (el) => ({ paddingBottom: el.pb || "0px" }));
  assert.deepEqual(log.children.map((r) => r.getBoundingClientRect().bottom), [588, 611, 634, 657], "the row ending at 680 px would touch the card's edge");
  assert.equal(card.style.display, "");
});

test("U20: map key rows grow with a wrapped label (ES 'Incendio informado por los servicios')", () => {
  const rule = (css().match(/#map \.legend \.li\{[^}]*\}/) || [""])[0];
  assert.match(rule, /min-height:24px/);
  assert.doesNotMatch(rule, /(^|[{;])height:/, "a fixed row height lets a two-line label overlap the next row");
});

test("U21: WARNING panel held with no hazard left nearby shows no '0 hazards nearby · time unknown' row", () => {
  for (const lang of LANGS) {
    const s = snap("WARNING", { threat: { hazards: [] }, alert: { pending_deescalation: "ADVISORY" } }), v = view(s, lang);
    const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
    assert.equal(p.mode, "panel");
    assert.equal(p.count, "", `${lang}: ${p.count}`);
    assert.ok(!A.overlayHtml(p).includes('class="count"'), `${lang}: no empty count row`);
  }
});

test("U22: hold notice when the alert is ending says so, not 'Lowering to No known hazard'", () => {
  for (const lang of LANGS) {
    const far = { ...fire, where: "vehicle", distance_km: 70.5, reason: "FIRE_IN_REGION" };   // a hazard is still listed (U29: none left)
    const s = snap("WARNING", { threat: { hazards: [far] }, alert: { pending_deescalation: "NONE" } }), v = view(s, lang);
    const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
    assert.ok(I18N[lang].loweringNone, lang);
    assert.ok(p.notices.includes(I18N[lang].loweringNone), `${lang}: ${p.notices}`);
    assert.ok(!p.notices.some((n) => n.includes(I18N[lang].level.NONE)), `${lang}: ${p.notices}`);
    assert.equal(A.detailBanner(v, s, {}).why, I18N[lang].loweringNone);
  }
});

test("U23 (O1): driving back on the recommended way back says keep going, not 'turn back' again", () => {
  const OPT = JSON.parse(readFileSync(new URL("../data/option_names.json", import.meta.url), "utf8"));
  const tb = { id: "turn-back", label: "Turn back the way you came (US-97 south, then US-2 west)", status: "ALTERNATIVE" };
  const mk = (level, direction, route, extraHz = {}) => snap(level, { threat: { direction, route, hazards: [{ ...fire, where: "planned_route", ...extraHz }] } });
  const ex = { optionNames: OPT };
  for (const lang of LANGS) {
    const A = I18N[lang].amb;
    for (const [level, status, want, row] of [["WARNING", "ALTERNATIVE", A.actOnAlt, A.routeOnAlt], ["EVACUATE", "BEST_AVAILABLE", A.actOnBest, A.routeOnBest]]) {
      const s = mk(level, "reverse", { ...tb, status }), v = view(s, lang);
      const p = A_.presentation(v, s, "ok", { minimizedRank: -1 }, ex);
      assert.equal(p.action, want, `${lang} ${level}`);
      assert.equal(A_.detailRoute(v, s, ex).action, want, `${lang} ${level}: detail route card`);
      const w = mk("WATCH", "reverse", { ...tb, status }), c = A_.presentation(view(w, lang), w, "ok", { minimizedRank: -1 }, ex);   // WATCH card: the route row
      assert.equal(c.mode, "card", `${lang}: WATCH card`);
      assert.ok(String(c.routeRow).includes(row), `${lang} ${status}: card route row ${c.routeRow}`);
    }
    // forward: the recommendation is still "turn back"
    const f = mk("WARNING", "forward", tb), pf = A_.presentation(view(f, lang), f, "ok", { minimizedRank: -1 }, ex);
    assert.equal(pf.action, A.actAlt.replace("{L}", OPT["us97-chelan/turn-back"][lang]), `${lang}: forward unchanged`);
    // reverse, but the recommended option is not the way back (Montana 'north-eureka'): unchanged
    const n = snap("WARNING", { threat: { direction: "reverse", route_planned: "us93-north", route: { id: "north-eureka", label: "x", status: "ALTERNATIVE" }, hazards: [fire] } });
    assert.equal(A_.presentation(view(n, lang), n, "ok", { minimizedRank: -1 }, ex).action, A.actAlt.replace("{L}", OPT["us93-north/north-eureka"][lang]), `${lang}: other option unchanged`);
  }
  for (const k of ["us93-north/return-kalispell", "hwy5-coquihalla/return-vancouver", "us97-chelan/turn-back"]) assert.equal(OPT[k].way_back, true, k);
  assert.ok(!OPT["us93-north/north-eureka"].way_back && !OPT["hwy5-coquihalla/hwy1-fraser-canyon"].way_back);
});

test("U24 (D1): a fire area's time uses its source's meaning, the same words on the card and in the detail view", () => {
  /* WFIGS poly_PolygonDateTime: "the date time that the polygon data was captured" -> mapped. CWFIS FIRSTDATE -> first detected. */
  for (const lang of LANGS) {
    const T = I18N[lang];
    for (const [id, card, det] of [["wfigs:X", "rowMapped", "fire_perimeter_mapped"], ["cwfis:7", "rowFirstDet", "fire_perimeter"]]) {
      const hz = { ...fire, id, level: "ADVISORY", where: "vehicle", reason: "FIRE_IN_REGION", distance_km: 75, age_min: 496 };
      const s = snap("ADVISORY", { threat: { hazards: [hz] } }), v = view(s, lang);
      const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
      const age = T.dur.h.replace("{H}", "8").replace("{M}", "16");
      assert.ok(p.rows.includes(T.amb[card].replace("{A}", age)), `${lang} ${id}: card ${p.rows}`);
      assert.ok(!p.rows.some((r) => r.startsWith(T.amb.rowObserved.split("{A}")[0])), `${lang} ${id}: not 'Observed'`);
      const d = v.hazards[0].age;
      assert.equal(d, T.ago[det].replace("{A}", age), `${lang} ${id}: detail`);
      const word = lang === "en" ? (card === "rowMapped" ? "mapped" : "first detected") : lang === "fr" ? (card === "rowMapped" ? "cartographiée" : "détectée") : (card === "rowMapped" ? "cartografiada" : "detectada");
      assert.ok(p.rows.join(" ").includes(word) && d.includes(word), `${lang} ${id}: same word '${word}' on both`);
    }
  }
});

test("U25: EVACUATE has its own, more urgent sound, distinct from WARNING; alertd still decides when", () => {
  const T = A.AMB_TONES, al = (level, priority, sound = true) => ({ level, priority, sound, alert: true });
  assert.equal(A.alertSound(al("EVACUATE", "urgent")), "evacuate");
  assert.equal(A.alertSound(al("WARNING", "urgent")), "urgent");
  assert.equal(A.alertSound(al("WATCH", "caution")), "tone");
  assert.equal(A.alertSound(al("EVACUATE", "urgent", false)), "none", "alertd said no sound: none");
  assert.equal(A.alertSound(al("ADVISORY", "info")), "none");
  const ev = T.evacuate, wa = T.urgent;
  assert.notDeepEqual(ev.f, wa.f, "different tones");
  assert.ok(ev.f.length > wa.f.length && ev.step < wa.step, "more tones, faster: more urgent");
  assert.ok(new Set(ev.f).size > 1, "alternating pitch");
  for (const lang of LANGS) {
    const s = snap("EVACUATE"), w = snap("WARNING");
    assert.equal(A.presentation(view(s, lang), s, "ok", { minimizedRank: -1 }, {}).sound, "evacuate");
    assert.equal(A.presentation(view(w, lang), w, "ok", { minimizedRank: -1 }, {}).sound, "urgent");
  }
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /alertTrack\(st\.track, al\)/, "the page asks alertTrack which record sounds");
  assert.match(app, /beep\(r\.sound\)/, "and plays the pattern alertSound picks for it");
  assert.match(readFileSync(new URL("../src/ambient.js", import.meta.url), "utf8"), /out\.sound = alertSound\(al\)/);
  assert.match(app, /AMB_TONES\[kind\]/);
});

test("U26: grey has one behaviour everywhere: one neutral tone when the screen turns grey", () => {
  const T = A.AMB_TONES;
  assert.equal(A.greySound("pill", "grey"), "grey");
  assert.equal(A.greySound("panel", "grey"), "grey");
  assert.equal(A.greySound("grey", "grey"), "none", "no repeat while it stays grey");
  assert.equal(A.greySound(undefined, "grey"), "none", "not on the first screen of the page");
  assert.equal(A.greySound("grey", "pill"), "none");
  // alertd's DATA_UNAVAILABLE (caution) no longer plays the WATCH tone: the grey tone is the only one
  assert.equal(A.alertSound({ kind: "DATA_UNAVAILABLE", level: "NONE", priority: "caution", sound: true, alert: true }), "none");
  assert.equal(A.alertSound({ kind: "ESCALATION", level: "WATCH", priority: "caution", sound: true, alert: true }), "tone");
  // neutral: distinct from every alert pattern, one tone
  assert.equal(T.grey.f.length, 1);
  for (const k of ["tone", "urgent", "evacuate"]) assert.ok(!T[k].f.includes(T.grey.f[0]), `grey differs from ${k}`);
  const app = readFileSync(new URL("../src/app.js", import.meta.url), "utf8");
  assert.match(app, /greySound\(st\.lastMode, p\.mode\)/, "the page plays it on the overlay's mode change, for every cause");
});

test("U27: one label for one action: 'Details' on cards and panels", () => {
  for (const lang of LANGS) {
    const D = I18N[lang].amb.details;
    for (const level of ["ADVISORY", "WATCH", "WARNING", "EVACUATE"]) {
      const s = snap(level), p = A.presentation(view(s, lang), s, "ok", { minimizedRank: -1 }, {});
      const b = p.buttons.find((x) => x.id === "map" || x.id === "details");
      assert.equal(b.label, D, `${lang} ${level}`);
    }
    const m = snap("WARNING"), c = A.presentation(view(m, lang), m, "ok", { minimizedRank: 3 }, {});
    assert.equal(c.buttons[0].label, D, `${lang}: minimized card`);
    assert.equal(I18N[lang].amb.showMap, undefined, `${lang}: no second name left`);
  }
});

test("U28: the distance is shown once on WATCH and WARNING (card, minimized card and panel)", () => {
  const near = { ...fire, distance_km: 0, along_km: 91.4, where: "route_ahead" };
  for (const lang of LANGS) {
    const cases = [["WATCH", -1], ["WARNING", -1], ["WARNING", 3], ["EVACUATE", 4]];
    for (const [level, rank] of cases) {
      const s = snap(level, { threat: { hazards: [{ ...near, level }] } }), p = A.presentation(view(s, lang), s, "ok", { minimizedRank: rank }, {});
      const text = A.overlayHtml(p).replace(/<[^>]+>/g, " ");
      const n = (text.match(/\b91\s?km\b/g) || []).length;
      assert.equal(n, 1, `${lang} ${level} ${p.mode}${p.compact ? " (minimized)" : ""}: distance ${n}× in ${text.replace(/\s+/g, " ").slice(0, 200)}`);
    }
  }
});

test("U29: during a hold with no hazard left, the headline says the alert is ending, not 'Hazard nearby'", () => {
  for (const lang of LANGS) {
    const A_ = I18N[lang].amb;
    // pending NONE: the alert is ending -> headline says so, once (no repeated notice), on the panel and in the detail banner
    const s = snap("WARNING", { threat: { hazards: [] }, alert: { pending_deescalation: "NONE" } }), v = view(s, lang);
    const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
    assert.equal(p.level, "WARNING", `${lang}: the level is unchanged (alertd holds it)`);
    assert.equal(p.headline, A_.holdEnding, lang);
    assert.ok(!p.headline.includes(A_.head.x), `${lang}: not '${A_.head.x}'`);
    assert.ok(!p.notices.includes(I18N[lang].loweringNone), `${lang}: not said twice`);
    const b = A.detailBanner(v, s, {});
    assert.equal(b.msg, A_.holdEnding, `${lang}: detail banner`); assert.equal(b.why, "");
    // minimized card too
    assert.equal(A.presentation(v, s, "ok", { minimizedRank: 3 }, {}).headline, A_.holdEnding, `${lang}: minimized`);
    // stepping down to a lower level with nothing left nearby: says so, and the lowering notice stays
    const s2 = snap("WARNING", { threat: { hazards: [] }, alert: { pending_deescalation: "ADVISORY" } }), v2 = view(s2, lang);
    const p2 = A.presentation(v2, s2, "ok", { minimizedRank: -1 }, {});
    assert.equal(p2.headline, A_.holdNoHazard, lang);
    assert.ok(p2.notices.includes(I18N[lang].lowering.replace("{L}", I18N[lang].level.ADVISORY)), lang);
    // no hold: unchanged
    const s3 = snap("WARNING"), p3 = A.presentation(view(s3, lang), s3, "ok", { minimizedRank: -1 }, {});
    assert.notEqual(p3.headline, A_.holdEnding);
  }
});

test("U30 (live page): no planned route -> 'No route planned', the chosen point on the map; the car path is unchanged", () => {
  const { renderMap, mapLegendItems } = require("../src/map.js");
  const vehicle = { ...fire, where: "vehicle", distance_km: 2.1, along_km: undefined, reason: "FIRE_NEAR_VEHICLE" };
  // what riskd's core gives with no route: route_planned "", route not evaluated (site/core, kc_eval)
  const noRoute = (level) => snap(level, { threat: { route_planned: "", route_km: -1, hazards: level === "NONE" ? [] : [{ ...vehicle, level }],
                                                     route: { id: "", label: "", status: "NOT_EVALUATED" } } });
  const pos = [-120.2, 47.9];
  const liveView = (s, lang) => buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading: "unknown", livePos: pos });
  for (const lang of LANGS) {
    const Am = I18N[lang].amb;
    for (const level of ["WATCH", "WARNING", "EVACUATE"]) {
      const s = noRoute(level), v = liveView(s, lang), p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
      const text = A.overlayHtml(p).replace(/<[^>]+>/g, " ");
      assert.ok(!text.includes(Am.actClear), `${lang} ${level}: never 'route ahead is clear' without a route: ${text.slice(0, 160)}`);
      if (p.mode === "panel") assert.ok(text.includes(Am.actNotPlanned), `${lang} ${level}: panel action`);
      else assert.ok(text.includes(Am.rowRoute.replace("{S}", Am.routeNotPlanned)), `${lang} ${level}: card route row`);
      assert.equal(A.detailRoute(v, s, {}).action, Am.actNotPlanned, `${lang} ${level}: detail route card`);
    }
    assert.equal(A.navMockText(undefined, 0, "unknown", Am, true), Am.mockNoRoute, `${lang}: nav mock`);
    assert.ok(I18N[lang].legend.here, `${lang}: map key`);
  }
  // map: the chosen point (no direction arrow), fitted around it, with the map key entry
  const v = liveView(noRoute("WARNING"), "en");
  assert.deepEqual(v.map.car, { p: pos, heading: 0, here: true });
  assert.deepEqual(mapLegendItems(v.map), ["here"]);
  const svg = renderMap(v.map, null, [], 1204, 720, {});
  assert.match(svg, /<circle r="8" fill="#4aa3ff"/);
  assert.doesNotMatch(svg, /M0 -11 L8 9/, "no car arrow");
  const km = Number(svg.match(/>(\d+) km</)[1]);
  assert.ok(km <= 50, `scale fits the area around the point, not the continent: ${km} km`);
  // the car: route_planned is always set; the live position is ignored and nothing changes
  for (const lang of LANGS) {
    const s = snap("WARNING", { threat: { route: { id: "x", label: "Continue", status: "CURRENT_ROUTE_CLEAR" } } });
    const a = buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading: "forward" });
    const b = buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading: "forward", livePos: pos });
    assert.deepEqual(b.map, a.map, `${lang}: no position from the page on the car`);
    assert.equal(a.noRoute, false);
    assert.equal(A.detailRoute(a, s, {}).action, I18N[lang].amb.actClear, `${lang}: car wording unchanged`);
    assert.equal(A.navMockText(10, 100, "forward", I18N[lang].amb, a.noRoute), I18N[lang].amb.mockGo);
  }
  // no threat yet (riskd not started): not the live mode
  assert.equal(buildView({}, null, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null, { livePos: pos }).map.car, null);
});

test("U31: on the way back the mock navigation card names the road back, not the outbound line under 'Heading back'", () => {
  const names = JSON.parse(readFileSync(new URL("../data/route_names.json", import.meta.url), "utf8")); delete names._note;
  for (const [id, n] of Object.entries(names)) for (const lang of LANGS) {
    const Am = I18N[lang].amb;
    assert.ok(n.back && n.back[lang], `${id} ${lang}: a name for the way back`);
    // the line and the big text follow the same heading signal
    assert.equal(A.navMockText(10, 100, "reverse", Am), Am.mockBack);
    assert.equal(A.navRouteText(n, "reverse", lang), n.back[lang], `${id} ${lang}: back`);
    assert.notEqual(A.navRouteText(n, "reverse", lang), n[lang], `${id} ${lang}: not the outbound line`);
    assert.equal(A.navRouteText(n, "forward", lang), n[lang], `${id} ${lang}: outbound unchanged`);
    assert.equal(A.navRouteText(n, "unknown", lang), n[lang]);
    assert.equal(A.navRouteText(n, "forward", lang, true), "", "no route planned: no line");
  }
  assert.equal(names["us97-chelan"].back.en, "US-97 south, then US-2 west");
  // the page uses it
  assert.match(readFileSync(new URL("../src/app.js", import.meta.url), "utf8"), /\$\("navroute"\)\.textContent = navRouteText\(/);
});
