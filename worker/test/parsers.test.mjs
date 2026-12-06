// Parser tests against real samples captured in Phase 0 (spikes/G) and small inline inputs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseFirmsCsv } from '../src/adapters/firms.js';
import { normaliseEccc } from '../src/adapters/eccc.js';
import { normaliseAqhi } from '../src/adapters/aqhi.js';
import { parseHmsKml, hmsUrl } from '../src/adapters/hms.js';
import { parseReportingArea } from '../src/adapters/airnow.js';
import { normaliseNwsAlert, statesForBbox } from '../src/adapters/nws.js';
import { validateBundle } from '../scripts/validate.mjs';

const G = new URL('../../spikes/G/', import.meta.url);
const read = (f) => readFileSync(new URL(f, G), 'utf8');

test('FIRMS CSV: header-only, rows, no trailing newline, country labels', () => {
  const head = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
  assert.deepEqual(parseFirmsCsv(head, 'NOAA-20', new Date('2026-12-01T12:00:00Z')), []);
  const csv = `${head}\n48.39902,-114.521,300,0.4,0.4,2026-12-01,922,N21,VIIRS,n,2.0NRT,280,2.29,D\n55.55372,-124.32749,300,0.4,0.4,2026-12-01,0920,N21,VIIRS,h,2.0NRT,280,4.93,D`;
  const fs = parseFirmsCsv(csv, 'NOAA-21', new Date('2026-12-01T12:00:00Z'));
  assert.equal(fs.length, 2);
  assert.equal(fs[0].properties.country, 'US'); assert.equal(fs[1].properties.country, 'CA');
  assert.equal(fs[0].properties.issued, '2026-12-01T09:22:00.000Z');
  assert.equal(fs[1].properties.severity, 3);
  assert.equal(parseFirmsCsv(csv, 'NOAA-21', new Date('2026-12-03T00:00:00Z')).length, 0, 'expired after 24 h');
  assert.throws(() => parseFirmsCsv('Invalid MAP_KEY.', 'NOAA-20', new Date()));
});

test('ECCC alerts sample', () => {
  const fc = JSON.parse(read('eccc_alerts.json'));
  const fs = normaliseEccc(fc, [-180, 0, 0, 90], new Date('2026-12-01T06:00:00Z'));
  assert.ok(fs.length >= 1);
  for (const f of fs) { assert.equal(f.properties.country, 'CA'); assert.ok(f.properties.text.en && f.properties.text.fr); }
});

test('AQHI sample', () => {
  const fs = normaliseAqhi(JSON.parse(read('aqhi.json')), new Date('2026-12-01T02:00:00Z'));
  assert.ok(fs.length >= 1);
  assert.equal(fs[0].properties.kind, 'aqi'); assert.equal(fs[0].properties.scale, 'AQHI');
});

test('HMS KML sample', () => {
  const day = new Date('2026-11-30T00:00:00Z');
  const fs = parseHmsKml(read('hms.kml'), day, new Date('2026-11-30T18:00:00Z'));
  assert.equal(fs.length, 98);
  const dens = fs.reduce((m, f) => ((m[f.properties.density] = (m[f.properties.density] || 0) + 1), m), {});
  assert.deepEqual(dens, { Light: 81, Medium: 16, Heavy: 1 });
  assert.equal(hmsUrl(day), 'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/2026/11/hms_smoke20261130.kml');
});

test('AirNow reportingarea: observations only, max AQI per area, US only', () => {
  const t = [
    '12/01/26|11/30/26||CST|-1|Y|Y|Aberdeen|SD|45.4680|-98.4940|PM2.5|32|Good|No||x',
    '12/01/26|12/01/26|4:00|CST|0|O|Y|Aberdeen|SD|45.4680|-98.4940|PM2.5|35|Good|No||x',
    '12/01/26|12/01/26|4:00|CST|0|O|N|Aberdeen|SD|45.4680|-98.4940|OZONE|61|Moderate|No||x',
    '12/01/26|12/01/26|4:00|EST|0|O|Y|Toronto|ON|43.65|-79.38|PM2.5|20|Good|No||x',
  ].join('\n');
  const fs = parseReportingArea(t, new Date('2026-12-01T11:00:00Z'));
  assert.equal(fs.length, 1);
  assert.equal(fs[0].properties.value, 61); assert.equal(fs[0].properties.severity, 1);
  assert.equal(fs[0].properties.issued, '2026-12-01T10:00:00.000Z');
});

test('NWS normalisation + state lookup', () => {
  const fc = JSON.parse(read('nws.json'));
  const a = fc.features.map(normaliseNwsAlert);
  assert.ok(a.length > 10);
  assert.ok(a.some((x) => !x.geometry && x.zones.length));
  assert.deepEqual(statesForBbox([-122, 37, -121, 38]), ['CA']);
  assert.ok(statesForBbox([-115, 48, -114, 49]).includes('MT'));
  assert.deepEqual(statesForBbox([-61, 53, -60, 54]), []);
});

test('bundle validator catches problems', () => {
  const ok = { type: 'FeatureCollection', schema: 'kahuola.hazards/1', mode: 'live', generated: new Date().toISOString(), tiles: ['-122_37'], sources: {}, features: [] };
  assert.deepEqual(validateBundle(ok), []);
  assert.ok(validateBundle({ ...ok, features: [{ type: 'Feature', id: 'x', properties: { kind: 'bad' } }] }).length > 0);
});

test('cache: fresh -> cached, failure with old entry -> stale, failure without entry -> throws, concurrent loads shared', async () => {
  const { cached, memoryStore } = await import('../src/cache.js');
  const store = memoryStore(); let calls = 0;
  const t0 = new Date('2026-12-01T00:00:00Z'), opts = (now) => ({ ttl: 60, maxStale: 3600, now });
  assert.equal((await cached(store, 'k', opts(t0), async () => { calls++; return 1; })).status, 'ok');
  assert.equal((await cached(store, 'k', opts(new Date(t0.getTime() + 30e3)), async () => { calls++; return 2; })).status, 'cached');
  const st = await cached(store, 'k', opts(new Date(t0.getTime() + 600e3)), async () => { throw new Error('down'); });
  assert.equal(st.status, 'stale'); assert.equal(st.data, 1);
  await assert.rejects(cached(store, 'k', opts(new Date(t0.getTime() + 7200e3)), async () => { throw new Error('down'); }));
  await assert.rejects(cached(store, 'x', opts(t0), async () => { throw new Error('down'); }));
  let n = 0; const slow = async () => { n++; await new Promise((r) => setTimeout(r, 20)); return 'v'; };
  await Promise.all([cached(store, 'y', opts(t0), slow), cached(store, 'y', opts(t0), slow)]);
  assert.equal(n, 1); assert.equal(calls, 1);
});
