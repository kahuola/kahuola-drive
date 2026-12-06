// Hazard categories on the HMI (docs/HAZARD_COVERAGE.md, tier (a) presentation only). Expected presentation per category
// written BEFORE the implementation: our category name, headline, icon and safety line sit NEXT TO the official name, never
// replace it; where our route guidance is wrong or risky the safety line comes above the route action and is at least as large.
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
const A = require("../src/ambient.js");
const css = readFileSync(new URL("../src/ambient.css", import.meta.url), "utf8");

// category -> [official event used in the test, EN category name, EN safety line, route fit, icon]
const EXPECT = {
  wildfire:     ["Red Flag Warning", "Wildfire", "Follow evacuation orders. Leave early, windows closed, headlights on.", "ok"],
  smoke:        ["Dense Smoke Advisory", "Smoke", "Close windows and recirculate air. Slow down in low visibility.", "na"],
  air_quality:  ["Air Quality Alert", "Poor air quality", "Close windows and recirculate air.", "na"],
  flood:        ["Flood Warning", "Flooding", "Avoid low roads. Never drive through water.", "risky"],
  flash_flood:  ["Flash Flood Warning", "Flash flood", "Move to higher ground now. Never drive through flowing water.", "wrong"],
  tornado:      ["Tornado Warning", "Tornado", "Do not try to outrun it. Get into a sturdy building now.", "wrong"],
  tropical:     ["Hurricane Warning", "Hurricane or tropical storm", "Follow official evacuation orders and routes. Do not drive in the storm.", "risky"],
  winter:       ["Winter Storm Warning", "Winter weather", "Delay travel if you can. Slow down; if stranded, stay in the vehicle.", "wrong"],
  wind:         ["Extreme Wind Warning", "Strong wind", "Slow down and watch for debris. In extreme wind, get into a sturdy building.", "na"],
  heat:         ["Extreme Heat Warning", "Extreme heat", "Never leave anyone in the vehicle. Carry water.", "na"],
  thunderstorm: ["Severe Thunderstorm Warning", "Severe thunderstorm", "Slow down. In hail or heavy rain, pull over away from trees and power lines.", "na"],
  visibility:   ["Dense Fog Advisory", "Low visibility", "Slow down, use low beams and keep your distance.", "na"],
  tsunami:      ["Tsunami Warning", "Tsunami", "Move inland or to high ground now. Leave the vehicle if traffic stops.", "wrong"],
  earthquake:   ["Earthquake Warning", "Earthquake", "Slow down and stop away from bridges and overpasses. Stay in the vehicle.", "wrong"],
  volcano:      ["Ashfall Warning", "Volcanic activity", "Avoid driving in ashfall. Near river valleys, move to high ground.", "risky"],
  landslide:    ["Avalanche Warning", "Landslide or avalanche", "Avoid the area and follow road closures.", "risky"],
  evacuation:   ["Evacuation Immediate", "Evacuation order", "Follow the official evacuation order and its routes first.", "risky"],
  shelter:      ["Shelter In Place Warning", "Shelter in place", "Get indoors now and stay there. Close windows and vents.", "wrong"],
  civil:        ["Civil Danger Warning", "Civil emergency", "Follow the instructions of local authorities.", "risky"],
  hazmat:       ["Hazardous Materials Warning", "Hazardous materials", "Follow the official order: shelter indoors or leave as directed. Close vents.", "wrong"],
  marine:       ["High Surf Warning", "Coastal or marine alert", "Stay away from the shore and beaches.", "na"],
  info:         ["Child Abduction Emergency", "Public information", "Information from authorities. No driving action needed.", "na"],
  other:        ["Special Weather Statement", "Other alert", "Read the official alert for instructions.", "na"],
};

const SOURCES = { nws: { label: "NWS active alerts", status: "ok", fetched: "2026-12-02T11:00:00Z" }, firms: { label: "NASA FIRMS VIIRS NOAA-20/21", status: "ok", fetched: "2026-12-02T11:00:00Z" },
  eccc: { label: "ECCC weather alerts (GeoMet)", status: "error", fetched: "2026-12-02T10:00:00Z" }, cwfis: { label: "CWFIS fire perimeters (NRCan)", status: "ok", fetched: "2026-12-02T09:00:00Z" },
  hms: { label: "NOAA HMS smoke polygons", status: "cached", fetched: "2026-12-02T11:30:00Z" }, airnow: { label: "AirNow reporting areas (file product)", status: "ok", fetched: "2026-12-02T11:00:00Z" },
  aqhi: { label: "Canada AQHI (GeoMet)", status: "skipped", fetched: "2026-12-02T11:00:00Z" } };
const feat = (id, props) => ({ type: "Feature", id, geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "weather_alert", source: "nws", severity: 4, ...props } });
const alert = (level) => ({ id: 3, kind: "ESCALATION", alert: true, priority: "urgent", level, last_known: false, data: "ok", data_reason: "", reason: "X", message: { en: "x" }, recent: [] });
function snapFor(level, hz, route = { status: "CURRENT_ROUTE_CLEAR", label: "Continue" }) {
  return { threat: { level, reason: hz.reason || "EXTREME_WEATHER_ALERT", data_state: "fresh", data_age_s: 60, route_planned: "us93-north", hazards: [hz], route, sources_degraded: [] },
           alert: alert(level), hazards: { state: "fresh", online: true, source: "network", age_s: 60 } };
}
function present(snap, bundle, lang = "en", ui = { minimizedRank: -1 }) {
  const v = buildView(snap, bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
  return A.presentation(v, snap, "ok", ui, { routeNames: { "us93-north": { en: "US-93 north", fr: "US-93 nord", es: "US-93 norte" } }, ...A.bundleIndex(bundle) });
}
const at = (html, s) => html.indexOf(A.ambEsc(s));

test("every category: official name verbatim + our icon, name, headline, safety line; order by route fit (WARNING panel)", () => {
  assert.deepEqual(Object.keys(EXPECT), A.HZ_CATEGORIES);
  for (const [cat, [event, name, safety, fit]] of Object.entries(EXPECT)) {
    const bundle = { sources: SOURCES, features: [feat("nws:1", { event, hazard_category: cat })] };
    const p = present(snapFor("WARNING", { id: "nws:1", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0, age_min: 20 }), bundle);
    assert.equal(p.mode, "panel", cat);
    assert.equal(p.category, cat); assert.equal(p.catIcon, cat); assert.equal(p.catName, name);
    assert.equal(p.officialName, `Official alert: ${event}`, `${cat}: official name shown as issued`);
    assert.equal(p.headline, `${name} · At your location`, cat);
    assert.equal(p.safety, safety, cat); assert.equal(p.routeFit, fit, cat); assert.equal(p.safetyFirst, fit !== "ok", cat);
    assert.equal(p.action, cat === "tsunami" ? "Route (not checked for high ground): US-93 north" : "Stay on US-93 north",
      `${cat}: route action still shown (tsunami: interim relabelled line, 2026-12-02)`);
    const html = A.overlayHtml(p);
    assert.ok(at(html, event) > 0, `${cat}: official name in the HTML`);
    assert.ok(html.includes(`data-cat="${cat}"`), `${cat}: category icon in the HTML`);
    if (fit === "ok") assert.ok(at(html, p.action) < at(html, safety), `${cat}: action then safety`);
    else assert.ok(at(html, safety) < at(html, p.action), `${cat}: safety line above the route action`);
  }
});

test("safety line is at least as prominent as the route action (CSS) when it comes first", () => {
  const px = (sel) => Number((css.match(new RegExp(sel.replace(/[.]/g, "\\.") + "\\{[^}]*font:[^;}]*?(\\d+)px")) || [])[1]);
  assert.ok(px(".panel .safety.first") >= px(".panel .action"), "panel: safety font >= action font");
  assert.ok(px(".card .safety.first") >= px(".card .route"), "card: safety font >= route row font");
});

test("WATCH card and ADVISORY card: official name + safety above the route row for risky categories", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:2", { event: "Flood Warning", hazard_category: "flood", severity: 3 })] };
  const w = present(snapFor("WATCH", { id: "nws:2", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 30 }, { status: "NOT_NEEDED" }), bundle);
  assert.equal(w.mode, "card"); assert.equal(w.officialName, "Official alert: Flood Warning"); assert.equal(w.headline, "Flooding · At your location");
  assert.equal(w.routeRow, "Your route: Clear ahead"); const h = A.overlayHtml(w);
  assert.ok(at(h, w.safety) < at(h, w.routeRow) && at(h, w.safety) > 0);
  const ad = present(snapFor("ADVISORY", { id: "nws:2", kind: "weather_alert", severity: 2, level: "ADVISORY", where: "vehicle", distance_km: 0, age_min: 30 }, { status: "NOT_NEEDED" }), bundle);
  assert.equal(ad.mode, "card"); assert.equal(ad.officialName, "Official alert: Flood Warning"); const ha = A.overlayHtml(ad);
  assert.ok(at(ha, ad.safety) > 0 && at(ha, ad.safety) < at(ha, ad.routeRow));
});

test("unknown event type: official name with the neutral icon, never dropped (with or without a Worker category)", () => {
  for (const props of [{ event: "Unlisted Event Statement", hazard_category: "other" }, { event: "Unlisted Event Statement" }, { event: "Unlisted Event Statement", hazard_hazard_category: "no_such_category" }]) {
    const bundle = { sources: SOURCES, features: [feat("nws:9", props)] };
    const p = present(snapFor("WATCH", { id: "nws:9", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 5 }), bundle);
    assert.equal(p.category, "other"); assert.equal(p.catIcon, "other"); assert.equal(p.officialName, "Official alert: Unlisted Event Statement");
    assert.equal(p.safety, "Read the official alert for instructions.");
    const rows = A.hazardRows(buildView(snapFor("WATCH", { id: "nws:9", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 5 }), bundle,
      { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null), A.bundleIndex(bundle), I18N.en);
    assert.equal(rows.length, 1); assert.equal(rows[0].officialName, "Official alert: Unlisted Event Statement"); assert.equal(rows[0].icon, "other");
  }
});

test("hazard missing from the bundle (not loaded yet): category from the kind, no crash, no official line invented", () => {
  const p = present(snapFor("WARNING", { id: "firms:x", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, age_min: 22 }), null);
  assert.equal(p.category, "wildfire"); assert.equal(p.officialName, ""); assert.equal(p.headline, "Fire detected 8 km from you");
  assert.equal(p.safetyFirst, false);
});

test("satellite/station data: source label as the official name; fire headline unchanged", () => {
  const bundle = { sources: SOURCES, features: [{ type: "Feature", id: "firms:a", geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "fire", source: "firms", severity: 2, hazard_category: "wildfire" } }] };
  const p = present(snapFor("WARNING", { id: "firms:a", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, age_min: 22 }), bundle);
  assert.equal(p.officialName, "Source: NASA FIRMS VIIRS NOAA-20/21"); assert.equal(p.headline, "Fire detected 8 km from you"); assert.equal(p.catIcon, "wildfire");
});

test("ECCC in French: the official French name as issued; Spanish keeps the official English name", () => {
  const bundle = { sources: SOURCES, features: [feat("eccc:1", { source: "eccc", event: "rainfall warning", event_fr: "avertissement de pluie", hazard_category: "flood", severity: 3 })] };
  const s = snapFor("WATCH", { id: "eccc:1", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 30 });
  assert.equal(present(s, bundle, "fr").officialName, "Alerte officielle : avertissement de pluie");
  assert.equal(present(s, bundle, "es").officialName, "Alerta oficial: rainfall warning");
  assert.equal(present(s, bundle, "en").officialName, "Official alert: rainfall warning");
});

test("detail-view hazard list: every hazard row has icon, official name, category, safety", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:1", { event: "Tornado Warning", hazard_category: "tornado" }), feat("nws:2", { event: "Flood Watch", hazard_category: "flood", severity: 3 })] };
  const snap = snapFor("WARNING", { id: "nws:1", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0, age_min: 3 });
  snap.threat.hazards.push({ id: "nws:2", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 50 });
  const v = buildView(snap, bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  const rows = A.hazardRows(v, A.bundleIndex(bundle), I18N.en);
  assert.deepEqual(rows.map((r) => [r.icon, r.officialName, r.catName, r.safety]), [
    ["tornado", "Official alert: Tornado Warning", "Tornado", EXPECT.tornado[2]], ["flood", "Official alert: Flood Watch", "Flooding", EXPECT.flood[2]]]);
});

test("'What Kahu Ola monitors': groups per country, reasons, live source status + age, footer", () => {
  const now = Date.parse("2026-12-02T12:00:00Z");
  const us = A.coverageModel("US", { sources: SOURCES }, now, I18N.en);
  const names = (g) => us.groups.find((x) => x.status === g).rows.map((r) => r.id);
  assert.deepEqual(names("monitored"), ["wildfire", "smoke", "air_quality"]);
  assert.deepEqual(names("not"), ["earthquake", "landslide"]);
  assert.ok(names("partial").includes("tornado") && names("partial").includes("evacuation") && names("partial").includes("tsunami"));
  const wf = us.groups[0].rows[0];
  assert.match(wf.reason, /local evacuation orders are not received/i); assert.match(wf.reason, /WFIGS/);   /* stage 3: US perimeters */
  assert.deepEqual(wf.sources, ["NASA FIRMS VIIRS NOAA-20/21: ok, updated 1 h 0 min ago", "NIFC WFIGS fire perimeters: no data", "NIFC incident reports (IRWIN): no data",
    "GOES via NASA FIRMS (provisional): not provided (optional)"]);   /* rules/4: reports; E: GOES optional (2026-12-04) */
  assert.equal(us.footer, "Kahu Ola does not know about hazards no source reports. Official alerts and orders take priority.");
  const ca = A.coverageModel("CA", { sources: SOURCES }, now, I18N.en);
  const caNot = ca.groups.find((x) => x.status === "not").rows.map((r) => r.id);
  for (const id of ["flash_flood", "tsunami", "earthquake", "volcano", "landslide", "evacuation", "hazmat"]) assert.ok(caNot.includes(id), id);
  const tor = ca.groups.find((x) => x.status === "partial").rows.find((r) => r.id === "tornado");
  assert.deepEqual(tor.sources, ["ECCC weather alerts (GeoMet): error, updated 2 h 0 min ago"]); assert.equal(tor.sourceProblem, true);
  const noBundle = A.coverageModel("US", null, now, I18N.en);
  assert.deepEqual(noBundle.groups[0].rows[0].sources, ["NASA FIRMS VIIRS NOAA-20/21: no data", "NIFC WFIGS fire perimeters: no data", "NIFC incident reports (IRWIN): no data",
    "GOES via NASA FIRMS (provisional): not provided (optional)"]);
});

test("EN/FR/ES: every category and coverage string exists; no word wider than the card or panel line", () => {
  const fits = (s, px, em, w) => String(s).split(/\s+/).every((x) => x.length * px * em <= w);
  for (const lang of ["en", "fr", "es"]) {
    const H = I18N_HZ[lang];
    for (const c of A.HZ_CATEGORIES) {
      assert.ok(H.cat[c] && H.cat[c].name && H.cat[c].safety, `${lang} ${c}`);
      assert.ok(fits(H.cat[c].safety, 30, 0.5, 540) && fits(H.cat[c].safety, 20, 0.56, 384), `${lang} ${c} safety fits`);
      assert.ok(fits(`${H.cat[c].name} · ${I18N_AMB[lang].here}`, 32, 0.5, 540), `${lang} ${c} headline fits`);
    }
    for (const k of ["officialLabel", "sourceLabel", "covTitle", "covButton", "monitored", "partial", "not", "footer", "noData", "updated"]) assert.ok(H[k], `${lang} ${k}`);
    for (const r of Object.values(H.reasons)) assert.ok(fits(r, 16, 0.56, 700), `${lang} reason ${r}`);
  }
});

test("panel height with a safety line first stays on screen (official + prototype lines visible, SR-11)", () => {
  for (const lang of ["en", "fr", "es"]) {
    const H = I18N_HZ[lang], T = I18N[lang];
    const lines = (s, px, em, w) => Math.ceil((String(s).length * px * em) / w);
    const longest = A.HZ_CATEGORIES.map((c) => H.cat[c].safety).sort((a, b) => b.length - a.length)[0];
    const h = 26 + 64 + lines(`${H.cat.hazmat.name} · ${I18N_AMB[lang].here}`, 32, 0.5, 540) * 37 + 22 + 22 + 28 /* official */ + 22 /* issuer */ +
              lines(longest, 30, 0.5, 520) * 35 + 14 + lines(I18N_AMB[lang].actStay.replace("{R}", "Hwy 5 (Coquihalla) to Kamloops"), 30, 0.5, 540) * 35 + 12 +
              30 + lines(T.official, 16, 0.56, 540) * 22 + lines(T.prototype, 16, 0.56, 540) * 22 + 22 + 86;
    assert.ok(h <= 720, `${lang} panel estimated height ${h}`);
  }
});

/* ---- Visual-check fixes (2026-12-02). Expectations written before the changes. ---- */
test("age always shown: issued/observed age for official alerts; 'time unknown' when riskd gives none (never blank)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:1", { event: "Tornado Warning", hazard_category: "tornado" }),
    { type: "Feature", id: "firms:a", geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "fire", source: "firms", severity: 2, hazard_category: "wildfire" } }] };
  const wx = (age) => ({ id: "nws:1", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0, ...(age == null ? {} : { age_min: age }) });
  assert.equal(present(snapFor("WARNING", wx(20)), bundle).count, "Issued: 20 min ago");
  assert.equal(present(snapFor("WARNING", wx(null)), bundle).count, "Issued: time unknown");
  const w = present(snapFor("WATCH", { ...wx(null), level: "WATCH", severity: 3 }), bundle);
  assert.deepEqual(w.rows, ["Issued: time unknown"]);
  const fire = (age) => ({ id: "firms:a", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, ...(age == null ? {} : { age_min: age }) });
  assert.equal(present(snapFor("WARNING", fire(null)), bundle).count, "1 satellite fire detection · time unknown");
  assert.equal(present(snapFor("WARNING", fire(22)), bundle).count, "1 satellite fire detection · 22 min ago");
  const s2 = snapFor("WARNING", fire(null)); s2.threat.hazards.push({ ...fire(null), id: "firms:b" });
  assert.equal(present(s2, bundle).count, "2 satellite fire detections · time unknown");
  const s3 = snapFor("WARNING", fire(null)); s3.threat.hazards.push({ ...fire(40), id: "firms:b" });
  assert.equal(present(s3, bundle).count, "2 satellite fire detections · latest 40 min ago");
  const v = buildView(snapFor("WARNING", wx(null)), bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  assert.match(A.hazardRows(v, A.bundleIndex(bundle), I18N.en)[0].detail, /time unknown$/);
  for (const lang of ["fr", "es"]) {
    assert.ok(present(snapFor("WARNING", wx(null)), bundle, lang).count.length > 5, lang);
    assert.ok(!/\{A\}|ago|il y a  |hace  /.test(present(snapFor("WARNING", fire(null)), bundle, lang).count), lang);
  }
});

test("route action reads correctly with any route label (EN/FR/ES)", () => {
  const bundle = { sources: SOURCES, features: [] };
  const s = snapFor("WARNING", { id: "firms:a", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, age_min: 5 },
    { id: "return-kalispell", label: "Return south on US-93 to Kalispell", status: "ALTERNATIVE" });
  assert.equal(present(s, bundle, "en").action, "Recommended route: Return south on US-93 to Kalispell");
  assert.equal(present(s, bundle, "fr").action, "Itinéraire conseillé : Return south on US-93 to Kalispell");
  assert.equal(present(s, bundle, "es").action, "Ruta recomendada: Return south on US-93 to Kalispell");
  const c = present({ ...s, threat: { ...s.threat, level: "WATCH" }, alert: alert("WATCH") }, bundle, "en");
  assert.equal(c.routeRow, "Your route: alternative recommended — Return south on US-93 to Kalispell");
  for (const lang of ["en", "fr", "es"]) assert.ok(!/\b(Take|Prenez|Prendre|Tome) \{L\}/.test(I18N_AMB[lang].actAlt + I18N_AMB[lang].routeAlt), lang);
});

test("ADVISORY card: headline with location like the other cards, no redundant reason line", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:3", { event: "Winter Weather Advisory", hazard_category: "winter", severity: 2 })] };
  const p = present(snapFor("ADVISORY", { id: "nws:3", kind: "weather_alert", severity: 2, level: "ADVISORY", reason: "WEATHER_ALERT", where: "vehicle", distance_km: 0, age_min: 15 }), bundle);
  assert.equal(p.headline, "Winter weather · At your location"); assert.deepEqual(p.rows, ["Issued: 15 min ago"]);
  assert.ok(!A.overlayHtml(p).includes(">Weather alert<"));
});

test("background map: route fitted into the free area; labels never under the cards; scale bar inside the free area", () => {
  const { renderMap } = require("../src/map.js");
  const m = { planned: { pts: [[-114.31, 48.19], [-114.66, 48.69]] }, car: { p: [-114.4, 48.3], heading: 0 }, features: [] };
  const view = { x: 20, y: 150, w: 560, h: 450 }, nav = { x: 20, y: 20, w: 360, h: 120 };
  const svg = renderMap(m, null, [["Whitefish", 48.4106, -114.3375], ["Under the card", 48.69, -114.66]], 1204, 720, { noHazards: true, view, avoid: [nav, { x: 604, y: 0, w: 600, h: 720 }] });
  const [cx, cy] = svg.match(/translate\(([\d.]+) ([\d.]+)\) rotate/).slice(1).map(Number);
  assert.ok(cx >= view.x && cx <= view.x + view.w && cy >= view.y && cy <= view.y + view.h, `car at ${cx},${cy}`);
  for (const t of svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)"[^>]*>([^<]+)</g)) {
    const [x, y] = [Number(t[1]), Number(t[2])];
    if (/km$/.test(t[3])) continue;
    const w = t[3].length * 9;
    for (const r of [nav, { x: 604, y: 0, w: 600, h: 720 }]) assert.ok(x + w < r.x || x > r.x + r.w || y < r.y || y - 18 > r.y + r.h, `label ${t[3]} under a card`);
  }
  const sb = svg.match(/<g transform="translate\(([\d.]+) ([\d.]+)\)"><path d="M0 0 H(\d+)"/);
  assert.ok(sb && Number(sb[1]) >= view.x && Number(sb[1]) + Number(sb[3]) <= view.x + view.w && Number(sb[2]) <= view.y + view.h, "scale bar in the free area");
});

/* ---- Visual check, round 2. Expectations written before the changes. ---- */
test("issuer and expiry next to the official name: cards, panels, detail list; fallbacks", () => {
  process.env.TZ = "UTC";
  const now = Date.parse("2026-12-02T12:00:00Z");
  const bundle = { sources: SOURCES, features: [
    feat("nws:1", { event: "Flood Warning", hazard_category: "flood", severity: 3, issuer: "NWS Seattle WA", expires: "2026-12-02T18:00:00.000Z" }),
    feat("nws:2", { event: "Tornado Warning", hazard_category: "tornado", issuer: null, expires: "2026-12-03T04:10:00.000Z" }),
    feat("eccc:1", { source: "eccc", event: "rainfall warning", event_fr: "avertissement de pluie", hazard_category: "flood", severity: 3,
      issuer: "Environment and Climate Change Canada", issuer_fr: "Environnement et Changement climatique Canada", expires: null }) ] };
  const hz = (id, level, sev) => ({ id, kind: "weather_alert", severity: sev, level, where: "vehicle", distance_km: 0, age_min: 10 });
  const P2 = (snap, lang) => { const v = buildView(snap, bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
    return A.presentation(v, snap, "ok", { minimizedRank: -1 }, { routeNames: {}, ...A.bundleIndex(bundle), now }); };
  const w = P2(snapFor("WATCH", hz("nws:1", "WATCH", 3)), "en");
  assert.equal(w.issuerLine, "Issued by: NWS Seattle WA · Expires 18:00");
  assert.ok(at(A.overlayHtml(w), w.issuerLine) > at(A.overlayHtml(w), w.officialName));
  const t = P2(snapFor("WARNING", hz("nws:2", "WARNING", 4)), "en");
  assert.equal(t.issuerLine, "Issued by: NWS active alerts · Expires Dec 3, 04:10", "issuer missing -> source feed name");
  assert.ok(A.overlayHtml(t).includes(A.ambEsc(t.issuerLine)), "panel shows it");
  const e = P2(snapFor("WATCH", hz("eccc:1", "WATCH", 3)), "fr");
  assert.equal(e.issuerLine, "Émis par : Environnement et Changement climatique Canada · Fin non précisée");
  assert.equal(P2(snapFor("WATCH", hz("eccc:1", "WATCH", 3)), "es").issuerLine, "Emitido por: Environment and Climate Change Canada · Sin hora de fin indicada");
  const v = buildView(snapFor("WATCH", hz("nws:1", "WATCH", 3)), bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  assert.equal(A.hazardRows(v, A.bundleIndex(bundle), I18N.en, now)[0].issuerLine, "Issued by: NWS Seattle WA · Expires 18:00");
  const f = present(snapFor("WARNING", { id: "firms:a", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, age_min: 5 }),
    { sources: SOURCES, features: [{ type: "Feature", id: "firms:a", geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "fire", source: "firms", severity: 2 } }] });
  assert.equal(f.issuerLine, "", "satellite data: the source line is enough");
});

test("detail list grouped: one safety line per category, every hazard still listed", () => {
  const bundle = { sources: SOURCES, features: ["a", "b", "c"].map((k) => ({ type: "Feature", id: `firms:${k}`, geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "fire", source: "firms", severity: 2, hazard_category: "wildfire" } }))
    .concat([feat("nws:1", { event: "Flood Warning", hazard_category: "flood", severity: 3, issuer: "NWS Seattle WA" })]) };
  const snap = snapFor("WARNING", { id: "firms:a", kind: "fire", severity: 2, level: "WARNING", where: "vehicle", distance_km: 8, age_min: 5 });
  snap.threat.hazards.push({ id: "nws:1", kind: "weather_alert", severity: 3, level: "WATCH", where: "vehicle", distance_km: 0, age_min: 9 },
    { id: "firms:b", kind: "fire", severity: 2, level: "WATCH", where: "vehicle", distance_km: 12, age_min: 30 }, { id: "firms:c", kind: "fire", severity: 2, level: "ADVISORY", where: "vehicle", distance_km: 40 });
  const v = buildView(snap, bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  const g = A.groupHazardRows(A.hazardRows(v, A.bundleIndex(bundle), I18N.en));
  assert.deepEqual(g.map((x) => [x.icon, x.safety, x.items.length]), [["wildfire", EXPECT.wildfire[2], 3], ["flood", EXPECT.flood[2], 1]]);
  assert.match(g[0].items[2].detail, /time unknown$/);
});

test("place labels are kept clear of the car marker", () => {
  const { renderMap } = require("../src/map.js");
  const m = { planned: { pts: [[-121.44, 49.38], [-120.33, 50.67]] }, car: { p: [-121.44, 49.38], heading: 30 }, features: [] };
  const svg = renderMap(m, null, [["Hope", 49.3858, -121.4419]], 1204, 720, { noHazards: true });
  /* UI review 7e: the label at the car position moves clear of the car instead of disappearing */
  const t = svg.match(/<text x="([\d.]+)" y="([\d.]+)"( text-anchor="end")?[^>]*data-car="moved">Hope</);
  assert.ok(t, "label at the car position is drawn, moved clear of the car");
  const far = renderMap({ ...m, car: { p: [-120.33, 50.67], heading: 0 } }, null, [["Hope", 49.3858, -121.4419]], 1204, 720, { noHazards: true });
  assert.ok(far.includes(">Hope<"), "drawn when the car is elsewhere");
});

test("background map draws the bundle hazards (fire dots, alert areas)", () => {
  const { renderMap } = require("../src/map.js");
  const m = { planned: { pts: [[-114.31, 48.19], [-114.66, 48.69]] }, car: { p: [-114.4, 48.3], heading: 0 },
    features: [{ id: "f", kind: "fire", sev: 2, geom: { type: "Point", coordinates: [-114.5, 48.4] } },
               { id: "w", kind: "weather_alert", sev: 3, geom: { type: "Polygon", coordinates: [[[-114.6, 48.2], [-114.4, 48.2], [-114.4, 48.4], [-114.6, 48.2]]] } }] };
  const svg = renderMap(m, null, [], 1204, 720, A.backgroundMapOpts({ x: 20, y: 150, w: 560, h: 450 }, []));
  assert.ok(svg.includes('fill="#ff3b1f"') && svg.includes('data-id="w"'));
});

test("missing tiles are worded plainly (not the raw word 'coverage'); other degraded sources still listed", () => {
  const s = snapFor("WATCH", { id: "x", kind: "fire", severity: 2, level: "WATCH", where: "vehicle", distance_km: 9, age_min: 5 });
  s.threat.sources_degraded = ["coverage"];
  assert.equal(buildView(s, null, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null).degraded, "Hazard data does not cover the whole area around you");
  s.threat.sources_degraded = ["coverage", "nws"];
  assert.equal(buildView(s, null, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null).degraded,
    "Hazard data does not cover the whole area around you · Some hazard sources unavailable: NWS");
  for (const l of ["fr", "es"]) assert.ok(!/coverage/.test(buildView({ ...s, threat: { ...s.threat, sources_degraded: ["coverage"] } }, null, { byRouteId: {}, route_area: {} }, l, "ok", I18N, null).degraded), l);
});

/* ---- Interim tsunami presentation (no rules change; until R2). Expectations written first. ---- */
test("tsunami: safety first, second safety line, high-ground caveat, smaller relabelled route line (every route status)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:t", { event: "Tsunami Warning", hazard_category: "tsunami", issuer: "NWS Seattle WA" })] };
  const hz = { id: "nws:t", kind: "weather_alert", severity: 4, level: "EVACUATE", where: "vehicle", distance_km: 0, age_min: 3 };
  const cases = [
    [{ id: "us93-north", label: "Continue", status: "CURRENT_ROUTE_CLEAR" }, "Route (not checked for high ground): US-93 north"],
    [{ id: "return-kalispell", label: "Return south on US-93 to Kalispell", status: "ALTERNATIVE" }, "Route (not checked for high ground): Return south on US-93 to Kalispell"],
    [{ id: "return-kalispell", label: "Return south on US-93 to Kalispell", status: "BEST_AVAILABLE" }, "Route (not checked for high ground): best available: Return south on US-93 to Kalispell"],
  ];
  for (const [route, action] of cases) {
    const p = present(snapFor("EVACUATE", hz, route), bundle);
    assert.equal(p.mode, "panel"); assert.equal(p.category, "tsunami");
    assert.equal(p.action, action); assert.equal(p.actionSmall, true);
    assert.equal(p.safety, EXPECT.tsunami[2]); assert.equal(p.safety2, "Follow official tsunami evacuation routes and signs.");
    assert.equal(p.routeCaveat, "Kahu Ola routes do not know where high ground is.");
    const h = A.overlayHtml(p);
    const order = [p.safety, p.safety2, p.routeCaveat, p.action].map((x) => at(h, x));
    assert.ok(order.every((x) => x > 0) && order.join() === order.slice().sort((a, b) => a - b).join(), `order ${order}`);
    assert.ok(h.includes('class="action small"'));
  }
  const fr = present(snapFor("EVACUATE", hz, cases[1][0]), bundle, "fr");
  assert.equal(fr.action, "Itinéraire (hauteurs non vérifiées) : Return south on US-93 to Kalispell");
  assert.equal(present(snapFor("EVACUATE", hz, cases[1][0]), bundle, "es").routeCaveat, "Las rutas de Kahu Ola no saben dónde hay terreno alto.");
  // other categories unchanged
  const tor = present(snapFor("WARNING", { ...hz, id: "nws:1", level: "WARNING" }, cases[0][0]), { sources: SOURCES, features: [feat("nws:1", { event: "Tornado Warning", hazard_category: "tornado" })] });
  assert.equal(tor.action, "Stay on US-93 north"); assert.ok(!tor.actionSmall && !tor.routeCaveat && !tor.safety2);
  // card (Tsunami Watch): caveat above the route row, second safety line
  const w = present(snapFor("WATCH", { ...hz, level: "WATCH", severity: 3 }, { status: "NOT_NEEDED" }), bundle);
  const hw = A.overlayHtml(w);
  assert.ok(at(hw, w.safety2) > 0 && at(hw, w.routeCaveat) > 0 && at(hw, w.routeCaveat) < at(hw, w.routeRow));
});

/* ---- kahuola-rules/3 (b): a tsunami warning has no route (NOT_APPLICABLE); replaces the interim relabelled route line.
 *      Expectations written first: safety line, "Follow official tsunami evacuation routes and signs", no route line and no
 *      high-ground caveat (there is no Kahu Ola route to warn about). With a route (a wildfire at the same level) the
 *      interim relabelled line and caveat stay. ---- */
test("rules/3 tsunami NOT_APPLICABLE: safety line + official routes line, no route action, no caveat (EN/FR/ES)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:t", { event: "Tsunami Warning", hazard_category: "tsunami", issuer: "NWS Seattle WA" })] };
  const hz = { id: "nws:t", kind: "weather_alert", severity: 4, level: "EVACUATE", reason: "TSUNAMI_WARNING", where: "vehicle", distance_km: 0, age_min: 3 };
  const route = { id: "", label: "No evacuation route for this hazard", status: "NOT_APPLICABLE" };
  for (const lang of ["en", "fr", "es"]) {
    const p = present(snapFor("EVACUATE", hz, route), bundle, lang);
    assert.equal(p.mode, "panel"); assert.equal(p.action, ""); assert.ok(!p.routeCaveat, `${lang}: no caveat without a route`);
    assert.equal(p.safety2, I18N_AMB[lang].tsuSafety2); assert.equal(p.safety, I18N_HZ[lang].cat.tsunami.safety);
    const h = A.overlayHtml(p);
    assert.ok(!h.includes('class="action') && !h.includes('class="rcav"') && at(h, p.safety) < at(h, p.safety2), lang);
  }
});

test("tsunami panel fits the screen with the extra lines (official + prototype visible), EN/FR/ES", () => {
  for (const lang of ["en", "fr", "es"]) {
    const H = I18N_HZ[lang], T = I18N[lang], Am = I18N_AMB[lang];
    const lines = (s, px, em, w) => Math.ceil((String(s).length * px * em) / w);
    const h = 26 + 64 + lines(`${H.cat.tsunami.name} · ${Am.here}`, 32, 0.5, 540) * 37 + 22 + 28 + 22 +
              lines(H.cat.tsunami.safety, 30, 0.5, 520) * 35 + 14 + lines(Am.tsuSafety2, 20, 0.56, 540) * 26 + lines(Am.tsuCaveat, 18, 0.56, 540) * 24 +
              lines(Am.tsuRoute.replace("{X}", "best available: Return south on US-93 to Kalispell"), 20, 0.56, 540) * 26 + 12 +
              30 + lines(T.official, 16, 0.56, 540) * 22 + lines(T.prototype, 16, 0.56, 540) * 22 + 22 + 86;
    assert.ok(h <= 720, `${lang} tsunami panel ${h}`);
  }
});

/* ---- R1 (approved 2026-12-02): route status NOT_APPLICABLE from riskd. Expectations written first. ---- */
test("R1 NOT_APPLICABLE: panel shows the safety line and no route action; detail route card labelled (EN/FR/ES)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:1", { event: "Tornado Warning", hazard_category: "tornado" })] };
  const route = { id: "", label: "No evacuation route for this hazard", status: "NOT_APPLICABLE" };
  const p = present(snapFor("WARNING", { id: "nws:1", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0, age_min: 2 }, route), bundle);
  assert.equal(p.mode, "panel"); assert.equal(p.action, ""); assert.equal(p.safety, EXPECT.tornado[2]);
  const h = A.overlayHtml(p);
  assert.ok(!h.includes('class="action'), "no route action line"); assert.ok(at(h, p.safety) > 0);
  for (const lang of ["en", "fr", "es"]) {
    assert.ok(I18N[lang].status.NOT_APPLICABLE, lang);
    const v = buildView(snapFor("WARNING", { id: "nws:1", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0 }, route), bundle,
      { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
    assert.equal(v.route.status, I18N[lang].status.NOT_APPLICABLE, lang);
  }
  assert.equal(I18N.en.status.NOT_APPLICABLE, "No evacuation route for this hazard — follow the safety instruction");
});

/* ---- kahuola-rules/3 (c): "not the official route" label (riskd route.not_official). Expectations written first. ---- */
test("rules/3 not_official: panel label right after the route action; detail route card; absent otherwise (EN/FR/ES)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:f", { event: "Flood Warning", hazard_category: "flood" })] };
  const hz = { id: "nws:f", kind: "weather_alert", severity: 4, level: "WARNING", where: "vehicle", distance_km: 0, age_min: 5 };
  const route = { id: "return-kalispell", label: "Return south on US-93 to Kalispell", status: "ALTERNATIVE", not_official: true };
  const want = { en: "Not the official evacuation route", fr: "Pas l'itinéraire d'évacuation officiel", es: "No es la ruta oficial de evacuación" };
  for (const lang of ["en", "fr", "es"]) {
    const p = present(snapFor("WARNING", hz, route), bundle, lang);
    assert.equal(p.notOfficial, want[lang], lang);
    const h = A.overlayHtml(p);
    assert.ok(h.includes('class="notoff"') && at(h, p.action) > 0 && at(h, p.action) < at(h, p.notOfficial), `${lang}: label after the action`);
    const v = buildView(snapFor("WARNING", hz, route), bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
    assert.equal(v.route.notOfficial, I18N[lang].notOfficial, lang); assert.ok(I18N[lang].notOfficial.startsWith(want[lang]), lang);
  }
  const plain = present(snapFor("WARNING", hz, { ...route, not_official: undefined }), bundle);
  assert.ok(!plain.notOfficial && !A.overlayHtml(plain).includes("notoff"));
  assert.equal(buildView(snapFor("WARNING", hz, { ...route, not_official: undefined }), bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null).route.notOfficial, "");
});

/* ---- kahuola-rules/3 (d): evacuation area on the route ahead (WARNING). Expectation written first. ---- */
test("rules/3 EVACUATION_AREA_AHEAD: WARNING panel says how far ahead, with the evacuation safety line (EN)", () => {
  const bundle = { sources: SOURCES, features: [feat("nws:e", { event: "Evacuation Immediate", hazard_category: "evacuation" })] };
  const hz = { id: "nws:e", kind: "weather_alert", severity: 4, level: "WARNING", reason: "EVACUATION_AREA_AHEAD", where: "route_ahead", distance_km: 0, along_km: 18, age_min: 5 };
  const p = present(snapFor("WARNING", hz, { id: "south", label: "Return south", status: "ALTERNATIVE", not_official: true }), bundle);
  assert.equal(p.mode, "panel"); assert.equal(p.category, "evacuation");
  assert.match(p.headline, /^Evacuation order · .*18 km/); assert.equal(p.safety, EXPECT.evacuation[2]);
  assert.equal(p.action, "Recommended route: Return south"); assert.equal(p.notOfficial, "Not the official evacuation route");
  for (const l of ["en", "fr", "es"]) assert.ok(I18N[l].reason.EVACUATION_AREA_AHEAD, l);
});

/* ---- Stage 3: NIFC WFIGS perimeters (kind fire_perimeter, ids "wfigs:"). Incident-mapped, not satellite: no satellite caveat
 *      and not counted as "satellite fire detections"; the official-name line shows the source label. Expectations first. ---- */
test("WFIGS perimeter: source label as official name, no satellite caveat or satellite count; CWFIS keeps them", () => {
  const src = { ...SOURCES, wfigs: { label: "NIFC WFIGS fire perimeters", status: "ok", fetched: "2026-12-02T11:00:00Z" } };
  const fp = (id, source) => ({ type: "Feature", id, geometry: { type: "Point", coordinates: [0, 0] }, properties: { kind: "fire_perimeter", source, severity: 3, hazard_category: "wildfire" } });
  const bundle = { sources: src, features: [fp("wfigs:2026-MT-1", "wfigs"), fp("cwfis:9", "cwfis")] };
  const hz = { id: "wfigs:2026-MT-1", kind: "fire_perimeter", severity: 3, level: "WARNING", reason: "FIRE_NEAR_VEHICLE", where: "vehicle", distance_km: 4, age_min: 300 };
  const p = present(snapFor("WARNING", hz), bundle);
  assert.equal(p.mode, "panel");
  assert.ok(p.officialName.endsWith("NIFC WFIGS fire perimeters"), p.officialName);
  assert.equal(p.caveat, "", "no satellite caveat for incident-mapped perimeters");
  assert.ok(!/satellite/i.test(p.count), p.count);
  const v = buildView(snapFor("WARNING", hz), bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  assert.equal(v.fireNote, "");
  const c = present(snapFor("WARNING", { ...hz, id: "cwfis:9" }), bundle);
  assert.equal(c.caveat, I18N.en.fireNote, "CWFIS (hotspot-derived) keeps the caveat");
});
