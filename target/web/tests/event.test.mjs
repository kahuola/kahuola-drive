// Real past event scenario (2026-12-03). Expected results written BEFORE the code:
//  E1 every overlay mode (pill, card, panel, grey) shows the event line when the bundle carries `event`:
//     "Hazard data is real, recorded for <as_of in the event's time zone>. The vehicle drive is simulated." (EN/FR/ES);
//     the date is the event's local date (4 July 2026, not the UTC 5 July);
//  E2 before the bundle arrives, hazardd's status `event` id alone still gives a line (without the date);
//  E3 no event -> no event line anywhere (the Dec 2 fixtures and live data are unchanged);
//  E4 the start-up card and the detail view (eventDetail) carry the same line;
//  E5 "What we monitor": recorded sources say "recorded for <date>" (never "updated 5 months ago"); sources not in the
//     recording say so (not "no data", not a problem); without an event the lines are unchanged;
//  E6 the text is escaped and fits (no word wider than the 420 px card at 16 px).
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const { buildView } = require("../src/model.js");
const A = require("../src/ambient.js");

const EVENT = { id: "us-wa-chelan-hills-2026-07-04", label: "Chelan Hills Fire, Douglas County, WA (US-97), 4 July 2026",
  as_of: "2026-07-05T04:30:00.000Z", tz: "America/Los_Angeles", sources: ["firms", "wfigs", "hms", "airnow"] };
const fire = { id: "firms:x", kind: "fire", severity: 3, level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", where: "route_ahead", distance_km: 0.2, along_km: 6, age_min: 394 };
const threat = (level, extra = {}) => ({ level, reason: level === "NONE" ? "NO_THREAT_FOUND" : "FIRE_ON_ROUTE_AHEAD", data_state: "fresh", data_age_s: 30,
  route_planned: "us97-chelan", route_km: 40, hazards: level === "NONE" ? [] : [fire], sources_degraded: [],
  route: { id: "turn-back", label: "Turn back the way you came (US-97 south, then US-2 west)", status: "ALTERNATIVE" }, ...extra });
const alert = (level) => ({ id: 3, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level, last_known: false, data: "ok", data_reason: "", reason: "x", message: { en: "x" }, recent: [] });
const hz = (extra = {}) => ({ state: "fresh", stale: false, online: true, source: "network", age_s: 30, ...extra });
const ROUTES = { byRouteId: {}, route_area: {} };
function P(level, { lang = "en", event = EVENT, status = {}, conn = "ok" } = {}) {
  const snap = { threat: threat(level), alert: alert(level), hazards: hz(status) };
  const v = buildView(snap, null, ROUTES, lang, conn, I18N, null);
  return A.presentation(v, snap, conn, { minimizedRank: -1 }, { event: A.eventOf(event ? { event } : null, snap) });
}

test("E1: every overlay mode carries the event line, local date, EN/FR/ES", () => {
  const want = { en: /^Hazard data is real, recorded for July 4, 2026.*9:30.*PM.*\. The vehicle drive is simulated\.$/,
                 fr: /^Données de danger réelles, enregistrées pour le 4 juillet 2026.*21:30.*\. Le trajet du véhicule est simulé\.$/,
                 es: /^Datos de peligro reales, registrados para el 4 de julio de 2026.*21:30.*\. El trayecto del vehículo es simulado\.$/ };
  for (const lang of ["en", "fr", "es"]) {
    for (const [level, mode] of [["NONE", "pill"], ["WATCH", "card"], ["WARNING", "panel"], ["EVACUATE", "panel"]]) {
      const p = P(level, { lang });
      assert.equal(p.mode, mode, `${lang} ${level}`);
      if (mode === "pill") { assert.equal(p.event, I18N_AMB[lang].recShort, `${lang}: UI review 7f, compact line on the pill`); continue; }
      assert.match(p.event, want[lang], `${lang} ${level}: ${p.event}`);
      assert.ok(A.overlayHtml(p).includes(`<div class="evt">${A.ambEsc(p.event)}</div>`), `${lang} ${level} html`);
    }
    const g = P("WARNING", { lang, conn: "lost" });
    assert.equal(g.mode, "grey"); assert.match(g.event, want[lang]);
    assert.ok(A.overlayHtml(g).includes('<div class="evt">'));
  }
});

test("E2: the status event id alone gives a line without a date", () => {
  const snap = { threat: threat("WARNING"), alert: alert("WARNING"), hazards: hz({ event: "us-wa-chelan-hills-2026-07-04" }) };
  const ev = A.eventOf(null, snap);
  assert.deepEqual(ev, { id: "us-wa-chelan-hills-2026-07-04" });
  const v = buildView(snap, null, ROUTES, "en", "ok", I18N, null);
  const p = A.presentation(v, snap, "ok", { minimizedRank: -1 }, { event: ev });
  assert.equal(p.event, "Hazard data is real (a recorded past event). The vehicle drive is simulated.");
});

test("E3: no event -> no event line, overlay HTML unchanged", () => {
  for (const level of ["NONE", "WATCH", "WARNING"]) {
    const p = P(level, { event: null });
    assert.equal(p.event || "", "");
    assert.ok(!A.overlayHtml(p).includes('class="evt"'));
  }
  assert.equal(A.eventOf({ features: [] }, { hazards: hz() }), null);
});

test("E4: start-up card and detail view carry the line", () => {
  for (const lang of ["en", "fr", "es"]) {
    const T = I18N[lang];
    const line = A.eventLine(EVENT, lang, T);
    const s = A.startupContent(T, EVENT, lang);
    assert.equal(s.event, line);
    assert.ok(A.startupHtml(s).includes(`<p class="evt">${A.ambEsc(line)}</p>`));
    assert.equal(A.eventDetail(EVENT, lang, T), line);
    assert.equal(A.startupContent(T).event || "", "", "no event -> no line");
    assert.ok(!A.startupHtml(A.startupContent(T)).includes('class="evt"'));
  }
});

test("E5: What we monitor: recorded vs not in this recording; unchanged without an event", () => {
  const T = I18N.en;
  const bundle = { event: EVENT, sources: {
    firms: { label: "NASA FIRMS VIIRS NOAA-20/21", status: "ok", fetched: "2026-07-05T04:30:00.000Z" },
    wfigs: { label: "NIFC WFIGS fire perimeters", status: "ok", fetched: "2026-07-05T04:30:00.000Z" },
    nws: { label: "NWS active alerts", status: "skipped", note: "not_in_recording", reason: "x" },
    nifc: { label: "NIFC incident reports (IRWIN)", status: "skipped", note: "not_in_recording", reason: "x" } } };   /* as the real event bundle (rules/4) */
  const m = A.coverageModel("US", bundle, Date.parse("2026-12-04T00:00:00Z"), T);
  const rows = m.groups.flatMap((g) => g.rows);
  const wf = rows.find((r) => r.id === "wildfire"), fl = rows.find((r) => r.id === "flood");
  assert.match(wf.sources[0], /^NASA FIRMS VIIRS NOAA-20\/21: recorded for July 4, 2026/);
  assert.ok(!/ago/.test(wf.sources.join(" ")), "never 'updated N ago' for recorded data");
  assert.equal(wf.sourceProblem, false);
  assert.equal(fl.sources[0], "NWS active alerts: not in this recording");
  assert.equal(fl.sourceProblem, false);
  assert.match(m.event, /^Hazard data is real, recorded for July 4, 2026/);
  const live = A.coverageModel("US", { sources: { firms: { label: "NASA FIRMS VIIRS NOAA-20/21", status: "ok", fetched: "2026-12-03T23:50:00Z" } } }, Date.parse("2026-12-04T00:00:00Z"), T);
  assert.match(live.groups.flatMap((g) => g.rows).find((r) => r.id === "wildfire").sources[0], /updated 10 min ago/);
  assert.equal(live.event || "", "");
});

test("E6: escaped, and fits the 420 px card at 16 px (FR/ES)", () => {
  const evil = { ...EVENT, tz: "America/Los_Angeles", as_of: "2026-07-05T04:30:00.000Z" };
  for (const lang of ["en", "fr", "es"]) {
    const line = A.eventLine(evil, lang, I18N[lang]);
    const longest = Math.max(...line.split(/\s+/).map((w) => w.length));
    assert.ok(longest * 16 * 0.62 < 420 - 36, `${lang}: longest word ${longest}`);
  }
  assert.ok(A.overlayHtml({ mode: "pill", variant: "ok", title: "t", sub: "s", event: "<b>&" }).includes("&lt;b&gt;&amp;"));
  assert.equal(A.eventLine({ id: "x", as_of: "not a date", tz: "Nowhere/Zone" }, "en", I18N.en), "Hazard data is real (a recorded past event). The vehicle drive is simulated.");
});

// V1 (release review): without a recorded event the screen still says what is recorded and what is simulated.
//  fixture mode -> "Hazard data is real, recorded on <date>. The vehicle drive is simulated." (EN/FR/ES);
//  live mode -> "Live hazard data. The vehicle drive is simulated."; no bundle and no event -> no line (E3).
test("V1: fixture and live bundles carry a recorded/simulated line on the overlay and start-up card", () => {
  const fx = A.eventOf({ mode: "fixture", fixture: { recordedAt: "2026-12-02T11:06:00Z" }, features: [] }, { hazards: hz() });
  const lv = A.eventOf({ mode: "live", features: [] }, { hazards: hz() });
  const SIM = { en: /simulated/, fr: /simulé/, es: /simulado/ }, REC = { en: /recorded on .*2026/, fr: /enregistrées le .*2026/, es: /registrados el .*2026/ };
  for (const lang of ["en", "fr", "es"]) {
    const f = A.eventLine(fx, lang, I18N[lang]), l = A.eventLine(lv, lang, I18N[lang]);
    assert.match(f, SIM[lang]); assert.match(f, REC[lang]);
    assert.match(l, SIM[lang]); assert.doesNotMatch(l, REC[lang]);
    assert.ok(A.startupContent(I18N[lang], fx, lang).event === f);
  }
  for (const level of ["NONE", "WATCH", "WARNING"]) {
    const p = P(level, { event: fx });
    assert.ok(A.overlayHtml(p).includes('class="evt"'), level);
  }
  assert.equal(A.eventOf({ features: [] }, { hazards: hz() }), null);
});
