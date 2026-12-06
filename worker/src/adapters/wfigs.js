// NIFC WFIGS current interagency fire perimeters (US), ArcGIS feature service, GeoJSON in WGS84. No key.
// Public US government data (Wildland Fire Interagency Geospatial Services, National Interagency Fire Center); NIFC gives no
// warranty (licence text on the ArcGIS item). The service only lists incidents that are not declared contained, controlled
// or out, and removes stale records itself ("fall-off" rules), so nothing is dropped here for age; old perimeters get a low
// severity instead. Same kind and severity scale as CWFIS: riskd needs no new kind or rule.
import { feature } from '../feature.js';

const SERVICE = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query';
const FIELDS = ['poly_IncidentName', 'poly_GISAcres', 'poly_DateCurrent', 'poly_PolygonDateTime', 'attr_IncidentTypeCategory',
  'attr_PercentContained', 'attr_FireDiscoveryDateTime', 'attr_UniqueFireIdentifier', 'attr_POOState', 'GlobalID'];
const PAGE = 2000, MAX_PAGES = 10;
const DAY = 86400e3;

// Deterministic URL per page (fixture keys stay stable). Server-side generalisation ~50 m, 4 decimals.
export const WFIGS_URL = (offset) => `${SERVICE}?where=1%3D1&outFields=${encodeURIComponent(FIELDS.join(','))}&outSR=4326&geometryPrecision=4` +
  `&maxAllowableOffset=0.0005&orderByFields=OBJECTID&resultRecordCount=${PAGE}${offset ? `&resultOffset=${offset}` : ''}&f=geojson`;

// A past event (asOf, src/events.js): the 2026 year-to-date service (all perimeters of the year, latest version of each)
// restricted to fires discovered and mapped by asOf and not yet declared contained, controlled or out at asOf, the same
// rule the current service applies today. The record is the latest perimeter of the fire: when it was updated after
// asOf, the text says so ("archive version <date>").
const YTD = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_YearToDate/FeatureServer/0/query';
export const WFIGS_ASOF_URL = (asOf, offset) => {
  const t = `TIMESTAMP '${asOf.toISOString().slice(0, 19).replace('T', ' ')}'`;
  const open = (f) => `(${f} IS NULL OR ${f} > ${t})`;
  const where = `attr_FireDiscoveryDateTime <= ${t} AND poly_PolygonDateTime <= ${t} AND ${open('attr_ContainmentDateTime')} AND ` +
    `${open('attr_ControlDateTime')} AND ${open('attr_FireOutDateTime')}`;
  return `${YTD}?where=${encodeURIComponent(where)}&outFields=${encodeURIComponent(FIELDS.join(','))}&outSR=4326&geometryPrecision=4` +
    `&maxAllowableOffset=0.0005&orderByFields=OBJECTID&resultRecordCount=${PAGE}${offset ? `&resultOffset=${offset}` : ''}&f=geojson`;
};

const ACRE_HA = 0.40468564224;
const day = (t) => new Date(t).toISOString().slice(0, 10);

export function normaliseWfigs(fc, now, { archive = false } = {}) {
  const out = [];
  for (const f of fc.features || []) {
    if (!f || !f.geometry) continue;
    const p = f.properties || {};
    const mapped = Number.isFinite(p.poly_PolygonDateTime) ? p.poly_PolygonDateTime : Number.isFinite(p.poly_DateCurrent) ? p.poly_DateCurrent : null;
    const ageDays = mapped == null ? Infinity : (now.getTime() - mapped) / DAY;
    const contained = !archive && Number(p.attr_PercentContained) >= 100, prescribed = p.attr_IncidentTypeCategory === 'RX';
    const severity = contained || prescribed ? 1 : ageDays <= 1 ? 3 : ageDays <= 3 ? 2 : 1;
    const ha = Math.round((Number(p.poly_GISAcres) || 0) * ACRE_HA * 10) / 10;
    const name = String(p.poly_IncidentName || 'unnamed').slice(0, 80);
    const a = ha >= 1 ? `${Math.round(ha).toLocaleString('en-US')} ha` : '<1 ha';
    const when = mapped == null ? null : day(mapped);
    // archive records hold the fire's final containment, not the value at asOf (contained-by-asOf fires are excluded by the query)
    const pc = !archive && Number.isFinite(p.attr_PercentContained) ? p.attr_PercentContained : null;
    const later = archive && Number.isFinite(p.poly_DateCurrent) && p.poly_DateCurrent > now.getTime() ? day(p.poly_DateCurrent) : null;
    const kindEn = prescribed ? 'Prescribed fire' : 'Fire', kindFr = prescribed ? 'Brûlage dirigé' : 'Feu', kindEs = prescribed ? 'Quema prescrita' : 'Incendio';
    out.push(feature({
      id: `wfigs:${p.attr_UniqueFireIdentifier || p.GlobalID || name}`, kind: 'fire_perimeter', severity, source: 'wfigs', country: 'US',
      issued: mapped, expires: null, geometry: f.geometry,
      text: {
        en: `${kindEn} perimeter "${name}" ~${a} (NIFC WFIGS)${when ? `, mapped ${when}` : ''}${pc != null ? `, ${pc}% contained` : ''}${later ? `, archive version ${later}` : ''}`,
        fr: `Périmètre ${kindFr === 'Feu' ? 'du feu' : 'du brûlage dirigé'} « ${name} » ~${a} (NIFC WFIGS)${when ? `, cartographié le ${when}` : ''}${pc != null ? `, maîtrisé à ${pc} %` : ''}${later ? `, version d'archive du ${later}` : ''}`,
        es: `Perímetro ${kindEs === 'Incendio' ? 'del incendio' : 'de la quema prescrita'} "${name}" ~${a} (NIFC WFIGS)${when ? `, cartografiado el ${when}` : ''}${pc != null ? `, ${pc}% contenido` : ''}${later ? `, versión de archivo del ${later}` : ''}`,
      },
      extra: { incident_name: name, area_ha: ha, percent_contained: pc, incident_type: p.attr_IncidentTypeCategory || null,
        discovered: Number.isFinite(p.attr_FireDiscoveryDateTime) ? new Date(p.attr_FireDiscoveryDateTime).toISOString() : null,
        state: p.attr_POOState || null, ...(later ? { archive_version: later } : {}) },
    }));
  }
  return out;
}

export const wfigs = {
  name: 'wfigs', label: 'NIFC WFIGS fire perimeters', countries: ['US'], scope: 'global',
  ttl: 15 * 60, maxStale: 24 * 3600,
  async load(ctx) {
    const features = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const fc = await ctx.fetcher.json(ctx.asOf ? WFIGS_ASOF_URL(ctx.asOf, page * PAGE) : WFIGS_URL(page * PAGE));
      features.push(...(fc.features || []));
      if (!fc.exceededTransferLimit) return normaliseWfigs({ features }, ctx.now, { archive: Boolean(ctx.asOf) });
    }
    throw new Error(`WFIGS: more than ${MAX_PAGES * PAGE} perimeters, list incomplete`);
  },
};
