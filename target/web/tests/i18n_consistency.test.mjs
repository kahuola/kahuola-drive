// Translation consistency (release review 2026-12-04, items I2-I5). Expected first:
//  I2 every route-ahead headline that says "on your route" in English says it in French ("sur votre itinéraire") and
//     Spanish ("en su ruta");
//  I3 every *_ROUTE_AHEAD / *_AREA_AHEAD reason keeps "ahead" in French ("devant vous") and Spanish ("por delante");
//  I4 the Spanish TSUNAMI_WARNING uses the WARNING word ("Advertencia"), never the ADVISORY word ("Aviso");
//  I5 the quiet "Monitoring" pill does not reuse the WATCH level word in French or Spanish.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");

const ROUTE = { fr: "sur votre itinéraire", es: "en su ruta" };
const AHEAD = { fr: "devant vous", es: "por delante" };

test("I2 route-ahead headlines keep 'on your route' in FR and ES", () => {
  for (const [k, en] of Object.entries(I18N_AMB.en.headAhead)) {
    if (!/on your route/.test(en)) continue;
    for (const l of ["fr", "es"]) assert.ok(I18N_AMB[l].headAhead[k].includes(ROUTE[l]), `${l} headAhead.${k}: ${I18N_AMB[l].headAhead[k]}`);
  }
});

test("I3 route-ahead reasons keep 'ahead' in FR and ES", () => {
  for (const k of Object.keys(I18N.en.reason).filter((k) => /_(ROUTE|AREA)_AHEAD$/.test(k))) {
    assert.match(I18N.en.reason[k], /ahead/, `en reason.${k}`);
    for (const l of ["fr", "es"]) assert.ok(I18N[l].reason[k].includes(AHEAD[l]), `${l} reason.${k}: ${I18N[l].reason[k]}`);
  }
});

test("I4 Spanish tsunami warning uses the WARNING word", () => {
  assert.match(I18N.es.reason.TSUNAMI_WARNING, /^Advertencia/);
  assert.doesNotMatch(I18N.es.reason.TSUNAMI_WARNING, /Aviso/);
});

test("I5 the quiet pill does not sound like the WATCH level", () => {
  for (const l of ["fr", "es"]) {
    const watch = I18N[l].levels?.WATCH ?? I18N[l].level?.WATCH;
    assert.ok(watch, `${l} WATCH level name found`);
    const stem = watch.toLowerCase().slice(0, 5);
    assert.ok(!I18N_AMB[l].monitoring.toLowerCase().startsWith(stem), `${l} monitoring "${I18N_AMB[l].monitoring}" vs WATCH "${watch}"`);
    assert.notEqual(I18N_AMB[l].monitoring, "Surveillance");
  }
});

// I1 source names in the screen language: one name per Worker adapter in every language; English equals the Worker's label;
//    the French and Spanish "What we monitor" lists and source lines use them (no English feed name on a FR/ES screen).
const { I18N_HZ } = require("../src/i18n_hazards.js");
const A = require("../src/ambient.js");
import { readFileSync, readdirSync } from "node:fs";
const ADAPTERS = readdirSync(new URL("../../../worker/src/adapters/", import.meta.url)).filter((f) => f !== "index.js" && f.endsWith(".js"))
  .map((f) => readFileSync(new URL(`../../../worker/src/adapters/${f}`, import.meta.url), "utf8").match(/name: '(\w+)', label: '([^']+)'/))
  .filter(Boolean).map((m) => ({ id: m[1], label: m[2] }));

test("I1 every adapter has a source name in EN, FR and ES; EN matches the Worker label", () => {
  assert.equal(ADAPTERS.length, 11);
  for (const { id, label } of ADAPTERS) {
    assert.equal(I18N_HZ.en.srcNames[id], label, id);
    for (const l of ["fr", "es"]) assert.ok(I18N_HZ[l].srcNames[id], `${l} ${id}`);
  }
  for (const id of ["nws", "hms", "wfigs", "nifc", "bcws", "eccc", "cwfis", "aqhi", "goes"])
    for (const l of ["fr", "es"]) assert.notEqual(I18N_HZ[l].srcNames[id], I18N_HZ.en.srcNames[id], `${l} ${id} translated`);
});

test("I1 FR/ES coverage lists show translated source names even when the bundle carries the English label", () => {
  const bundle = { sources: Object.fromEntries(ADAPTERS.map(({ id, label }) => [id, { label, status: "ok", fetched: new Date().toISOString() }])) };
  for (const l of ["fr", "es"]) {
    const T = { ...I18N[l], amb: I18N_AMB[l], hz: I18N_HZ[l], lang: l.toUpperCase() };
    for (const c of ["US", "CA"]) {
      const text = JSON.stringify(A.coverageModel(c, bundle, Date.now(), T));
      for (const id of ["nws", "hms", "wfigs", "nifc", "bcws", "eccc", "cwfis", "aqhi"]) assert.ok(!text.includes(I18N_HZ.en.srcNames[id]), `${l} ${c}: English '${I18N_HZ.en.srcNames[id]}'`);
    }
  }
});

// L3 the Canadian "What we monitor" card carries the Open Government Licence statements and the ECCC data-source line.
test("L3 OGL statements on the Canadian coverage card in every language; none on the US card", () => {
  for (const l of ["en", "fr", "es"]) {
    const T = { ...I18N[l], amb: I18N_AMB[l], hz: I18N_HZ[l], lang: l.toUpperCase() };
    const ca = A.coverageModel("CA", null, Date.now(), T), us = A.coverageModel("US", null, Date.now(), T);
    assert.match(ca.licence, /Open Government Licence – British Columbia/);
    assert.match(ca.licence, l === "fr" ? /Licence du gouvernement ouvert – Canada/ : /Open Government Licence – Canada/);
    assert.match(ca.licence, l === "fr" ? /Environnement et Changement climatique Canada/ : /Environment and Climate Change Canada/);
    assert.equal(us.licence, "");
  }
});

// I6 the planned-route weather reasons use the same words as the route-ahead ones (FR "sévère", ES "Clima").
test("I6 weather reasons use the same words for 'ahead' and 'planned route'", () => {
  for (const l of ["fr", "es"]) for (const k of ["EXTREME_WEATHER_AHEAD", "SEVERE_WEATHER_AHEAD"]) {
    const first2 = (s) => s.split(" ").slice(0, 2).join(" ");
    assert.equal(first2(I18N[l].reasonPlanned[k]), first2(I18N[l].reason[k]), `${l} ${k}`);
  }
});

// W2 (Worker): a source skipped because the tile is in the other country reads "not needed for this area", not a problem.
test("W2 not_in_country sources are shown as not needed for this area, in every language", () => {
  const bundle = { sources: { eccc: { label: "ECCC", status: "skipped", note: "not_in_country" } } };
  for (const l of ["en", "fr", "es"]) {
    const T = { ...I18N[l], amb: I18N_AMB[l], hz: I18N_HZ[l], lang: l.toUpperCase() };
    const rows = A.coverageModel("CA", bundle, Date.now(), T).groups.flatMap((g) => g.rows).filter((r) => r.sources.some((s) => s.startsWith(I18N_HZ[l].srcNames.eccc)));
    assert.ok(rows.length > 0, l);
    for (const r of rows) {
      assert.ok(r.sources.some((s) => s === `${I18N_HZ[l].srcNames.eccc}: ${I18N_HZ[l].notInArea}`), `${l}: ${r.sources.join(" | ")}`);
    }
  }
});
