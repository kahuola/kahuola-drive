// E — GOES via FIRMS on the HMI (decided by the team 2026-12-04). riskd gives a GOES detection (kind fire, severity 1)
// at most WATCH (POSSIBLE_FIRE_NEAR) and never blocks a route. On screen it is a POSSIBLE fire from a GEOSTATIONARY
// satellite, PROVISIONAL and UNCONFIRMED. Expected first:
//  GH1 ambient card for a GOES hazard (id "goes:..."): headline "Possible fire … km from you" (never "Fire detected"),
//      label "Possible fire from a geostationary satellite · provisional, unconfirmed · Source: …", time row
//      "Geostationary satellite (provisional): … ago", caveat "coarse (about 2 km) … false alarms … not confirmed";
//      EN/FR/ES;
//  GH2 detail view: kind "Possible fire (geostationary satellite)", age "provisional detection … ago", the GOES caveat
//      instead of the VIIRS satellite note when only GOES fires are listed; a VIIRS fire keeps its own wording;
//  GH3 "What we monitor": US and Canada wildfire rows list "GOES via NASA FIRMS (provisional)"; in fixture or event mode
//      it reads "not in this recording" and is not a problem; the first delay line names GOES with its documented
//      ~20–30 min;
//  GH4 map: a GOES detection is a hollow amber ring (data-src="goes"), never the red VIIRS dot;
//  GH5 all new strings in EN/FR/ES, no "real-time"/"instant".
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

const GID = "goes:G18:2026-12-04:1700:47.5000:-120.5000";
const g = (o = {}) => ({ id: GID, kind: "fire", severity: 1, level: "WATCH", reason: "POSSIBLE_FIRE_NEAR", where: "vehicle", distance_km: 6.2, age_min: 35, ...o });
const bundle = { sources: { goes: { label: "GOES via NASA FIRMS (provisional)", status: "ok", fetched: new Date().toISOString() },
                            firms: { label: "NASA FIRMS VIIRS NOAA-20/21", status: "ok", fetched: new Date().toISOString() } },
  features: [{ id: GID, geometry: { type: "Point", coordinates: [-120.5, 47.5] }, properties: { kind: "fire", severity: 1, source: "goes", platform: "geostationary", provisional: true, hazard_category: "wildfire" } }] };
const snap = (hz, level = "WATCH") => ({ threat: { level, reason: hz[0].reason, data_state: "fresh", data_age_s: 30, route_planned: "x", route_km: 10, hazards: hz,
  route: { id: "x", label: "Continue on current route", status: "NOT_NEEDED" }, sources_degraded: [] },
  alert: { id: 2, kind: "ESCALATION", alert: true, priority: "caution", sound: true, level, last_known: false, data: "ok", data_reason: "", reason: hz[0].reason, message: { en: "x" }, recent: [] },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30 } });
function P(hz, lang = "en", level = "WATCH") {
  const s = snap(hz, level), v = buildView(s, bundle, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
  const idx = A.bundleIndex(bundle);
  return { p: A.presentation(v, s, "ok", { minimizedRank: -1 }, { features: idx.features, sources: idx.sources, now: Date.now() }), v, idx };
}
const DETECTED = { en: /fire detected/i, fr: /feu détecté/i, es: /incendio detectado/i };

test("GH1: ambient card: possible fire, geostationary, provisional, unconfirmed", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p } = P([g()], lang);
    const a = I18N_AMB[lang];
    assert.equal(p.mode, "card");
    assert.equal(p.big, a.fromYou.replace("{D}", "6.2"));
    assert.equal(p.headline, a.head.goes, `${lang} WATCH headline`);
    assert.ok(p.officialName.startsWith(a.goesLabel), `${lang} label ${p.officialName}`);
    assert.ok(p.rows[0].startsWith(a.rowGoes.split("{A}")[0]), `${lang} row ${p.rows}`);
    assert.ok(p.caveat.includes(a.goesNote), `${lang} caveat`);
    assert.ok(!p.caveat.includes(I18N[lang].fireNote), `${lang}: not the VIIRS note`);
    assert.doesNotMatch(A.overlayHtml(p), DETECTED[lang]);
    const adv = P([g({ level: "ADVISORY", reason: "POSSIBLE_FIRE_NEARBY", distance_km: 22 })], lang, "ADVISORY").p;
    assert.equal(adv.headline, a.headDist.goes.replace("{D}", "22"));
  }
  assert.equal(P([g()]).p.headline, "Possible fire nearby");
  assert.match(I18N_AMB.en.goesLabel, /possible fire from a geostationary satellite/i);
  assert.match(I18N_AMB.en.goesLabel, /provisional/i); assert.match(I18N_AMB.en.goesLabel, /unconfirmed/i);
});

test("GH2: detail view rows and note; VIIRS unchanged", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { v, idx } = P([g()], lang);
    assert.equal(v.hazards[0].kind, I18N[lang].kindGoes);
    assert.ok(v.hazards[0].age.startsWith(I18N[lang].agoGoes.split("{A}")[0]), `${lang} age ${v.hazards[0].age}`);
    assert.equal(v.fireNote, I18N_AMB[lang].goesNote);
    const rows = A.hazardRows({ lang, hazards: v.hazards.map((h) => ({ ...h })) }, idx, I18N[lang], Date.now());
    assert.ok(rows[0].officialName.startsWith(I18N_AMB[lang].goesLabel), `${lang} ${rows[0].officialName}`);
    const vi = P([g({ id: "firms:N20:x", severity: 2, reason: "FIRE_NEARBY" })], lang).v;
    assert.equal(vi.hazards[0].kind, I18N[lang].kind.fire);
    assert.equal(vi.fireNote, I18N[lang].fireNote);
  }
});

test("GH3: What we monitor lists GOES; fixture/event 'not in this recording'; delay line", () => {
  const T = I18N.en;
  const rows = (c, b) => A.coverageModel(c, b, Date.now(), T).groups.flatMap((x) => x.rows).find((r) => r.id === "wildfire");
  for (const c of ["US", "CA"]) assert.ok(rows(c, bundle).sources.some((x) => x.startsWith("GOES via NASA FIRMS (provisional)")), c);
  const fx = { sources: { goes: { label: "GOES via NASA FIRMS (provisional)", status: "skipped", note: "not_in_recording", reason: "x" } } };
  const r = rows("US", fx);
  assert.ok(r.sources.includes("GOES via NASA FIRMS (provisional): not in this recording"), r.sources.join(" | "));
  for (const lang of ["en", "fr", "es"]) for (const c of ["US", "CA"]) {
    const d = A.coverageModel(c, null, Date.now(), I18N[lang]).delays;
    assert.equal(d.length, 5); assert.match(d[0], /GOES/); assert.match(d[0], /20.{1,3}30 min/);
  }
});

test("GH4: map: GOES is a hollow amber ring, not the red VIIRS dot", () => {
  const { renderMap } = require("../src/map.js");
  const m = { features: [{ id: GID, kind: "fire", sev: 1, src: "goes", geom: { type: "Point", coordinates: [-120.5, 47.5] } },
                         { id: "firms:a", kind: "fire", sev: 2, src: "firms", geom: { type: "Point", coordinates: [-120.4, 47.4] } }] };
  const svg = renderMap(m, { bbox: [-121, 47, -120, 48], roads: [], admin: [], coast: [], rivers: [], lakes: [], places: [] }, [], 800, 600, {});
  assert.equal((svg.match(/data-src="goes"/g) || []).length, 1);
  assert.match(svg, /<circle[^>]*fill="none"[^>]*stroke="#ffb020"[^>]*data-src="goes"/);
  assert.equal((svg.match(/<circle[^>]*fill="#ff3b1f"/g) || []).length, 1, "only the VIIRS detection is a red dot");
  const v = buildView(snap([g()]), bundle, { byRouteId: {}, route_area: {} }, "en", "ok", I18N, null);
  assert.equal(v.map.features[0].src, "goes");
});

test("GH5: strings in EN/FR/ES", () => {
  for (const lang of ["en", "fr", "es"]) {
    const a = I18N_AMB[lang];
    for (const k of ["goesLabel", "goesNote", "rowGoes", "rowGoesU"]) assert.ok(a[k], `${lang} ${k}`);
    for (const k of ["head", "headDist", "headHere", "headAhead", "headPlanned"]) assert.ok(a[k].goes, `${lang} ${k}.goes`);
    assert.ok(I18N[lang].kindGoes && I18N[lang].agoGoes);
    assert.doesNotMatch(JSON.stringify([a.goesLabel, a.goesNote, a.head.goes, a.headDist.goes]), /real[- ]?time|instant|temps r|tiempo real/i);
  }
});
