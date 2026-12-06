// Kahu Ola Drive — hazard data Worker (US + Canada).
//   GET /v1/hazards?tile=<lon>_<lat>[,...][&mode=live|fixture]  -> normalised GeoJSON bundle (schema kahuola.hazards/1)
//       &event=<id> (fixture mode only): a recorded real past event (src/events.js); generated = the event's asOf
//   GET /v1/health                                              -> service + adapter list
//   GET /v1/fixtures                                            -> what the frozen demo data covers
// Privacy: the car asks for coarse 1° tiles (plus random padding tiles); the Worker never receives a position,
// does not log requests, and keeps no per-client state.
import { ADAPTERS } from './adapters/index.js';
import { buildBundle, CACHE_VERSION, readFixtureManifest, VERSION } from './bundle.js';
import { cached, kvStore, memoryStore } from './cache.js';
import { fixtureFetcher, liveFetcher } from './fetcher.js';
import { SCHEMA } from './feature.js';
import { parseTileList } from './geo.js';
import { EVENTS, eventById } from './events.js';
import { allowRequest } from './limits.js';

const JSON_HEADERS = {
  'Content-Type': 'application/geo+json; charset=utf-8',
  'Access-Control-Allow-Origin': '*',
  'X-Content-Type-Options': 'nosniff',
};

function respond(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), { status, headers: { ...JSON_HEADERS, ...extra } });
}

function contextFor(env, mode, manifest, eventId) {
  const secrets = [env.FIRMS_MAP_KEY];
  if (eventId) {
    return { fetcher: fixtureFetcher({ assets: env.FIXTURES, secrets, dir: `events/${eventId}/data` }), store: memoryStore(), now: new Date(EVENTS[eventId].asOf) };
  }
  if (mode === 'fixture') {
    return { fetcher: fixtureFetcher({ assets: env.FIXTURES, secrets }), store: memoryStore(), now: new Date(manifest.recordedAt) };
  }
  return { fetcher: liveFetcher({ secrets, firmsGuard: env.FIRMS_GUARD }), store: env.HAZARD_CACHE ? kvStore(env.HAZARD_CACHE) : memoryStore(), now: new Date() };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { ...JSON_HEADERS, 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Max-Age': '86400' } });
    if (request.method !== 'GET') return respond({ error: 'method not allowed' }, 405);

    if (url.pathname === '/v1/health') {
      return respond({ ok: true, service: 'kahuola-hazards', version: VERSION, schema: SCHEMA, default_mode: env.DEFAULT_MODE || 'live',
        firms_key: Boolean(env.FIRMS_MAP_KEY), kv: Boolean(env.HAZARD_CACHE),
        adapters: ADAPTERS.map((a) => ({ name: a.name, label: a.label, countries: a.countries, scope: a.scope, ttl_s: a.ttl })) });
    }

    if (url.pathname === '/v1/fixtures') {
      const m = await readFixtureManifest(env.FIXTURES);
      const events = Object.fromEntries(Object.entries(EVENTS).map(([id, e]) => [id, { label: e.label, as_of: e.asOf, tiles: e.tiles, sources: e.sources }]));
      return m ? respond({ recordedAt: m.recordedAt, scenarios: m.scenarios, files: m.files?.length ?? 0, events }) : respond({ error: 'no fixtures bundled' }, 404);
    }

    if (url.pathname === '/v1/hazards') {
      const mode = (url.searchParams.get('mode') || env.DEFAULT_MODE || 'live').toLowerCase();
      if (!['live', 'fixture'].includes(mode)) return respond({ error: 'mode must be live or fixture' }, 400);
      if (!(await allowRequest(env, request, mode))) return respond({ error: 'rate limited' }, 429, { 'Retry-After': '60' });
      const { tiles, errors } = parseTileList(url.searchParams.get('tile'));
      if (errors.length) return respond({ error: 'bad request', details: errors }, 400);
      const eventId = url.searchParams.get('event');
      const event = eventId == null ? null : eventById(eventId);
      if (eventId != null && (!event || mode !== 'fixture')) return respond({ error: 'event must be a recorded event id and needs mode=fixture' }, 400);
      let manifest = null;
      if (mode === 'fixture') {
        manifest = await readFixtureManifest(env.FIXTURES, event ? `events/${eventId}/manifest.json` : 'manifest.json');
        if (!manifest) return respond({ error: event ? 'event recording not bundled' : 'no fixtures bundled' }, 404);
      }
      const c = contextFor(env, mode, manifest, event ? eventId : null);
      const bundle = await buildBundle({ env, tiles, mode, ...c, event });
      if (manifest) bundle.fixture = { recordedAt: event ? event.asOf : manifest.recordedAt, ...(event ? { recordedOn: manifest.recordedOn } : {}) };
      return respond(bundle, 200, { 'Cache-Control': mode === 'fixture' ? 'public, max-age=3600' : 'public, max-age=60' });
    }

    return respond({ error: 'not found', endpoints: ['/v1/hazards?tile=-122_37', '/v1/health', '/v1/fixtures'] }, 404);
  },

  // Cron pre-warm: refresh the global (whole-continent) sources so car requests rarely wait on big downloads.
  async scheduled(_event, env, ctx) {
    if (!env.HAZARD_CACHE) return;
    const c = contextFor(env, 'live');
    const actx = { env, fetcher: c.fetcher, store: c.store, now: c.now, note: () => {} };
    ctx.waitUntil(Promise.allSettled(ADAPTERS.filter((a) => a.scope === 'global').map((a) =>
      cached(c.store, `${CACHE_VERSION}:src:${a.name}`, { ttl: a.ttl, maxStale: a.maxStale, now: c.now }, () => a.load(actx)))));
  },
};
