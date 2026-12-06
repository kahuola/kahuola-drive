// Canada AQHI observations — MSC GeoMet OGC API, collection "aqhi-observations-realtime" (latest only). No key.
import { feature, T, aqhiSeverity } from '../feature.js';

export function normaliseAqhi(fc, now) {
  const out = [];
  for (const f of fc.features || []) {
    const p = f.properties || {};
    if (!f.geometry || p.aqhi == null) continue;
    const obs = new Date(p.observation_datetime);
    const v = Math.round(Number(p.aqhi) * 10) / 10;
    out.push(feature({
      id: `aqhi:${p.location_id}`, kind: 'aqi', severity: aqhiSeverity(v), source: 'aqhi', country: 'CA',
      issued: obs, expires: new Date(obs.getTime() + 3 * 3600e3), geometry: f.geometry,
      text: T.aqi(v, p.location_name_en, 'AQHI'),
      extra: { scale: 'AQHI', value: v, area: p.location_name_en, area_fr: p.location_name_fr },
    }));
  }
  return out.filter((f) => new Date(f.properties.expires) >= now);
}

export const aqhi = {
  name: 'aqhi', label: 'Canada AQHI (GeoMet)', countries: ['CA'], scope: 'tile',
  ttl: 1800, maxStale: 6 * 3600,
  async load(ctx, tile) {
    if (tile.bbox[1] < 41 || tile.bbox[0] > -52 || tile.bbox[2] < -141) return [];
    const fc = await ctx.fetcher.json(`https://api.weather.gc.ca/collections/aqhi-observations-realtime/items?f=json&latest=true&limit=500&bbox=${tile.bbox.join(',')}`);
    return normaliseAqhi(fc, ctx.now);
  },
};
