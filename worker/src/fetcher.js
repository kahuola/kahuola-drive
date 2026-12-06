// Upstream access for adapters. Two modes share the same adapter code:
//  - live:    real HTTP fetch (generic User-Agent, timeout)
//  - fixture: recorded upstream responses served from the FIXTURES assets binding (frozen public data)
// Secrets (FIRMS key) are stripped from URLs before they are used as fixture keys or appear in errors.

import { allowFirmsCall, FIRMS_HOST } from './limits.js';

export const USER_AGENT = 'KahuOlaDrive/0.1 (hackathon prototype; no vehicle data)';
const TIMEOUT_MS = 20000;

export class UpstreamError extends Error {
  constructor(message, status) { super(message); this.status = status; }
}

export function sanitizeUrl(url, secrets = []) {
  let u = String(url);
  for (const s of secrets) if (s) u = u.split(s).join('KEY');
  return u.replace(/(\/api\/area\/csv\/)[^/]+\//, '$1KEY/').replace(/([?&]MAP_KEY=)[^&]+/i, '$1KEY');
}

export async function fixtureKey(sanitizedUrl) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sanitizedUrl));
  return [...new Uint8Array(d)].slice(0, 16).map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function liveFetcher({ secrets = [], fetchImpl = fetch, firmsGuard = null } = {}) {
  async function get(url, accept) {
    if (String(url).includes(`//${FIRMS_HOST}/`) && !(await allowFirmsCall(firmsGuard)))
      throw new UpstreamError('FIRMS call skipped: per-minute guard reached', 429);
    let res;
    try {
      res = await fetchImpl(url, {
        headers: { 'User-Agent': USER_AGENT, Accept: accept || '*/*' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new UpstreamError(`fetch failed for ${sanitizeUrl(url, secrets)}: ${e.name}`, 0);
    }
    if (!res.ok) throw new UpstreamError(`HTTP ${res.status} for ${sanitizeUrl(url, secrets)}`, res.status);
    return res;
  }
  return {
    mode: 'live',
    async text(url, accept) { return (await get(url, accept)).text(); },
    async json(url, accept) { return (await get(url, accept || 'application/geo+json, application/json')).json(); },
    async buffer(url) { return (await get(url)).arrayBuffer(); },
  };
}

// assets: an object with fetch(Request|string) -> Response (env.FIXTURES in the Worker, a file reader in tests/scripts)
// dir: 'data' for the Dec 2 fixtures, 'events/<id>/data' for a recorded past event (src/events.js).
export function fixtureFetcher({ assets, secrets = [], dir = 'data' }) {
  async function get(url) {
    const clean = sanitizeUrl(url, secrets);
    const key = await fixtureKey(clean);
    const res = await assets.fetch(`https://fixtures.invalid/${dir}/${key}.bin`);
    if (!res.ok) throw new UpstreamError(`no fixture for ${clean}`, 404);
    return res;
  }
  return {
    mode: 'fixture',
    async text(url) { return (await get(url)).text(); },
    async json(url) { return JSON.parse(await (await get(url)).text()); },
    async buffer(url) { return (await get(url)).arrayBuffer(); },
  };
}

// Wraps a live fetcher and records every successful response (used by scripts/record-fixtures.mjs).
export function recordingFetcher(inner, onRecord, secrets = []) {
  const wrap = (kind) => async (url, accept) => {
    const res = await inner[kind](url, accept);
    const clean = sanitizeUrl(url, secrets);
    const body = kind === 'buffer' ? new Uint8Array(res) : new TextEncoder().encode(kind === 'json' ? JSON.stringify(res) : res);
    await onRecord(clean, body);
    return res;
  };
  return { mode: 'record', text: wrap('text'), json: wrap('json'), buffer: wrap('buffer') };
}

// Extending a recording (scripts/record-event.mjs --extend): serve the response already recorded for a URL and fetch
// (and record) only the URLs that have no file yet, so every earlier archive response stays byte-identical. Only a
// missing file (404) falls through; any other error is passed on.
export function recordedFirstFetcher(recorded, recording) {
  const wrap = (kind) => async (url, accept) => {
    try { return await recorded[kind](url, accept); } catch (e) {
      if (e && e.status === 404) return recording[kind](url, accept);
      throw e;
    }
  };
  return { mode: 'record', text: wrap('text'), json: wrap('json'), buffer: wrap('buffer') };
}
