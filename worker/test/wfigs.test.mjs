// NIFC WFIGS US fire perimeters (stage 3, 2026-12-02). Expected behaviour written BEFORE the adapter:
//  - kind fire_perimeter (existing kind: riskd needs no change), source "wfigs", country US, hazard_category wildfire;
//  - severity like CWFIS, from the perimeter time (poly_PolygonDateTime, else poly_DateCurrent): <= 1 day 3, <= 3 days 2,
//    else 1; 100 % contained or a prescribed fire (RX) -> 1; never dropped for age (the service applies NIFC's fall-off rules);
//  - features without geometry are skipped; incident name, acres (-> ha), containment kept as extra properties;
//  - one deterministic query URL (fixture key stable), GeoJSON in WGS84; paging while exceededTransferLimit, error after 10 pages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normaliseWfigs, wfigs, WFIGS_URL } from '../src/adapters/wfigs.js';
import { ADAPTERS, BY_COUNTRY } from '../src/adapters/index.js';

const sample = JSON.parse(readFileSync(new URL('./data/wfigs_sample.geojson', import.meta.url), 'utf8'));
const DAY = 86400e3;
const poly = { type: 'Polygon', coordinates: [[[-114.4, 48.2], [-114.3, 48.2], [-114.3, 48.3], [-114.4, 48.3], [-114.4, 48.2]]] };
const syn = (props, geometry = poly) => ({ type: 'Feature', geometry, properties: { poly_IncidentName: 'Test', poly_GISAcres: 2471.05, attr_IncidentTypeCategory: 'WF',
  attr_PercentContained: 10, attr_UniqueFireIdentifier: '2026-MTFHA-000001', GlobalID: 'g-1', attr_FireDiscoveryDateTime: Date.parse('2026-11-30T00:00:00Z'), ...props } });
const NOW = new Date('2026-12-02T12:00:00Z');

test('WFIGS: real sample -> fire_perimeter features, US, wildfire category, text and extras', () => {
  const out = normaliseWfigs(sample, new Date('2026-12-02T12:00:00Z'));
  assert.equal(out.length, 3);
  for (const f of out) {
    assert.equal(f.properties.kind, 'fire_perimeter'); assert.equal(f.properties.source, 'wfigs'); assert.equal(f.properties.country, 'US');
    assert.equal(f.properties.hazard_category, 'wildfire'); assert.ok(f.id.startsWith('wfigs:'));
    assert.ok(['Polygon', 'MultiPolygon'].includes(f.geometry.type)); assert.ok(f.bbox && f.bbox.length === 4);
    assert.ok(f.properties.severity >= 1 && f.properties.severity <= 3);
    assert.match(f.properties.text.en, /NIFC WFIGS/); assert.ok(f.properties.text.fr && f.properties.text.es);
    assert.equal(typeof f.properties.incident_name, 'string'); assert.equal(typeof f.properties.area_ha, 'number');
    assert.equal(f.properties.expires, null);
  }
});

test('WFIGS: severity from perimeter age; contained or prescribed -> 1; no geometry skipped; never dropped for age', () => {
  const t = (ago) => NOW.getTime() - ago;
  const sev = (props) => normaliseWfigs({ features: [syn(props)] }, NOW)[0]?.properties.severity;
  assert.equal(sev({ poly_PolygonDateTime: t(0.5 * DAY) }), 3);
  assert.equal(sev({ poly_PolygonDateTime: t(1 * DAY) }), 3);
  assert.equal(sev({ poly_PolygonDateTime: t(2 * DAY) }), 2);
  assert.equal(sev({ poly_PolygonDateTime: t(3 * DAY) }), 2);
  assert.equal(sev({ poly_PolygonDateTime: t(4 * DAY) }), 1);
  assert.equal(sev({ poly_PolygonDateTime: t(90 * DAY) }), 1, 'old perimeter kept, low severity');
  assert.equal(sev({ poly_PolygonDateTime: null, poly_DateCurrent: t(0.2 * DAY) }), 3, 'fallback: DateCurrent');
  assert.equal(sev({ poly_PolygonDateTime: t(-0.3 * DAY) }), 3, 'slightly in the future (clock / recording time): recent');
  assert.equal(sev({ poly_PolygonDateTime: t(0.5 * DAY), attr_PercentContained: 100 }), 1, 'contained');
  assert.equal(sev({ poly_PolygonDateTime: t(0.5 * DAY), attr_IncidentTypeCategory: 'RX' }), 1, 'prescribed fire');
  assert.equal(sev({ poly_PolygonDateTime: null, poly_DateCurrent: null }), 1, 'no time: low, not dropped');
  assert.equal(normaliseWfigs({ features: [syn({}, null)] }, NOW).length, 0, 'no geometry');
  const [f] = normaliseWfigs({ features: [syn({ poly_PolygonDateTime: t(DAY) })] }, NOW);
  assert.equal(f.properties.area_ha, 1000); assert.equal(f.properties.percent_contained, 10);
  assert.equal(f.properties.issued, new Date(t(DAY)).toISOString());
  assert.equal(f.id, 'wfigs:2026-MTFHA-000001');
  assert.match(f.properties.text.en, /Test/); assert.match(f.properties.text.en, /1,000 ha/);
});

test('WFIGS: registered as a US global source; deterministic URL; paging; too many pages is an error', async () => {
  assert.ok(ADAPTERS.includes(wfigs)); assert.ok(BY_COUNTRY.US.includes('wfigs')); assert.ok(!BY_COUNTRY.CA.includes('wfigs'));
  assert.equal(wfigs.scope, 'global'); assert.equal(wfigs.name, 'wfigs'); assert.match(wfigs.label, /WFIGS/);
  assert.match(WFIGS_URL(0), /^https:\/\/services3\.arcgis\.com\/T4QMspbfLg3qTGWY\/arcgis\/rest\/services\/WFIGS_Interagency_Perimeters_Current\/FeatureServer\/0\/query\?/);
  assert.match(WFIGS_URL(0), /f=geojson/); assert.match(WFIGS_URL(0), /outSR=4326/); assert.equal(WFIGS_URL(0), WFIGS_URL(0));
  const urls = [];
  const pages = [{ features: [syn({ GlobalID: 'a', attr_UniqueFireIdentifier: 'A' })], exceededTransferLimit: true }, { features: [syn({ GlobalID: 'b', attr_UniqueFireIdentifier: 'B' })] }];
  const ctx = { now: NOW, env: {}, fetcher: { json: async (u) => { urls.push(u); return pages[urls.length - 1]; } }, note: () => {} };
  const out = await wfigs.load(ctx);
  assert.equal(out.length, 2); assert.equal(urls.length, 2); assert.notEqual(urls[0], urls[1]);
  const endless = { now: NOW, env: {}, fetcher: { json: async () => ({ features: [], exceededTransferLimit: true }) }, note: () => {} };
  await assert.rejects(() => wfigs.load(endless), /WFIGS/);
});

test('WFIGS: every frozen fixture scenario has a wfigs recording (fixture mode never reports it as an error)', async () => {
  const { readFile } = await import('node:fs/promises');
  const { buildBundle } = await import('../src/bundle.js');
  const { memoryStore } = await import('../src/cache.js');
  const { fixtureFetcher } = await import('../src/fetcher.js');
  const { parseTileList } = await import('../src/geo.js');
  const root = new URL('../fixtures/', import.meta.url);
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const assets = { fetch: async (u) => { try { return new Response(await readFile(new URL(new URL(u).pathname.slice(1), root))); } catch { return new Response('', { status: 404 }); } } };
  for (const [name, s] of Object.entries(manifest.scenarios)) {
    const b = await buildBundle({ env: {}, tiles: parseTileList(s.tiles).tiles, mode: 'fixture', now: new Date(manifest.recordedAt), fetcher: fixtureFetcher({ assets }), store: memoryStore() });
    const w = b.sources.wfigs;   // US-only source: skipped (not_in_country) for a scenario with no US tile (release review W2)
    assert.ok(['ok', 'cached'].includes(w.status) || (w.status === 'skipped' && w.note === 'not_in_country'), `${name}: wfigs ${w.status}`);
    for (const [k, v] of Object.entries(b.sources)) if (k !== 'firms') assert.notEqual(v.status, 'error', `${name}: ${k}`);
  }
});

test('WFIGS: the real recording (54 perimeters, 14 with tiny parts) gives no ring under 4 points (riskd accepts all)', async () => {
  const { readFileSync } = await import('node:fs');
  const { normaliseWfigs } = await import('../src/adapters/wfigs.js');
  const rec = JSON.parse(readFileSync(new URL('../fixtures/data/94913f81bc1d2da210ce8a13dcb4c128.bin', import.meta.url), 'utf8'));
  const out = normaliseWfigs(rec, new Date('2026-12-02T12:00:00Z'));
  assert.equal(out.length, 54);
  for (const x of out) {
    const polys = x.geometry.type === 'MultiPolygon' ? x.geometry.coordinates : [x.geometry.coordinates];
    for (const p of polys) { assert.ok(p.length >= 1, x.id); for (const r of p) assert.ok(r.length >= 4, `${x.id}: ring of ${r.length}`); }
  }
});
