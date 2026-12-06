// HMI unit tests (node --test). Expected results are fixed here before the first run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const T = new URL("../../", import.meta.url);
const { I18N } = require("../src/i18n.js");
const { buildView, pointAlong } = require("../src/model.js");
const { renderMap } = require("../src/map.js");

const routePts = readFileSync(new URL("routes/montana-us93.csv", T), "utf8").split("\n").map((l) => l.split("#")[0].trim()).filter(Boolean).map((l) => { const [la, lo] = l.split(",").map(Number); return [lo, la]; });
const ROUTES = { byRouteId: { "us93-north": { pts: routePts, options: [] } }, route_area: { "us93-north": "montana-us93" } };
const bundle = JSON.parse(readFileSync(new URL("tests/data/bundle_mt_fixture.json", T), "utf8"));
const basemap = JSON.parse(readFileSync(new URL("web/data/basemap.json", T), "utf8"));

const threatWarning = { level: "WARNING", reason: "FIRE_NEAR_VEHICLE", data_state: "fresh", route_planned: "us93-north", route_km: 35.8,
  hazards: [{ id: bundle.features.find((f) => f.properties.kind === "fire").id, kind: "fire", severity: 2, level: "WARNING", reason: "FIRE_NEAR_VEHICLE", where: "vehicle", distance_km: 7.9,
              issued: "2026-12-01T10:19:00Z", age_min: 22 }],
  route: { id: "us93-north", label: "Continue on current route", status: "CURRENT_ROUTE_CLEAR", polyline: [[-114.47, 48.47], [-114.53, 48.51]] } };
const alertWarning = { id: 3, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level: "WARNING", last_known: false, data: "ok", data_reason: "",
  reason: "FIRE_NEAR_VEHICLE", pending_deescalation: null, message: { en: "Warning: hazard close to you", fr: "Avertissement : danger tout près", es: "Advertencia: peligro muy cerca" },
  recent: [{ id: 2, kind: "ESCALATION", level: "WATCH", data: "ok", reason: "FIRE_NEAR_ROUTE_AHEAD" }, { id: 3, kind: "ESCALATION", level: "WARNING", data: "ok", reason: "FIRE_NEAR_VEHICLE" }] };
const hzFresh = { state: "fresh", stale: false, online: true, source: "network", age_s: 12 };

test("pointAlong: start at Kalispell, heading roughly north; beyond the end clamps", () => {
  const a = pointAlong(routePts, 0);
  assert.deepEqual(a.p.map((x) => +x.toFixed(4)), [-114.3129, 48.1958]);
  assert.ok(a.heading < 20 || a.heading > 340, `heading ${a.heading}`);
  const end = pointAlong(routePts, 9999);
  assert.deepEqual(end.p.map((x) => +x.toFixed(4)), [-114.66, 48.6866]);
  assert.equal(pointAlong(routePts, -1), null);
});

test("WARNING, fresh data: urgent banner, no unavailable/stale markers, car on the route", () => {
  const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.banner.cls, "WARNING"); assert.equal(v.banner.title, "Warning"); assert.equal(v.banner.urgent, true);
  assert.equal(v.banner.dataUnavailable, false); assert.equal(v.banner.stale, false);
  assert.equal(v.banner.message, "Warning: hazard close to you"); assert.equal(v.banner.reason, "Fire close to you");
  assert.match(v.hazards[0].where, /^7\.9 km away$/);
  assert.equal(v.route.status, "Current route is clear");
  assert.ok(v.map.car && Math.abs(v.map.car.p[1] - 48.47) < 0.05, "car near 48.47N");
  assert.ok(v.map.alt && v.map.alt.length === 2, "recommended route drawn");
  assert.deepEqual(v.recent.map((r) => r.id), [3, 2]);
});

test("data unavailable: grey state, last known level kept, reason shown (never silent)", () => {
  const al = { ...alertWarning, id: 4, kind: "DATA_UNAVAILABLE", priority: "caution", last_known: true, data: "unavailable", data_reason: "RISKD_SILENT",
               message: { en: "Hazard data unavailable - drive with caution" } };
  const v = buildView({ threat: threatWarning, alert: al, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.banner.dataUnavailable, true); assert.equal(v.banner.lastKnown, true);
  assert.equal(v.banner.cls, "UNKNOWN", "grey, never a level colour while data is unavailable");
  assert.equal(v.banner.title, "Warning"); assert.equal(v.banner.dataReason, "Threat system not responding");
  const none = buildView({ threat: threatWarning, alert: { ...al, level: "NONE" }, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(none.banner.cls, "UNKNOWN", "last known NONE must not show green");
  assert.equal(v.banner.urgent, false);
});

test("stale data with a known threat: stale marker, level kept", () => {
  const v = buildView({ threat: { ...threatWarning, data_state: "stale" }, alert: { ...alertWarning, data: "stale" }, hazards: { ...hzFresh, state: "stale" } }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.banner.stale, true); assert.equal(v.banner.dataUnavailable, false); assert.equal(v.banner.cls, "WARNING");
});

test("alertd not running / empty snapshot: UNKNOWN + data unavailable, no crash", () => {
  for (const snap of [null, {}, { alert: { state: "none", note: "alertd not running" }, threat: { level: "NONE" } }]) {
    const v = buildView(snap, null, ROUTES, "en", "connecting", I18N);
    assert.equal(v.banner.cls, "UNKNOWN"); assert.equal(v.banner.dataUnavailable, true);
    assert.ok(v.banner.dataReason.length > 0);
  }
});

test("French and Spanish: banner, reasons, route status", () => {
  const fr = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "fr", "ok", I18N);
  assert.equal(fr.banner.title, "Avertissement"); assert.equal(fr.banner.message, "Avertissement : danger tout près");
  assert.equal(fr.banner.reason, "Feu tout près"); assert.equal(fr.route.status, "L'itinéraire actuel est dégagé");
  const es = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "es", "ok", I18N);
  assert.equal(es.banner.title, "Advertencia"); assert.equal(es.banner.message, "Advertencia: peligro muy cerca");
});

test("i18n: every reason code riskd/alertd can emit has text in EN, FR and ES; same keys in every language", () => {
  const risk = readFileSync(new URL("common/risk.c", T), "utf8"), pol = readFileSync(new URL("common/alertpolicy.c", T), "utf8");
  const codes = new Set([...risk.matchAll(/"([A-Z][A-Z_]{5,})"/g)].map((m) => m[1]).filter((c) => !["NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE", "UNKNOWN"].includes(c) && !c.startsWith("CURRENT") && !["ALTERNATIVE", "BEST_AVAILABLE", "NO_ROUTE", "NOT_NEEDED", "NOT_EVALUATED", "OFF_ROUTE", "NOT_APPLICABLE"].includes(c)));
  for (const c of ["RISKD_SILENT", "RISKD_NOT_RUNNING"]) { assert.ok(pol.includes(`"${c}"`)); codes.add(c); }
  for (const lang of ["en", "fr", "es"]) for (const c of codes) assert.ok(I18N[lang].reason[c], `${lang} missing reason ${c}`);
  for (const lang of ["en", "fr", "es"]) for (const st of ["ALTERNATIVE", "BEST_AVAILABLE", "NO_ROUTE", "NOT_NEEDED", "NOT_EVALUATED", "OFF_ROUTE", "CURRENT_ROUTE_CLEAR", "NOT_APPLICABLE"])
    assert.ok(I18N[lang].status[st], `${lang} missing route status ${st}`);
  const keys = (o) => Object.keys(o).sort().join(",");
  for (const lang of ["fr", "es"]) {
    assert.equal(keys(I18N[lang]), keys(I18N.en));
    for (const k of ["level", "status", "kind", "reason"]) assert.equal(keys(I18N[lang][k]), keys(I18N.en[k]), `${lang}.${k}`);
  }
});

test("map: basemap, planned route, alternative route, car, fire markers; valid size", () => {
  const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  const svg = renderMap(v.map, basemap.areas["montana-us93"], [["Whitefish", 48.4106, -114.3375]], 800, 646);
  assert.ok(svg.startsWith("<svg") && svg.endsWith("</svg>"));
  assert.equal((svg.match(/stroke="#4aa3ff" stroke-width="5"/g) || []).length, 1, "planned route");
  assert.equal((svg.match(/stroke-dasharray="12 7"/g) || []).length, 1, "recommended route");
  assert.equal((svg.match(/<circle [^>]*fill="#ff3b1f"/g) || []).length, 4, "4 fire detections");
  assert.ok(svg.includes("rotate("), "car marker"); assert.ok(svg.includes(">Whitefish<"));
  assert.ok(!/font-size="1[0-5]"/.test(svg), "map text >= 16 px");
  assert.ok(readFileSync(new URL("build/www/index.html", T), "utf8").includes("Natural Earth"), "attribution (page footer / mock tag)");
  const open = (svg.match(/<(path|circle|rect|text|g|svg)\b/g) || []).length, close = (svg.match(/<\/(text|g|svg)>|\/>/g) || []).length;
  assert.equal(open, close, "every element closed");
  assert.ok(svg.length < 200000);
});

test("built page: single file, no external URLs, data embedded", () => {
  const html = readFileSync(new URL("build/www/index.html", T), "utf8");
  const urls = [...html.matchAll(/(?:src|href)\s*=\s*["']?(https?:)?\/\/[^"' >]+/gi)].map((m) => m[0]);
  assert.deepEqual(urls, [], "no external src/href");
  assert.ok(!/fetch\(\s*["']https?:/.test(html), "no fetch to external hosts");
  assert.ok(html.includes('id="hmi-data"') && html.includes("montana-us93") && html.includes("us93-north"));
  assert.ok(html.includes("Prototype — not for real driving decisions"));
  const vm = require("node:vm");
  const js = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/)[1];
  assert.doesNotThrow(() => new vm.Script(js), "page script must compile");
});

test("F3: a silent alertd (alert section older than 6 s) shows grey 'Alert system not responding', even if the frozen alert says WARNING", () => {
  const fresh = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N, { threat: 800, hazards: 3000, alert: 1500 });
  assert.equal(fresh.banner.dataUnavailable, false); assert.equal(fresh.banner.cls, "WARNING");
  const dead = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N, { threat: 800, hazards: 3000, alert: 6001 });
  assert.equal(dead.banner.cls, "UNKNOWN"); assert.equal(dead.banner.dataUnavailable, true);
  assert.equal(dead.banner.dataReason, "Alert system not responding"); assert.equal(dead.banner.lastKnown, true); assert.equal(dead.banner.urgent, false);
  const both = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "fr", "ok", I18N, { threat: 20000, hazards: 3000, alert: 4000 });
  assert.equal(both.banner.dataReason, "Le système de menace ne répond pas");
});

test("F5: /dev/kahuola unavailable (bridge heartbeat state_available:false) shows grey 'Vehicle system unavailable'", () => {
  const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N, { threat: 800, hazards: 3000, alert: 900, state_available: false });
  assert.equal(v.banner.cls, "UNKNOWN"); assert.equal(v.banner.dataUnavailable, true); assert.equal(v.banner.dataReason, "Vehicle system unavailable");
  const es = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "es", "ok", I18N, { threat: 800, hazards: 3000, alert: 900, state_available: false });
  assert.equal(es.banner.dataReason, "Sistema del vehículo no disponible");
});

test("F7-F9: degraded Worker sources are always visible; incomplete data with no threat is grey, never NONE", () => {
  const v = buildView({ threat: { ...threatWarning, sources_degraded: ["nws", "firms"] }, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.degraded, "Some hazard sources unavailable: NWS, NASA FIRMS"); assert.equal(v.banner.cls, "WARNING");
  const al = { ...alertWarning, level: "NONE", data: "unavailable", data_reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT", last_known: true };
  const n = buildView({ threat: { level: "UNKNOWN", reason: "INCOMPLETE_DATA_NO_KNOWN_THREAT", sources_degraded: ["eccc"] }, alert: al, hazards: hzFresh }, bundle, ROUTES, "fr", "ok", I18N);
  assert.equal(n.banner.cls, "UNKNOWN"); assert.equal(n.banner.dataReason, "Sources de danger manquantes — sécurité non confirmée");
  assert.equal(n.degraded, "Certaines sources de danger indisponibles : ECCC");
  assert.equal(buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N).degraded, "");
  assert.equal(buildView({ threat: { ...threatWarning, sources_degraded: ["invalid_features", "tile_list", "generated_time"] }, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N).degraded,
               "Some hazard sources unavailable: invalid hazard records, coverage list, data timestamp");
});

test("F1: data age comes from riskd (keeps counting when hazardd dies), not from hazardd's frozen status", () => {
  const v = buildView({ threat: { ...threatWarning, data_age_s: 640 }, alert: alertWarning, hazards: { ...hzFresh, age_s: 12 } }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.data.age, 640);
  const s = buildView({ threat: { ...threatWarning, data_state: "stale", data_age_s: 1000 }, alert: { ...alertWarning, data: "stale" }, hazards: { ...hzFresh, age_s: 12 } }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(s.banner.stale, true); assert.equal(s.data.stale, true);
  assert.equal(s.data.state, "stale", "header must not keep saying 'fresh' from hazardd's frozen status");
});

test("Item 5/6: hazard age shown, satellite caveat for fires, official-orders line in every language", () => {
  const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(v.hazards[0].age, "satellite detection 22 min ago");
  assert.match(v.fireNote, /satellites: they can be several hours old and can miss fires/);
  assert.equal(v.official, "Official evacuation orders take priority over this display");
  const fr = buildView({ threat: { ...threatWarning, hazards: [{ ...threatWarning.hazards[0], age_min: 185 }] }, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "fr", "ok", I18N);
  assert.equal(fr.hazards[0].age, "détection satellite il y a 3 h 5 min"); assert.match(fr.official, /ordres d'évacuation officiels/);
  const es = buildView({ threat: { ...threatWarning, hazards: [{ ...threatWarning.hazards[0], kind: "weather_alert", age_min: 4000 }] }, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "es", "ok", I18N);
  assert.equal(es.hazards[0].age, "emitida hace 2 d"); assert.equal(es.fireNote, "", "no satellite caveat without fires");
  for (const l of ["en", "fr", "es"]) assert.ok(I18N[l].official && I18N[l].fireNote && I18N[l].ago.fire);
  const html = readFileSync(new URL("build/www/index.html", T), "utf8");
  assert.ok(html.includes('id="official"'), "official-orders line is part of the page layout");
});

test("Review #12: off-route status is spelled out in every language", () => {
  const th = { ...threatWarning, level: "ADVISORY", off_route: true, route: { id: "us93-north", label: "Off the planned route", status: "OFF_ROUTE" } };
  for (const [l, want] of [["en", "Off the planned route — route ahead not checked"], ["fr", "Hors de l'itinéraire prévu — route devant non vérifiée"], ["es", "Fuera de la ruta prevista — ruta adelante no verificada"]])
    assert.equal(buildView({ threat: th, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, l, "ok", I18N).route.status, want);
});

// U2 (release review): malformed features from the Worker are dropped before the map; buildView and renderMap never throw.
test("U2: malformed bundle features are dropped, the view and the map still render", () => {
  const { renderMap } = require("../src/map.js");
  const { validFeature } = require("../src/model.js");
  const good = bundle.features.slice(0, 3);
  const bad = [null, 7, "x", {}, { properties: null }, { properties: { kind: "fire" } },
    { properties: { kind: "fire", severity: 3 }, geometry: null },
    { properties: { kind: "fire", severity: 3 }, geometry: { type: "Point", coordinates: ["a", 1] } },
    { properties: { kind: "fire", severity: 3 }, geometry: { type: "Polygon", coordinates: [[[1, 2], null]] } },
    { properties: { kind: "fire", severity: 3 }, geometry: { type: "MultiPolygon", coordinates: 5 } },
    { properties: { kind: "smoke", severity: "2" }, geometry: { type: "Point", coordinates: [-114, 48] } },
    { properties: { kind: "fire", severity: 3 }, geometry: { type: "LineString", coordinates: [[0, 0], [1, 1]] } }];
  for (const b of bad) assert.equal(validFeature(b), false, JSON.stringify(b));
  for (const g of good) assert.equal(validFeature(g), true, g.id);
  const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, { ...bundle, features: [...bad, ...good] }, ROUTES, "en", "ok", I18N);
  assert.equal(v.map.features.length, good.length);
  assert.ok(renderMap(v.map, null, [], 800, 480, {}).startsWith("<svg"));
  const v2 = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, { features: "nope" }, ROUTES, "en", "ok", I18N);
  assert.equal(v2.map.features.length, 0);
  const A = require("../src/ambient.js");
  assert.equal(A.bundleIndex({ features: 5 }).features.size, 0);
});

// E11 (release review): with the link lost or connecting, the detail banner is never a level colour (SR-2).
test("E11: banner class is UNKNOWN while the connection is lost or connecting", () => {
  for (const conn of ["lost", "connecting"]) {
    const v = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", conn, I18N);
    assert.equal(v.banner.cls, "UNKNOWN", conn);
    assert.equal(v.banner.urgent, false, conn);
    const none = buildView({ threat: { ...threatWarning, level: "NONE" }, alert: { ...alertWarning, level: "NONE" }, hazards: hzFresh }, bundle, ROUTES, "en", conn, I18N);
    assert.equal(none.banner.cls, "UNKNOWN", `${conn} NONE never green`);
  }
  const ok = buildView({ threat: threatWarning, alert: alertWarning, hazards: hzFresh }, bundle, ROUTES, "en", "ok", I18N);
  assert.equal(ok.banner.cls, "WARNING");
});
