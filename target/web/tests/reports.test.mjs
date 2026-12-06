// Fires reported by fire agencies (kahuola-rules/4, D2, decided by the team 2026-12-04). Expected screens written BEFORE the code:
//  H1 a reported wildfire (fire_report, sev 2) on the panel: headline "Fire reported … km from you" / "… ahead on your route";
//     the source line names the reporting source (NIFC incident reports (IRWIN)); the time row says "Reported by fire
//     agencies: … ago"; the caveat says the point is where the fire started, not its edge; NO "detected" / "satellite"
//     wording anywhere on the overlay (EN/FR/ES);
//  H2 a planned burn (sev 1, PLANNED_BURN_*) is labelled "Planned burn …" and "planned burn managed by fire agencies",
//     never "Fire reported";
//  H3 BC Wildfire Service reports carry an ignition date: "Fire discovered: … ago", source "BC Wildfire Service fire reports";
//  H4 detail view: kind "Fire report", age "reported … ago", not a satellite hazard (no satellite note);
//  H5 "What we monitor": US wildfire lists NIFC incident reports, Canada wildfire lists BC Wildfire Service (BC only);
//  H6 every new string exists in EN/FR/ES; the 7 new riskd reasons have texts in all three languages.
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

const REASONS = ["FIRE_REPORTED_NEAR_VEHICLE", "FIRE_REPORTED_ON_ROUTE_AHEAD", "FIRE_REPORTED_NEARBY", "FIRE_REPORTED_NEAR_ROUTE_AHEAD",
  "FIRE_REPORTED_IN_REGION", "PLANNED_BURN_NEAR", "PLANNED_BURN_NEARBY"];
const rep = (o = {}) => ({ id: "nifc:2026-MTFHA-1", kind: "fire_report", severity: 2, level: "WARNING", reason: "FIRE_REPORTED_NEAR_VEHICLE",
  where: "vehicle", distance_km: 4.2, along_km: 0, age_min: 125, ...o });
const bundle = { sources: { nifc: { label: "NIFC incident reports (IRWIN)", status: "ok" }, bcws: { label: "BC Wildfire Service fire reports", status: "ok" } },
  features: [
    { id: "nifc:2026-MTFHA-1", properties: { kind: "fire_report", source: "nifc", hazard_category: "wildfire", planned: false, time_basis: "reported" } },
    { id: "nifc:RX-1", properties: { kind: "fire_report", source: "nifc", hazard_category: "wildfire", planned: true, time_basis: "reported" } },
    { id: "bcws:K60007", properties: { kind: "fire_report", source: "bcws", hazard_category: "wildfire", planned: false, time_basis: "discovered" } }] };
const snap = (level, hz) => ({ threat: { level, reason: hz[0].reason, data_state: "fresh", data_age_s: 30, route_planned: "us93-north", route_km: 10, hazards: hz,
  route: { id: "return", label: "Return south", status: "ALTERNATIVE" }, sources_degraded: [] },
  alert: { id: 2, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level, last_known: false, data: "ok", data_reason: "", reason: hz[0].reason, message: { en: "x" }, recent: [] },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30 } });
function P(level, hz, lang = "en") {
  const s = snap(level, hz), v = buildView(s, bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
  const idx = A.bundleIndex(bundle);
  return { p: A.presentation(v, s, "ok", { minimizedRank: -1 }, { features: idx.features, sources: idx.sources, now: Date.now() }), v };
}
const NOSAT = { en: /detect|satellite/i, fr: /détect|satellit/i, es: /detect|satelit/i };

test("H1: reported wildfire panel: reported wording, source, report time, origin caveat; never 'detected'", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p } = P("WARNING", [rep()], lang);
    assert.equal(p.mode, "panel");
    const html = A.overlayHtml(p);
    assert.doesNotMatch(html, NOSAT[lang], `${lang}: ${html}`);
    assert.equal(p.headline, A.ambFmt ? p.headline : p.headline);
    assert.ok(p.headline.includes(I18N_AMB[lang].headDist.fire_report.split("{D}")[0].trim()), `${lang} headline ${p.headline}`);
    assert.ok(p.caveat.includes(I18N_AMB[lang].reportNote), `${lang} caveat ${p.caveat}`);
    assert.ok(p.officialName.includes(I18N_HZ[lang].srcNames.nifc), `${lang}: ${p.officialName}`);
    assert.ok(p.count.startsWith(I18N_AMB[lang].rowReported.split("{A}")[0]), `${lang} count ${p.count}`);
  }
  const { p } = P("WARNING", [rep({ where: "route_ahead", along_km: 7, reason: "FIRE_REPORTED_ON_ROUTE_AHEAD" })]);
  assert.match(p.headline, /^Fire reported 7 km ahead on your route$/);
  assert.match(P("WARNING", [rep()]).p.headline, /^Fire reported 4\.2 km from you$/);
});

test("H2: planned burn is labelled as a planned burn", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p } = P("WATCH", [rep({ id: "nifc:RX-1", severity: 1, level: "WATCH", reason: "PLANNED_BURN_NEAR", distance_km: 1.2 })], lang);
    assert.equal(p.mode, "card");
    assert.equal(p.headline, I18N_AMB[lang].head.planned_burn);
    assert.ok(p.caveat.includes(I18N_AMB[lang].plannedNote));
    assert.doesNotMatch(A.overlayHtml(p), NOSAT[lang]);
    assert.ok(!A.overlayHtml(p).includes(I18N_AMB[lang].head.fire_report));
  }
  assert.equal(I18N_AMB.en.head.planned_burn, "Planned burn nearby");
});

test("H3: BC Wildfire Service report: discovered time and BC source", () => {
  const { p } = P("WARNING", [rep({ id: "bcws:K60007" })]);
  assert.ok(p.count.startsWith("Fire discovered:"), p.count);
  assert.ok(p.officialName.includes("BC Wildfire Service fire reports"));
});

test("H4: detail view: report kind and age, no satellite note", () => {
  const s = snap("WARNING", [rep()]);
  for (const lang of ["en", "fr", "es"]) {
    const v = buildView(s, bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
    const h = v.hazards[0];
    assert.equal(h.kind, I18N[lang].kind.fire_report);
    assert.ok(h.age && !NOSAT[lang].test(h.age), `${lang} age ${h.age}`);
    assert.equal(h.satellite, false);
    assert.equal(v.fireNote || "", "");
  }
  assert.equal(I18N.en.kind.fire_report, "Fire report");
});

test("H5: What we monitor lists the reporting sources", () => {
  const T = I18N.en;
  const us = A.coverageModel("US", bundle, Date.now(), T).groups.flatMap((g) => g.rows).find((r) => r.id === "wildfire");
  const ca = A.coverageModel("CA", bundle, Date.now(), T).groups.flatMap((g) => g.rows).find((r) => r.id === "wildfire");
  assert.ok(us.sources.some((x) => x.startsWith("NIFC incident reports (IRWIN)")), us.sources.join(" | "));
  assert.ok(ca.sources.some((x) => x.startsWith("BC Wildfire Service fire reports")), ca.sources.join(" | "));
  assert.match(ca.reason, /BC/);
});

test("H6: every new string in EN/FR/ES", () => {
  for (const lang of ["en", "fr", "es"]) {
    const a = I18N_AMB[lang];
    for (const k of ["head", "headDist", "headAhead", "headHere"]) for (const kind of ["fire_report", "planned_burn"]) assert.ok(a[k][kind], `${lang} ${k}.${kind}`);
    for (const k of ["rowReported", "rowDiscovered", "rowReportedU", "rowDiscoveredU", "reportNote", "plannedNote"]) assert.ok(a[k], `${lang} ${k}`);
    for (const r of REASONS) assert.ok(I18N[lang].reason[r], `${lang} reason ${r}`);
    assert.ok(I18N[lang].kind.fire_report && I18N[lang].ago.fire_report);
  }
});

test("H7: map: reports are diamonds (red wildfire, amber planned burn), not satellite dots", () => {
  const { renderMap } = require("../src/map.js");
  const m = { features: [{ id: "nifc:a", kind: "fire_report", sev: 2, geom: { type: "Point", coordinates: [-114.3, 48.2] } },
                         { id: "nifc:b", kind: "fire_report", sev: 1, geom: { type: "Point", coordinates: [-114.35, 48.25] } }] };
  const svg = renderMap(m, { bbox: [-115, 47.5, -113.5, 49], roads: [], admin: [], coast: [], rivers: [], lakes: [], places: [] }, [], 800, 600, {});
  assert.equal((svg.match(/data-kind="fire_report"/g) || []).length, 2);
  assert.ok(svg.includes('fill="#ff3b1f"') && svg.includes('fill="#ffb020"'));
  assert.ok(!/<circle[^>]*fill="#ff3b1f"/.test(svg), "no satellite-style dot for a report");
});

test("H8: planned burn gets its own safety line, not the wildfire evacuation line", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p } = P("WATCH", [rep({ id: "nifc:RX-1", severity: 1, level: "WATCH", reason: "PLANNED_BURN_NEAR", distance_km: 1.2 })], lang);
    assert.equal(p.safety, I18N_AMB[lang].plannedSafety);
    assert.notEqual(p.safety, I18N_HZ[lang].cat.wildfire.safety);
    const w = P("WARNING", [rep()], lang).p;
    assert.equal(w.safety, I18N_HZ[lang].cat.wildfire.safety, "a reported wildfire keeps the wildfire safety line");
  }
  assert.equal(I18N_AMB.en.plannedSafety, "Expect smoke on the road: headlights on, windows closed, follow signs.");
});

test("H9: detail rows: a planned burn is labelled and keeps its own safety line", () => {
  const T = I18N.en, idx = A.bundleIndex(bundle);
  const rows = A.hazardRows({ lang: "en", hazards: [{ id: "nifc:RX-1", kind: T.kind.fire_report, levelText: "Watch", where: "1.2 km away", age: "reported 1 h ago" }] }, idx, T, Date.now());
  assert.ok(rows[0].officialName.startsWith("Planned burn (prescribed fire) · Source: NIFC incident reports (IRWIN)"), rows[0].officialName);
  assert.equal(rows[0].safety, I18N_AMB.en.plannedSafety);
});
