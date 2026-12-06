// Fires REPORTED by fire agencies (D2, decided by the team 2026-12-04 under the team's approved principles; kahuola-rules/4 is
// deployed on the target first). Expected behaviour written BEFORE the adapters:
//  NIFC WFIGS Current Incident Locations ('nifc', US, no key, refreshed from IRWIN every 5 min):
//   - kind fire_report, source nifc, country US, hazard_category wildfire, Point geometry;
//   - Wildfire (WF) and Incident Complex (CX) -> severity 2; Prescribed Fire (RX) -> severity 1, planned: true;
//     any other type is dropped;
//   - issued = when the report was created in IRWIN (CreatedOnDateTime_dt), else the discovery time; expires null
//     (NIFC's own fall-off rules remove records); a report created after the reference time is dropped (fixtures);
//   - text says "reported by fire agencies", never "detected"; planned burns say "planned burn (prescribed fire)";
//   - one deterministic query URL per page (fixture keys stable), paging while exceededTransferLimit, error after 5 pages;
//   - cached 5 min (global), stale fallback 6 h.
//  BC Wildfire Service Fire Locations - Current ('bcws', CA/BC, no key, updated every 2 h):
//   - only fires whose status is not "Out" (server-side where clause); kind fire_report, source bcws, country CA;
//   - FIRE_TYPE containing "prescribed" -> severity 1 planned; otherwise severity 2;
//   - issued = IGNITION_DATE (BC gives no report time; time_basis 'discovered'); status, size, fire number, BC page URL kept;
//   - cached 15 min (global), stale fallback 12 h.
//  Both: listed in ADAPTERS after wfigs, in BY_COUNTRY, and never in a recorded past event (not_in_recording).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nifc, normaliseNifc, NIFC_URL } from '../src/adapters/nifc.js';
import { bcws, normaliseBcws, BCWS_URL } from '../src/adapters/bcws.js';
import { ADAPTERS, BY_COUNTRY } from '../src/adapters/index.js';
import { EVENTS } from '../src/events.js';

const NOW = new Date('2026-12-04T09:00:00Z');
const ms = (s) => Date.parse(s);
const inc = (props, coords = [-120.5, 47.5]) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: coords },
  properties: { IncidentName: 'Test', IncidentTypeCategory: 'WF', UniqueFireIdentifier: '2026-WAXXX-000001', IrwinID: '{abc}',
    FireDiscoveryDateTime: ms('2026-12-04T07:50:00Z'), CreatedOnDateTime_dt: ms('2026-12-04T07:57:00Z'), IncidentSize: 0.1, POOState: 'US-WA', ...props } });

test('NIFC: wildfire, complex and prescribed reports; other types dropped', () => {
  const out = normaliseNifc({ features: [inc({}), inc({ IncidentTypeCategory: 'CX', UniqueFireIdentifier: 'b' }),
    inc({ IncidentTypeCategory: 'RX', UniqueFireIdentifier: 'c', IncidentName: 'Pile burn' }), inc({ IncidentTypeCategory: 'FA', UniqueFireIdentifier: 'd' })] }, NOW);
  assert.equal(out.length, 3);
  const [wf, cx, rx] = out;
  for (const f of out) {
    assert.equal(f.properties.kind, 'fire_report'); assert.equal(f.properties.source, 'nifc'); assert.equal(f.properties.country, 'US');
    assert.equal(f.properties.hazard_category, 'wildfire'); assert.equal(f.geometry.type, 'Point'); assert.equal(f.properties.expires, null);
    assert.doesNotMatch(f.properties.text.en, /detect|satellite/i);
    assert.ok(f.properties.text.fr && f.properties.text.es);
  }
  assert.equal(wf.id, 'nifc:2026-WAXXX-000001'); assert.equal(wf.properties.severity, 2); assert.equal(wf.properties.planned, false);
  assert.equal(wf.properties.issued, '2026-12-04T07:57:00.000Z', 'report time = IRWIN record creation');
  assert.equal(wf.properties.discovered, '2026-12-04T07:50:00.000Z'); assert.equal(wf.properties.time_basis, 'reported');
  assert.match(wf.properties.text.en, /reported by fire agencies/i);
  assert.equal(cx.properties.severity, 2);
  assert.equal(rx.properties.severity, 1); assert.equal(rx.properties.planned, true);
  assert.match(rx.properties.text.en, /planned burn \(prescribed fire\)/i);
  assert.match(rx.properties.text.fr, /brûlage dirigé/i); assert.match(rx.properties.text.es, /quema prescrita/i);
});

test('NIFC: report time falls back to discovery; reports after the reference time and without geometry are dropped', () => {
  const out = normaliseNifc({ features: [inc({ CreatedOnDateTime_dt: null }), inc({ UniqueFireIdentifier: 'late', CreatedOnDateTime_dt: ms('2026-12-04T09:30:00Z') }),
    { type: 'Feature', geometry: null, properties: { IncidentTypeCategory: 'WF', UniqueFireIdentifier: 'nogeom' } }] }, NOW);
  assert.equal(out.length, 1);
  assert.equal(out[0].properties.issued, '2026-12-04T07:50:00.000Z');
});

test('NIFC: deterministic paged URL, paging and cache', async () => {
  const u = decodeURIComponent(NIFC_URL(0));
  assert.match(u, /WFIGS_Incident_Locations_Current\/FeatureServer\/0\/query/);
  assert.ok(u.includes("IncidentTypeCategory IN ('WF','CX','RX')") && u.includes('f=geojson') && u.includes('outSR=4326'));
  assert.equal(NIFC_URL(0), NIFC_URL(0)); assert.ok(NIFC_URL(2000).includes('resultOffset=2000'));
  assert.equal(nifc.scope, 'global'); assert.equal(nifc.ttl, 300); assert.equal(nifc.maxStale, 6 * 3600);
  const pages = [{ features: [inc({})], exceededTransferLimit: true }, { features: [inc({ UniqueFireIdentifier: 'p2' })] }];
  let i = 0; const got = await nifc.load({ fetcher: { json: async () => pages[i++] }, now: NOW });
  assert.equal(got.length, 2);
  await assert.rejects(nifc.load({ fetcher: { json: async () => ({ features: [], exceededTransferLimit: true }) }, now: NOW }), /more than/);
});

const bc = (props) => ({ type: 'Feature', geometry: { type: 'Point', coordinates: [-120.6, 49.6] },
  properties: { FIRE_NUMBER: 'K60007', INCIDENT_NAME: 'K60007', FIRE_STATUS: 'Out of Control', FIRE_TYPE: 'Fire', IGNITION_DATE: ms('2026-12-04T06:00:00Z'),
    CURRENT_SIZE: 4.5, GEOGRAPHIC_DESCRIPTION: 'N of Mackenzie Lake', FIRE_URL: 'https://wildfiresituation.nrs.gov.bc.ca/incidents?fireYear=2026&incidentNumber=K60007', ...props } });

test('BCWS: active fires reported, planned burns low, Out dropped, report fields', () => {
  const out = normaliseBcws({ features: [bc({}), bc({ FIRE_NUMBER: 'K2', FIRE_STATUS: 'Under Control' }), bc({ FIRE_NUMBER: 'K3', FIRE_TYPE: 'Prescribed Burn' }),
    bc({ FIRE_NUMBER: 'K4', FIRE_STATUS: 'Out' }), bc({ FIRE_NUMBER: 'K5', IGNITION_DATE: ms('2026-12-04T10:00:00Z') })] }, NOW);
  assert.equal(out.length, 3);
  const [a, b, c] = out;
  for (const f of out) {
    assert.equal(f.properties.kind, 'fire_report'); assert.equal(f.properties.source, 'bcws'); assert.equal(f.properties.country, 'CA');
    assert.equal(f.properties.hazard_category, 'wildfire'); assert.equal(f.properties.time_basis, 'discovered');
    assert.doesNotMatch(f.properties.text.en, /detect|satellite/i);
  }
  assert.equal(a.id, 'bcws:K60007'); assert.equal(a.properties.severity, 2); assert.equal(a.properties.status, 'Out of Control');
  assert.equal(a.properties.issued, '2026-12-04T06:00:00.000Z'); assert.equal(a.properties.area_ha, 4.5);
  assert.match(a.properties.text.en, /reported by BC Wildfire Service/);
  assert.equal(b.properties.severity, 2);
  assert.equal(c.properties.severity, 1); assert.equal(c.properties.planned, true);
  assert.match(decodeURIComponent(BCWS_URL(0)), /FIRE_STATUS <> 'Out'/);
  assert.equal(bcws.scope, 'global'); assert.equal(bcws.ttl, 900); assert.equal(bcws.maxStale, 12 * 3600);
});

test('reports: registered, by country, and never part of a recorded past event', () => {
  const names = ADAPTERS.map((a) => a.name);
  assert.ok(names.indexOf('nifc') > names.indexOf('wfigs') && names.includes('bcws'));
  assert.ok(BY_COUNTRY.US.includes('nifc') && BY_COUNTRY.CA.includes('bcws'));
  for (const e of Object.values(EVENTS)) { assert.ok(!e.sources.includes('nifc') && !e.sources.includes('bcws')); assert.ok(e.notRecorded.nifc && e.notRecorded.bcws); }
});
