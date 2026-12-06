/* Kahu Ola Drive "Try it live" — feeds the REAL HMI page (inside the live page's frame) from the live engine of the parent
 * page (live_engine.js), the way replay.js feeds it from a recording. Replaces only the page's inputs:
 *  - the WebSocket to hmi-bridge: the engine's {type:"state"} and {type:"heartbeat"} messages;
 *  - fetch("/hazards.json"): the bundle the engine is using (the same JSON hazardd serves on the car);
 *  - window.KAHUOLA_LIVE: the chosen point and the basemap around it, read only by the HMI's no-route mode (the screen
 *    on the car never receives a position). The clock is the real one.
 * Browser: the frame calls KahuolaLiveFeed.boot(window) before the HMI script; the parent sets window.KAHUOLA_LIVE_PAGE.
 * Tests: KahuolaLiveFeed.install(win, page, { setTimeout }). */
(function (G) {
  "use strict";
  function install(win, page, opt) {
    opt = opt || {};
    const setT = opt.setTimeout || ((f, ms) => win.setTimeout(f, ms));
    let ws = null, detach = null;
    class LiveSocket {
      constructor(url) {
        this.url = url; this.readyState = 0; ws = this;
        setT(() => {
          if (this.readyState !== 0) return;
          this.readyState = 1; if (this.onopen) this.onopen({});
          if (detach) detach();
          detach = page.engine.attach((m) => { if (ws === this && this.readyState === 1 && this.onmessage) this.onmessage({ data: JSON.stringify(m) }); });
        }, 20);
      }
      send() {}
      close() { this.readyState = 3; if (ws === this) { ws = null; if (detach) { detach(); detach = null; } } }
    }
    LiveSocket.CONNECTING = 0; LiveSocket.OPEN = 1; LiveSocket.CLOSING = 2; LiveSocket.CLOSED = 3;
    win.WebSocket = LiveSocket;
    win.fetch = async (u) => {
      const b = /\/hazards\.json$/.test(String(u)) ? page.engine.bundle() : null;
      return b ? { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(b)) } : { ok: false, status: 404, json: async () => null };
    };
    Object.defineProperty(win, "KAHUOLA_LIVE", { configurable: true, get: () => page.hook() });
    return { socket: () => ws };
  }
  function boot(win) {
    const page = win.parent && win.parent !== win ? win.parent.KAHUOLA_LIVE_PAGE : null;
    return page && page.engine ? install(win, page) : null;
  }
  G.KahuolaLiveFeed = { install, boot };
})(typeof window !== "undefined" ? window : globalThis);
