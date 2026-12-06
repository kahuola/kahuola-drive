// NASA FIRMS — VIIRS NOAA-20 and NOAA-21 NRT (SNPP intentionally excluded: discontinued Nov 1, 2026).
// Per-tile area query, days=1. Key required (secret FIRMS_MAP_KEY). Limit: 5000 transactions / 10 min per key
// -> cached per tile for 5 min (2026-12-04): each tile costs at most 8 transactions per 10 min no matter how many cars ask.
import { feature, T } from '../feature.js';
import { countryOf } from '../geo.js';

export const SENSORS = { VIIRS_NOAA20_NRT: 'NOAA-20', VIIRS_NOAA21_NRT: 'NOAA-21' };
const URL_BASE = 'https://firms.modaps.eosdis.nasa.gov/api/area/csv';
const DAY = 86400e3;

// Live: the last 24 h of the NRT product. A past event (asOf, src/events.js): the standard (science-quality) product,
// which FIRMS archives, for the 2 UTC days from the day before asOf; detections after asOf are dropped by the parser.
export function firmsUrl(key, product, bbox, asOf) {
  if (!asOf) return `${URL_BASE}/${key}/${product}/${bbox}/1`;
  const start = new Date(asOf.getTime() - DAY).toISOString().slice(0, 10);
  return `${URL_BASE}/${key}/${product.replace(/_NRT$/, '_SP')}/${bbox}/2/${start}`;
}

export function parseFirmsCsv(csv, sensorLabel, now) {
  const lines = csv.split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return [];
  const head = lines[0].split(',');
  if (!head.includes('latitude') || !head.includes('longitude')) throw new Error(`unexpected FIRMS response: ${lines[0].slice(0, 60)}`);
  const ix = Object.fromEntries(head.map((h, i) => [h.trim(), i]));
  const out = [], rows = [];
  for (const line of lines.slice(1)) {
    const c = line.split(',');
    const lat = Number(c[ix.latitude]), lon = Number(c[ix.longitude]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
    const date = c[ix.acq_date], time = String(c[ix.acq_time] || '0').padStart(4, '0');
    const acq = new Date(`${date}T${time.slice(0, 2)}:${time.slice(2)}:00Z`);
    const expires = new Date(acq.getTime() + 24 * 3600e3);
    if (expires < now || acq > now) continue;   // older than 24 h, or after the reference time (past events)
    const conf = String(c[ix.confidence] || 'n').trim().toLowerCase()[0];
    const sat = c[ix.satellite] || sensorLabel;
    const version = c[ix.version] != null ? String(c[ix.version]).trim() : null;
    rows.push({ sat, acq, lat, lon, nrt: /NRT$/i.test(version || ''), urt: /U?RT$/i.test(version || '') && !/NRT$/i.test(version || ''), f: feature({
      id: `firms:${sat}:${date}:${time}:${lat.toFixed(4)}:${lon.toFixed(4)}`,
      kind: 'fire', severity: conf === 'h' ? 3 : conf === 'l' ? 1 : 2, source: 'firms',
      country: countryOf(lon, lat), issued: acq, expires,
      geometry: { type: 'Point', coordinates: [lon, lat] },
      text: T.firms(sensorLabel, conf),
      extra: { sensor: sensorLabel, confidence: conf, frp_mw: Number(c[ix.frp]) || null, daynight: c[ix.daynight] || null, version },
    }) });
  }
  // URT/RT and NRT copies of the same detection count once (2026-12-04): same satellite, acquisition within 2 min,
  // positions within 100 m -> the NRT record is kept. Measured: NRT copies are ~1 min later and <= 2 m away;
  // neighbouring pixels are >= ~165 m apart and stay separate. Two fast-product pixels are never merged.
  const nrt = rows.filter((r) => r.nrt);
  const dup = (r) => r.urt && nrt.some((n) => n.sat === r.sat && Math.abs(n.acq - r.acq) <= 120e3 && kmApart(n, r) <= 0.1);
  for (const r of rows) if (!dup(r)) out.push(r.f);
  return out;
}
function kmApart(a, b) {
  const ky = 111.2, kx = 111.2 * Math.cos((a.lat * Math.PI) / 180);
  return Math.hypot((a.lat - b.lat) * ky, (a.lon - b.lon) * kx);
}

// Request budget (measured 2026-12-04 with FIRMS' key-status endpoint): one 1° tile request costs 2 transactions.
export const FIRMS_BUDGET = { transactionsPerTileRequest: 2, limitPer10min: 5000 };

export const firms = {
  name: 'firms', label: 'NASA FIRMS VIIRS NOAA-20/21', countries: ['US', 'CA'], scope: 'tile',
  ttl: 300, maxStale: 6 * 3600,   // 5 min (2026-12-04; was 15): FIRMS_BUDGET, test/firms.test.mjs
  async load(ctx, tile) {
    if (!ctx.env.FIRMS_MAP_KEY && ctx.fetcher.mode !== 'fixture') throw new Error('FIRMS_MAP_KEY not configured');
    const key = ctx.env.FIRMS_MAP_KEY || 'KEY';
    const bbox = tile.bbox.join(',');
    const parts = await Promise.all(Object.entries(SENSORS).map(async ([product, label]) =>
      parseFirmsCsv(await ctx.fetcher.text(firmsUrl(key, product, bbox, ctx.asOf), 'text/csv'), label, ctx.now)));
    return parts.flat();
  },
};
