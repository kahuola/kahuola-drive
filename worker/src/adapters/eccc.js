// Environment and Climate Change Canada weather alerts — MSC GeoMet OGC API, collection "weather-alerts".
// No key. Polygons + bilingual text. Queried per tile with bbox.
import { feature } from '../feature.js';
import { bboxIntersects } from '../geo.js';

const TYPE_SEVERITY = { warning: 3, watch: 2, advisory: 2, statement: 1 };
const cap = (s) => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

export function normaliseEccc(fc, tileBbox, now) {
  const out = [];
  for (const f of fc.features || []) {
    const p = f.properties || {};
    if (!f.geometry) continue;
    const expires = p.expiration_datetime || p.event_end_datetime;
    if (expires && new Date(expires) < now) continue;
    let sev = TYPE_SEVERITY[String(p.alert_type || '').toLowerCase()] ?? 2;   // R5: unknown type = moderate (fail-safe)
    if (String(p.risk_colour_en || '').toLowerCase() === 'red') sev = 4;
    const ft = feature({
      id: `eccc:${f.id ?? `${p.feature_id}:${p.alert_code}:${p.publication_datetime}`}`,
      kind: 'weather_alert', severity: sev, source: 'eccc', country: 'CA',
      issued: p.publication_datetime, expires, geometry: f.geometry,
      text: {
        en: `${cap(p.alert_name_en)} — ${p.feature_name_en ?? ''}`.trim(),
        fr: `${cap(p.alert_name_fr)} — ${p.feature_name_fr ?? ''}`.trim(),
        es: `Alerta meteorológica (ECCC): ${p.alert_name_en ?? ''} — ${p.feature_name_en ?? ''}`.trim(),
      },
      extra: {
        event: p.alert_name_en, event_fr: p.alert_name_fr ?? null, issuer: 'Environment and Climate Change Canada', issuer_fr: 'Environnement et Changement climatique Canada', alert_type: p.alert_type, alert_code: p.alert_code, province: p.province,
        risk_colour: p.risk_colour_en ?? null, area: p.feature_name_en ?? null,
        detail: { en: (p.alert_text_en || '').slice(0, 600) || null, fr: (p.alert_text_fr || '').slice(0, 600) || null },
      },
    });
    if (ft.bbox && bboxIntersects(ft.bbox, tileBbox)) out.push(ft);
  }
  return out;
}

export const eccc = {
  name: 'eccc', label: 'ECCC weather alerts (GeoMet)', countries: ['CA'], scope: 'tile',
  ttl: 120, maxStale: 6 * 3600,
  async load(ctx, tile) {
    if (tile.bbox[1] < 41 || tile.bbox[0] > -52 || tile.bbox[2] < -141) return []; // outside Canada
    const fc = await ctx.fetcher.json(`https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=500&bbox=${tile.bbox.join(',')}`);
    return normaliseEccc(fc, tile.bbox, ctx.now);
  },
};
