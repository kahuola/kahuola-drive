// Cache-aside store for normalised source data.
//  - live mode: Workers KV (shared by all requests and the cron pre-warm)
//  - fixture/test mode: in-memory Map (never writes to KV)
// Each entry: { fetchedAt: ISO, data }. Entries older than `ttl` are refreshed; if the refresh fails, an entry
// younger than `maxStale` is served with status "stale" (offline-tolerant behaviour).

export function memoryStore() {
  const m = new Map();
  return {
    kind: 'memory',
    async get(k) { return m.has(k) ? m.get(k) : null; },
    async put(k, v) { m.set(k, v); },
  };
}

export function kvStore(kv) {
  return {
    kind: 'kv',
    async get(k) { return kv.get(k, 'json'); },
    async put(k, v, maxStaleSec) { await kv.put(k, JSON.stringify(v), { expirationTtl: Math.max(60, maxStaleSec) }); },
  };
}

// Returns { data, status: 'ok'|'cached'|'stale', fetchedAt, error? }. Throws if nothing usable exists.
// Concurrent calls for the same key on the same store share one load (no duplicate upstream requests).
const inflight = new WeakMap();
export function cached(store, key, opts, load) {
  let m = inflight.get(store);
  if (!m) { m = new Map(); inflight.set(store, m); }
  if (m.has(key)) return m.get(key);
  const p = cachedOnce(store, key, opts, load).finally(() => m.delete(key));
  m.set(key, p);
  return p;
}

async function cachedOnce(store, key, { ttl, maxStale, now }, load) {
  const nowMs = now.getTime();
  const hit = await store.get(key);
  const age = hit ? (nowMs - Date.parse(hit.fetchedAt)) / 1000 : Infinity;
  if (hit && age < ttl) return { data: hit.data, status: 'cached', fetchedAt: hit.fetchedAt };
  try {
    const data = await load();
    const entry = { fetchedAt: now.toISOString(), data };
    await store.put(key, entry, maxStale);
    return { data, status: 'ok', fetchedAt: entry.fetchedAt };
  } catch (e) {
    if (hit && age < maxStale) return { data: hit.data, status: 'stale', fetchedAt: hit.fetchedAt, error: e.message };
    throw e;
  }
}
