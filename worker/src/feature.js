// Normalised hazard feature (contract: docs/CONTRACT.md, schema "kahuola.hazards/1").
import { fixRings, geometryBbox, roundGeometry, simplifyGeometry } from './geo.js';
import { categorise } from './categories.js';

export const SCHEMA = 'kahuola.hazards/1';
export const KINDS = ['fire', 'fire_perimeter', 'smoke', 'weather_alert', 'aqi', 'fire_report'];   // fire_report: kahuola-rules/4 (riskd first)
export const COUNTRIES = ['US', 'CA', 'XX'];

export function feature({ id, kind, severity, source, country, issued, expires, geometry, text, extra = {} }) {
  const geom = fixRings(roundGeometry(simplifyGeometry(geometry, 0.0005), 4));   // no ring < 4 points (hz.c would reject the feature)
  const sev = Math.max(0, Math.min(4, Math.round(Number(severity) || 0)));
  return {
    type: 'Feature',
    id: String(id),
    bbox: geometryBbox(geom),
    geometry: geom,
    properties: {
      kind, severity: sev, source, country,
      issued: issued ? new Date(issued).toISOString() : null,
      expires: expires ? new Date(expires).toISOString() : null,
      text: { en: text?.en ?? null, fr: text?.fr ?? null, es: text?.es ?? null },
      ...extra,
      hazard_category: categorise(kind, extra.event),   // presentation grouping; event and severity unchanged (not 'category': AirNow uses that for the AQI band)
    },
  };
}

export function isValidDate(d) { return d instanceof Date && !Number.isNaN(d.getTime()); }

// Deterministic template wording (no AI). The cloud "suggested wording" layer comes in a later milestone.
const SMOKE = { Light: ['Light smoke', 'Fumée légère', 'Humo ligero'], Medium: ['Medium smoke', 'Fumée moyenne', 'Humo moderado'], Heavy: ['Heavy smoke', 'Fumée dense', 'Humo denso'] };
const CONF = { h: ['high', 'élevée', 'alta'], n: ['nominal', 'nominale', 'nominal'], l: ['low', 'faible', 'baja'] };

export const T = {
  firms(sat, conf) {
    const c = CONF[conf] || CONF.n;
    return {
      en: `Satellite fire detection (VIIRS ${sat}), ${c[0]} confidence`,
      fr: `Détection d'incendie par satellite (VIIRS ${sat}), confiance ${c[1]}`,
      es: `Detección satelital de incendio (VIIRS ${sat}), confianza ${c[2]}`,
    };
  },
  perimeter(ha, last) {
    const a = ha >= 1 ? `${Math.round(ha).toLocaleString('en-US')} ha` : '<1 ha';
    return {
      en: `Active fire area ~${a} (CWFIS), last detected ${last}`,
      fr: `Zone de feu active ~${a} (SCIFV), dernière détection ${last}`,
      es: `Área de incendio activo ~${a} (CWFIS), última detección ${last}`,
    };
  },
  smoke(density) {
    const s = SMOKE[density] || SMOKE.Light;
    return { en: `${s[0]} (NOAA HMS)`, fr: `${s[1]} (NOAA HMS)`, es: `${s[2]} (NOAA HMS)` };
  },
  aqi(value, area, scale) {
    return scale === 'AQHI'
      ? { en: `Air quality (AQHI) ${value} — ${area}`, fr: `Qualité de l'air (CAS) ${value} — ${area}`, es: `Calidad del aire (AQHI) ${value} — ${area}` }
      : { en: `Air quality (AQI) ${value} — ${area}`, fr: `Qualité de l'air (IQA) ${value} — ${area}`, es: `Calidad del aire (AQI) ${value} — ${area}` };
  },
};

export const usAqiSeverity = (aqi) => (aqi <= 50 ? 0 : aqi <= 100 ? 1 : aqi <= 150 ? 2 : aqi <= 200 ? 3 : 4);
// AQHI: 1–3 low, 4–6 moderate, 7–10 high, 10+ very high (Health Canada bands)
export const aqhiSeverity = (v) => (v <= 3 ? 0 : v <= 6 ? 1 : v <= 10 ? 3 : 4);
