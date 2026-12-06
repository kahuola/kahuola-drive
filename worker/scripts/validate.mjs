#!/usr/bin/env node
// Validates a hazard bundle against the contract (docs/CONTRACT.md, schema kahuola.hazards/1).
//   node scripts/validate.mjs <url-or-file> [...]     exit 0 = all valid
import { KINDS, COUNTRIES, SCHEMA } from '../src/feature.js';

const SOURCES = ['nws', 'firms', 'hms', 'airnow', 'wfigs', 'nifc', 'eccc', 'cwfis', 'aqhi', 'bcws', 'goes'];
const STATUSES = ['ok', 'cached', 'stale', 'partial', 'error', 'skipped'];
const GEOM = ['Point', 'MultiPoint', 'Polygon', 'MultiPolygon'];
const iso = (s) => typeof s === 'string' && !Number.isNaN(Date.parse(s));

function coordsOk(g) {
  const pt = (c) => Array.isArray(c) && c.length === 2 && c[0] >= -180 && c[0] <= 180 && c[1] >= -90 && c[1] <= 90;
  const ring = (r) => Array.isArray(r) && r.length >= 3 && r.every(pt);
  switch (g.type) {
    case 'Point': return pt(g.coordinates);
    case 'MultiPoint': return g.coordinates.every(pt);
    case 'Polygon': return g.coordinates.length >= 1 && g.coordinates.every(ring);
    case 'MultiPolygon': return g.coordinates.length >= 1 && g.coordinates.every((p) => p.every(ring));
    default: return false;
  }
}

export function validateBundle(b) {
  const e = [];
  if (b?.type !== 'FeatureCollection') e.push('type must be FeatureCollection');
  if (b?.schema !== SCHEMA) e.push(`schema must be ${SCHEMA}`);
  if (!['live', 'fixture', 'record'].includes(b?.mode)) e.push('mode must be live|fixture');
  if (!iso(b?.generated)) e.push('generated must be ISO time');
  if (!Array.isArray(b?.tiles)) e.push('tiles must be an array');
  if (typeof b?.sources !== 'object' || !b.sources) e.push('sources must be an object');
  else for (const [k, v] of Object.entries(b.sources)) {
    if (!SOURCES.includes(k)) e.push(`unknown source ${k}`);
    if (!STATUSES.includes(v.status)) e.push(`source ${k}: bad status ${v.status}`);
  }
  if (!Array.isArray(b?.features)) { e.push('features must be an array'); return e; }
  const ids = new Set();
  b.features.forEach((f, i) => {
    const at = `features[${i}]`;
    if (f.type !== 'Feature') e.push(`${at}: type`);
    if (typeof f.id !== 'string' || !f.id) e.push(`${at}: id`);
    else if (ids.has(f.id)) e.push(`${at}: duplicate id ${f.id}`); else ids.add(f.id);
    const p = f.properties || {};
    if (!KINDS.includes(p.kind)) e.push(`${at}: kind ${p.kind}`);
    if (!Number.isInteger(p.severity) || p.severity < 0 || p.severity > 4) e.push(`${at}: severity ${p.severity}`);
    if (!SOURCES.includes(p.source)) e.push(`${at}: source ${p.source}`);
    if (!COUNTRIES.includes(p.country)) e.push(`${at}: country ${p.country}`);
    if (p.issued !== null && !iso(p.issued)) e.push(`${at}: issued`);
    if (p.expires !== null && !iso(p.expires)) e.push(`${at}: expires`);
    if (!p.text || typeof p.text.en !== 'string' || !p.text.en) e.push(`${at}: text.en`);
    if (!f.geometry || !GEOM.includes(f.geometry.type) || !coordsOk(f.geometry)) e.push(`${at}: geometry`);
    if (!Array.isArray(f.bbox) || f.bbox.length !== 4) e.push(`${at}: bbox`);
  });
  return e.slice(0, 50);
}

// CLI
if (import.meta.url === `file://${process.argv[1]}`) {
  const { readFile } = await import('node:fs/promises');
  let bad = 0;
  for (const src of process.argv.slice(2)) {
    const b = /^https?:/.test(src) ? await (await fetch(src)).json() : JSON.parse(await readFile(src, 'utf8'));
    const errs = validateBundle(b);
    const kinds = {};
    for (const f of b.features || []) kinds[f.properties?.kind] = (kinds[f.properties?.kind] || 0) + 1;
    const st = Object.entries(b.sources || {}).map(([k, v]) => `${k}:${v.status}`).join(' ');
    console.log(`${errs.length ? 'INVALID' : 'VALID  '} mode=${b.mode} tiles=${(b.tiles || []).join(',')} features=${(b.features || []).length} ${JSON.stringify(kinds)}\n         sources ${st}`);
    for (const x of errs) console.log(`   - ${x}`);
    if (errs.length) bad++;
  }
  process.exit(bad ? 1 : 0);
}
