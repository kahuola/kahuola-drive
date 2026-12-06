// Replay site test: the BUILT site page (site/public/hmi.html: the real HMI page + replay.js) replays each recording, and
// the screen shows the same overlay level sequence as the real HMI page showed against the running bridge on the QNX
// target during the recording (NAME.levels.json: what web/tests/harness.mjs saw on the real page while recording).
//   python3 -I site/tools/build_site.py && node --test site/tests/*.test.mjs
// The page runs in a Node VM with the harness's DOM stub and a fake clock (no waiting). Sampling every 200 ms, as the
// harness does; consecutive duplicates removed (as in levels.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import vm from "node:vm";

const SITE = new URL("..", import.meta.url).pathname;
const page = readFileSync(SITE + "public/hmi.html", "utf8");
const data = page.match(/<script type="application\/json" id="hmi-data">([\s\S]*?)<\/script>/)[1];
const scripts = [...page.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const siteData = JSON.parse(readFileSync(SITE + "public/index.html", "utf8").match(/<script type="application\/json" id="site-data">([\s\S]*?)<\/script>/)[1]);

class El {
  constructor(id) { this.id = id; this.textContent = ""; this.className = ""; this._html = ""; this.children = []; this.style = {}; this.dataset = {}; }
  set innerHTML(h) { this._html = h; this.children = [...h.matchAll(/<(div|span)\b[^>]*>/g)].map(() => new El()); }
  get innerHTML() { return this._html; }
  get firstChild() { return this.children[0]; } get lastChild() { return this.children[this.children.length - 1]; }
  replaceChildren(...c) { this.children = c; } prepend(c) { this.children.unshift(c); } remove() { this.removed = true; }
}

function fakeClock() {
  let now = 0, id = 0; const timers = [];
  return {
    now: () => now,
    setTimeout: (f, ms) => { timers.push({ id: ++id, at: now + Math.max(0, ms || 0), f }); return id; },
    setInterval: (f, ms) => { timers.push({ id: ++id, at: now + ms, f, every: ms }); return id; },
    clear: (i) => { const k = timers.findIndex((t) => t.id === i); if (k >= 0) timers.splice(k, 1); },
    async advance(to) {
      for (;;) {
        timers.sort((a, b) => a.at - b.at || a.id - b.id);
        const t = timers[0];
        if (!t || t.at > to) break;
        now = t.at;
        if (t.every) t.at += t.every; else timers.shift();
        t.f();
        await new Promise((r) => setImmediate(r));       // let fetch().then(...) run, as in a browser
      }
      now = to;
    },
  };
}

async function replay(rec, synthetic) {
  const clock = fakeClock(), els = {};
  const getEl = (id) => (els[id] ??= (() => { const e = new El(id); if (id === "unavail") e.children = [new El("unavail-text"), new El("unavailWhy")]; return e; })());
  els.unavailWhy = getEl("unavail").children[1];
  const langBtns = ["en", "fr", "es"].map((l) => { const b = new El(); b.dataset.l = l; return b; });
  const store = { "kahuola.lang": "en" };
  const ctx = {
    document: { getElementById: getEl, createElement: () => new El(), querySelectorAll: () => langBtns, documentElement: {} },
    location: { host: "" }, innerWidth: 1280, innerHeight: 720, addEventListener() {},
    localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
    performance: { now: clock.now }, setTimeout: clock.setTimeout, setInterval: clock.setInterval, clearTimeout: clock.clear, clearInterval: clock.clear,
    console, JSON, Date, Math, Set, Object, Array, Promise, Map, Number, String, RegExp, Intl,
    WebSocket: function () { throw new Error("the replay must not open a real WebSocket"); },
    fetch: () => { throw new Error("the replay must not use the network"); },
    parent: { KAHUOLA_PLAY: { rec, synthetic: synthetic ? { line: siteData.labels.syntheticLine, alert: siteData.labels.syntheticAlert, short: siteData.labels.syntheticShort } : null } },
  };
  ctx.window = ctx;
  getEl("hmi-data").textContent = data;
  vm.createContext(ctx);
  for (const s of scripts) vm.runInContext(s, ctx);
  const seq = [], evts = new Set(), names = new Set();
  for (let t = 200; t <= rec.duration_s * 1000 + 600; t += 200) {
    await clock.advance(t);
    const o = getEl("overlay").dataset;
    const ml = `${o.mode}/${o.level}`;
    if (seq[seq.length - 1] !== ml) seq.push(ml);
    for (const m of getEl("overlay").innerHTML.matchAll(/class="evt">([^<]*)</g)) evts.add(m[1]);
    for (const m of getEl("overlay").innerHTML.matchAll(/class="oname">([^<]*)</g)) names.add(m[1]);
  }
  return { seq, evts, names };
}

const recs = readdirSync(SITE + "public/rec").filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)).sort();
test("every scene of the site has a recording with its ground-truth screen log", () => {
  assert.ok(recs.includes("us") && recs.includes("ca") && recs.includes("resilience") && recs.some((r) => r.startsWith("gallery-")));
  for (const r of recs) assert.ok(existsSync(SITE + `recordings/${r}.levels.json`), r);
});

for (const name of recs) {
  test(`replay of ${name} shows the same level sequence as the recorded run`, async () => {
    const rec = JSON.parse(readFileSync(SITE + `public/rec/${name}.json`, "utf8"));
    const synthetic = name.startsWith("gallery-");
    const { seq, evts, names } = await replay(rec, synthetic);
    const want = JSON.parse(readFileSync(SITE + `recordings/${name}.levels.json`, "utf8")).screen_levels;
    assert.ok(want.length > 0, "ground truth has screen lines");
    assert.deepEqual(seq, want);
    if (synthetic) {
      for (const e of evts) assert.ok(!/Hazard data is real|Live hazard data|Recorded real data|Live data/.test(e), `synthetic scene must not claim real or live data: ${e}`);
      for (const n of names) assert.ok(!/Official alert/.test(n), `synthetic scene must not name an official alert: ${n}`);
    }
  });
}

test("synthetic scenes show the synthetic data line and alert name, recorded scenes keep the HMI's own line", async () => {
  const g = recs.find((r) => r.startsWith("gallery-") && /"level":"(WARNING|EVACUATE|WATCH|ADVISORY)"/.test(readFileSync(SITE + `public/rec/${r}.json`, "utf8")));
  const a = await replay(JSON.parse(readFileSync(SITE + `public/rec/${g}.json`, "utf8")), true);
  assert.ok([...a.evts].some((e) => e === siteData.labels.syntheticLine.en), [...a.evts].join(" | "));
  const t = await replay(JSON.parse(readFileSync(SITE + "public/rec/gallery-00.json", "utf8")), true);     // tornado: a weather alert
  assert.ok([...t.names].some((n) => n.startsWith(siteData.labels.syntheticAlert.en + ": ")), [...t.names].join(" | "));
  const q = await replay(JSON.parse(readFileSync(SITE + "public/rec/gallery-16.json", "utf8")), true);    // no hazard: the quiet pill
  assert.ok([...q.evts].some((e) => e === siteData.labels.syntheticShort.en), [...q.evts].join(" | "));   // UI review 7f: compact line
  const b = await replay(JSON.parse(readFileSync(SITE + "public/rec/us.json", "utf8")), false);
  assert.ok([...b.evts].some((e) => /Hazard data is real/.test(e)), [...b.evts].join(" | "));
});

test("player follows only the HMI's language buttons (\"What we monitor\" shares their .langs styling)", () => {
  const player = readFileSync(SITE + "src/player.js", "utf8");
  assert.ok(player.includes('f.contentDocument.querySelectorAll(".langs button[data-l]")'), "language buttons only");
  assert.ok(!/contentDocument\.querySelectorAll\("\.langs button"\)/.test(player));
});
