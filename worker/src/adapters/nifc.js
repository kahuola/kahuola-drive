// NIFC WFIGS Current Incident Locations (US): fires REPORTED by fire agencies through IRWIN (D2, 2026-12-04). No key.
// Item: https://www.arcgis.com/home/item.html?id=4181a117dc9e43db8598533e29972015 — "Data are refreshed from IRWIN every
// 5 minutes"; incidents categorised Wildfire (WF), Prescribed Fire (RX) or Incident Complex (CX), not declared contained,
// controlled or out; NIFC's fall-off rules remove stale records. Public US government data, no warranty.
// A report is a point at the fire's ORIGIN, not its edge: riskd (kahuola-rules/4) never gives EVACUATE from it.
import { feature } from '../feature.js';

const SERVICE = 'https://services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query';
const FIELDS = ['IncidentName', 'IncidentTypeCategory', 'UniqueFireIdentifier', 'IrwinID', 'FireDiscoveryDateTime', 'CreatedOnDateTime_dt',
  'ModifiedOnDateTime_dt', 'IncidentSize', 'DiscoveryAcres', 'PercentContained', 'POOState', 'POOCounty'];
const PAGE = 2000, MAX_PAGES = 5;
const ACRE_HA = 0.40468564224;
const TYPES = { WF: 2, CX: 2, RX: 1 };

export const NIFC_URL = (offset) => `${SERVICE}?where=${encodeURIComponent("IncidentTypeCategory IN ('WF','CX','RX')")}` +
  `&outFields=${encodeURIComponent(FIELDS.join(','))}&outSR=4326&geometryPrecision=5&orderByFields=OBJECTID` +
  `&resultRecordCount=${PAGE}${offset ? `&resultOffset=${offset}` : ''}&f=geojson`;

const iso = (v) => (Number.isFinite(v) ? new Date(v).toISOString() : null);

export function normaliseNifc(fc, now) {
  const out = [];
  for (const f of fc.features || []) {
    const p = (f && f.properties) || {};
    const sev = TYPES[p.IncidentTypeCategory];
    if (sev == null || !f.geometry || f.geometry.type !== 'Point') continue;
    const reported = Number.isFinite(p.CreatedOnDateTime_dt) ? p.CreatedOnDateTime_dt : Number.isFinite(p.FireDiscoveryDateTime) ? p.FireDiscoveryDateTime : null;
    if (reported != null && reported > now.getTime()) continue;            // reported after the reference time (fixtures)
    const planned = p.IncidentTypeCategory === 'RX';
    const name = String(p.IncidentName || 'unnamed').trim().slice(0, 80);
    const acres = Number(p.IncidentSize ?? p.DiscoveryAcres);
    const ha = Number.isFinite(acres) && acres > 0 ? Math.round(acres * ACRE_HA * 10) / 10 : null;
    const size = ha == null ? '' : ha >= 1 ? ` ~${Math.round(ha).toLocaleString('en-US')} ha` : ' <1 ha';
    out.push(feature({
      id: `nifc:${p.UniqueFireIdentifier || p.IrwinID || name}`, kind: 'fire_report', severity: sev, source: 'nifc', country: 'US',
      issued: reported, expires: null, geometry: f.geometry,
      text: planned ? {
        en: `Planned burn (prescribed fire) "${name}"${size}, reported by fire agencies (NIFC/IRWIN)`,
        fr: `Brûlage dirigé (planifié) « ${name} »${size}, signalé par les services d'incendie (NIFC/IRWIN)`,
        es: `Quema prescrita (planificada) "${name}"${size}, informada por los servicios de incendios (NIFC/IRWIN)`,
      } : {
        en: `Wildfire "${name}"${size}, reported by fire agencies (NIFC/IRWIN)`,
        fr: `Feu de forêt « ${name} »${size}, signalé par les services d'incendie (NIFC/IRWIN)`,
        es: `Incendio forestal "${name}"${size}, informado por los servicios de incendios (NIFC/IRWIN)`,
      },
      extra: { incident_name: name, incident_type: p.IncidentTypeCategory, planned, time_basis: 'reported', discovered: iso(p.FireDiscoveryDateTime),
        area_ha: ha, percent_contained: Number.isFinite(p.PercentContained) ? p.PercentContained : null, state: p.POOState || null },
    }));
  }
  return out;
}

export const nifc = {
  name: 'nifc', label: 'NIFC incident reports (IRWIN)', countries: ['US'], scope: 'global',
  ttl: 300, maxStale: 6 * 3600,
  async load(ctx) {
    const features = [];
    for (let page = 0; page < MAX_PAGES; page++) {
      const fc = await ctx.fetcher.json(NIFC_URL(page * PAGE));
      features.push(...(fc.features || []));
      if (!fc.exceededTransferLimit) return normaliseNifc({ features }, ctx.now);
    }
    throw new Error(`NIFC incidents: more than ${MAX_PAGES * PAGE} records, list incomplete`);
  },
};
