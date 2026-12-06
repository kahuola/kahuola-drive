// B (decided by the team 2026-12-04, interim HMI-only fix, riskd unchanged): after the vehicle turns back, riskd still
// measures hazards on the PLANNED route ahead (along the planned direction), so "Fire 3 km ahead on your route" is wrong
// when the car drives the other way. Expected first:
//  R1 routeHeading infers the direction of travel from riskd's route_km: "unknown" at start, "forward" after the car
//     moved >= 1 km up the route, "reverse" after >= 1 km down; GPS jitter below 1 km changes nothing; a jump of more
//     than 20 km (replay loop, position jump) or a missing route_km resets to "unknown";
//  R2 reverse: the ambient headline and big distance for a route_ahead hazard say "… km away on your planned route"
//     (direction-neutral: true whichever way the car really moves) and never "ahead" (EN/FR/ES); forward and unknown
//     are unchanged ("ahead on your route");
//  R3 reverse: the detail view (hazard rows, reasons, banner reason) never says "ahead" for route_ahead hazards;
//  R4 hazards measured from the vehicle are unchanged in reverse; every new string exists in EN/FR/ES.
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

const AHEAD = { en: /ahead/i, fr: /devant/i, es: /adelante/i };
const fire = (o = {}) => ({ id: "firms:x", kind: "fire", severity: 3, level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", where: "route_ahead",
  distance_km: 2.9, along_km: 3.4, age_min: 300, ...o });
const snap = (hz, routeKm = 160) => ({ threat: { level: "WARNING", reason: hz[0].reason, data_state: "fresh", data_age_s: 30, route_planned: "us97-chelan", route_km: routeKm,
  hazards: hz, route: { id: "turn-back", label: "Turn back the way you came (US-97 south, then US-2 west)", status: "ALTERNATIVE" }, sources_degraded: [] },
  alert: { id: 2, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level: "WARNING", last_known: false, data: "ok", data_reason: "", reason: hz[0].reason, message: { en: "x" }, recent: [] },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30 } });
function P(hz, heading, lang = "en", level = "WARNING") {
  const s = snap(hz); s.alert.level = level; s.threat.level = level;
  const v = buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading });
  return { p: A.presentation(v, s, "ok", { minimizedRank: -1 }, { heading }), v };
}

test("R1: routeHeading from route_km with 1 km hysteresis and jump reset", () => {
  let h = A.routeHeading(null, 100);
  assert.equal(h.dir, "unknown");
  h = A.routeHeading(h, 100.6); assert.equal(h.dir, "unknown", "jitter < 1 km");
  h = A.routeHeading(h, 101.2); assert.equal(h.dir, "forward");
  h = A.routeHeading(h, 101.0); assert.equal(h.dir, "forward", "small step back keeps the direction");
  h = A.routeHeading(h, 100.1); assert.equal(h.dir, "reverse");
  h = A.routeHeading(h, 99.5); assert.equal(h.dir, "reverse");
  h = A.routeHeading(h, 99.9); assert.equal(h.dir, "reverse", "jitter < 1 km in reverse");
  assert.equal(A.routeHeading(h, 18).dir, "unknown", "jump > 20 km (replay loop) resets");
  assert.equal(A.routeHeading(h, -1).dir, "unknown", "no route_km");
  assert.equal(A.routeHeading(h, undefined).dir, "unknown");
});

test("R2: reverse -> 'km away on your planned route', never 'ahead'; forward/unknown unchanged", () => {
  for (const lang of ["en", "fr", "es"]) {
    for (const level of ["WARNING", "WATCH"]) {
      const r = P([fire()], "reverse", lang, level).p;
      const html = A.overlayHtml(r);
      assert.doesNotMatch(r.headline + " " + (r.big || ""), AHEAD[lang], `${lang} ${level}: ${r.headline} / ${r.big}`);
      assert.doesNotMatch(html, AHEAD[lang], `${lang} ${level} html`);
      if (level === "WARNING") assert.equal(r.headline, I18N_AMB[lang].headPlanned.fire.replace("{D}", "3.4"));
      for (const hd of ["forward", "unknown", undefined]) {
        const f = P([fire()], hd, lang, level).p;
        if (level === "WARNING") assert.equal(f.headline, I18N_AMB[lang].headAhead.fire.replace("{D}", "3.4"), `${lang} ${hd}`);
        else assert.equal(f.big, I18N_AMB[lang].ahead.replace("{D}", "3.4"));
      }
    }
  }
  assert.equal(P([fire()], "reverse").p.headline, "Fire 3.4 km away on your planned route");
});

test("R3: reverse -> detail view rows, reasons and banner never say 'ahead' for route-ahead hazards", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { v } = P([fire(), fire({ id: "firms:y", reason: "FIRE_NEAR_ROUTE_AHEAD", level: "WATCH", along_km: 12 })], "reverse", lang);
    for (const h of v.hazards) { assert.doesNotMatch(h.where, AHEAD[lang], `${lang} where ${h.where}`); assert.doesNotMatch(h.reason, AHEAD[lang], `${lang} reason ${h.reason}`); }
    assert.doesNotMatch(v.banner.reason, AHEAD[lang], `${lang} banner ${v.banner.reason}`);
    const f = P([fire()], "forward", lang).v;
    assert.match(f.hazards[0].where, AHEAD[lang], `${lang} forward unchanged`);
  }
});

test("R4: vehicle-distance hazards unchanged in reverse; strings in EN/FR/ES", () => {
  const near = fire({ where: "vehicle", reason: "FIRE_NEAR_VEHICLE", distance_km: 4.2 });
  assert.equal(P([near], "reverse").p.headline, P([near], "forward").p.headline);
  assert.equal(P([near], "reverse").p.headline, "Fire detected 4.2 km from you");
  const R = ["FIRE_ON_ROUTE_AHEAD", "FIRE_NEAR_ROUTE_AHEAD", "FIRE_REPORTED_ON_ROUTE_AHEAD", "FIRE_REPORTED_NEAR_ROUTE_AHEAD", "EVACUATION_AREA_AHEAD",
    "HEAVY_SMOKE_AHEAD", "EXTREME_WEATHER_AHEAD", "SEVERE_WEATHER_AHEAD"];
  for (const lang of ["en", "fr", "es"]) {
    const a = I18N_AMB[lang];
    assert.ok(a.planned && a.headPlanned);
    for (const k of Object.keys(a.headAhead)) { assert.ok(a.headPlanned[k], `${lang} headPlanned.${k}`); assert.doesNotMatch(a.headPlanned[k], AHEAD[lang]); }
    assert.ok(I18N[lang].alongPlanned);
    for (const r of R) { assert.ok(I18N[lang].reasonPlanned[r], `${lang} ${r}`); assert.doesNotMatch(I18N[lang].reasonPlanned[r], AHEAD[lang], `${lang} ${r}`); }
  }
});

// kahuola-rules/5 (P1, 2026-12-04): riskd itself knows the direction (threat.direction) and labels each route hazard:
//  R5 where "planned_route" -> "… km away on your planned route" (ambient and detail; reason "… on your planned route");
//  R6 where "route_ahead" with threat.direction "reverse" is TRULY ahead (the road the car drives): "ahead on your route",
//     even if the HMI's own guess says reverse (riskd wins);
//  R7 without threat.direction (an older riskd) the HMI's own guess still applies (R2/R3 above).
function P5(hz, direction, heading, lang = "en") {
  const s = snap(hz); s.threat.direction = direction; s.threat.rules = "kahuola-rules/5";
  const v = buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading });
  return { p: A.presentation(v, s, "ok", { minimizedRank: -1 }, { heading }), v };
}
test("R5: rules/5 planned_route hazard -> planned-route wording (ambient and detail)", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p, v } = P5([fire({ where: "planned_route" })], "reverse", "unknown", lang);
    assert.equal(p.headline, I18N_AMB[lang].headPlanned.fire.replace("{D}", "3.4"), lang);
    assert.doesNotMatch(v.hazards[0].where + v.hazards[0].reason + v.banner.reason, AHEAD[lang], lang);
  }
});
test("R6: rules/5 route_ahead while driving back is truly ahead (riskd wins over the HMI guess)", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p, v } = P5([fire()], "reverse", "reverse", lang);
    assert.equal(p.headline, I18N_AMB[lang].headAhead.fire.replace("{D}", "3.4"), lang);
    assert.match(v.hazards[0].where, AHEAD[lang]);
  }
});
test("R7: without threat.direction the HMI's own guess still applies", () => {
  const { p } = P([fire()], "reverse");
  assert.equal(p.headline, "Fire 3.4 km away on your planned route");
});
