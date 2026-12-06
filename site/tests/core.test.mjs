// Decision core in the browser (site "Try it live"): target/common/risk.c and its helpers compiled UNCHANGED to WebAssembly
// (site/core). The decision code has a single source; these tests check the WebAssembly build decides exactly like a native
// build of the same files, byte for byte.
//   node --test site/tests/core.test.mjs      (gcc required; wasi-sdk 34.0 in ~/tools/wasi-sdk or $WASI_SDK for K1/K2)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, mkdtempSync, readdirSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url);
const { loadCore } = require("../src/core.js");

const SITE = new URL("..", import.meta.url).pathname, TARGET = new URL("../../target/", import.meta.url).pathname;
const WASM = readFileSync(SITE + "core/kahuola_core.wasm");
const WASI = process.env.WASI_SDK || homedir() + "/tools/wasi-sdk";
const haveWasi = existsSync(WASI + "/VERSION") && /^34\.0/.test(readFileSync(WASI + "/VERSION", "utf8"));
const tmp = mkdtempSync(tmpdir() + "/kahuola-core-");
const CORE = ["kjson", "hz", "risk", "kgeo", "corridor", "alertpolicy", "summary"].map((f) => TARGET + "common/" + f + ".c");

test("K1: the committed module is built from the current sources (reproducible build)", { skip: !haveWasi && "wasi-sdk 34.0 not installed" }, () => {
  execFileSync(SITE + "core/build.sh", [tmp + "/rebuilt.wasm"]);
  assert.ok(readFileSync(tmp + "/rebuilt.wasm").equals(WASM), "site/core/kahuola_core.wasm is out of date: run site/core/build.sh");
});

test("K2: every rule and boundary scenario of target/tests gives byte-identical results in WebAssembly and natively", { skip: !haveWasi && "wasi-sdk 34.0 not installed" }, () => {
  execFileSync(SITE + "core/tests/build.sh", [tmp]);
  const host = execFileSync(tmp + "/scen-host", [TARGET + "tests"], { env: { ...process.env, TZ: "UTC" }, maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const wasm = execFileSync(process.execPath, ["--no-warnings", SITE + "core/tests/run_wasi.mjs", tmp + "/scen.wasm", TARGET], { maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"] });
  const lines = host.toString().split("\n").filter((l) => /^\d+ b?-?\d+ /.test(l)).length;
  assert.ok(lines > 4000, `the suites traced ${lines} decision outputs`);
  assert.ok(host.equals(wasm), "WebAssembly and native traces differ");
});

function nativeGlue() {
  const exe = tmp + "/live-host";
  if (!existsSync(exe)) execFileSync("gcc", ["-std=c11", "-D_DEFAULT_SOURCE", "-O2", "-o", exe, SITE + "core/tests/live_main.c", SITE + "core/kahuola_core.c", ...CORE, "-lm"]);
  return exe;
}

test("K3: the committed module equals a native build of the same glue on every recorded bundle, grid of positions, all data states", async () => {
  const exe = nativeGlue();
  const bundles = readdirSync(TARGET + "tests/data").filter((f) => f.startsWith("bundle_") && f.endsWith(".json"));
  assert.ok(bundles.length >= 5);
  let n = 0;
  for (const b of bundles) {
    const js = readFileSync(TARGET + "tests/data/" + b, "utf8"), B = JSON.parse(js);
    const [lon, lat] = (B.tiles && B.tiles[0] ? B.tiles[0].split("_").map(Number) : [-120, 47]).map((v) => v + 0.5);
    const gen = Date.parse(B.generated) / 1000 || 1796000000;
    const lines = [];
    for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) for (const [d, age, dt] of [[0, 60, 120], [1, 1200, 1200], [2, -1, 120], [0, 30, -700]])
      lines.push(["e", (lat + i * 0.15).toFixed(4), (lon + j * 0.15).toFixed(4), gen + dt, d, age]);
    for (let s = 1; s <= 20; s++) lines.push(["t", lat.toFixed(4), lon.toFixed(4), (s * 2654435761) >>> 0]);
    const host = execFileSync(exe, [TARGET + "tests/data/" + b], { input: lines.map((l) => l.join(" ")).join("\n") + "\n", maxBuffer: 1 << 28 }).toString().split("\n").filter(Boolean);
    const c = await loadCore(WASM);
    assert.ok(c.load(js), `${b}: ${c.error()}`);
    lines.forEach((l, i) => {
      const r = l[0] === "e" ? c.evaluate(+l[1], +l[2], +l[3], ["fresh", "stale", "missing"][l[4]], +l[5]) : c.tiles(+l[1], +l[2], +l[3]);
      assert.equal(`${Buffer.byteLength(r)} ${r}`, host[i], `${b} line ${i}: ${l.join(" ")}`); n++;
    });
    assert.deepEqual(c.calls, {}, `${b}: the core called no WASI function (no clock, no files)`);
  }
  assert.ok(n > 3000, `${n} comparisons`);
});

test("K4: no planned route: vehicle-distance rules only, route not evaluated", async () => {
  const c = await loadCore(WASM);
  const js = readFileSync(TARGET + "tests/data/bundle_mt_fixture.json", "utf8");
  assert.ok(c.load(js));
  const r = JSON.parse(c.evaluate(48.40, -114.52, Date.parse(JSON.parse(js).generated) / 1000 + 60, "fresh", 60));
  assert.equal(r.rules, "kahuola-rules/5");
  assert.equal(r.route.status, "NOT_EVALUATED"); assert.equal(r.route_planned, ""); assert.equal(r.route_km, -1); assert.equal(r.direction, "unknown");
  assert.ok(r.hazards.length > 0 && r.hazards.every((h) => h.where === "vehicle"), JSON.stringify(r.hazards.map((h) => h.where)));
  assert.notEqual(r.level, "NONE");
});

test("K5: unknown is never shown as safe: no data, stale data and a bad clock give UNKNOWN, never NONE", async () => {
  const c = await loadCore(WASM);
  const live = JSON.parse(readFileSync(TARGET + "tests/data/bundle_mt_fixture.json", "utf8")); live.mode = "live";   // live: the clock check applies
  const gen = Date.parse(live.generated) / 1000;
  assert.equal(JSON.parse(c.evaluate(48.4, -114.52, gen, "missing", -1)).level, "UNKNOWN", "nothing loaded");
  assert.ok(c.load(JSON.stringify(live)));
  for (const [lat, lon] of [[47.0, -110.0], [48.4, -114.52]]) {
    const missing = JSON.parse(c.evaluate(lat, lon, gen + 60, "missing", -1));
    assert.equal(missing.level, "UNKNOWN");
    const clock = JSON.parse(c.evaluate(lat, lon, gen - 700, "fresh", 30));
    assert.equal(clock.level, "UNKNOWN");   // outside the data: no data for the position (checked first); inside: the clock
  }
  assert.equal(JSON.parse(c.evaluate(48.4, -114.52, gen - 700, "fresh", 30)).reason, "CLOCK_NOT_PLAUSIBLE");
  const far = JSON.parse(c.evaluate(30.0, -90.0, gen + 60, "fresh", 60));   // outside the bundle's tiles
  assert.equal(far.level, "UNKNOWN"); assert.equal(far.reason, "NO_HAZARD_DATA_FOR_POSITION");
  assert.equal(c.load("{not json"), false);
});

test("K6: tiles are hazardd's corridor tiles around the point plus 4 padding tiles, shuffled; never the position", async () => {
  const c = await loadCore(WASM);
  const base = c.tiles(47.84, -120.02, 1, 90, 0).split(",");
  assert.ok(base.includes("-121_47") || base.includes("-120_47"), base.join());
  const seen = new Set();
  for (let s = 1; s <= 10; s++) {
    const t = c.tiles(47.84, -120.02, s * 977).split(",");
    assert.equal(t.length, base.length + 4, "4 padding tiles");
    for (const b of base) assert.ok(t.includes(b), "all corridor tiles requested");
    assert.ok(t.every((x) => /^-?\d+_-?\d+$/.test(x)), "tile ids only: no coordinates");
    assert.ok(t.length <= 64, "Worker limit");
    seen.add(t.join());
  }
  assert.ok(seen.size > 5, "padding and order change with the seed");
});
