/* Kahu Ola Drive "Try it live": what the QNX system's data path does, rebuilt in the browser around the SAME C code.
 * No decision is made in this file. Every decision comes from site/core (target/common/risk.c, alertpolicy.c, summary.c,
 * corridor.c, compiled unchanged to WebAssembly) through core.js:
 *   hazardd  -> tiles to request: core.tiles (corridor.c: 90 km radius + 4 random padding tiles, shuffled);
 *               a bundle is used only if core.accept (summary.c, hazardd's own checks) and core.load (hz.c) take it
 *   riskd    -> core.evaluate (risk.c, no planned route: vehicle-distance rules only)
 *   alertd   -> core.alert (alertpolicy.c; hold 60 s, reminder 300 s, riskd timeout 15 s as in alertd.conf)
 * and hands the HMI page the same messages hmi-bridge sends on the car ({type:"state"} and {type:"heartbeat"}).
 *
 * Grey, never "no hazard", when the data cannot be trusted: a failed request, a rate limit (HTTP 429), a bundle the checks
 * reject, no bundle yet, or a bundle older than 900 s (riskd's stale_after_s) -> the core is told the data is MISSING, so
 * riskd's rules give UNKNOWN, alertd shows DATA_UNAVAILABLE and the screen turns grey. On the car stale data is a notice;
 * here, with no QNX system behind the page, it is grey (stricter).
 *
 * Load on the hazard service, per visitor: one request when a new area is chosen (none if the bundle already covers the
 * new point's tiles), then one every 5 minutes while the page is visible; never more than 6 a minute from this page (the
 * Worker allows 20 a minute per client); after a 429 nothing until its Retry-After has passed.
 *
 * Privacy: the position stays in this page. Requests carry only tile ids ("-121_47", 1° squares) with random padding tiles,
 * no cookies (credentials "omit") and no referrer. */
(function (root) {
  "use strict";
  const STALE_AFTER_S = 900, REFRESH_MS = 5 * 60 * 1000, RETRY_MS = 60 * 1000, CAP_PER_MIN = 6, RADIUS_KM = 90, PADDING = 4;

  function iso(ms) { return ms ? new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z") : null; }

  function createEngine(o) {
    const core = o.core, now = o.now || (() => Date.now()), mono = o.mono || now;
    const visible = o.visible || (() => true), rand32 = o.random32 || (() => (Math.random() * 2 ** 32) >>> 0);
    const st = {
      pos: null, bundle: null, bundleTiles: new Set(), summary: null, requested: "", nCorridor: 0,
      lastSuccess: 0, lastAttempt: 0, fetch: { state: "none", error: "", retryAt: 0, status: 0 }, inflight: false, sent: [],
      seq: 0, monoThreat: 0, writes: { threat: 0, hazards: 0, alert: 0 }, threat: null, alert: null, hazards: null,
      changed: { threat: 0, hazards: 0, alert: 0 }, lastKey: "", sinks: new Set(),
    };
    core.alertReset();

    function corridor(lat, lon) { return new Set(core.tiles(lat, lon, 1, RADIUS_KM, 0).split(",").filter(Boolean)); }
    function covered() {
      if (!st.pos || !st.bundle) return false;
      for (const t of corridor(st.pos[1], st.pos[0])) if (!st.bundleTiles.has(t)) return false;
      return true;
    }
    function ageS() { return st.lastSuccess ? Math.max(0, Math.floor((now() - st.lastSuccess) / 1000)) : -1; }
    /* what riskd is told about the data (riskd's read_status: fresh / stale / missing) */
    function dataState() {
      if (!st.bundle || st.fetch.state !== "ok") return "missing";
      const a = ageS();
      return a < 0 || a > STALE_AFTER_S ? "missing" : "fresh";
    }
    function capWaitMs() {
      const t = now(); st.sent = st.sent.filter((x) => t - x < 60000);
      return st.sent.length < CAP_PER_MIN ? 0 : 60000 - (t - st.sent[0]);
    }
    function nextDueMs() {          /* ms until the next request is allowed and wanted */
      if (!st.pos) return Infinity;
      const t = now();
      if (st.fetch.state === "limited" && t < st.fetch.retryAt) return st.fetch.retryAt - t;
      const cap = capWaitMs();
      if (st.fetch.state === "failed" || st.fetch.state === "rejected") return Math.max(cap, st.lastAttempt + RETRY_MS - t);   /* new area too */
      if (!covered()) return cap;
      return Math.max(cap, st.lastSuccess + REFRESH_MS - t);
    }

    async function refresh() {
      if (st.inflight || !st.pos || nextDueMs() > 0 || !visible()) return false;
      const tiles = core.tiles(st.pos[1], st.pos[0], rand32(), RADIUS_KM, PADDING);
      const n = corridor(st.pos[1], st.pos[0]).size;
      st.inflight = true; st.lastAttempt = now(); st.sent.push(st.lastAttempt);
      const url = `${o.workerUrl}/v1/hazards?tile=${tiles}&mode=live`;
      let res = null, text = "";
      try {
        res = await o.fetch(url, { credentials: "omit", referrerPolicy: "no-referrer", mode: "cors", cache: "default" });
        if (res.ok) text = await res.text();
      } catch (e) { res = null; }
      st.inflight = false;
      if (!res) st.fetch = { state: "failed", error: "network", status: 0, retryAt: 0 };
      else if (res.status === 429) {
        const ra = Number(res.headers && res.headers.get && res.headers.get("Retry-After"));
        st.fetch = { state: "limited", error: "rate limited", status: 429, retryAt: now() + (ra > 0 && ra < 3600 ? ra : 60) * 1000 };
      } else if (!res.ok) st.fetch = { state: "failed", error: `HTTP ${res.status}`, status: res.status, retryAt: 0 };
      else {
        const sum = core.accept(text);
        if (!sum || !core.load(text)) st.fetch = { state: "rejected", error: core.error() || "invalid bundle", status: res.status, retryAt: 0 };
        else {
          const b = JSON.parse(text);
          st.bundle = b; st.summary = sum; st.bundleTiles = new Set(Array.isArray(b.tiles) ? b.tiles : []);
          st.requested = `${n}+${tiles.split(",").length - n}`; st.nCorridor = n;
          st.lastSuccess = now(); st.fetch = { state: "ok", error: "", status: res.status, retryAt: 0 };
        }
      }
      tick();
      return true;
    }

    /* the hazards section, in hazardd's layout (hazardd.c publish()) */
    function hazardsSection() {
      const a = ageS(), have = !!st.bundle, stale = !have || a < 0 || a > STALE_AFTER_S;
      const online = st.fetch.state === "ok";
      return { state: !have ? "empty" : stale ? "stale" : "fresh", stale, online, source: !have ? "none" : online ? "network" : "cache",
               mode: "live", age_s: have ? a : -1, last_success: iso(st.lastSuccess), last_attempt: iso(st.lastAttempt),
               request_tiles: st.requested, error: st.fetch.error || null, ...(have && st.summary ? st.summary : {}) };
    }

    function tick() {
      if (!st.pos) return;
      const m = mono(), t = now();
      const threat = core.evaluate(st.pos[1], st.pos[0], t / 1000, dataState(), ageS());
      st.seq++; st.writes.threat++; st.monoThreat = m;
      const snap = `{"seq":${st.seq},"mono_ns":{"threat":${Math.round(m) * 1e6}},"threat":${threat}}`;
      const al = core.alert(snap, m);
      const hz = hazardsSection();
      const th = JSON.parse(threat), alert = JSON.parse(al.json);
      const hzKey = JSON.stringify(hz), thKey = threat, alKey = JSON.stringify({ ...alert, mono_ms: 0 });
      if (thKey !== (st.threat && st.threat.key)) st.changed.threat = m;
      if (hzKey !== (st.hazards && st.hazards.key)) { st.changed.hazards = m; st.writes.hazards++; }
      if (alKey !== (st.alert && st.alert.key)) { st.changed.alert = m; st.writes.alert++; }
      st.threat = { key: thKey, v: th }; st.hazards = { key: hzKey, v: hz }; st.alert = { key: alKey, v: alert, kind: al.kind };
      const key = thKey + hzKey + alKey;
      if (key !== st.lastKey) { st.lastKey = key; emit(stateMessage()); }
      else emit({ type: "heartbeat", ages_ms: ages(), state_available: true });
      if (o.onChange) o.onChange(status());
    }
    function ages() { return { threat: 0, hazards: 0, alert: 0 }; }   /* every section is rewritten on every tick here */
    function stateMessage() {
      return { type: "state", ages_ms: ages(), data: { seq: st.seq, updated: iso(now()), writes: { ...st.writes },
               threat: st.threat.v, hazards: st.hazards.v, alert: st.alert.v, supervisor: { backend: "browser", services: [] } } };
    }
    function emit(msg) { for (const f of st.sinks) { try { f(msg); } catch (e) {} } }

    function status() {
      const a = ageS();
      return { pos: st.pos, fetch: { ...st.fetch }, data: dataState(), ageS: a, lastSuccess: st.lastSuccess, lastAttempt: st.lastAttempt,
               nextMs: nextDueMs(), covered: covered(), inflight: st.inflight, sentLastMin: (capWaitMs(), st.sent.length),
               summary: st.summary, generated: st.bundle && st.bundle.generated, features: st.bundle && Array.isArray(st.bundle.features) ? st.bundle.features.length : 0,
               level: st.alert && st.alert.v.level, alertData: st.alert && st.alert.v.data, requested: st.requested };
    }

    return {
      setLocation(lat, lon) {
        if (!(isFinite(lat) && isFinite(lon) && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)) return false;
        st.pos = [Math.round(lon * 1e5) / 1e5, Math.round(lat * 1e5) / 1e5];
        tick(); refresh();
        return true;
      },
      tick, refresh, status, dataState, hazards: hazardsSection,
      bundle: () => st.bundle, position: () => st.pos,
      attach(fn) { st.sinks.add(fn); if (st.threat) fn(stateMessage()); return () => st.sinks.delete(fn); },
      /* timers: one tick a second (riskd's period on the car), a request when one is due */
      start(setIntervalFn) { const si = setIntervalFn || ((f, ms) => setInterval(f, ms)); return si(() => { tick(); if (nextDueMs() <= 0) refresh(); }, 1000); },
      CONSTANTS: { STALE_AFTER_S, REFRESH_MS, RETRY_MS, CAP_PER_MIN, RADIUS_KM, PADDING },
    };
  }

  const api = { createEngine };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.KahuolaLiveEngine = api;
})(typeof window !== "undefined" ? window : globalThis);
