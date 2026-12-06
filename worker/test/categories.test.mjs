// Hazard categories (docs/HAZARD_COVERAGE.md §2). Expected mapping written before the implementation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { categorise, CATEGORIES } from '../src/categories.js';
import { normaliseEccc } from '../src/adapters/eccc.js';
import { normaliseNwsAlert } from '../src/adapters/nws.js';

// Every NWS event type listed by api.weather.gov/alerts/types (2026-12-02), grouped by expected category.
const NWS_EXPECTED = {
  wildfire: ['Red Flag Warning', 'Fire Weather Watch', 'Fire Warning', 'Extreme Fire Danger'],
  smoke: ['Dense Smoke Advisory'],
  air_quality: ['Air Quality Alert', 'Air Stagnation Advisory'],
  flood: ['Flood Advisory', 'Flood Statement', 'Flood Warning', 'Flood Watch', 'Coastal Flood Advisory', 'Coastal Flood Statement',
    'Coastal Flood Warning', 'Coastal Flood Watch', 'Lakeshore Flood Advisory', 'Lakeshore Flood Statement', 'Lakeshore Flood Warning',
    'Lakeshore Flood Watch', 'Hydrologic Outlook', 'Storm Surge Warning', 'Storm Surge Watch'],
  flash_flood: ['Flash Flood Statement', 'Flash Flood Warning', 'Flash Flood Watch'],
  tornado: ['Tornado Warning', 'Tornado Watch'],
  tropical: ['Hurricane Warning', 'Hurricane Watch', 'Tropical Storm Warning', 'Tropical Storm Watch', 'Tropical Cyclone Local Statement',
    'Typhoon Warning', 'Typhoon Watch'],
  winter: ['Blizzard Warning', 'Winter Storm Warning', 'Winter Storm Watch', 'Winter Weather Advisory', 'Ice Storm Warning',
    'Lake Effect Snow Warning', 'Snow Squall Warning', 'Cold Weather Advisory', 'Extreme Cold Warning', 'Extreme Cold Watch',
    'Freeze Warning', 'Freeze Watch', 'Frost Advisory'],
  wind: ['High Wind Warning', 'High Wind Watch', 'Wind Advisory', 'Lake Wind Advisory', 'Extreme Wind Warning'],
  heat: ['Extreme Heat Warning', 'Extreme Heat Watch', 'Heat Advisory'],
  thunderstorm: ['Severe Thunderstorm Warning', 'Severe Thunderstorm Watch'],
  visibility: ['Dense Fog Advisory', 'Freezing Fog Advisory', 'Dust Advisory', 'Dust Storm Warning', 'Blowing Dust Advisory', 'Blowing Dust Warning'],
  tsunami: ['Tsunami Advisory', 'Tsunami Warning', 'Tsunami Watch'],
  earthquake: ['Earthquake Warning'],
  volcano: ['Volcano Warning', 'Ashfall Advisory', 'Ashfall Warning'],
  landslide: ['Avalanche Advisory', 'Avalanche Warning', 'Avalanche Watch'],
  evacuation: ['Evacuation Immediate'],
  shelter: ['Shelter In Place Warning'],
  civil: ['Civil Danger Warning', 'Civil Emergency Message', 'Local Area Emergency'],
  hazmat: ['Hazardous Materials Warning', 'Nuclear Power Plant Warning', 'Radiological Hazard Warning'],
  marine: ['Beach Hazards Statement', 'Brisk Wind Advisory', 'Freezing Spray Advisory', 'Gale Warning', 'Gale Watch', 'Hazardous Seas Warning',
    'Hazardous Seas Watch', 'Heavy Freezing Spray Warning', 'Heavy Freezing Spray Watch', 'High Surf Advisory', 'High Surf Warning',
    'Hurricane Force Wind Warning', 'Hurricane Force Wind Watch', 'Low Water Advisory', 'Marine Weather Statement', 'Rip Current Statement',
    'Small Craft Advisory', 'Special Marine Warning', 'Storm Warning', 'Storm Watch'],
  info: ['911 Telephone Outage', 'Administrative Message', 'Blue Alert', 'Child Abduction Emergency', 'Law Enforcement Warning', 'Test'],
  other: ['Hazardous Weather Outlook', 'Severe Weather Statement', 'Short Term Forecast', 'Special Weather Statement'],
};

// ECCC alert names (alert_name_en, as issued: lower case), current public alert types.
const ECCC_EXPECTED = {
  flood: ['rainfall warning', 'storm surge warning'],
  winter: ['snowfall warning', 'winter storm warning', 'blizzard warning', 'freezing rain warning', 'extreme cold warning', 'flash freeze warning',
    'frost advisory', 'snow squall warning', 'arctic outflow warning', 'freezing drizzle advisory'],
  wind: ['wind warning'],
  visibility: ['fog advisory', 'blowing snow advisory', 'dust storm warning'],
  tornado: ['tornado warning', 'tornado watch'],
  thunderstorm: ['severe thunderstorm warning', 'severe thunderstorm watch'],
  heat: ['heat warning'],
  tropical: ['hurricane warning', 'tropical storm warning', 'hurricane watch'],
  air_quality: ['air quality warning', 'special air quality statement'],
  other: ['special weather statement', 'weather advisory'],
};

test('categories: the documented set, unknown -> other', () => {
  assert.deepEqual(CATEGORIES, ['wildfire', 'smoke', 'air_quality', 'flood', 'flash_flood', 'tornado', 'tropical', 'winter', 'wind', 'heat',
    'thunderstorm', 'visibility', 'tsunami', 'earthquake', 'volcano', 'landslide', 'evacuation', 'shelter', 'civil', 'hazmat', 'marine', 'info', 'other']);
  assert.equal(categorise('weather_alert', 'Unlisted Event Statement'), 'other');
  assert.equal(categorise('weather_alert', ''), 'other');
  assert.equal(categorise('weather_alert', null), 'other');
});

test('categories: every NWS event type has the expected category (111 types, none missing)', () => {
  const listed = JSON.parse(readFileSync(new URL('./data/nws_event_types.json', import.meta.url), 'utf8')).eventTypes;
  const expected = Object.entries(NWS_EXPECTED).flatMap(([c, evs]) => evs.map((e) => [e, c]));
  assert.deepEqual(new Set(expected.map(([e]) => e)), new Set(listed), 'expectation table covers exactly the NWS list');
  for (const [e, c] of expected) assert.equal(categorise('weather_alert', e), c, e);
});

test('categories: ECCC alert names', () => {
  for (const [c, evs] of Object.entries(ECCC_EXPECTED)) for (const e of evs) assert.equal(categorise('weather_alert', e), c, e);
});

test('categories: non-alert kinds', () => {
  assert.equal(categorise('fire'), 'wildfire'); assert.equal(categorise('fire_perimeter'), 'wildfire');
  assert.equal(categorise('smoke'), 'smoke'); assert.equal(categorise('aqi'), 'air_quality');
});

test('adapters: category added; official event name and severity unaltered', () => {
  const fc = { features: [{ id: 'x1', geometry: { type: 'Polygon', coordinates: [[[-120, 50], [-119, 50], [-119, 51], [-120, 50]]] },
    properties: { alert_name_en: 'tornado warning', alert_name_fr: 'avertissement de tornade', alert_type: 'warning', risk_colour_en: 'red',
      feature_name_en: 'Kamloops', feature_name_fr: 'Kamloops', publication_datetime: '2026-12-02T10:00:00Z', expiration_datetime: '2099-01-01T00:00:00Z' } }] };
  const [f] = normaliseEccc(fc, [-121, 49, -118, 52], new Date('2026-12-02T12:00:00Z'));
  assert.equal(f.properties.hazard_category, 'tornado'); assert.equal(f.properties.event, 'tornado warning'); assert.equal(f.properties.event_fr, 'avertissement de tornade');
  assert.equal(f.properties.severity, 4);
  const a = normaliseNwsAlert({ id: 'u', properties: { id: 'u', event: 'Evacuation Immediate', severity: 'Extreme', affectedZones: [] } });
  assert.equal(a.event, 'Evacuation Immediate');
});

test('AirNow keeps its own "category" (AQI band); ours is hazard_category (regression: the first version overwrote it)', async () => {
  const { parseReportingArea } = await import('../src/adapters/airnow.js');
  const fs = parseReportingArea('12/01/26|12/01/26|4:00|CST|0|O|N|Aberdeen|SD|45.4680|-98.4940|OZONE|61|Moderate|No||x', new Date('2026-12-01T11:00:00Z'));
  assert.equal(fs[0].properties.category, 'Moderate');
  assert.equal(fs[0].properties.hazard_category, 'air_quality');
});

test('issuer: NWS office name as given (senderName, not the e-mail); ECCC as the issuing department', () => {
  const a = normaliseNwsAlert({ id: 'u', properties: { id: 'u', event: 'Flood Warning', severity: 'Severe', senderName: 'NWS Seattle WA', sender: 'w-nws.webmaster@noaa.gov', affectedZones: [] } });
  assert.equal(a.issuer, 'NWS Seattle WA');
  assert.ok(!JSON.stringify(a).includes('webmaster'));
  const fc = { features: [{ id: 'x2', geometry: { type: 'Polygon', coordinates: [[[-120, 50], [-119, 50], [-119, 51], [-120, 50]]] },
    properties: { alert_name_en: 'rainfall warning', alert_name_fr: 'avertissement de pluie', alert_type: 'warning', publication_datetime: '2026-12-02T10:00:00Z', expiration_datetime: '2099-01-01T00:00:00Z' } }] };
  const [f] = normaliseEccc(fc, [-121, 49, -118, 52], new Date('2026-12-02T12:00:00Z'));
  assert.equal(f.properties.issuer, 'Environment and Climate Change Canada');
  assert.equal(f.properties.issuer_fr, 'Environnement et Changement climatique Canada');
});

test('R5 (approved 2026-12-02 by the team): Unknown severity = moderate (2) for every category; known severities unchanged', async () => {
  const { nws } = await import('../src/adapters/nws.js');
  const { NWS_SEVERITY, nwsSeverity } = await import('../src/adapters/nws.js');
  assert.deepEqual(NWS_SEVERITY, { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1, Unknown: 2 });
  for (const s of ['Unknown', undefined, null, '', 'unexpected']) assert.equal(nwsSeverity(s), 2, String(s));
  assert.equal(nwsSeverity('Minor'), 1); assert.equal(nwsSeverity('Extreme'), 4);
  const fc = (type) => ({ features: [{ id: 'x', geometry: { type: 'Polygon', coordinates: [[[-120, 50], [-119, 50], [-119, 51], [-120, 50]]] },
    properties: { alert_name_en: 'weather advisory', alert_type: type, publication_datetime: '2026-12-02T10:00:00Z', expiration_datetime: '2099-01-01T00:00:00Z' } }] });
  const sev = (type) => normaliseEccc(fc(type), [-121, 49, -118, 52], new Date('2026-12-02T12:00:00Z'))[0].properties.severity;
  assert.equal(sev(undefined), 2); assert.equal(sev('something new'), 2);
  assert.equal(sev('statement'), 1); assert.equal(sev('warning'), 3);
  assert.ok(nws);
});

/* R4 (decided by the team 2026-12-02 under the team's approved principles): lower the NWS severity one step when urgency is Future
   or certainty is Possible or Unlikely. Never to 0, never below the R5 floor for Unknown severity, never for the R3 events
   (Evacuation Immediate, Tsunami Warning). ECCC unchanged. Expectations written first. */
test('R4: urgency Future / certainty Possible or Unlikely lower severity one step (floor 1; Unknown stays 2; R3 events exempt)', async () => {
  const { nwsAlertSeverity } = await import('../src/adapters/nws.js');
  const S = (severity, urgency, certainty, event = 'Flood Watch') => nwsAlertSeverity({ severity, urgency, certainty, event });
  assert.equal(S('Severe', 'Expected', 'Likely'), 3, 'Flood Warning-like: unchanged');
  assert.equal(S('Severe', 'Future', 'Possible'), 2, 'Flood Watch: one step, not two');
  assert.equal(S('Extreme', 'Immediate', 'Observed'), 4);
  assert.equal(S('Extreme', 'Future', 'Likely'), 3, 'Future');
  assert.equal(S('Extreme', 'Immediate', 'Possible'), 3, 'Possible');
  assert.equal(S('Extreme', 'Immediate', 'Unlikely'), 3, 'Unlikely: one step, never to 0');
  assert.equal(S('Moderate', 'Future', 'Possible'), 1);
  assert.equal(S('Minor', 'Future', 'Unlikely'), 1, 'never to 0');
  for (const unk of ['Unknown', undefined, 'unexpected']) assert.equal(S(unk, 'Future', 'Possible'), 2, `R5 floor (${unk})`);
  assert.equal(S('Extreme', 'Future', 'Possible', 'Evacuation Immediate'), 4, 'R3 event exempt');
  assert.equal(S('Severe', 'Immediate', 'Possible', 'Tsunami Warning'), 3, 'R3 event exempt');
  assert.equal(S('Severe', 'Unknown', 'Unknown'), 3, 'Unknown urgency/certainty: unchanged');
  assert.equal(S('Severe', undefined, undefined), 3);
});

test('R4: the NWS adapter applies it (feature severity) and keeps urgency/certainty in the feature', async () => {
  const { nws } = await import('../src/adapters/nws.js');
  const store = new Map();
  const poly = { type: 'Polygon', coordinates: [[[-114.5, 48.0], [-114.0, 48.0], [-114.0, 48.4], [-114.5, 48.4], [-114.5, 48.0]]] };
  const alert = (id, event, severity, urgency, certainty) => ({ id, geometry: poly, properties: { id, event, severity, urgency, certainty, sent: '2026-12-02T10:00:00Z', expires: '2099-01-01T00:00:00Z', senderName: 'MOCK' } });
  const feed = { features: [alert('a', 'Flood Watch', 'Severe', 'Future', 'Possible'), alert('b', 'Flood Warning', 'Severe', 'Expected', 'Likely'), alert('c', 'Evacuation Immediate', 'Extreme', 'Future', 'Possible')] };
  const ctx = { now: new Date('2026-12-02T12:00:00Z'), store: { get: async (k) => { const v = store.get(k); return v ?? null; }, put: async (k, v) => store.set(k, v) },
    fetcher: { json: async () => feed }, note: () => {} };
  const out = await nws.load(ctx, { bbox: [-115, 48, -114, 49] });
  const by = Object.fromEntries(out.map((f) => [f.properties.event, f.properties]));
  assert.equal(by['Flood Watch'].severity, 2); assert.equal(by['Flood Warning'].severity, 3); assert.equal(by['Evacuation Immediate'].severity, 4);
  assert.equal(by['Flood Watch'].urgency, 'Future'); assert.equal(by['Flood Watch'].certainty, 'Possible');
});
