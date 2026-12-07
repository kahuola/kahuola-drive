// Headless HMI harness: runs the BUILT page's script (build/www/index.html) in a Node VM with a minimal DOM stub,
// Node's WebSocket and fetch, against a bridge (mock or real). Records what the screen shows, as transitions.
//   node web/tests/harness.mjs http://127.0.0.1:8090 [seconds=30] [lang=en]
// Prints one line per change of: ambient overlay (mode/level/variant/reason, frame), connection, detail-view banner, alert log;
// then the tones the page played (sound switched on) and a JSON summary (modes seen, final overlay, normalPillSeen, tones).
import { readFileSync } from "node:fs";
import vm from "node:vm";

const base = process.argv[2] || "http://127.0.0.1:8090";
const secs = Number(process.argv[3] || 30), lang = process.argv[4] || "en";
const html = await (await fetch(base + "/")).text();
const data = html.match(/<script type="application\/json" id="hmi-data">([\s\S]*?)<\/script>/)[1];
const code = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/)[1];

class El {
  constructor(id) { this.id = id; this.textContent = ""; this.className = ""; this._html = ""; this.children = []; this.style = {}; this.dataset = {}; }
  set innerHTML(h) { this._html = h; this.children = [...h.matchAll(/<(div|span)\b[^>]*>/g)].map(() => new El()); }
  get innerHTML() { return this._html; }
  get firstChild() { return this.children[0]; } get lastChild() { return this.children[this.children.length - 1]; }
  replaceChildren(...c) { this.children = c; } prepend(c) { this.children.unshift(c); } remove() { this.removed = true; }
  get text() { return this.children.length ? this.children.map((c) => c.text ?? c.textContent).join(" | ") : this.textContent; }
}
const els = {};
const getEl = (id) => (els[id] ??= (() => { const e = new El(id); if (id === "unavail") e.children = [new El("unavail-text"), new El("unavailWhy")]; return e; })());
els.unavailWhy = getEl("unavail").children[1];
const langBtns = ["en", "fr", "es"].map((l) => { const b = new El(); b.dataset.l = l; return b; });
const store = { "kahuola.lang": lang }, t0 = Date.now();
/* Tones: a recording AudioContext; sound is switched on as a driver would (the press's own tone is not counted). beep()
 * starts oscillator i of a pattern at currentTime + i*step, so index 0 marks one tone; its frequency names the pattern. */
const KIND_BY_F = { 660: "tone", 880: "urgent", 988: "evacuate", 440: "grey" }, tones = [];
class RecCtx {
  constructor() { this.currentTime = 0; this.destination = {}; }
  createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
  createOscillator() { const o = { frequency: { value: 0 }, connect() {}, stop() {},
    start: (t) => { if (t === this.currentTime) tones.push({ t: Math.round((Date.now() - t0) / 1000), kind: KIND_BY_F[o.frequency.value] || String(o.frequency.value) }); } }; return o; }
}
const ctx = {
  document: { getElementById: getEl, createElement: () => new El(), querySelectorAll: () => langBtns, documentElement: {} },
  window: {}, location: { host: new URL(base).host }, innerWidth: 1280, innerHeight: 720, addEventListener() {},
  localStorage: { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; } },
  WebSocket, AudioContext: RecCtx, fetch: (u, o) => fetch(new URL(u, base), o), setTimeout, setInterval, clearInterval, console, JSON, Date, Math, Set, Object, Array, Promise,
};
ctx.window = ctx;
getEl("hmi-data").textContent = data;
vm.createContext(ctx);
vm.runInContext(code, ctx);
getEl("sound").onclick(); tones.length = 0;

let last = "", lines = 0;
const seen = { modes: new Set(), overlays: new Set(), final: null, normalPillSeen: false, levels: new Set(), unavailable: false, stale: false, lost: false, missed: 0, maxLog: 0, mapBytes: 0, car: false, fires: 0 };
const timer = setInterval(() => {
  const b = getEl("banner"), u = getEl("unavail"), s = getEl("stale"), lost = getEl("lost"), log = getEl("log"), map = getEl("map").innerHTML;
  const state = { conn: getEl("conn").textContent, banner: b.className, lvl: getEl("lvl").textContent + (getEl("lk").textContent ? " " + getEl("lk").textContent : ""),
    msg: getEl("msg").textContent, unavailable: u.className === "show" ? getEl("unavailWhy").textContent : "", stale: s.className === "show",
    ov: (() => { const o = getEl("overlay").dataset, f = getEl("frame").dataset; const h = getEl("overlay").innerHTML, cat = (h.match(/data-cat="([a-z_]+)"/) || [])[1], on = (h.match(/class="oname">([^<]*)</) || [])[1];
      const sf = h.includes('class="safety first"') ? " safety>action" : h.includes('class="safety"') ? " action>safety" : "";
      return `${o.mode}/${o.level}${o.variant ? "/" + o.variant : ""}${o.compact ? "/compact" : ""} frame=${f.width || 0}${f.style ? f.style[0] : ""}${o.reason ? " «" + o.reason + "»" : ""}${cat ? " cat=" + cat : ""}${on ? " [" + on + "]" : ""}${sf}`; })(),
    lost: lost.className === "show", log: log.children.map((c) => c.textContent), data: getEl("data").textContent };
  const od = getEl("overlay").dataset; seen.modes.add(od.mode); seen.overlays.add(state.ov); seen.final = state.ov;
  seen.normalPillSeen ||= od.mode === "pill" && od.variant === "ok";
  seen.levels.add(state.banner.split(" ")[0]); seen.unavailable ||= !!state.unavailable; seen.stale ||= state.stale; seen.lost ||= state.lost;
  seen.missed = Math.max(seen.missed, log.children.filter((c) => c.className === "missed").length); seen.maxLog = Math.max(seen.maxLog, log.children.length);
  seen.mapBytes = Math.max(seen.mapBytes, map.length); seen.car ||= map.includes("rotate("); seen.fires = Math.max(seen.fires, (map.match(/fill="#ff3b1f"/g) || []).length);
  const key = JSON.stringify({ ...state, log: state.log.slice(0, 1) });
  if (key !== last) {
    last = key; lines++;
    const t = ((Date.now() - t0) / 1000).toFixed(0).padStart(3);
    console.log(`t=${t}s OVERLAY ${state.ov.padEnd(30)} conn=${state.conn.slice(0, 18).padEnd(18)} banner=${state.banner.padEnd(16)} ${state.lvl.padEnd(22)} ${state.unavailable ? "[UNAVAILABLE: " + state.unavailable + "] " : ""}${state.stale ? "[STALE] " : ""}${state.lost ? "[LOST] " : ""}| ${state.msg.slice(0, 40)} | ${state.data}`);
  }
  if (Date.now() - t0 > secs * 1000) {
    clearInterval(timer);
    for (const x of tones) console.log(`t=${String(x.t).padStart(3)}s TONE ${x.kind}`);
    console.log("SUMMARY " + JSON.stringify({ ...seen, modes: [...seen.modes], overlays: [...seen.overlays], levels: [...seen.levels], tones }));
    process.exit(0);
  }
}, 200);
