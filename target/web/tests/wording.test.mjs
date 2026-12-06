// Wording (decided by the team 2026-12-04): the system is never called "real-time" or "instant"; "What we monitor" states the
// typical delay of each source as documented by the source, plus Kahu Ola's own delay (Worker cache + hazardd refresh
// every 5 min). Expected first:
//  W1 no HMI string or source file says real-time / real time / instant (EN), temps réel / instantané (FR), tiempo real /
//     instantáneo (ES);
//  W2 the coverage model gives delay lines per country: US and Canada each name every monitored source family with its
//     documented update rate and "+ up to N min in Kahu Ola" (FIRMS and reports 10, perimeters 20 US, alerts 7, smoke/air 35;
//     BC reports 20; CWFIS 3 h 5 min), in EN/FR/ES.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const A = require("../src/ambient.js");
const FORBIDDEN = /real[- ]?time|realtime|\binstant|temps[- ]r[ée]el|instantan|tiempo[- ]real/i;

test("W1: no 'real-time' / 'instant' wording in the HMI (any language)", () => {
  const dir = new URL("../src/", import.meta.url);
  for (const f of readdirSync(dir)) {
    const txt = readFileSync(new URL(f, dir), "utf8");
    const m = txt.match(FORBIDDEN);
    assert.equal(m, null, `${f}: "${m && m[0]}"`);
  }
});

test("W2: What we monitor states typical delays per source plus Kahu Ola's own delay", () => {
  const want = { US: [/FIRMS/, /NIFC\/IRWIN/, /NIFC WFIGS/, /NWS/, /HMS/, /AirNow/], CA: [/FIRMS/, /BC Wildfire Service/, /CWFIS/, /ECCC/, /HMS/, /AQHI/] };
  for (const lang of ["en", "fr", "es"]) {
    for (const c of ["US", "CA"]) {
      const m = A.coverageModel(c, null, Date.now(), I18N[lang]);
      assert.ok(Array.isArray(m.delays) && m.delays.length === 5, `${lang} ${c}: ${m.delays}`);
      assert.ok(m.delayTitle, `${lang} ${c} title`);
      const all = m.delays.join(" | ");
      for (const re of want[c]) assert.match(all, re, `${lang} ${c}`);
      assert.doesNotMatch(all + m.delayTitle, FORBIDDEN);
    }
  }
  const us = A.coverageModel("US", null, Date.now(), I18N.en).delays, ca = A.coverageModel("CA", null, Date.now(), I18N.en).delays;
  assert.match(us[0], /\+ up to 10 min in Kahu Ola/); assert.match(us[1], /every 5 min.*\+ up to 10 min/);
  assert.match(us[2], /\+ up to 20 min/); assert.match(us[3], /\+ up to 7 min/); assert.match(us[4], /\+ up to 35 min/);
  assert.match(ca[1], /every 2 h.*\+ up to 20 min/); assert.match(ca[2], /daily.*\+ up to 3 h 5 min/);
});
