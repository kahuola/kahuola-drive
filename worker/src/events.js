// Real past events, recorded once from public archives (scripts/record-event.mjs) and served only in fixture mode:
//   GET /v1/hazards?tile=...&mode=fixture&event=<id>
// The hazard data is real, as published in the sources' archives, for the moment asOf; nothing is synthetic and nothing
// after asOf is used. Only sources with a usable public archive (no new key, no agreement) are recorded; every other
// source is reported as status "skipped", note "not_in_recording", with the reason, so its absence never reads as
// "no hazard". The vehicle drive that goes with an event is simulated (target/routes, target/gps).
const T = (s) => s;   // plain strings; the HMI translates by note, the reason is for the docs and the detail view

export const EVENTS = {
  'us-wa-chelan-hills-2026-07-04': {
    asOf: '2026-07-05T04:30:00.000Z',          // 4 July 2026, 9:30 pm PDT: after the day's last AirNow snapshot (9 pm PDT)
    tz: 'America/Los_Angeles',
    label: 'Chelan Hills Fire, Douglas County, WA (US-97), 4 July 2026',
    // 1° tiles within 90 km of the demo route and the HMI area, recorded in full. The last three (west of -122) were added
    // 2026-12-04 for the drive from Skykomish on US-2 (scripts/record-event.mjs --extend: earlier files kept byte-identical)
    tiles: '-122_46,-121_46,-120_46,-119_46,-122_47,-121_47,-120_47,-119_47,-122_48,-121_48,-120_48,-119_48,-123_46,-123_47,-123_48',
    sources: ['firms', 'wfigs', 'hms', 'airnow'],
    archive: { airnow: '2026/20260704' },     // AirNow daily archive folder holding that evening's reportingarea.dat
    notRecorded: {
      nws: T('NWS alerts are not in this recording: api.weather.gov keeps only recent alerts, and the terms of the Iowa State (IEM) archive are unclear'),
      nifc: T('Incident reports are not in this recording (the reported-fire source was added after it was recorded)'),
      bcws: T('Canada only'),
      goes: T('GOES (provisional) was added after this recording was made'),
      eccc: T('Canada only'),
      cwfis: T('Canada only'),
      aqhi: T('Canada only'),
    },
  },
};

const ID_RE = /^[a-z0-9-]{1,64}$/;
export function eventById(id) {
  return typeof id === 'string' && ID_RE.test(id) && Object.prototype.hasOwnProperty.call(EVENTS, id) ? EVENTS[id] : null;
}

export function eventIdOf(e) { return Object.keys(EVENTS).find((k) => EVENTS[k] === e) || null; }
