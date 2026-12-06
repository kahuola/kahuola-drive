// GOES via NASA FIRMS (E, decided by the team 2026-12-04 under the team's principles "wildfire first"; for the team's review).
// Product GOES_NRT of the FIRMS area API (same key and per-tile cache as VIIRS; undocumented on the API page, documented
// in the FIRMS FAQ). Only the NOAA FDC rows (satellite G16 / G18 / G19) with the documented classes are kept:
//   "10 or 30: Good quality (highest confidence)", "11 or 31: Saturated fire pixel" (FIRMS FAQ, geostationary attributes).
// The KCL/IPMA FRP-PIXEL rows ("G18FRP", "G19FRP"; documented 0-1, received 51-100) and every other class are dropped.
// The algorithm is provisional and can give false alarms (FIRMS FAQ), so every detection is kind "fire" at the LOWEST
// fire severity (1): riskd's rules give at most WATCH (POSSIBLE_FIRE_NEAR, 10 km) and never block a route.
import { feature } from '../feature.js';
import { countryOf } from '../geo.js';

const URL_BASE = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv';
export const goesUrl = (key, bbox) => `${URL_BASE}/${key}/GOES_NRT/${bbox}/1`;
const NOAA_SATS = new Set(['G16', 'G18', 'G19']);
const CLASSES = new Set([10, 11, 30, 31]);
const NAME = { G16: 'GOES-16', G18: 'GOES-18', G19: 'GOES-19' };

export function parseGoesCsv(csv, now) {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = lines[0].split(',');
  if (!head.includes('latitude') || !head.includes('satellite') || !head.includes('confidence')) throw new Error(`unexpected FIRMS GOES response: ${lines[0].slice(0, 60)}`);
  const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const out = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const sat = String(c[ix.satellite] || '').trim(), cls = Number(c[ix.confidence]);
    if (!NOAA_SATS.has(sat) || !CLASSES.has(cls)) continue;
    const lat = Number(c[ix.latitude]), lon = Number(c[ix.longitude]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const date = c[ix.acq_date], time = String(c[ix.acq_time] || '0').trim().padStart(4, '0');
    const acq = new Date(`${date}T${time.slice(0, 2)}:${time.slice(2)}:00Z`);
    if (Number.isNaN(acq.getTime())) continue;
    const expires = new Date(acq.getTime() + 24 * 3600e3);
    if (expires < now || acq > now) continue;
    const name = NAME[sat];
    out.push(feature({
      id: `goes:${sat}:${date}:${time}:${lat.toFixed(4)}:${lon.toFixed(4)}`,
      kind: 'fire', severity: 1, source: 'goes', country: countryOf(lon, lat), issued: acq, expires,
      geometry: { type: 'Point', coordinates: [lon, lat] },
      text: {
        en: `Possible fire from a geostationary satellite (${name}), provisional and unconfirmed`,
        fr: `Feu possible vu par un satellite géostationnaire (${name}), provisoire et non confirmé`,
        es: `Posible incendio visto por un satélite geoestacionario (${name}), provisional y sin confirmar`,
      },
      extra: { sensor: name, platform: 'geostationary', provisional: true, goes_class: cls, frp_mw: Number(c[ix.frp]) || null },
    }));
  }
  return out;
}

export const goes = {
  name: 'goes', label: 'GOES via NASA FIRMS (provisional)', countries: ['US', 'CA'], scope: 'tile',
  ttl: 300, maxStale: 6 * 3600,
  recorded: false,   // added 2026-12-04, after the Dec 2 fixtures and the Chelan recording: "not in this recording" there
  notRecordedReason: 'GOES (provisional) was added after this recording was made',
  async load(ctx, tile) {
    if (!ctx.env.FIRMS_MAP_KEY) throw new Error('FIRMS_MAP_KEY not configured');
    return parseGoesCsv(await ctx.fetcher.text(goesUrl(ctx.env.FIRMS_MAP_KEY, tile.bbox.join(',')), 'text/csv'), ctx.now);
  },
};

// A GOES detection within 2 km and 30 min of a VIIRS detection is the same fire seen coarser: not added again.
export function dropGoesNearViirs(features) {
  const viirs = features.filter((f) => f.properties.source === 'firms' && f.geometry.type === 'Point');
  if (!viirs.length) return features;
  const near = (g) => viirs.some((v) => {
    const [x1, y1] = g.geometry.coordinates, [x2, y2] = v.geometry.coordinates;
    const km = Math.hypot((y1 - y2) * 111.2, (x1 - x2) * 111.2 * Math.cos((y1 * Math.PI) / 180));
    return km <= 2 && Math.abs(new Date(g.properties.issued) - new Date(v.properties.issued)) <= 30 * 60e3;
  });
  return features.filter((f) => f.properties.source !== 'goes' || !near(f));
}
