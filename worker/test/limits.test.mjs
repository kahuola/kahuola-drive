// Release review W1/W2/W4 (expected first):
//  L1 over the per-client limit, /v1/hazards answers 429 with Retry-After: 60; the limiter key is a hash, never the IP;
//     live and fixture are counted separately; without the binding nothing is limited;
//  L2 the FIRMS guard stops upstream FIRMS calls once its budget is used (no fetch is made), other hosts are not counted;
//  L3 error text in the bundle carries the host only (no full URL, no key placeholder path), at most 80 characters;
//  L4 Canadian-only adapters are skipped (not_in_country) for US-only tiles and US-only adapters for Canadian-only tiles;
//     a border tile gets both; the 0.5° margin keeps every country the approximate border could touch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker from '../src/index.js';
import { liveFetcher } from '../src/fetcher.js';
import { shortError, REQ_PER_MIN, FIRMS_PER_MIN } from '../src/limits.js';
import { tileCountries, parseTileList } from '../src/geo.js';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';

function limiter(limit) {
  const n = new Map(), keys = [];
  return { keys, async limit({ key }) { keys.push(key); n.set(key, (n.get(key) || 0) + 1); return { success: n.get(key) <= limit }; } };
}
const FIX = { fetch: async () => new Response('', { status: 404 }) };

test('L1 per-client request limit: 429 + Retry-After, hashed key, per mode, off without binding', async () => {
  const env = { DEFAULT_MODE: 'fixture', FIXTURES: FIX, REQ_LIMIT: limiter(3) };
  const req = (ip, mode = 'fixture') => new Request(`https://w.invalid/v1/hazards?tile=0_0&mode=${mode}`, { headers: { 'cf-connecting-ip': ip } });
  const codes = [];
  for (let i = 0; i < 5; i++) codes.push((await worker.fetch(req('203.0.113.7'), env)).status);
  assert.deepEqual(codes.slice(3), [429, 429]);
  assert.ok(codes.slice(0, 3).every((c) => c !== 429));
  const r = await worker.fetch(req('203.0.113.7'), env);
  assert.equal(r.headers.get('Retry-After'), '60');
  assert.notEqual((await worker.fetch(req('198.51.100.9'), env)).status, 429, 'another client is not affected');
  assert.ok(env.REQ_LIMIT.keys.every((k) => !k.includes('203.0.113.7') && /^(live|fixture):[0-9a-f]{24}$/.test(k)), env.REQ_LIMIT.keys[0]);
  const noBinding = { DEFAULT_MODE: 'fixture', FIXTURES: FIX };
  for (let i = 0; i < 10; i++) assert.notEqual((await worker.fetch(req('203.0.113.7'), noBinding)).status, 429);
  assert.ok(REQ_PER_MIN >= 10 && REQ_PER_MIN <= 60);
});

test('L2 FIRMS guard: no upstream FIRMS call once the budget is used; other hosts not counted', async () => {
  let calls = 0;
  const f = liveFetcher({ firmsGuard: limiter(2), fetchImpl: async () => { calls++; return new Response('a,b\n'); } });
  const firms = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/K/VIIRS_NOAA20_NRT/-120,47,-119,48/1';
  await f.text(firms); await f.text(firms);
  await assert.rejects(() => f.text(firms), /guard/);
  assert.equal(calls, 2, 'the third FIRMS call was not made');
  await f.text('https://api.weather.gov/alerts/active?point=47,-120');
  assert.equal(calls, 3, 'non-FIRMS hosts are not limited');
  assert.ok(FIRMS_PER_MIN * 10 < 5000, 'guard stays under the FIRMS quota of 5000 per 10 min');
});

test('L3 short error text: host only, <= 80 characters', () => {
  const e = shortError('-120_47: no fixture for https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_NRT/-120,47,-119,48/1 (and more text that goes on and on)');
  assert.ok(e.includes('firms.modaps.eosdis.nasa.gov') && !e.includes('/api/') && !e.includes('KEY'), e);
  assert.ok(e.length <= 80);
});

test('L4 adapters only for the countries a tile touches (0.5° margin at the border)', async () => {
  const c = (id) => [...tileCountries(parseTileList(id).tiles[0])].sort().join(',');
  assert.equal(c('-120_47'), 'US');          // central Washington
  assert.equal(c('-122_50'), 'CA');          // Fraser Valley north of the border
  assert.equal(c('-123_48'), 'CA,US');       // border tile (49° N is inside the widened tile)
  assert.equal(c('-80_43'), 'CA,US');        // Lake Erie / Niagara
  const fetcher = { mode: 'fixture', async text() { return ''; }, async json() { return { features: [] }; }, async buffer() { return new ArrayBuffer(0); } };
  const us = await buildBundle({ env: {}, tiles: parseTileList('-120_47').tiles, mode: 'fixture', now: new Date('2026-12-02T11:06:00Z'), fetcher, store: memoryStore() });
  for (const s of ['eccc', 'cwfis', 'aqhi', 'bcws']) assert.equal(us.sources[s].note, 'not_in_country', s);
  for (const s of ['nws', 'wfigs', 'nifc', 'airnow', 'firms', 'hms']) assert.notEqual(us.sources[s].note, 'not_in_country', s);
  const ca = await buildBundle({ env: {}, tiles: parseTileList('-122_50').tiles, mode: 'fixture', now: new Date('2026-12-02T11:06:00Z'), fetcher, store: memoryStore() });
  for (const s of ['nws', 'wfigs', 'nifc', 'airnow']) assert.equal(ca.sources[s].note, 'not_in_country', s);
  for (const s of ['eccc', 'cwfis', 'aqhi', 'bcws', 'firms', 'hms']) assert.notEqual(ca.sources[s].note, 'not_in_country', s);
});

test('L5 wrangler.toml limits match the documented constants', async () => {
  const { readFile } = await import('node:fs/promises');
  const toml = await readFile(new URL('../wrangler.toml', import.meta.url), 'utf8');
  const lim = (name) => Number(toml.match(new RegExp(`name = "${name}"[\\s\\S]*?limit = (\\d+), period = 60`))[1]);
  assert.equal(lim('REQ_LIMIT'), REQ_PER_MIN);
  assert.equal(lim('FIRMS_GUARD'), FIRMS_PER_MIN);
});
