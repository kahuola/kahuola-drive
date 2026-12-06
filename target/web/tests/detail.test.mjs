// C (the team's screenshots, 2026-12-04): detail view fixes. Expected first:
//  D1 the banner headline states the hazard and its distance exactly like the ambient overlay (e.g. "Fire area 22 km
//     ahead on your route"), never alertd's generic "Warning: hazard close to you"; with the car driving back it uses
//     the planned-route wording (D4); without a hazard it is empty (the alert message is shown as before);
//  D2 the route card names the recommended route with the same action text as the ambient panel ("Recommended route:
//     <label>", "No clear route — best available: <label>", "Stay on <planned route name>"); the panel's action is
//     unchanged (same function);
//  D3 the hazard list shows whole rows only: fitCount keeps the rows that fit completely and reserves one line for
//     "+N more on the map"; it never cuts a row and always keeps the first (highest) one;
//  D4 CSS: no nested scroll box on the hazard list (#hz has no max-height / overflow-y), and the cards of the side
//     column do not shrink (the route label can no longer be cut); EN/FR/ES strings for "+N more".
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

const ROUTE = { id: "turn-back", label: "Turn back the way you came (US-97 south, then US-2 west)", status: "ALTERNATIVE" };
const perim = (o = {}) => ({ id: "wfigs:2026-WASES-260321", kind: "fire_perimeter", severity: 3, level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", where: "route_ahead",
  distance_km: 0, along_km: 22.4, eta_min: 13, age_min: 496, ...o });
const snap = (hz, level = "WARNING", route = ROUTE) => ({ threat: { level, reason: hz.length ? hz[0].reason : "NO_THREAT_FOUND", data_state: "fresh", data_age_s: 30,
  route_planned: "us97-chelan", route_km: 142, hazards: hz, route, sources_degraded: [] },
  alert: { id: 5, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level, last_known: false, data: "ok", data_reason: "", reason: hz.length ? hz[0].reason : "",
    message: { en: "Warning: hazard close to you", fr: "Avertissement : danger tout près", es: "Advertencia: peligro muy cerca" }, recent: [] },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30 } });
const NAMES = { "us97-chelan": { en: "US-2 east, then US-97 north to Pateros", fr: "x", es: "y" } };
const view = (s, lang = "en", heading) => buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null, { heading });

test("D1: banner headline = hazard and distance like the ambient panel, never the generic alert text", () => {
  for (const lang of ["en", "fr", "es"]) {
    const s = snap([perim()]), v = view(s, lang);
    const h = A.detailHeadline(v, s, {});
    assert.equal(h, I18N_AMB[lang].headAhead.fire_perimeter.replace("{D}", "22"), lang);
    assert.notEqual(h, s.alert.message[lang]);
    const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, {});
    assert.equal(h, p.headline, `${lang}: same text as the ambient panel`);
    const r = A.detailHeadline(view(s, lang, "reverse"), s, { heading: "reverse" });
    assert.equal(r, I18N_AMB[lang].headPlanned.fire_perimeter.replace("{D}", "22"), `${lang} reverse`);
  }
  const ev = snap([perim({ level: "EVACUATE", reason: "FIRE_AT_VEHICLE", where: "vehicle", distance_km: 0.01 })], "EVACUATE");
  assert.equal(A.detailHeadline(view(ev), ev, {}), "You are inside a fire area");
  const w = snap([perim({ where: "vehicle", reason: "FIRE_NEAR_VEHICLE", distance_km: 4.2 })], "WATCH");
  assert.equal(A.detailHeadline(view(w), w, {}), "Fire area 4.2 km from you", "WATCH shows the distance too");
  const none = snap([], "NONE");
  assert.equal(A.detailHeadline(view(none), none, {}), "");
});

test("D2: route card names the recommended route, same text as the panel action", () => {
  const T = I18N.en;
  for (const [route, want] of [
    [ROUTE, "Recommended route: Turn back the way you came (US-97 south, then US-2 west)"],
    [{ ...ROUTE, status: "BEST_AVAILABLE" }, "No clear route — best available: Turn back the way you came (US-97 south, then US-2 west)"],
    [{ id: "us97-chelan", label: "Continue on current route", status: "CURRENT_ROUTE_CLEAR" }, "Stay on US-2 east, then US-97 north to Pateros"]]) {
    const s = snap([perim()], "WARNING", route), v = view(s);
    const d = A.detailRoute(v, s, { routeNames: NAMES });
    assert.equal(d.action, want);
    assert.equal(d.status, T.status[route.status]);
    const p = A.presentation(v, s, "ok", { minimizedRank: -1 }, { routeNames: NAMES });
    assert.equal(p.action, want, "panel action unchanged");
  }
  const na = snap([perim()], "WARNING", { id: "", label: "", status: "NOT_APPLICABLE" });
  assert.equal(A.detailRoute(view(na), na, {}).action, "");
  for (const lang of ["fr", "es"]) assert.ok(A.detailRoute(view(snap([perim()]), lang), snap([perim()]), {}).action.includes(ROUTE.label), lang);
});

test("D3: fitCount keeps whole rows only, reserves the '+N more' line, keeps the first row", () => {
  assert.deepEqual(A.fitCount([40, 40, 40], 200, 20), { show: 3, more: 0 });
  assert.deepEqual(A.fitCount([40, 40, 40], 120, 20), { show: 3, more: 0 }, "exact fit, no more-line needed");
  assert.deepEqual(A.fitCount([40, 40, 40], 119, 20), { show: 2, more: 1 }, "2 rows + more-line = 100");
  assert.deepEqual(A.fitCount([40, 40, 40, 40], 99, 20), { show: 1, more: 3 });
  assert.deepEqual(A.fitCount([300, 40], 100, 20), { show: 1, more: 1 }, "the first (highest) row is always shown");
  assert.deepEqual(A.fitCount([], 100, 20), { show: 0, more: 0 });
  for (const lang of ["en", "fr", "es"]) assert.match(I18N_AMB[lang].moreOnMap, /\{N\}/, lang);
});

test("D4: CSS: no nested scroll box on the hazard list; side cards do not shrink", () => {
  const css = readFileSync(new URL("../src/ambient.css", import.meta.url), "utf8") + readFileSync(new URL("../src/style.css", import.meta.url), "utf8");
  assert.doesNotMatch(css, /#hz\s*\{[^}]*(max-height|overflow-y)/, "#hz must not be its own scroll box");
  assert.match(css, /#side\s*>\s*\.card\s*\{[^}]*flex-shrink:\s*0/);
  assert.match(css, /#side\s*>\s*\*\s*\{[^}]*flex-shrink:\s*0/);
});
