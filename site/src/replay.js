/* Kahu Ola Drive replay — feeds a recording of a run on the QNX target to the REAL HMI page, in the browser, offline.
 * Replaces only the page's inputs: the WebSocket to hmi-bridge, fetch("/hazards.json") and the clock. Everything the
 * screen shows is computed by the unchanged HMI code from the recorded messages.
 *  - Messages are sent at the second they were recorded (several in the same second are spread over that second).
 *  - The clock reads the recording's wall-clock time (from the recorded state times), so data ages, hazard ages and the
 *    start-up notice behave as they did on the target.
 *  - /hazards.json returns the bundle the target served for the latest recorded state; nothing goes to the network.
 *  - After the last message the last heartbeat is repeated so the final screen stays (the page would otherwise report
 *    a lost connection); onEnd() is called once.
 * Browser: the page calls KahuolaReplay.boot(window) before the HMI script; the player sets parent.KAHUOLA_PLAY.
 * Tests: KahuolaReplay.install(ctx, recording, { now, setTimeout, onEnd }) with a fake clock. */
(function (G) {
  "use strict";
  function bundleKey(hz) { return hz && hz.state !== "empty" ? `${hz.last_success}|${hz.generated}` : ""; }   /* = app.js */

  function install(win, rec, opt) {
    opt = opt || {};
    const RealDate = win.Date;
    const realNow = opt.now || (() => (win.performance ? win.performance.now() : RealDate.now()));
    const setT = opt.setTimeout || ((f, ms) => win.setTimeout(f, ms));
    const ev = rec.events || [];
    const first = ev.find((e) => e.m && e.m.type === "state" && e.m.data && e.m.data.updated);
    const T0 = first ? RealDate.parse(first.m.data.updated) - first.t * 1000 : RealDate.now();
    const at = [];                                   /* delivery time (ms from the start) of each event */
    for (let k = 0; k < ev.length;) {
      let j = k; while (j < ev.length && ev[j].t === ev[k].t) j++;
      for (let q = k; q < j; q++) at[q] = (ev[q].t + (q - k) / (j - k)) * 1000;
      k = j;
    }
    let started = null, i = 0, ws = null, lastBeat = null, key = "", ended = false;
    const pos = () => (started == null ? 0 : realNow() - started);
    const vnow = () => T0 + pos();

    function VDate(...a) {
      if (!new.target) return new RealDate(vnow()).toString();
      return a.length ? new RealDate(...a) : new RealDate(vnow());
    }
    VDate.now = () => Math.floor(vnow()); VDate.parse = RealDate.parse; VDate.UTC = RealDate.UTC; VDate.prototype = RealDate.prototype;
    win.Date = VDate;

    function send(m) { if (ws && ws.readyState === 1 && ws.onmessage) ws.onmessage({ data: JSON.stringify(m) }); }
    function deliver(e) {
      if (e.close) { const w = ws; if (w) { w.readyState = 3; ws = null; if (w.onclose) w.onclose({}); } return; }
      const m = e.m;
      if (m.type === "state") key = bundleKey(m.data && m.data.hazards) || key;
      if (m.type === "heartbeat") lastBeat = m;
      send(m);
    }
    function tick() {
      const p = pos();
      while (i < ev.length && at[i] <= p) deliver(ev[i++]);
      if (i >= ev.length) {
        if (!ended) { ended = true; if (opt.onEnd) opt.onEnd(); }
        if (lastBeat) send(lastBeat);
        setT(tick, 1000); return;
      }
      setT(tick, Math.max(0, Math.min(1000, at[i] - p)));
    }

    class ReplaySocket {
      constructor(url) {
        this.url = url; this.readyState = 0; ws = this;
        setT(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1; if (this.onopen) this.onopen({});
          if (started == null) { started = realNow(); tick(); }       /* the timeline starts with the first connection */
        }, 20);
      }
      send() {}
      close() { this.readyState = 3; if (ws === this) ws = null; }
    }
    ReplaySocket.CONNECTING = 0; ReplaySocket.OPEN = 1; ReplaySocket.CLOSING = 2; ReplaySocket.CLOSED = 3;
    win.WebSocket = ReplaySocket;

    win.fetch = async (u) => {
      const b = /\/hazards\.json$/.test(String(u)) ? (rec.bundles || {})[key] : null;
      return b ? { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(b)) } : { ok: false, status: 404, json: async () => null };
    };
    return { vnow, ended: () => ended };
  }

  function boot(win) {
    const play = win.parent && win.parent !== win ? win.parent.KAHUOLA_PLAY : null;
    if (!play || !play.rec) return null;
    return install(win, play.rec, { onEnd: play.onEnd });
  }

  G.KahuolaReplay = { install, boot, bundleKey };
})(typeof window !== "undefined" ? window : globalThis);
