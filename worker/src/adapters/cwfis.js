// Natural Resources Canada CWFIS fire perimeters (hotspot-derived), daily shapefile, EPSG:3978 (Canada Atlas Lambert).
// No key. GeoServer WFS was returning 502 during Phase 0, so the static daily download is used.
// Only perimeters with a detection in the last CWFIS_MAX_AGE_DAYS (default 7) are kept ("active").
import { feature, T } from '../feature.js';
import { lcc3978ToLonLat } from '../geo.js';
import { readDbf, readShpPolygons } from '../shapefile.js';

const BASE = 'https://cwfis.cfs.nrcan.gc.ca/downloads/hotspots/perimeters';

export function normaliseCwfis(shp, dbf, now, maxAgeDays = 7) {
  const { rows } = readDbf(dbf);
  const polys = readShpPolygons(shp, lcc3978ToLonLat);
  const out = [];
  for (const { recordIndex, geometry } of polys) {
    const r = rows[recordIndex];
    if (!r) continue;
    const last = new Date(String(r.LASTDATE).replace(' ', 'T') + 'Z');
    if (Number.isNaN(last.getTime())) continue;
    const ageDays = (now - last) / 86400e3;
    if (ageDays > maxAgeDays || ageDays < -1) continue;
    const ha = Number(r.AREA) || 0;
    out.push(feature({
      id: `cwfis:${r.UID}`, kind: 'fire_perimeter', severity: ageDays <= 1 ? 3 : ageDays <= 3 ? 2 : 1, source: 'cwfis', country: 'CA',
      issued: new Date(String(r.FIRSTDATE).replace(' ', 'T') + 'Z'), expires: new Date(last.getTime() + maxAgeDays * 86400e3), geometry,
      text: T.perimeter(ha, String(r.LASTDATE).slice(0, 10)),
      extra: { area_ha: ha, hotspots: r.HCOUNT, first_detected: r.FIRSTDATE, last_detected: r.LASTDATE },
    }));
  }
  return out;
}

export const cwfis = {
  name: 'cwfis', label: 'CWFIS fire perimeters (NRCan)', countries: ['CA'], scope: 'global',
  ttl: 3 * 3600, maxStale: 48 * 3600,
  async load(ctx) {
    const [shp, dbf] = await Promise.all([ctx.fetcher.buffer(`${BASE}.shp`), ctx.fetcher.buffer(`${BASE}.dbf`)]);
    return normaliseCwfis(shp, dbf, ctx.now, Number(ctx.env.CWFIS_MAX_AGE_DAYS) || 7);
  },
};
