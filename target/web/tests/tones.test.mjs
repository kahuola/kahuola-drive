// Alert tones across alertd restarts (node --test). Runs the BUILT page's script (build/www/index.html, `make www`) in a
// Node VM with a minimal DOM stub, a scripted WebSocket and a recording AudioContext, and counts the tones the page
// plays. A tone plays once per alert alertd raised with a sound, never again for updates of the same alert, whatever
// happens to alertd's numbering (restart by the supervisor, scene restart, page left open, WebSocket reconnect).
// Expected results are fixed here before the first run.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";

const html = readFileSync(new URL("../../build/www/index.html", import.meta.url), "utf8");
const DATA = html.match(/<script type="application\/json" id="hmi-data">([\s\S]*?)<\/script>/)[1];
const CODE = html.match(/<script>([\s\S]*)<\/script>\s*<\/body>/)[1];
const KIND_BY_F = { 660: "tone", 880: "urgent", 988: "evacuate", 440: "grey" };

class El {
  constructor(id) { this.id = id; this.textContent = ""; this.className = ""; this._html = ""; this.children = []; this.style = {}; this.dataset = {}; }
  set innerHTML(h) { this._html = h; this.children = [...h.matchAll(/<(div|span)\b[^>]*>/g)].map(() => new El()); }
  get innerHTML() { return this._html; }
  get firstChild() { return this.children[0]; } get lastChild() { return this.children[this.children.length - 1]; }
  replaceChildren(...c) { this.children = c; } prepend(c) { this.children.unshift(c); } remove() { this.removed = true; }
}

/* One page: the HMI script with its inputs replaced. Returns controls for the test. */
function page() {
  const els = {}, timers = [], sockets = [], tones = [];
  const getEl = (id) => (els[id] ??= (() => { const e = new El(id); if (id === "unavail") e.children = [new El("unavail-text"), new El("unavailWhy")]; return e; })());
  class Ctx {   /* the beep() pattern starts oscillator i at currentTime + i*step: index 0 is one tone */
    constructor() { this.currentTime = 0; this.destination = {}; }
    createGain() { return { gain: { setValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} }; }
    createOscillator() { const o = { frequency: { value: 0 }, connect() {}, stop() {}, start: (t) => { if (t === this.currentTime) tones.push(KIND_BY_F[o.frequency.value] || String(o.frequency.value)); } }; return o; }
  }
  class WS { constructor(url) { this.url = url; this.readyState = 0; sockets.push(this); } close() { this.readyState = 3; } }
  const langBtns = ["en", "fr", "es"].map((l) => { const b = new El(); b.dataset.l = l; return b; });
  const ctx = {
    document: { getElementById: getEl, createElement: () => new El(), querySelectorAll: () => langBtns, documentElement: {} },
    location: { host: "127.0.0.1:8080" }, innerWidth: 1280, innerHeight: 720, addEventListener() {},
    localStorage: { getItem: () => null, setItem() {} }, WebSocket: WS, AudioContext: Ctx,
    fetch: () => Promise.reject(new Error("no network in this test")),
    setTimeout: (f) => { timers.push(f); return timers.length; }, setInterval: () => 0, clearInterval() {}, clearTimeout() {},
    console, JSON, Date, Math, Set, Map, Object, Array, Promise, Number, String,
  };
  ctx.window = ctx;
  getEl("hmi-data").textContent = DATA;
  vm.createContext(ctx);
  vm.runInContext(CODE, ctx);
  const ws = () => sockets[sockets.length - 1];
  const p = {
    tones,
    open() { const w = ws(); w.readyState = 1; w.onopen(); },
    soundOn() { getEl("sound").onclick(); tones.length = 0; },        /* the press plays one tone itself: not counted */
    boot(epoch) { p.send(A(1, "INITIAL", "NONE", { epoch })); },      /* the page's first state never sounds: a quiet start */
    send(alert, level = alert.level) {
      const threat = { level, reason: alert.reason || "FIRE_NEAR_VEHICLE", data_state: "fresh", hazards: [], route: { id: "", label: "", status: "NO_ROUTE_PLANNED" } };
      ws().onmessage({ data: JSON.stringify({ type: "state", ages_ms: { threat: 500, hazards: 2000, alert: 500 }, data: { threat, alert, hazards: { state: "empty" } } }) });
    },
    reconnect() { ws().onclose(); const t = timers.splice(0); for (const f of t) f(); p.open(); },
    alertTones() { return tones.filter((k) => k !== "grey"); },
    mode() { return getEl("overlay").dataset.mode; },
    lose() { ws().onclose(); },
    reopen() { const t = timers.splice(0); for (const f of t) f(); p.open(); },
    log() { return getEl("log").children.map((c) => ({ text: c.textContent, missed: c.className === "missed" })); },
  };
  return p;
}

/* An alert section as alertd writes it. epoch: alertd's numbering (since this fix); undefined = an alertd from before. */
function A(id, kind, level, o = {}) {
  const sound = o.sound ?? (["ESCALATION", "INITIAL", "REMINDER"].includes(kind) && ["WATCH", "WARNING", "EVACUATE"].includes(level));
  const priority = level === "WARNING" || level === "EVACUATE" ? "urgent" : level === "WATCH" ? "caution" : "info";
  const al = { id, kind, alert: kind !== "UPDATE", priority, sound, level, last_known: o.data === "unavailable", data: o.data || "ok", data_reason: "", reason: "FIRE_NEAR_VEHICLE",
               message: { en: "x", fr: "x", es: "x" }, recent: o.recent || [{ id, kind, level, data: "ok", reason: "FIRE_NEAR_VEHICLE", mono_ms: 0 }] };
  if (o.epoch !== undefined) al.epoch = o.epoch;
  return al;
}
const repeat = (p, al, n) => { for (let i = 0; i < n; i++) p.send(al); };

test("T1 alertd restarted mid-alert with the screen connected (alertd before the fix: numbering back to 1, INITIAL with sound): no tone", () => {
  const p = page(); p.open(); p.soundOn(); p.boot();
  p.send(A(3, "ESCALATION", "WATCH")); p.send(A(4, "ESCALATION", "WARNING")); repeat(p, A(4, "ESCALATION", "WARNING"), 5);
  assert.deepEqual(p.alertTones(), ["tone", "urgent"], "one tone per raised alert before the restart");
  repeat(p, A(1, "INITIAL", "WARNING"), 8);                       /* the restarted alertd's first alert and its updates */
  assert.deepEqual(p.alertTones(), ["tone", "urgent"], "the same WARNING after the restart plays no tone, on any update");
});

test("T2 alertd restarted mid-alert, alertd with this fix (same epoch, numbering goes on, INITIAL without sound): no tone", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(4, "ESCALATION", "WARNING", { epoch: 1000 })); repeat(p, A(4, "ESCALATION", "WARNING", { epoch: 1000 }), 3);
  repeat(p, A(5, "INITIAL", "WARNING", { epoch: 1000, sound: false }), 8);
  assert.deepEqual(p.alertTones(), ["urgent"]);
});

test("T3 WebSocket reconnect with the same alert current: no alert tone (before and after an alertd restart)", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(4, "ESCALATION", "WARNING", { epoch: 1000 }));
  p.reconnect(); repeat(p, A(4, "ESCALATION", "WARNING", { epoch: 1000 }), 3);
  assert.deepEqual(p.alertTones(), ["urgent"], "reconnect, same alert");
  repeat(p, A(1, "INITIAL", "WARNING"), 2);                       /* alertd before the fix restarted */
  p.reconnect(); repeat(p, A(1, "INITIAL", "WARNING"), 4);
  assert.deepEqual(p.alertTones(), ["urgent"], "reconnect after an alertd restart, same alert");
});

test("T4 a genuine new alert right after a restart still sounds, once", () => {
  for (const epoch of [undefined, 1000]) {
    const p = page(); p.open(); p.soundOn(); p.boot(epoch);
    p.send(A(6, "ESCALATION", "WARNING", { epoch }));
    const id1 = epoch ? 7 : 1, ep = epoch;
    repeat(p, A(id1, "INITIAL", "WARNING", { epoch: ep, sound: epoch ? false : true }), 2);
    repeat(p, A(id1 + 1, "ESCALATION", "EVACUATE", { epoch: ep }), 6);
    assert.deepEqual(p.alertTones(), ["urgent", "evacuate"], `escalation after the restart (${epoch ? "same epoch" : "old alertd"})`);
  }
  /* the restart itself brings a higher level: the INITIAL is a real change and sounds once */
  const p = page(); p.open(); p.soundOn(); p.boot();
  p.send(A(6, "ESCALATION", "WATCH"));
  repeat(p, A(1, "INITIAL", "WARNING"), 5);
  assert.deepEqual(p.alertTones(), ["tone", "urgent"]);
});

test("T5 scene restart with the page left open (fresh /dev/kahuola, new epoch, numbering from 1): each new alert sounds once", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(9, "ESCALATION", "EVACUATE", { epoch: 1000 })); p.send(A(10, "DEESCALATION", "WARNING", { epoch: 1000, sound: false }));
  repeat(p, A(1, "INITIAL", "NONE", { epoch: 5000 }), 3);         /* the next scene starts quiet */
  repeat(p, A(2, "ESCALATION", "ADVISORY", { epoch: 5000 }), 3);
  repeat(p, A(3, "ESCALATION", "WATCH", { epoch: 5000 }), 6);      /* the recorded bug: a tone on every update here */
  repeat(p, A(4, "ESCALATION", "WARNING", { epoch: 5000 }), 6);
  assert.deepEqual(p.alertTones(), ["evacuate", "tone", "urgent"]);
});

test("T6 the reminder (SR-9) still sounds: a new alert of the same level raised by alertd", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(4, "ESCALATION", "WARNING", { epoch: 1000 })); repeat(p, A(4, "ESCALATION", "WARNING", { epoch: 1000 }), 3);
  repeat(p, A(5, "REMINDER", "WARNING", { epoch: 1000 }), 3);
  assert.deepEqual(p.alertTones(), ["urgent", "urgent"]);
});

test("T7 alerts raised while disconnected (SR-12) are marked missed in the new numbering, not the old", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(8, "ESCALATION", "WARNING", { epoch: 1000 }));
  p.reconnect();
  const rec = [{ id: 1, kind: "INITIAL", level: "NONE", data: "ok", reason: "x", mono_ms: 0 }, { id: 2, kind: "ESCALATION", level: "WATCH", data: "ok", reason: "x", mono_ms: 0 },
               { id: 3, kind: "ESCALATION", level: "WARNING", data: "ok", reason: "x", mono_ms: 0 }];
  p.send(A(3, "ESCALATION", "WARNING", { epoch: 5000, recent: rec }));
  const missed = p.log().filter((e) => e.missed).map((e) => e.text.split(" ")[0]);
  assert.deepEqual(missed.sort(), ["#1", "#2"], "#1 and #2 of the new numbering were raised while the screen was away");
  assert.deepEqual(p.alertTones(), ["urgent"], "back at the WARNING the screen already showed: shown, marked, no second tone");
});

test("T8 fresh /dev/kahuola mid-alert (kahuolafs restarted, scene restarted on the same place): 'data unavailable', then the same WARNING: no alert tone", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(4, "ESCALATION", "WARNING", { epoch: 1000 })); repeat(p, A(4, "ESCALATION", "WARNING", { epoch: 1000 }), 2);
  repeat(p, A(1, "DATA_UNAVAILABLE", "NONE", { epoch: 9000, data: "unavailable", sound: true }), 3);
  repeat(p, A(2, "ESCALATION", "WARNING", { epoch: 9000 }), 6);    /* alertd's own escalation from its NONE: the screen had WARNING */
  assert.deepEqual(p.alertTones(), ["urgent"], "the WARNING the driver already has does not sound again");
  repeat(p, A(3, "ESCALATION", "EVACUATE", { epoch: 9000 }), 3);
  assert.deepEqual(p.alertTones(), ["urgent", "evacuate"], "then alertd's decisions apply: a real escalation sounds");
  /* the same start, but the level comes back higher than the screen showed: a real change, it sounds */
  const q = page(); q.open(); q.soundOn(); q.boot(1000);
  q.send(A(4, "ESCALATION", "WATCH", { epoch: 1000 }));
  repeat(q, A(1, "DATA_UNAVAILABLE", "NONE", { epoch: 9000, data: "unavailable", sound: true }), 2);
  repeat(q, A(2, "ESCALATION", "WARNING", { epoch: 9000 }), 4);
  assert.deepEqual(q.alertTones(), ["tone", "urgent"]);
});

test("T9 one grey tone per stay in grey: connection lost, then reconnect onto 'data unavailable' (kahuolafs restarted); a new stay after a normal state sounds again", () => {
  const p = page(); p.open(); p.soundOn(); p.boot(1000);
  p.send(A(2, "ESCALATION", "WARNING", { epoch: 1000 }));
  assert.equal(p.mode(), "panel");
  p.lose();
  assert.equal(p.mode(), "grey", "connection lost: grey");
  p.reopen();                                                       /* link back, no state yet */
  assert.equal(p.mode(), "grey", "the link is back but no fresh state yet: still grey, the old panel is not shown as current");
  repeat(p, A(1, "DATA_UNAVAILABLE", "NONE", { epoch: 9000, data: "unavailable", sound: true }), 3);
  assert.equal(p.mode(), "grey");
  assert.deepEqual(p.tones.filter((k) => k === "grey"), ["grey"], "one grey tone for the whole stay, though the reason changed");
  repeat(p, A(2, "ESCALATION", "WARNING", { epoch: 9000 }), 2);
  assert.equal(p.mode(), "panel");
  repeat(p, A(3, "DATA_UNAVAILABLE", "WARNING", { epoch: 9000, data: "unavailable", sound: true }), 2);
  assert.deepEqual(p.tones.filter((k) => k === "grey"), ["grey", "grey"], "a new stay in grey after a normal state sounds again");
  assert.deepEqual(p.alertTones(), ["urgent"], "and no alert tone for the same WARNING");
});
