import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readDbf, readShpPolygons } from '../src/shapefile.js';

// Builds a 1-record polygon .shp with an outer ring (clockwise) and a hole (counter-clockwise), plus a .dbf.
function buildShp(rings) {
  const pts = rings.flat();
  const content = 44 + 4 * rings.length + 16 * pts.length;
  const buf = new ArrayBuffer(100 + 8 + content); const dv = new DataView(buf);
  dv.setInt32(0, 9994, false); dv.setInt32(24, buf.byteLength / 2, false); dv.setInt32(28, 1000, true); dv.setInt32(32, 5, true);
  dv.setInt32(100, 1, false); dv.setInt32(104, content / 2, false);
  const c = 108; dv.setInt32(c, 5, true); dv.setInt32(c + 36, rings.length, true); dv.setInt32(c + 40, pts.length, true);
  let k = 0; rings.forEach((r, i) => { dv.setInt32(c + 44 + 4 * i, k, true); k += r.length; });
  const p0 = c + 44 + 4 * rings.length; pts.forEach(([x, y], i) => { dv.setFloat64(p0 + 16 * i, x, true); dv.setFloat64(p0 + 16 * i + 8, y, true); });
  return buf;
}
function buildDbf(fields, rows) {
  const hl = 32 + 32 * fields.length + 1, rl = 1 + fields.reduce((s, f) => s + f.len, 0);
  const buf = new Uint8Array(hl + rl * rows.length + 1); const dv = new DataView(buf.buffer);
  buf[0] = 3; dv.setUint32(4, rows.length, true); dv.setUint16(8, hl, true); dv.setUint16(10, rl, true);
  fields.forEach((f, i) => { const o = 32 + 32 * i; [...f.name].forEach((ch, j) => (buf[o + j] = ch.charCodeAt(0))); buf[o + 11] = f.type.charCodeAt(0); buf[o + 16] = f.len; });
  buf[hl - 1] = 0x0d;
  rows.forEach((r, i) => { let p = hl + i * rl; buf[p++] = 0x20; fields.forEach((f) => { const s = String(r[f.name]).padStart(f.len).slice(0, f.len); [...s].forEach((ch, j) => (buf[p + j] = ch.charCodeAt(0))); p += f.len; }); });
  return buf.buffer;
}

test('shapefile polygon with hole + dbf attributes', () => {
  const outer = [[0, 0], [0, 10], [10, 10], [10, 0], [0, 0]]; // clockwise (y up)
  const hole = [[2, 2], [4, 2], [4, 4], [2, 4], [2, 2]];       // counter-clockwise
  const polys = readShpPolygons(buildShp([outer, hole]));
  assert.equal(polys.length, 1);
  assert.equal(polys[0].geometry.type, 'Polygon');
  assert.equal(polys[0].geometry.coordinates.length, 2, 'hole attached to the outer ring');
  const { fields, rows } = readDbf(buildDbf([{ name: 'UID', type: 'N', len: 11 }, { name: 'LASTDATE', type: 'C', len: 19 }], [{ UID: 42, LASTDATE: '2026-11-30 18:00:00' }]));
  assert.deepEqual(fields.map((f) => f.name), ['UID', 'LASTDATE']);
  assert.deepEqual(rows[0], { UID: 42, LASTDATE: '2026-11-30 18:00:00' });
});

test('two outer rings -> MultiPolygon, projection applied', () => {
  const a = [[0, 0], [0, 1], [1, 1], [1, 0], [0, 0]], b = [[5, 5], [5, 6], [6, 6], [6, 5], [5, 5]];
  const [p] = readShpPolygons(buildShp([a, b]), (x, y) => [x + 100, y]);
  assert.equal(p.geometry.type, 'MultiPolygon');
  assert.equal(p.geometry.coordinates[1][0][0][0], 105);
});
