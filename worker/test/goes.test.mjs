// E — GOES via FIRMS (decided by the team 2026-12-04 under the team's principles, wildfire first; for the team's review).
// Documentation: FIRMS FAQ "What are the attributes of the geostationary fire data?" / "Why are the geostationary fire
// data filtered in FIRMS?": NOAA FDC rows, class 10 or 30 = good quality, 11 or 31 = saturated fire pixel; the algorithm
// is provisional. Expected first:
//  G1 URL: FIRMS area API, product GOES_NRT, per 1° tile, last 24 h (same key, same per-tile cache as VIIRS);
//  G2 only NOAA rows (satellite G16, G18 or G19, no FRP suffix) with class 10, 11, 30 or 31 are kept; the KCL/IPMA
//     "...FRP" rows (value scale undocumented) and every other class are dropped; kept rows are kind "fire",
//     severity 1 (the lowest fire severity: at most WATCH, never blocking, riskd unchanged), source "goes",
//     extra.platform "geostationary", extra.provisional true, the class kept; the text says "possible fire" and
//     "provisional, unconfirmed";
//  G3 detections older than 24 h or after the reference time are dropped (as VIIRS);
//  G4 a GOES detection within 2 km and 30 min of a VIIRS detection is not added again (the VIIRS one is better);
//  G5 fixture and event modes: goes is "skipped", note "not_in_recording", with a reason (added after the recordings),
//     never an error; live mode loads it;
//  G6 request budget with GOES: per tile per 10 min 3 products x 2 refreshes x 2 = 12 transactions; one car
//     <= 300 per 10 min = 6 % of the 5000 limit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goes, goesUrl, parseGoesCsv } from '../src/adapters/goes.js';
import { FIRMS_BUDGET } from '../src/adapters/firms.js';
import { ADAPTERS } from '../src/adapters/index.js';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';
import { parseTileList } from '../src/geo.js';
import { EVENTS } from '../src/events.js';

const HEAD = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n';
const row = (lat, lon, time, sat, cls, date = '2026-12-04') => `${lat},${lon},-999,1760,1787,${date},${time},${sat},,${cls},1.1NRT,-999,20.5,D\n`;
const NOW = new Date('2026-12-04T18:00:00Z');

test('G1: GOES_NRT per tile, last 24 h, FIRMS area API', () => {
  assert.equal(goesUrl('KEY', '-121,47,-120,48'), 'https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/GOES_NRT/-121,47,-120,48/1');
  assert.equal(goes.scope, 'tile'); assert.equal(goes.ttl, 300); assert.deepEqual(goes.countries, ['US', 'CA']);
  assert.ok(ADAPTERS.includes(goes));
});

test('G2: NOAA rows with documented classes only; FRP rows dropped; severity 1, provisional', () => {
  const csv = HEAD + row(47.5, -120.5, '1700', 'G18', '30.0000') + row(47.6, -120.4, '1710', 'G19', '10.0000') + row(47.7, -120.3, '1720', 'G19', '11')
    + row(47.8, -120.2, '1730', 'G16', '31.0000') + row(47.4, -120.6, '1700', 'G18FRP', '86') + row(47.3, -120.7, '1700', 'G19FRP', '100')
    + row(47.2, -120.8, '1700', 'G18', '12.0000') + row(47.1, -120.9, '1700', 'G19', '33.0000') + row(47.0, -121.0, '1700', 'X1', '30');
  const fs = parseGoesCsv(csv, NOW);
  assert.equal(fs.length, 4, fs.map((f) => f.id).join(' '));
  for (const f of fs) {
    const p = f.properties;
    assert.equal(p.kind, 'fire'); assert.equal(p.severity, 1); assert.equal(p.source, 'goes');
    assert.equal(p.platform, 'geostationary'); assert.equal(p.provisional, true);
    assert.ok([10, 11, 30, 31].includes(p.goes_class), String(p.goes_class));
    assert.match(f.id, /^goes:G1[689]:/);
    assert.match(p.text.en, /possible fire/i); assert.match(p.text.en, /provisional/i); assert.match(p.text.en, /unconfirmed/i);
    assert.ok(p.text.fr && p.text.es);
  }
});

test('G3: 24 h window and reference time, as VIIRS', () => {
  const csv = HEAD + row(47.5, -120.5, '1700', 'G18', '30', '2026-12-04') + row(47.5, -120.5, '1700', 'G18', '30', '2026-12-03')
    + row(47.5, -120.5, '1759', 'G18', '30', '2026-12-04') + row(47.5, -120.5, '1801', 'G18', '30', '2026-12-04');
  assert.deepEqual(parseGoesCsv(csv, NOW).map((f) => f.properties.issued), ['2026-12-04T17:00:00.000Z', '2026-12-04T17:59:00.000Z']);
});

test('G4: a GOES detection near a VIIRS one (2 km, 30 min) is not added again', async () => {
  const viirs = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n'
    + '47.5000,-120.5000,350,0.4,0.4,2026-12-04,1700,N20,VIIRS,n,2.0NRT,300,20,D\n';
  const goesCsv = HEAD + row(47.5100, -120.5100, '1720', 'G18', '30') + row(47.6000, -120.5000, '1720', 'G18', '30') + row(47.5050, -120.5000, '1800', 'G19', '30');
  const fetcher = { mode: 'live', async text(u) { return u.includes('GOES_NRT') ? goesCsv : u.includes('VIIRS') ? viirs : ''; },
    async json() { return { features: [] }; }, async buffer() { return new ArrayBuffer(0); } };
  const { tiles } = parseTileList('-121_47');
  const b = await buildBundle({ env: { FIRMS_MAP_KEY: 'k' }, tiles, mode: 'live', now: NOW, fetcher, store: memoryStore() });
  const g = b.features.filter((f) => f.properties.source === 'goes').map((f) => f.geometry.coordinates[1]);
  assert.deepEqual(g.sort(), [47.5050, 47.6], '1.3 km / 20 min from VIIRS dropped; 11 km kept; 60 min later kept');
  assert.equal(b.sources.goes.status, 'ok');
  assert.ok(b.features.some((f) => f.properties.source === 'firms'));
});

test('G5: fixture and event modes: goes skipped / not_in_recording, never an error', async () => {
  const fetcher = { mode: 'fixture', async text() { throw Object.assign(new Error('no fixture'), { status: 404 }); }, async json() { return { features: [] }; }, async buffer() { return new ArrayBuffer(0); } };
  const { tiles } = parseTileList('-121_47');
  const b = await buildBundle({ env: {}, tiles, mode: 'fixture', now: NOW, fetcher, store: memoryStore() });
  assert.equal(b.sources.goes.status, 'skipped'); assert.equal(b.sources.goes.note, 'not_in_recording'); assert.ok(b.sources.goes.reason);
  assert.equal(b.sources.goes.errors, undefined);
  const e = EVENTS['us-wa-chelan-hills-2026-07-04'];
  assert.ok(!e.sources.includes('goes')); assert.ok(e.notRecorded.goes);
  const be = await buildBundle({ env: {}, tiles, mode: 'fixture', now: new Date(e.asOf), fetcher, store: memoryStore(), event: e });
  assert.equal(be.sources.goes.status, 'skipped'); assert.equal(be.sources.goes.note, 'not_in_recording');
});

test('G6: request budget with GOES stays far below the FIRMS limit', () => {
  const perTile10min = 3 /* VIIRS N20, N21, GOES */ * (600 / goes.ttl) * FIRMS_BUDGET.transactionsPerTileRequest;
  assert.equal(perTile10min, 12);
  const perCar = 21 * perTile10min + 2 * 4 * 3 * FIRMS_BUDGET.transactionsPerTileRequest;
  assert.ok(perCar <= 300 && perCar / FIRMS_BUDGET.limitPer10min <= 0.06, `per car ${perCar}`);
});
