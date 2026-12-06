// Bundle assembly shared by the Worker (src/index.js), the fixture recorder and tests.
import { ADAPTERS } from './adapters/index.js';
import { cached } from './cache.js';
import { SCHEMA } from './feature.js';
import { bboxIntersects, SERVICE_BBOX, tileCountries } from './geo.js';
import { shortError } from './limits.js';
import { eventIdOf } from './events.js';
import { dropGoesNearViirs } from './adapters/goes.js';

export const VERSION = '0.1.0';
// Bump when the normalised format changes, so old KV entries are ignored instead of served.
export const CACHE_VERSION = 'v10';   // v10: fire_report sources nifc, bcws (2026-12-04); v9: FIRMS 5 min + URT/NRT dedupe (2026-12-04); v8: as-of filters (past events), 2026-12-03; v7: wfigs source (2026-12-02); v6: R4 urgency/certainty (2026-12-02); v5: R5 Unknown severity = 2 (2026-12-02); v4: hazard_category

export async function readFixtureManifest(assets, path = 'manifest.json') {
  if (!assets) return null;
  const res = await assets.fetch(`https://fixtures.invalid/${path}`);
  return res.ok ? res.json() : null;
}

// Builds the bundle for a list of parsed tiles. Exported for tests and the fixture recorder.
// event (src/events.js): a recorded past event; now must be its asOf. Sources without an archive are not loaded.
export async function buildBundle({ env, tiles, mode, now, fetcher, store, event = null }) {
  const notes = {};
  const ctx = { env, fetcher, store, now, note: (k, v) => { notes[k] = { ...(notes[k] || {}), ...v }; },
    ...(event ? { asOf: now, archive: event.archive || {} } : {}) };
  const inServiceAll = tiles.filter((t) => bboxIntersects(t.bbox, SERVICE_BBOX));
  const features = new Map();
  const sources = {};

  const countriesOf = new Map(inServiceAll.map((t) => [t.id, tileCountries(t)]));
  await Promise.all(ADAPTERS.map(async (a) => {
    const st = { label: a.label, status: 'ok', fetched: null, count: 0, errors: [] };
    // only the tiles in this adapter's countries (W2); a source with none of them is skipped, not an error
    const inService = inServiceAll.filter((t) => !a.countries || a.countries.some((c) => countriesOf.get(t.id).has(c)));
    if (inServiceAll.length && !inService.length) { sources[a.name] = st; st.status = 'skipped'; st.note = 'not_in_country'; delete st.errors; return; }
    sources[a.name] = st;
    const statuses = [];
    const add = (fs, tileBboxes) => {
      for (const f of fs) {
        if (f.properties.expires && new Date(f.properties.expires) < now) continue;
        if (!f.bbox || !tileBboxes.some((b) => bboxIntersects(f.bbox, b))) continue;
        if (!features.has(f.id)) { features.set(f.id, f); st.count++; }
      }
    };
    const track = (r) => { statuses.push(r.status); if (!st.fetched || r.fetchedAt < st.fetched) st.fetched = r.fetchedAt; if (r.error) st.errors.push(r.error); };
    try {
      if (!inService.length) { st.status = 'skipped'; delete st.errors; return; }
      if (mode === 'fixture' && a.recorded === false && !(event && event.sources.includes(a.name))) {   // added after the recordings
        st.status = 'skipped'; st.note = 'not_in_recording'; st.reason = (event && event.notRecorded?.[a.name]) || a.notRecordedReason || 'not recorded';
        delete st.errors; return;
      }
      if (event && !event.sources.includes(a.name)) {
        st.status = 'skipped'; st.note = 'not_in_recording'; st.reason = event.notRecorded?.[a.name] || 'no public archive';
        delete st.errors; return;
      }
      if (a.scope === 'global') {
        const r = await cached(store, `${CACHE_VERSION}:src:${a.name}`, { ttl: a.ttl, maxStale: a.maxStale, now }, () => a.load(ctx));
        track(r);
        add(r.data, inService.map((t) => t.bbox));
      } else {
        await Promise.all(inService.map(async (t) => {
          try {
            const r = await cached(store, `${CACHE_VERSION}:tile:${a.name}:${t.id}`, { ttl: a.ttl, maxStale: a.maxStale, now }, () => a.load(ctx, t));
            track(r);
            add(r.data, [t.bbox]);
          } catch (e) { statuses.push('error'); st.errors.push(`${t.id}: ${e.message}`); }
        }));
      }
    } catch (e) { statuses.push('error'); st.errors.push(e.message); }
    const errs = statuses.filter((s) => s === 'error').length;
    if (st.status !== 'skipped') {
      st.status = errs && errs === statuses.length ? 'error' : errs ? 'partial' : statuses.includes('stale') ? 'stale'
        : statuses.length && statuses.every((x) => x === 'cached') ? 'cached' : 'ok';
    }
    if (notes[a.name]) Object.assign(st, notes[a.name]);
    st.errors = [...new Set(st.errors.map(shortError))].slice(0, 5);   // short text: host only, no full upstream URLs
    if (!st.errors.length) delete st.errors;
  }));

  const all = [...features.values()], kept = dropGoesNearViirs(all);
  if (sources.goes && kept.length !== all.length) { sources.goes.count -= all.length - kept.length; sources.goes.near_viirs_dropped = all.length - kept.length; }
  const list = kept.sort((x, y) => y.properties.severity - x.properties.severity || x.id.localeCompare(y.id));
  return {
    type: 'FeatureCollection',
    schema: SCHEMA,
    mode,
    generated: now.toISOString(),
    tiles: tiles.map((t) => t.id),
    sources,
    ...(event ? { event: { id: eventIdOf(event), label: event.label, as_of: now.toISOString(), tz: event.tz, sources: [...event.sources],
      not_recorded: { ...event.notRecorded }, note: 'Hazard data is real, recorded for as_of; the vehicle drive is simulated.' } } : {}),
    features: list,
  };
}

