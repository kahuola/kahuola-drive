// SR-11 (approved 2026-12-02 with a start-up screen): the prototype label and the official-orders line are shown once on
// a start-up screen, in addition to every alert card, panel, grey state and the detail view. Expected results written first.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const A = require("../src/ambient.js");
const css = readFileSync(new URL("../src/ambient.css", import.meta.url), "utf8");

test("start-up screen content: title, prototype label, official-orders line, Continue (EN/FR/ES)", () => {
  for (const lang of ["en", "fr", "es"]) {
    const T = I18N[lang], s = A.startupContent(T);
    assert.equal(s.prototype, T.prototype); assert.equal(s.official, T.official);
    assert.ok(s.title && s.intro && s.button, lang);
    const html = A.startupHtml(s);
    for (const x of [s.title, s.intro, s.prototype, s.official, s.button]) assert.ok(html.includes(A.ambEsc(x)), `${lang}: ${x}`);
    assert.ok(html.includes('data-act="startup-ok"'));
  }
  assert.match(I18N.en.prototype, /Prototype/); assert.match(I18N.en.official, /Official evacuation orders take priority/);
});

test("shown once at start; dismissed by Continue, by an alert card or panel, or after 20 s; never shown again", () => {
  let s = A.startupInit(1000);
  assert.equal(s.visible, true);
  s = A.startupTrack(s, { mode: "grey" }, 5000);  assert.equal(s.visible, true, "connecting/grey: stays (the grey card stays visible beside it)");
  s = A.startupTrack(s, { mode: "pill" }, 8000);  assert.equal(s.visible, true);
  assert.equal(A.startupTrack(s, { mode: "card" }, 9000).visible, false, "an alert card dismisses it");
  assert.equal(A.startupTrack(s, { mode: "panel" }, 9000).visible, false, "a panel dismisses it");
  assert.equal(A.startupTrack(s, { mode: "pill" }, 1000 + 20000).visible, false, "timeout 20 s");
  const d = A.startupDismiss(s, 9000); assert.equal(d.visible, false);
  assert.equal(A.startupTrack(d, { mode: "pill" }, 9500).visible, false, "never again in this session");
});

test("layout: the start-up card never covers the top-right overlay area (alert card / grey state stay visible)", () => {
  const rule = css.match(/#startup\{[^}]*\}/)[0];
  const left = Number(rule.match(/left:(\d+)px/)[1]), width = Number(rule.match(/width:(\d+)px/)[1]);
  assert.ok(left + width <= 1280 - 30 - 420 - 10, `start-up right edge ${left + width} must stay left of the overlay card (x >= 830)`);
  assert.ok(/#startup \.btns button|\.btns button\{min-height:60px/.test(css), "Continue is a 60 px touch target");
});
