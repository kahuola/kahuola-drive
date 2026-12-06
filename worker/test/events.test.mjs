// Real past events (2026-12-03). Expected behaviour written BEFORE the code:
//  - an event is served only in fixture mode (?mode=fixture&event=<id>); an unknown id, an id with other characters or
//    event with mode=live is a 400; the bundle carries event {id, label, as_of, tz, sources, not_recorded} and
//    generated = as_of (riskd's reference time), fixture.recordedAt = as_of;
//  - only the sources with a usable public archive are recorded: firms, wfigs, hms, airnow. Every other source is
//    status "skipped" with note "not_in_recording" and the reason, so it never reads as "no hazard" and never as an
//    error (riskd: skipped is not degraded);
//  - nothing after as_of is used: FIRMS detections, HMS smoke whose start is later, AirNow observations valid later,
//    WFIGS perimeters discovered, mapped or contained/controlled/out after as_of are all left out;
//  - archive URLs are deterministic from as_of: FIRMS standard product (_SP) 2 days from the day before; WFIGS
//    year-to-date service with an as_of where clause; HMS daily files of as_of's UTC day and the day before; AirNow the
//    event's archive day folder;
//  - WFIGS archive records hold the latest perimeter of each fire: the text says "archive version <date>" when the
//    record was updated after as_of;
//  - event recordings live in fixtures/events/<id>/ (manifest + data), apart from the Dec 2 fixtures.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EVENTS, eventById } from '../src/events.js';
import { firmsUrl, parseFirmsCsv } from '../src/adapters/firms.js';
import { WFIGS_ASOF_URL, normaliseWfigs } from '../src/adapters/wfigs.js';
import { hms, parseHmsKml } from '../src/adapters/hms.js';
import { airnowUrl, parseReportingArea } from '../src/adapters/airnow.js';
import { buildBundle } from '../src/bundle.js';
import { memoryStore } from '../src/cache.js';
import { parseTileList } from '../src/geo.js';
import worker from '../src/index.js';

const ID = 'us-wa-chelan-hills-2026-07-04';
const AS_OF = new Date('2026-07-05T04:30:00Z');

test('events: registry entry is complete and only lists archived sources', () => {
  const e = EVENTS[ID];
  assert.ok(e, 'event defined');
  assert.equal(e.asOf, AS_OF.toISOString());
  assert.equal(e.tz, 'America/Los_Angeles');
  assert.deepEqual([...e.sources].sort(), ['airnow', 'firms', 'hms', 'wfigs']);
  for (const s of ['nws', 'eccc', 'cwfis', 'aqhi']) assert.ok(e.notRecorded[s], `reason for ${s}`);
  assert.match(e.notRecorded.nws, /Iowa State/);
  assert.equal(eventById(ID), e);
  for (const bad of ['', 'nope', '../x', 'US-WA', `${ID}x`]) assert.equal(eventById(bad), null);
});

test('events: FIRMS archive URL uses the standard product, 2 days from the day before as_of', () => {
  assert.equal(firmsUrl('KEY', 'VIIRS_NOAA20_NRT', '-121,47,-120,48', AS_OF),
    'https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA20_SP/-121,47,-120,48/2/2026-07-04');
  assert.equal(firmsUrl('KEY', 'VIIRS_NOAA21_NRT', '-121,47,-120,48', null),
    'https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/VIIRS_NOAA21_NRT/-121,47,-120,48/1');
});

test('events: FIRMS detections after the reference time are left out', () => {
  const csv = 'latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight\n' +
    '47.80,-119.98,350,0.4,0.4,2026-07-04,2156,N20,VIIRS,h,2,300,20,D\n' +
    '47.81,-119.97,350,0.4,0.4,2026-07-05,0930,N20,VIIRS,n,2,300,20,N\n';
  const out = parseFirmsCsv(csv, 'NOAA-20', AS_OF);
  assert.equal(out.length, 1);
  assert.equal(out[0].properties.severity, 3);
});

test('events: WFIGS as-of query and archive-version text', () => {
  const u = decodeURIComponent(WFIGS_ASOF_URL(AS_OF, 0));
  assert.match(u, /WFIGS_Interagency_Perimeters_YearToDate/);
  for (const f of ['attr_FireDiscoveryDateTime', 'poly_PolygonDateTime', 'attr_ContainmentDateTime', 'attr_ControlDateTime', 'attr_FireOutDateTime'])
    assert.ok(u.includes(f), f);
  assert.ok(u.includes("TIMESTAMP '2026-07-05 04:30:00'"));
  assert.equal(WFIGS_ASOF_URL(AS_OF, 0), WFIGS_ASOF_URL(new Date(AS_OF), 0), 'deterministic');
  const poly = { type: 'Polygon', coordinates: [[[-119.98, 47.78], [-119.86, 47.78], [-119.86, 47.87], [-119.98, 47.78]]] };
  const fc = { features: [{ type: 'Feature', geometry: poly, properties: { poly_IncidentName: 'Chelan Hills', poly_GISAcres: 9805, attr_IncidentTypeCategory: 'WF',
    attr_UniqueFireIdentifier: '2026-WASES-260321', attr_PercentContained: 100, poly_PolygonDateTime: Date.parse('2026-07-04T20:13:02Z'), poly_DateCurrent: Date.parse('2026-07-07T23:04:03Z') } }] };
  const [f] = normaliseWfigs(fc, AS_OF, { archive: true });
  assert.equal(f.properties.severity, 3, 'mapped 8 h before as_of');
  assert.match(f.properties.text.en, /archive version 2026-07-07/);
  assert.doesNotMatch(f.properties.text.en, /contained/, 'final containment is not the value at as_of');
  assert.equal(f.properties.percent_contained, null);
  assert.match(f.properties.text.fr, /version d'archive du 2026-07-07/);
  assert.match(f.properties.text.es, /versión de archivo del 2026-07-07/);
  const [g] = normaliseWfigs(fc, new Date('2026-07-08T00:00:00Z'), { archive: true });
  assert.doesNotMatch(g.properties.text.en, /archive version/, 'not after as_of');
});

test('events: HMS smoke that starts after the reference time is left out; both days are read', async () => {
  const pm = (start, end) => `<Placemark><description>Density: Medium Start Time: ${start} End Time: ${end}</description><Polygon><outerBoundaryIs><LinearRing><coordinates>-120,47 -119,47 -119,48 -120,47</coordinates></LinearRing></outerBoundaryIs></Polygon></Placemark>`;
  const kml = pm('2026185 1800UTC', '2026186 0200UTC') + pm('2026186 1200UTC', '2026186 2300UTC');
  const out = parseHmsKml(kml, new Date('2026-07-04T00:00:00Z'), AS_OF, { asOf: AS_OF });
  assert.equal(out.length, 1);
  const urls = [];
  const fetcher = { mode: 'fixture', async text(u) { urls.push(u); return ''; } };
  await hms.load({ fetcher, now: AS_OF, asOf: AS_OF, note() {} });
  assert.deepEqual(urls.sort(), [
    'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/2026/07/hms_smoke20260704.kml',
    'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/2026/07/hms_smoke20260705.kml']);
});

test('events: AirNow archive folder and no observation valid after the reference time', () => {
  assert.equal(airnowUrl(null), 'https://files.airnowtech.org/airnow/today/reportingarea.dat');
  assert.equal(airnowUrl('2026/20260704'), 'https://files.airnowtech.org/airnow/2026/20260704/reportingarea.dat');
  const line = (time) => `07/04/26|07/04/26|${time}|PDT|-7|O|Y|Wenatchee|WA|47.4233|-120.3103|PM2.5|13|Good|No||Washington Dept. of Ecology`;
  assert.equal(parseReportingArea(line('21:00'), AS_OF, { asOf: AS_OF }).length, 1);
  assert.equal(parseReportingArea(line('22:00'), AS_OF, { asOf: AS_OF }).length, 0, '22:00 PDT is 05:00Z, after as_of');
});

test('events: bundle marks unrecorded sources skipped/not_in_recording and carries the event', async () => {
  const fetcher = { mode: 'fixture', async text() { return ''; }, async json() { return { features: [] }; }, async buffer() { return new ArrayBuffer(0); } };
  const { tiles } = parseTileList('-120_47');
  const e = EVENTS[ID];
  const b = await buildBundle({ env: {}, tiles, mode: 'fixture', now: AS_OF, fetcher, store: memoryStore(), event: e });
  assert.equal(b.generated, AS_OF.toISOString());
  assert.equal(b.event.id, ID); assert.equal(b.event.as_of, AS_OF.toISOString()); assert.equal(b.event.tz, 'America/Los_Angeles');
  assert.ok(b.event.label);
  assert.equal(b.sources.nws.status, 'skipped'); assert.equal(b.sources.nws.note, 'not_in_recording'); assert.ok(b.sources.nws.reason);
  assert.equal(b.sources.nws.errors, undefined);
  for (const s of ['eccc', 'cwfis', 'aqhi', 'bcws']) {   // Canadian-only sources for a US-only tile (release review W2)
    assert.equal(b.sources[s].status, 'skipped', s);
    assert.equal(b.sources[s].note, 'not_in_country', s);
    assert.equal(b.sources[s].errors, undefined, s);
  }
  for (const s of e.sources) assert.notEqual(b.sources[s].note, 'not_in_recording', s);
});

test('events: HTTP: event only with mode=fixture, unknown id rejected', async () => {
  const env = { DEFAULT_MODE: 'live', FIXTURES: { fetch: async () => new Response('', { status: 404 }) } };
  const get = (q) => worker.fetch(new Request(`https://w.invalid/v1/hazards?tile=-120_47${q}`), env);
  assert.equal((await get(`&mode=live&event=${ID}`)).status, 400);
  assert.equal((await get('&mode=fixture&event=nope')).status, 400);
  assert.equal((await get('&mode=fixture&event=../x')).status, 400);
  assert.equal((await get(`&mode=fixture&event=${ID}`)).status, 404, 'recording not bundled -> 404, not live data');
});

// Demo story A (2026-12-04): the simulated drive starts on US-2 near Skykomish (no threat) and needs the three tiles west
// of the first recording. Expected: the event lists 15 tiles (the 12 of the first recording + -123_46..48); the recording
// holds both FIRMS standard products for every tile; extending a recording keeps every earlier archive response
// byte-identical (recordedFirstFetcher serves the recorded file and fetches only what is missing); the replay of all 15
// tiles from the files has no source error.
import { readFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { recordedFirstFetcher, sanitizeUrl } from '../src/fetcher.js';
const EV_DIR = new URL(`../fixtures/events/${ID}/`, import.meta.url);

test('events: tiles cover the extended drive (US-2 from Skykomish), 15 tiles', () => {
  const t = EVENTS[ID].tiles.split(',');
  assert.equal(t.length, 15);
  for (const x of ['-123_46', '-123_47', '-123_48', '-122_46', '-119_48']) assert.ok(t.includes(x), x);
});

test('events: recordedFirstFetcher serves recorded responses and fetches only missing ones', async () => {
  const have = new Map([['https://a.invalid/x', 'old']]);
  const live = []; const rec = [];
  const recorded = { async text(u) { if (have.has(u)) return have.get(u); const e = new Error('no fixture'); e.status = 404; throw e; } };
  const recording = { async text(u) { live.push(u); rec.push(u); return 'new'; } };
  const f = recordedFirstFetcher(recorded, recording);
  assert.equal(await f.text('https://a.invalid/x'), 'old');
  assert.equal(await f.text('https://a.invalid/y'), 'new');
  assert.deepEqual(live, ['https://a.invalid/y']);
  const broken = { async text() { const e = new Error('boom'); e.status = 500; throw e; } };
  await assert.rejects(recordedFirstFetcher(broken, recording).text('https://a.invalid/z'), /boom/, 'only a missing file falls through');
});

test('events: the recording has both FIRMS products for every tile; earlier files unchanged; replay has no errors', async () => {
  const m = JSON.parse(readFileSync(new URL('manifest.json', EV_DIR), 'utf8'));
  assert.equal(m.tiles, EVENTS[ID].tiles);
  const urls = new Set(m.files.map((f) => f.url));
  for (const t of EVENTS[ID].tiles.split(',')) {
    const [x, y] = t.split('_').map(Number);
    for (const p of ['VIIRS_NOAA20_SP', 'VIIRS_NOAA21_SP'])
      assert.ok(urls.has(`https://firms.modaps.eosdis.nasa.gov/api/area/csv/KEY/${p}/${x},${y},${x + 1},${y + 1}/2/2026-07-04`), `${p} ${t}`);
  }
  for (const f of m.files) {
    const buf = readFileSync(new URL(f.file, EV_DIR));
    assert.equal(buf.byteLength, f.bytes, f.url);
    if (f.sha256) assert.equal(createHash('sha256').update(buf).digest('hex'), f.sha256, `${f.url} changed`);
  }
  assert.ok(m.files.filter((f) => f.sha256).length >= 28, 'earlier files carry their hash');
  const { fixtureFetcher } = await import('../src/fetcher.js');
  const assets = { fetch: async (u) => { const p = new URL(new URL(u).pathname.split('/').slice(-2).join('/'), EV_DIR); return existsSync(p) ? new Response(readFileSync(p)) : new Response('', { status: 404 }); } };
  const { tiles } = parseTileList(EVENTS[ID].tiles);
  const b = await buildBundle({ env: {}, tiles, mode: 'fixture', now: AS_OF, fetcher: fixtureFetcher({ assets, dir: 'data' }), store: memoryStore(), event: EVENTS[ID] });
  for (const s of EVENTS[ID].sources) { assert.equal(b.sources[s].status, 'ok', s); assert.equal(b.sources[s].errors, undefined, s); }
  assert.equal(b.features.length, m.features);
  assert.ok(sanitizeUrl);
});
