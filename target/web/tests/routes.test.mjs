// Item 2 (2026-12-04): route option labels in French and Spanish for every route. riskd sends the option label from the
// options file (English) and four fixed labels of its own. Expected first:
//  T1 every option of every riskd config (route_id + options file) has EN/FR/ES in web/data/option_names.json, keyed
//     "<planned route id>/<option id>"; the EN text equals the options file label exactly; FR and ES are translations
//     (differ from EN);
//  T2 the ambient panel action and the detail route card use the translated label ("Itinéraire conseillé : Faire
//     demi-tour …"); an option not in the table falls back to riskd's own label (never empty);
//  T3 riskd's fixed labels ("Continue on current route", "Return to the planned route", "Off the planned route",
//     "No evacuation route for this hazard") are translated too;
//  T4 the build embeds option_names in the page data.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { I18N } = require("../src/i18n.js");
const { I18N_AMB } = require("../src/i18n_ambient.js");
const { I18N_HZ } = require("../src/i18n_hazards.js");
for (const l of Object.keys(I18N)) { I18N[l].amb = I18N_AMB[l]; I18N[l].hz = I18N_HZ[l]; }
const { buildView } = require("../src/model.js");
const A = require("../src/ambient.js");
const ROOT = new URL("../../", import.meta.url);
const OPT = JSON.parse(readFileSync(new URL("web/data/option_names.json", ROOT), "utf8"));

test("T1: every option of every route has EN/FR/ES; EN equals the options file", () => {
  let n = 0;
  for (const f of readdirSync(new URL("config/", ROOT)).filter((x) => /^riskd.*\.conf$/.test(x))) {
    const c = readFileSync(new URL(`config/${f}`, ROOT), "utf8");
    const rid = (c.match(/^route_id\s*=\s*(\S+)/m) || [])[1], op = (c.match(/^options\s*=\s*(\S+\.options)/m) || [])[1];
    if (!rid || !op) continue;
    const opts = [...readFileSync(new URL(`routes/${op.split("/").pop()}`, ROOT), "utf8").matchAll(/^option (\S+) (.+)$/gm)];
    for (const [, id, label] of opts) {
      const e = OPT[`${rid}/${id}`]; n++;
      assert.ok(e && e.en && e.fr && e.es, `${rid}/${id}`);
      assert.equal(e.en, label.trim(), `${rid}/${id} EN`);
      assert.notEqual(e.fr, e.en); assert.notEqual(e.es, e.en);
    }
  }
  assert.ok(n >= 5, `${n} options`);
});

const snap = (route, planned = "us97-chelan") => ({ threat: { level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", data_state: "fresh", data_age_s: 30, route_planned: planned, route_km: 120,
  hazards: [{ id: "f", kind: "fire", severity: 3, level: "WARNING", reason: "FIRE_ON_ROUTE_AHEAD", where: "route_ahead", distance_km: 0, along_km: 30, age_min: 60 }], route, sources_degraded: [] },
  alert: { id: 1, kind: "ESCALATION", alert: true, priority: "urgent", sound: true, level: "WARNING", last_known: false, data: "ok", data_reason: "", reason: "FIRE_ON_ROUTE_AHEAD", message: { en: "x" }, recent: [] },
  hazards: { state: "fresh", stale: false, online: true, source: "network", age_s: 30 } });
const TB = { id: "turn-back", label: "Turn back the way you came (US-97 south, then US-2 west)", status: "ALTERNATIVE" };
function both(route, lang, planned) {
  const s = snap(route, planned), v = buildView(s, null, { byRouteId: {}, route_area: {} }, lang, "ok", I18N, null);
  const x = { routeNames: { "us97-chelan": { en: "US-2 east, then US-97 north to Pateros", fr: "la US-2", es: "la US-2" } }, optionNames: OPT };
  return { p: A.presentation(v, s, "ok", { minimizedRank: -1 }, x), d: A.detailRoute(v, s, x) };
}

test("T2: panel action and detail route card use the translated option label; unknown option falls back", () => {
  for (const lang of ["en", "fr", "es"]) {
    const { p, d } = both(TB, lang);
    assert.ok(p.action.includes(OPT["us97-chelan/turn-back"][lang]), `${lang} ${p.action}`);
    assert.equal(d.action, p.action);
  }
  assert.equal(both(TB, "fr").p.action, "Itinéraire conseillé : " + OPT["us97-chelan/turn-back"].fr);
  const unk = both({ id: "nope", label: "Some riskd label", status: "ALTERNATIVE" }, "fr");
  assert.ok(unk.p.action.endsWith("Some riskd label"), unk.p.action);
});

test("T3: riskd's fixed labels are translated", () => {
  for (const lang of ["fr", "es"]) for (const en of ["Continue on current route", "Return to the planned route", "Off the planned route", "No evacuation route for this hazard"]) {
    const t = A.routeLabelText({ id: "x", label: en }, "us97-chelan", lang, I18N[lang], OPT);
    assert.ok(t && t !== en, `${lang} ${en} -> ${t}`);
  }
  assert.equal(A.routeLabelText({ id: "x", label: "Continue on current route" }, "x", "en", I18N.en, OPT), "Continue on current route");
});

test("T4: the build embeds option_names", () => {
  const src = readFileSync(new URL("scripts/build_hmi.py", ROOT), "utf8");
  assert.match(src, /option_names\.json/);
  assert.match(readFileSync(new URL("web/src/app.js", ROOT), "utf8"), /optionNames: DATA\.option_names/);
});
