import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTile, parseTileList, tilesForBbox, lcc3978ToLonLat, lonLatToLcc3978, countryOf, geometryBbox, roundGeometry, mergePolygons, MAX_TILES } from '../src/geo.js';

test('tile parsing', () => {
  assert.deepEqual(parseTile('-122_37').bbox, [-122, 37, -121, 38]);
  assert.equal(parseTile('abc'), null);
  assert.equal(parseTile('-200_10'), null);
  assert.equal(parseTile('10_95'), null);
  const r = parseTileList('-122_37, -122_37,-121_37');
  assert.equal(r.tiles.length, 2); assert.deepEqual(r.errors, []);
  assert.ok(parseTileList('').errors.length);
  assert.ok(parseTileList('x,-1_1').errors[0].includes('invalid'));
  assert.ok(parseTileList(Array.from({ length: MAX_TILES + 1 }, (_, i) => `${-150 + i}_40`).join(',')).errors[0].includes('too many'));
  assert.deepEqual(tilesForBbox([-122.5, 37.2, -121.1, 38.4]), ['-123_37', '-123_38', '-122_37', '-122_38']);
});

test('EPSG:3978 inverse matches forward (round trip < 1 mm) across Canada', () => {
  for (const [lon, lat] of [[-95, 49], [-123.1, 49.3], [-75.7, 45.4], [-60.4, 53.3], [-135, 60.7], [-68.5, 63.7]]) {
    const [x, y] = lonLatToLcc3978(lon, lat);
    const [lon2, lat2] = lcc3978ToLonLat(x, y);
    assert.ok(Math.abs(lon - lon2) < 1e-8 && Math.abs(lat - lat2) < 1e-8, `${lon},${lat}`);
  }
  // Origin of the projection is (-95, 49) -> (0, 0)
  const [x0, y0] = lonLatToLcc3978(-95, 49);
  assert.ok(Math.abs(x0) < 1e-6 && Math.abs(y0) < 1e-6);
});

test('coarse country labels', () => {
  const cases = [
    [-123.1, 49.28, 'CA'], [-122.33, 47.6, 'US'], [-114.52, 48.4, 'US'], [-79.38, 43.65, 'CA'], [-78.88, 42.89, 'US'],
    [-73.57, 45.5, 'CA'], [-73.75, 42.65, 'US'], [-117.16, 32.72, 'US'], [-117.01, 32.52, 'XX'], [-106.44, 31.76, 'US'],
    [-149.9, 61.2, 'US'], [-134.4, 58.3, 'US'], [-135.05, 60.72, 'CA'], [-157.86, 21.3, 'US'], [-66.1, 18.47, 'US'],
    [-63.57, 44.65, 'CA'], [-68.77, 44.8, 'US'], [-0.1, 51.5, 'XX'], [-99.1, 19.4, 'XX'],
    [-117.013, 32.598, 'US'], [-130.3, 54.3, 'CA'], [-131.65, 55.34, 'US'], [-135.31, 59.46, 'US'], [-129.99, 55.94, 'CA'],
  ];
  for (const [lon, lat, c] of cases) assert.equal(countryOf(lon, lat), c, `${lon},${lat}`);
});

test('geometry helpers', () => {
  const g = { type: 'Polygon', coordinates: [[[-1.123456, 2.1], [-1.1234561, 2.1], [0, 3], [-1.123456, 2.1]]] };
  const r = roundGeometry(g, 4);
  assert.equal(r.coordinates[0].length, 3); // consecutive duplicate removed
  assert.deepEqual(geometryBbox(r), [-1.1235, 2.1, 0, 3]);
  const m = mergePolygons([g, { type: 'MultiPolygon', coordinates: [g.coordinates] }, null]);
  assert.equal(m.type, 'MultiPolygon'); assert.equal(m.coordinates.length, 2);
});

test('polygon simplification keeps shape, closes rings, drops near-collinear points', async () => {
  const { simplifyGeometry } = await import('../src/geo.js');
  const ring = [[0, 0]];
  for (let i = 1; i < 100; i++) ring.push([i / 100, 0.00001 * (i % 2)]); // noisy straight edge
  ring.push([1, 0], [1, 1], [0, 1], [0, 0]);
  const s = simplifyGeometry({ type: 'Polygon', coordinates: [ring] }, 0.0005);
  const r = s.coordinates[0];
  assert.ok(r.length <= 6, `got ${r.length}`);
  assert.deepEqual(r[0], r[r.length - 1]);
  const tiny = [[0, 0], [0.0001, 0], [0.0001, 0.0001], [0, 0]];
  assert.deepEqual(simplifyGeometry({ type: 'Polygon', coordinates: [tiny] }).coordinates[0], tiny);
});

test('dropTinyParts removes islets but never everything', async () => {
  const { dropTinyParts } = await import('../src/geo.js');
  const sq = (x, s) => [[[x, 0], [x, s], [x + s, s], [x + s, 0], [x, 0]]];
  const g = { type: 'MultiPolygon', coordinates: [sq(0, 1), sq(5, 0.0005), sq(6, 0.0005)] };
  assert.equal(dropTinyParts(g).type, 'Polygon');
  const allTiny = { type: 'MultiPolygon', coordinates: [sq(5, 0.0005), sq(6, 0.0005)] };
  assert.equal(dropTinyParts(allTiny).coordinates.length, 2);
});

/* Stage 3 finding (2026-12-02): simplification + rounding collapsed tiny MultiPolygon parts of real WFIGS perimeters into
   rings of 1-3 points; riskd (hz.c) then rejects the whole feature ("invalid_features" -> incomplete data). Expected:
   feature() never emits a ring with fewer than 4 points; a collapsed OUTER ring is kept as a closed 4-point ring at the same
   place (a spot fire is never dropped); a collapsed HOLE is dropped (the area only grows: conservative). */
test('feature(): no ring under 4 points; collapsed outer rings kept in place, collapsed holes dropped', async () => {
  const { feature } = await import('../src/feature.js');
  const tiny = [[-114.30001, 48.20001], [-114.30002, 48.20002], [-114.30001, 48.20003], [-114.30001, 48.20001]];   // collapses at 4 decimals
  const big = [[-114.4, 48.2], [-114.3, 48.2], [-114.3, 48.3], [-114.4, 48.3], [-114.4, 48.2]];
  const hole = [[-114.35001, 48.25001], [-114.35002, 48.25002], [-114.35001, 48.25003], [-114.35001, 48.25001]];
  const f = feature({ id: 't', kind: 'fire_perimeter', severity: 3, source: 'wfigs', country: 'US', geometry: { type: 'MultiPolygon', coordinates: [[big, hole], [tiny]] } });
  const parts = f.geometry.coordinates;
  assert.equal(parts.length, 2, 'the spot fire part is kept');
  assert.equal(parts[0].length, 1, 'collapsed hole dropped');
  for (const p of parts) for (const r of p) { assert.ok(r.length >= 4, `ring of ${r.length}`); assert.deepEqual(r[0], r[r.length - 1], 'closed'); }
  assert.ok(Math.abs(parts[1][0][0][0] - -114.3) < 0.001 && Math.abs(parts[1][0][0][1] - 48.2) < 0.001, 'same place');
  const pf = feature({ id: 'p', kind: 'fire_perimeter', severity: 3, source: 'cwfis', country: 'CA', geometry: { type: 'Polygon', coordinates: [tiny] } });
  assert.ok(pf.geometry.coordinates[0].length >= 4, 'single collapsed polygon kept');
});
