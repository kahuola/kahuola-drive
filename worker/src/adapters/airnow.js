// US AQI — AirNow file product reportingarea.dat (no key; preliminary data, attribution "AirNow / EPA").
// Columns: IssueDate|ValidDate|ValidTime|TimeZone|HourOffset|DataType(F/O/Y)|Primary|ReportingArea|State|Lat|Lon|
//          Parameter|AQI|Category|ActionDay|Discussion|Agency
import { feature, T, usAqiSeverity } from '../feature.js';
import { countryOf } from '../geo.js';

const TZ = { EST: -5, EDT: -4, CST: -6, CDT: -5, MST: -7, MDT: -6, PST: -8, PDT: -7, AKST: -9, AKDT: -8, HST: -10, AST: -4, ADT: -3, GMT: 0, UTC: 0 };

function parseValid(date, time, tz) {
  const [mm, dd, yy] = String(date).split('/').map(Number);
  if (!mm || !dd) return null;
  const [h, m] = String(time || '0:00').split(':').map(Number);
  const off = TZ[String(tz).trim().toUpperCase()] ?? 0;
  return new Date(Date.UTC(2000 + yy, mm - 1, dd, (h || 0) - off, m || 0));
}

export function parseReportingArea(text, now, { asOf = null } = {}) {
  const best = new Map();
  for (const line of text.split(/\r?\n/)) {
    const c = line.split('|');
    if (c.length < 14 || c[5] !== 'O') continue; // observations only
    const aqi = Number(c[12]), lat = Number(c[9]), lon = Number(c[10]);
    if (!Number.isFinite(aqi) || !Number.isFinite(lat) || !Number.isFinite(lon) || c[12] === '') continue;
    if (countryOf(lon, lat) !== 'US') continue; // Canada is covered by AQHI
    const valid = parseValid(c[1], c[2], c[3]);
    if (asOf && valid && valid > asOf) continue; // a past event: observed after the reference time
    const key = `${c[7]}|${c[8]}`;
    const prev = best.get(key);
    if (!prev || aqi > prev.aqi) best.set(key, { aqi, area: c[7], state: c[8], lat, lon, param: c[11], cat: c[13], valid });
  }
  const out = [];
  for (const r of best.values()) {
    const issued = r.valid || now;
    const expires = new Date(issued.getTime() + 3 * 3600e3);
    if (expires < now) continue;
    out.push(feature({
      id: `airnow:${r.state}:${r.area.replace(/\s+/g, '_')}`, kind: 'aqi', severity: usAqiSeverity(r.aqi), source: 'airnow',
      country: 'US', issued, expires, geometry: { type: 'Point', coordinates: [r.lon, r.lat] },
      text: T.aqi(r.aqi, `${r.area}, ${r.state}`, 'AQI'),
      extra: { scale: 'AQI', value: r.aqi, pollutant: r.param, category: r.cat, area: `${r.area}, ${r.state}`, attribution: 'AirNow (US EPA), preliminary data' },
    }));
  }
  return out;
}

// Live: today's file. A past event: the event's AirNow daily archive folder (src/events.js archive.airnow), which holds
// that day's last reportingarea.dat; observations valid after the reference time are dropped by the parser.
export function airnowUrl(archiveDay) {
  return archiveDay ? `https://files.airnowtech.org/airnow/${archiveDay}/reportingarea.dat` : 'https://files.airnowtech.org/airnow/today/reportingarea.dat';
}

export const airnow = {
  name: 'airnow', label: 'AirNow reporting areas (file product)', countries: ['US'], scope: 'global',
  ttl: 1800, maxStale: 6 * 3600,
  async load(ctx) {
    if (ctx.asOf && !ctx.archive?.airnow) throw new Error('AirNow: no archive day for this event');
    return parseReportingArea(await ctx.fetcher.text(airnowUrl(ctx.asOf ? ctx.archive.airnow : null)), ctx.now, { asOf: ctx.asOf || null });
  },
};
