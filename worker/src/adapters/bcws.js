// BC Wildfire Service "Fire Locations - Current" (Canada, British Columbia only): fires REPORTED by BCWS (D2, 2026-12-04).
// No key; Open Government Licence – British Columbia. Item https://www.arcgis.com/home/item.html?id=397a1defe7f04c2b8ef6511f6c087dbf
// ("updated from the operational systems every two hours"; "may not reflect the most current fire situation").
// Only fires not "Out". BC gives the ignition (discovery) date, not a report time. Point at the origin: never EVACUATE.
import { feature } from '../feature.js';

const SERVICE = 'https://services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/BCWS_ActiveFires_PublicView/FeatureServer/0/query';
const FIELDS = ['FIRE_NUMBER', 'INCIDENT_NAME', 'FIRE_STATUS', 'FIRE_TYPE', 'IGNITION_DATE', 'CURRENT_SIZE', 'GEOGRAPHIC_DESCRIPTION', 'FIRE_URL', 'FIRE_OF_NOTE_IND'];
const PAGE = 1000, MAX_PAGES = 5;
const STATUS_FR = { 'Out of Control': 'hors de contrôle', 'Being Held': 'contenu', 'Under Control': 'maîtrisé' };
const STATUS_ES = { 'Out of Control': 'fuera de control', 'Being Held': 'contenido', 'Under Control': 'controlado' };

export const BCWS_URL = (offset) => `${SERVICE}?where=${encodeURIComponent("FIRE_STATUS <> 'Out'")}&outFields=${encodeURIComponent(FIELDS.join(','))}` +
  `&outSR=4326&geometryPrecision=5&orderByFields=OBJECTID&resultRecordCount=${PAGE}${offset ? `&resultOffset=${offset}` : ''}&f=geojson`;

export function normaliseBcws(fc, now) {
  const out = [];
  for (const f of fc.features || []) {
    const p = (f && f.properties) || {};
    if (!f.geometry || f.geometry.type !== 'Point' || !p.FIRE_NUMBER || String(p.FIRE_STATUS || '').toLowerCase() === 'out') continue;
    if (Number.isFinite(p.IGNITION_DATE) && p.IGNITION_DATE > now.getTime()) continue;   // after the reference time (fixtures)
    const planned = /prescrib/i.test(String(p.FIRE_TYPE || ''));
    const st = String(p.FIRE_STATUS || 'unknown status');
    const name = String(p.INCIDENT_NAME || p.FIRE_NUMBER).slice(0, 80);
    const ha = Number(p.CURRENT_SIZE);
    const size = Number.isFinite(ha) && ha > 0 ? (ha >= 1 ? ` ~${Math.round(ha).toLocaleString('en-US')} ha` : ' <1 ha') : '';
    const where = p.GEOGRAPHIC_DESCRIPTION ? `, ${String(p.GEOGRAPHIC_DESCRIPTION).slice(0, 80)}` : '';
    out.push(feature({
      id: `bcws:${p.FIRE_NUMBER}`, kind: 'fire_report', severity: planned ? 1 : 2, source: 'bcws', country: 'CA',
      issued: Number.isFinite(p.IGNITION_DATE) ? p.IGNITION_DATE : null, expires: null, geometry: f.geometry,
      text: planned ? {
        en: `Planned burn (prescribed fire) ${name}${size}${where}, reported by BC Wildfire Service`,
        fr: `Brûlage dirigé (planifié) ${name}${size}${where}, signalé par le BC Wildfire Service`,
        es: `Quema prescrita (planificada) ${name}${size}${where}, informada por el BC Wildfire Service`,
      } : {
        en: `Wildfire ${name} (${st.toLowerCase()})${size}${where}, reported by BC Wildfire Service`,
        fr: `Feu de forêt ${name} (${STATUS_FR[st] || st})${size}${where}, signalé par le BC Wildfire Service`,
        es: `Incendio forestal ${name} (${STATUS_ES[st] || st})${size}${where}, informado por el BC Wildfire Service`,
      },
      extra: { incident_name: name, fire_number: p.FIRE_NUMBER, status: st, planned, time_basis: 'discovered',
        area_ha: Number.isFinite(ha) ? ha : null, fire_of_note: p.FIRE_OF_NOTE_IND === 'Y', url: p.FIRE_URL || null },
    }));
  }
  return out;
}

export const bcws = {
  name: 'bcws', label: 'BC Wildfire Service fire reports', countries: ['CA'], scope: 'global',
  ttl: 900, maxStale: 12 * 3600,
  async load(ctx) {
    const features = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const fc = await ctx.fetcher.json(BCWS_URL(page * PAGE));
      features.push(...(fc.features || []));
      if (!fc.exceededTransferLimit && !(fc.properties && fc.properties.exceededTransferLimit)) return normaliseBcws({ features }, ctx.now);
    }
    throw new Error(`BCWS: more than ${MAX_PAGES * PAGE} records, list incomplete`);
  },
};
