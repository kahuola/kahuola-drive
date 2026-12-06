// US National Weather Service active alerts (api.weather.gov). No key; a User-Agent is required.
// Most alerts carry no polygon, only forecast/county zones -> zone geometries are fetched once and cached 30 days.
// Per tile: states overlapping the tile -> /alerts/active?area=ST (cached 2 min) -> resolve geometry -> filter.
import { feature } from '../feature.js';
import { bboxIntersects, dropTinyParts, mergePolygons, roundGeometry, simplifyGeometry } from '../geo.js';
import { cached } from '../cache.js';

// Approximate state bounding boxes [w,s,e,n]; matched with a 0.5° margin. Over-inclusion only costs one cached fetch.
export const STATE_BBOX = {
  AL: [-88.5, 30.1, -84.9, 35.0], AK: [-180, 51.2, -129.9, 71.5], AZ: [-114.9, 31.3, -109.0, 37.0], AR: [-94.7, 33.0, -89.6, 36.5],
  CA: [-124.5, 32.5, -114.1, 42.0], CO: [-109.1, 37.0, -102.0, 41.0], CT: [-73.8, 40.9, -71.8, 42.1], DE: [-75.8, 38.4, -75.0, 39.9],
  DC: [-77.2, 38.8, -76.9, 39.0], FL: [-87.7, 24.4, -80.0, 31.0], GA: [-85.7, 30.3, -80.8, 35.0], HI: [-160.3, 18.9, -154.8, 22.3],
  ID: [-117.3, 42.0, -111.0, 49.0], IL: [-91.6, 36.9, -87.0, 42.5], IN: [-88.1, 37.7, -84.8, 41.8], IA: [-96.7, 40.3, -90.1, 43.5],
  KS: [-102.1, 36.9, -94.6, 40.0], KY: [-89.6, 36.5, -81.9, 39.2], LA: [-94.1, 28.9, -88.8, 33.0], ME: [-71.1, 43.0, -66.9, 47.5],
  MD: [-79.5, 37.9, -75.0, 39.8], MA: [-73.5, 41.2, -69.9, 42.9], MI: [-90.4, 41.7, -82.1, 48.3], MN: [-97.3, 43.5, -89.5, 49.4],
  MS: [-91.7, 30.1, -88.1, 35.0], MO: [-95.8, 36.0, -89.1, 40.6], MT: [-116.1, 44.4, -104.0, 49.0], NE: [-104.1, 40.0, -95.3, 43.0],
  NV: [-120.0, 35.0, -114.0, 42.0], NH: [-72.6, 42.7, -70.6, 45.3], NJ: [-75.6, 38.9, -73.9, 41.4], NM: [-109.1, 31.3, -103.0, 37.0],
  NY: [-79.8, 40.5, -71.8, 45.0], NC: [-84.3, 33.8, -75.4, 36.6], ND: [-104.1, 45.9, -96.5, 49.0], OH: [-84.8, 38.4, -80.5, 42.0],
  OK: [-103.0, 33.6, -94.4, 37.0], OR: [-124.6, 41.9, -116.5, 46.3], PA: [-80.5, 39.7, -74.7, 42.3], RI: [-71.9, 41.1, -71.1, 42.0],
  SC: [-83.4, 32.0, -78.5, 35.2], SD: [-104.1, 42.5, -96.4, 45.9], TN: [-90.3, 35.0, -81.6, 36.7], TX: [-106.7, 25.8, -93.5, 36.5],
  UT: [-114.1, 37.0, -109.0, 42.0], VT: [-73.4, 42.7, -71.5, 45.0], VA: [-83.7, 36.5, -75.2, 39.5], WA: [-124.8, 45.5, -116.9, 49.0],
  WV: [-82.6, 37.2, -77.7, 40.6], WI: [-92.9, 42.5, -86.8, 47.1], WY: [-111.1, 41.0, -104.1, 45.0], PR: [-67.3, 17.9, -65.2, 18.5],
};
const pad = (b, m) => [b[0] - m, b[1] - m, b[2] + m, b[3] + m];
export const statesForBbox = (bbox) => Object.keys(STATE_BBOX).filter((s) => bboxIntersects(pad(STATE_BBOX[s], 0.5), bbox));

/* R5 (approved by the team 2026-12-02): "Unknown" severity is treated as moderate (fail-safe) and never lowered below that;
   a missing or unrecognised severity counts as Unknown. */
export const NWS_SEVERITY = { Extreme: 4, Severe: 3, Moderate: 2, Minor: 1, Unknown: 2 };
export const nwsSeverity = (s) => (Object.prototype.hasOwnProperty.call(NWS_SEVERITY, s) ? NWS_SEVERITY[s] : NWS_SEVERITY.Unknown);
/* R4 (decided by the team 2026-12-02 under the team's approved principles, for the team's review): urgency Future or certainty Possible /
   Unlikely lower the severity one step. Never to 0, never below the R5 floor for Unknown severity (so an Unknown severity
   stays 2), never for the R3 events (official orders are authoritative by themselves; riskd decides them by event name). */
export const R3_EVENTS = ['Evacuation Immediate', 'Tsunami Warning'];
export function nwsAlertSeverity(a) {
  const base = nwsSeverity(a.severity);
  const known = Object.prototype.hasOwnProperty.call(NWS_SEVERITY, a.severity) && a.severity !== 'Unknown';
  if (!known || R3_EVENTS.includes(a.event)) return base;
  const lower = a.urgency === 'Future' || a.certainty === 'Possible' || a.certainty === 'Unlikely';
  return lower ? Math.max(1, base - 1) : base;
}
const MAX_ZONE_FETCHES_PER_REQUEST = 80;
const ZONE_CONCURRENCY = 8;

function zoneUrlOk(u) { return /^https:\/\/api\.weather\.gov\/zones\/(forecast|county|fire|public)\/[A-Z]{2}[CZ]\d{3}$/.test(u); }

async function mapLimit(items, n, fn) {
  const out = new Array(items.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

export async function resolveAlertGeometries(ctx, alerts, budget) {
  const need = new Set();
  for (const a of alerts) if (!a.geometry) for (const z of a.zones) need.add(z);
  const zoneGeom = new Map();
  let fetched = 0, unresolvedZones = 0;
  await mapLimit([...need], ZONE_CONCURRENCY, async (url) => {
    const key = `v3:nws:zone:${url.split('/zones/')[1]}`;
    const hit = await ctx.store.get(key);
    if (hit) { zoneGeom.set(url, hit.data); return; }
    if (fetched >= budget.left) { unresolvedZones++; return; }
    fetched++; budget.left--;
    try {
      const r = await cached(ctx.store, key, { ttl: 30 * 86400, maxStale: 30 * 86400, now: ctx.now },
        async () => { const g = (await ctx.fetcher.json(url)).geometry; return g ? roundGeometry(dropTinyParts(simplifyGeometry(g, 0.001)), 4) : null; });
      zoneGeom.set(url, r.data);
    } catch { unresolvedZones++; }
  });
  return { zoneGeom, unresolvedZones };
}

export function normaliseNwsAlert(f) {
  const p = f.properties || {};
  return {
    id: p.id || f.id, event: p.event, severity: p.severity, urgency: p.urgency, certainty: p.certainty,
    headline: p.headline || null, area: (p.areaDesc || '').slice(0, 300), sent: p.sent, effective: p.effective,
    expires: p.ends || p.expires, status: p.status, messageType: p.messageType,
    issuer: p.senderName || null,   // issuing office as given (e.g. "NWS Seattle WA"); the sender e-mail is not kept
    zones: (p.affectedZones || []).filter(zoneUrlOk), geometry: f.geometry || null, url: p['@id'] || null,
  };
}

export const nws = {
  name: 'nws', label: 'NWS active alerts', countries: ['US'], scope: 'tile',
  ttl: 120, maxStale: 6 * 3600,
  async load(ctx, tile) {
    const states = statesForBbox(tile.bbox);
    if (!states.length) return [];
    const perState = await Promise.all(states.map(async (st) => (await cached(ctx.store, `v2:nws:state:${st}`,
      { ttl: 120, maxStale: 6 * 3600, now: ctx.now },
      async () => ((await ctx.fetcher.json(`https://api.weather.gov/alerts/active?status=actual&area=${st}`)).features || [])
        .map(normaliseNwsAlert))).data));
    const alerts = [...new Map(perState.flat().map((a) => [a.id, a])).values()]
      .filter((a) => !a.expires || new Date(a.expires) >= ctx.now);
    ctx.nwsBudget ??= { left: MAX_ZONE_FETCHES_PER_REQUEST };
    const { zoneGeom, unresolvedZones } = await resolveAlertGeometries(ctx, alerts, ctx.nwsBudget);
    ctx.note('nws', { unresolvedZones });
    const out = [];
    for (const a of alerts) {
      const geometry = a.geometry || mergePolygons(a.zones.map((z) => zoneGeom.get(z)));
      if (!geometry) continue;
      const f = feature({
        id: `nws:${a.id}`, kind: 'weather_alert', severity: nwsAlertSeverity(a), source: 'nws', country: 'US',
        issued: a.sent || a.effective, expires: a.expires, geometry,
        text: { en: a.headline || a.event, fr: `Alerte NWS : ${a.event}`, es: `Alerta NWS: ${a.event}` },
        extra: { event: a.event, issuer: a.issuer ?? null, urgency: a.urgency, certainty: a.certainty, area: a.area, geometry_from: a.geometry ? 'alert' : 'zones', url: a.url },
      });
      if (f.bbox && bboxIntersects(f.bbox, tile.bbox)) out.push(f);
    }
    return out;
  },
};
