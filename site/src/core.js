/* Loader for the Kahu Ola decision core compiled to WebAssembly (site/core/kahuola_core.c around target/common/risk.c).
 * No decision is made here: this file only moves bytes in and out of the module. Shared by the live page and the tests.
 * The module is built with the WASI C library; the decision core does no I/O and reads no clock, so the few WASI imports
 * the library brings are stubs that refuse (ENOSYS) and are counted: the tests check they are never called. */
(function (root) {
  "use strict";
  const ENOSYS = 52;
  async function loadCore(bytes) {
    const calls = {};
    const stub = (name) => (...a) => { calls[name] = (calls[name] || 0) + 1; if (name === "proc_exit") throw new Error("core exited"); return ENOSYS; };
    const names = ["clock_time_get", "fd_close", "fd_prestat_get", "fd_prestat_dir_name", "fd_seek", "fd_write", "proc_exit",
                   "fd_read", "fd_fdstat_get", "environ_get", "environ_sizes_get", "args_get", "args_sizes_get", "random_get"];
    const wasi = Object.fromEntries(names.map((n) => [n, stub(n)]));
    const { instance } = await WebAssembly.instantiate(bytes, { wasi_snapshot_preview1: wasi });
    const x = instance.exports;
    if (x._initialize) x._initialize();
    const enc = new TextEncoder(), dec = new TextDecoder();
    const mem = () => new Uint8Array(x.memory.buffer);
    const cstr = (p) => { const m = mem(); let e = p; while (m[e]) e++; return dec.decode(m.subarray(p, e)); };
    const OUT = 16384, out = x.kc_alloc(OUT);
    return {
      calls,
      rules: () => cstr(x.kc_rules()),
      error: () => cstr(x.kc_error()),
      /* bundle: the Worker's JSON text. true when the core accepted it. */
      load(bundle) {
        const b = enc.encode(bundle), p = x.kc_alloc(b.length + 1);
        mem().set(b, p); mem()[p + b.length] = 0;
        const r = x.kc_load(p, b.length); x.kc_free(p);
        return r === 0;
      },
      /* data: "fresh" | "stale" | "missing" (as riskd reads hazardd's status); now: epoch seconds. Returns the threat JSON text. */
      evaluate(lat, lon, now, data, ageS) {
        const d = data === "fresh" ? 0 : data === "stale" ? 1 : 2;
        const n = x.kc_eval(lat, lon, now, d, ageS, out, OUT);
        return n > 0 ? dec.decode(mem().subarray(out, out + n)) : "";
      },
      /* hazardd's acceptance checks and status summary (common/summary.c) for a live bundle: the summary fields as an object,
       * or null (rejected; error() says why). */
      accept(bundle) {
        const b = enc.encode(bundle), p = x.kc_alloc(b.length + 1);
        mem().set(b, p); mem()[p + b.length] = 0;
        const n = x.kc_accept(p, b.length, out, OUT); x.kc_free(p);
        return n > 0 ? JSON.parse("{" + dec.decode(mem().subarray(out, out + n)) + "}") : null;
      },
      /* alertd's policy (common/alertpolicy.c): snapshot = {seq, mono_ns:{threat}, threat} as kahuolafs holds it;
       * nowMs: monotonic ms. Returns the alert section's JSON text; kind: what alertd decided ("NOTHING", "ESCALATION", ...). */
      alertReset() { x.kc_alert_reset(); },
      alert(snapshot, nowMs) {
        const b = enc.encode(snapshot), p = x.kc_alloc(b.length + 1);
        mem().set(b, p); mem()[p + b.length] = 0;
        const n = x.kc_alert(p, b.length, nowMs, out, OUT); x.kc_free(p);
        return { json: n > 0 ? dec.decode(mem().subarray(out, out + n)) : "", kind: cstr(x.kc_alert_kind()) };
      },
      /* "-121_47,..." : hazardd's corridor tiles (radius 90 km) + padding, shuffled. seed: 32 random bits. */
      tiles(lat, lon, seed, radiusKm = 90, padding = 4) {
        const n = x.kc_tiles(lat, lon, radiusKm, padding, seed >>> 0, out, OUT);
        return n > 0 ? dec.decode(mem().subarray(out, out + n)) : "";
      },
    };
  }
  const api = { loadCore };
  if (typeof module !== "undefined" && module.exports) module.exports = api; else root.KahuolaCore = api;
})(typeof window !== "undefined" ? window : globalThis);
