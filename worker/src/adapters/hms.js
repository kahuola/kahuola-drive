// NOAA Hazard Mapping System smoke polygons (analyst-drawn, North America). No key. Daily KML, updated several times a day.
import { feature, T } from '../feature.js';
import { geometryCountry } from '../geo.js';

const BASE = 'https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML';
const DENSITY_SEV = { Light: 1, Medium: 2, Heavy: 3 };

export function hmsUrl(d) {
  const y = d.getUTCFullYear(), m = String(d.getUTCMonth() + 1).padStart(2, '0'), dd = String(d.getUTCDate()).padStart(2, '0');
  return `${BASE}/${y}/${m}/hms_smoke${y}${m}${dd}.kml`;
}

// "2026334 1300UTC" (year + day-of-year + HHMM)
function parseJulian(s) {
  const m = /(\d{4})(\d{3})\s+(\d{2})(\d{2})/.exec(s || '');
  if (!m) return null;
  return new Date(Date.UTC(+m[1], 0, +m[2], +m[3], +m[4]));
}
const coords = (s) => s.trim().split(/\s+/).map((t) => t.split(',').slice(0, 2).map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));

export function parseHmsKml(kml, fileDate, now, { asOf = null } = {}) {
  const out = [];
  const placemarks = kml.match(/<Placemark>[\s\S]*?<\/Placemark>/g) || [];
  let i = 0;
  for (const pm of placemarks) {
    i++;
    const desc = (/<description>([\s\S]*?)<\/description>/.exec(pm) || [])[1] || '';
    const density = (/Density:\s*(Light|Medium|Heavy)/i.exec(desc) || [])[1];
    if (!density) continue; // logo, legend, ...
    const polys = [];
    for (const pg of pm.match(/<Polygon>[\s\S]*?<\/Polygon>/g) || []) {
      const outer = /<outerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/.exec(pg);
      if (!outer) continue;
      const rings = [coords(outer[1])];
      for (const h of pg.matchAll(/<innerBoundaryIs>[\s\S]*?<coordinates>([\s\S]*?)<\/coordinates>/g)) rings.push(coords(h[1]));
      if (rings[0].length >= 4) polys.push(rings);
    }
    if (!polys.length) continue;
    const d = density[0].toUpperCase() + density.slice(1).toLowerCase();
    const start = parseJulian((/Start Time:\s*([^<]+)/.exec(desc) || [])[1]);
    const end = parseJulian((/End Time:\s*([^<]+)/.exec(desc) || [])[1]);
    const expires = new Date((end || fileDate).getTime() + 12 * 3600e3);
    if (expires < now || (asOf && start && start > asOf)) continue;   // ended; a past event: drawn for a time after it
    const geometry = polys.length === 1 ? { type: 'Polygon', coordinates: polys[0] } : { type: 'MultiPolygon', coordinates: polys };
    out.push(feature({
      id: `hms:${fileDate.toISOString().slice(0, 10)}:${i}`, kind: 'smoke', severity: DENSITY_SEV[d] ?? 1, source: 'hms',
      country: geometryCountry(geometry), issued: start || fileDate, expires, geometry,
      text: T.smoke(d), extra: { density: d, valid_from: start?.toISOString() ?? null, valid_to: end?.toISOString() ?? null },
    }));
  }
  return out;
}

export const hms = {
  name: 'hms', label: 'NOAA HMS smoke polygons', countries: ['US', 'CA'], scope: 'global',
  ttl: 1800, maxStale: 24 * 3600,
  async load(ctx) {
    if (ctx.asOf) {   // a past event: the daily files of asOf's UTC day and the day before (archived), nothing after asOf
      const out = [];
      for (const back of [1, 0]) {
        const d = new Date(Date.UTC(ctx.asOf.getUTCFullYear(), ctx.asOf.getUTCMonth(), ctx.asOf.getUTCDate() - back));
        try { out.push(...parseHmsKml(await ctx.fetcher.text(hmsUrl(d)), d, ctx.now, { asOf: ctx.asOf })); }
        catch (e) { if (e.status !== 404) throw e; }
      }
      return out;
    }
    // Today's file (UTC); early in the UTC day it may not exist yet -> fall back to yesterday.
    for (const back of [0, 1]) {
      const d = new Date(Date.UTC(ctx.now.getUTCFullYear(), ctx.now.getUTCMonth(), ctx.now.getUTCDate() - back));
      try { return parseHmsKml(await ctx.fetcher.text(hmsUrl(d)), d, ctx.now); }
      catch (e) { if (e.status !== 404 || back === 1) throw e; }
    }
    return [];
  },
};
