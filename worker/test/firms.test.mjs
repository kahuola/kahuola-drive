// FIRMS cache and URT/NRT duplicates (2026-12-04, decided by the team under its approved principles). Expected first:
//  - the FIRMS tile cache lives 5 min (was 15): a URT detection reaches the car <= ~10 min after FIRMS has it
//    (5 min Worker cache + 5 min hazardd refresh); stale fallback unchanged (6 h);
//  - request budget (measured 2026-12-04 with the key-status endpoint: one 1° tile request = 2 transactions, the status
//    call = 0): per tile per 10 min = 2 sensors x 2 refreshes x 2 = 8 transactions. One car (corridor <= 21 tiles + 4
//    padding tiles changing each refresh) <= 21 x 8 + 2 x 4 x 2 x 2 = 200 per 10 min = 4 % of the 5000 limit; the cron
//    pre-warm does not touch FIRMS (tile scope); cars on the same roads share the KV cache;
//  - URT and NRT copies of the same detection (same satellite, acquisition within 2 min, positions within 100 m;
//    measured 2026-12-04: 66 of 68 NRT records were such copies, 1 min apart, <= 2 m) count once: the NRT record is
//    kept, the URT record dropped; detections 165-230 m apart (neighbouring pixels) are both kept; two URT pixels
//    are never merged with each other.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { firms, parseFirmsCsv, FIRMS_BUDGET } from '../src/adapters/firms.js';

const H = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight';
const row = (lat, lon, time, ver, conf = 'n') => `${lat},${lon},330,0.4,0.4,2026-12-04,${time},N21,VIIRS,${conf},${ver},290,5,N`;
const NOW = new Date('2026-12-04T09:00:00Z');

test('FIRMS: cache 5 min, stale fallback unchanged, request budget far below the limit', () => {
  assert.equal(firms.ttl, 300);
  assert.equal(firms.maxStale, 6 * 3600);
  assert.equal(FIRMS_BUDGET.transactionsPerTileRequest, 2);
  const perTile10min = 2 /* sensors */ * (600 / firms.ttl) * FIRMS_BUDGET.transactionsPerTileRequest;
  assert.equal(perTile10min, 8);
  const perCar = 21 * perTile10min + 2 /* refreshes */ * 4 /* padding tiles */ * 2 * FIRMS_BUDGET.transactionsPerTileRequest;
  assert.ok(perCar <= 200 && perCar / FIRMS_BUDGET.limitPer10min <= 0.04, `per car ${perCar}`);
});

test('FIRMS: a URT and an NRT copy of the same detection count once (NRT kept)', () => {
  const csv = [H, row(30.12345, -95.54321, '0650', '2.0URT'), row(30.12346, -95.54322, '0651', '2.0NRT', 'h')].join('\n');
  const out = parseFirmsCsv(csv, 'NOAA-21', NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].properties.version, '2.0NRT');
  assert.equal(out[0].properties.severity, 3);
});

test('FIRMS: neighbouring pixels, other satellites, distant times and URT-URT pairs are not merged', () => {
  const csv = [H,
    row(30.12345, -95.54321, '0650', '2.0URT'), row(30.12345, -95.54100, '0651', '2.0NRT'),    // ~210 m apart: both kept
    row(31.0, -96.0, '0650', '2.0URT'), row(31.0, -96.0, '0655', '2.0NRT'),                    // 5 min apart: both kept
    row(32.0, -97.0, '0650', '2.0URT'), row(32.0, -97.0003, '0650', '2.0URT'),                 // two URT pixels: both kept
  ].join('\n');
  assert.equal(parseFirmsCsv(csv, 'NOAA-21', NOW).length, 6);
  const other = [H, row(33, -98, '0650', '2.0URT'), row(33, -98, '0650', '2.0NRT').replace(',N21,', ',N20,')].join('\n');
  assert.equal(parseFirmsCsv(other, 'NOAA-21', NOW).length, 2, 'different satellites');
});
