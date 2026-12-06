# Hazard bundle contract — `kahuola.hazards/1`

Interface between the cloud Worker and `hazardd` on QNX (and, for testing, the web HMI). Status: **M1, implemented in `worker/`**.

## 1. Request

```
GET /v1/hazards?tile=<lon>_<lat>[,<lon>_<lat>...][&mode=live|fixture][&event=<id>]
```

- **Tiles**: fixed 1° × 1° grid. Tile id is the floor of the south-west corner: `-122_37` covers lon [-122, -121), lat [37, 38).
  At most 64 tiles per request. Tiles outside North America return an empty bundle with every source `skipped`.
- **Privacy**: `hazardd` sends the tiles covering its route corridor (90 km: rule reach 80 km + 10 km margin) **plus random padding tiles**, never a position, speed, heading,
  vehicle id or user id. The Worker keeps no per-client state and does not log requests (`[observability] enabled = false`).
  Cloudflare's edge adds Network Error Logging headers to its responses: browsers (not hazardd) report failed requests,
  with their URL, to Cloudflare (site/README.md, hosting step 3).
- **mode**: `live` (default) uses the upstream sources through a KV cache. `fixture` replays frozen upstream responses (see `/v1/fixtures`)
  with "now" set to the recording time. It gives the same output every time and is used for the demo and tests.
- **event** (fixture mode only, 2026-12-03): replays a **recorded real past event** (`src/events.js`). The hazard data is
  real, taken from the sources' public archives for the moment `as_of`, and nothing after `as_of` is used: FIRMS standard
  product (archived), NIFC WFIGS year-to-date perimeters as of `as_of`, NOAA HMS daily files, the AirNow daily archive.
  "now" is `as_of`. Sources without a usable archive (no new key, no agreement) are `skipped` with `note:"not_in_recording"`
  and a `reason`, never `ok` with no features. The vehicle drive that goes with an event is simulated (target side).
  Recorded with `node scripts/record-event.mjs <id>` into `fixtures/events/<id>/`. Event: `us-wa-chelan-hills-2026-07-04`
  (Chelan Hills Fire, WA; as_of 2026-07-05T04:30Z = 4 July 2026, 9:30 pm PDT; no NWS alerts: the API keeps only recent
  alerts and the Iowa State archive's terms are unclear).
- Errors: `400` bad tile/mode, unknown event or `event` without `mode=fixture`; `404` unknown path, no fixtures or event
  recording not bundled; `405` non-GET.

Other endpoints: `GET /v1/health` (version, adapters, whether the FIRMS key and KV are configured) and `GET /v1/fixtures` (recording time, scenarios and recorded events).

## 2. Response

`Content-Type: application/geo+json`. A GeoJSON FeatureCollection with extra top-level members:

```jsonc
{
  "type": "FeatureCollection",
  "schema": "kahuola.hazards/1",
  "mode": "live",                       // or "fixture"
  "generated": "2026-12-01T10:41:05Z",  // bundle time (fixture: recording time)
  "tiles": ["-123_49"],
  "fixture": { "recordedAt": "..." },   // fixture mode only (event: recordedAt = as_of, recordedOn = when it was recorded)
  "event": { "id": "us-wa-chelan-hills-2026-07-04", "label": "...", "as_of": "2026-07-05T04:30:00.000Z",
             "tz": "America/Los_Angeles", "sources": ["firms", "wfigs", "hms", "airnow"], "not_recorded": { "nws": "..." },
             "note": "Hazard data is real, recorded for as_of; the vehicle drive is simulated." },   // event only
  "sources": {                          // one entry per adapter, always present
    "nws":   { "label": "NWS active alerts", "status": "ok", "fetched": "2026-12-01T10:40:24Z", "count": 1, "unresolvedZones": 0 },
    "firms": { "status": "cached", ... }, "hms": {...}, "airnow": {...}, "wfigs": {...}, "nifc": {...}, "eccc": {...}, "cwfis": {...},
    "aqhi": {...}, "bcws": {...}, "goes": {...}
  },
  "features": [ /* sorted by severity desc, then id */ ]
}
```

**Source status** (`hazardd` uses it for the "data age / degraded" flag):

| status | meaning |
|---|---|
| `ok` | refreshed from upstream for this request |
| `cached` | served from KV within its TTL |
| `stale` | upstream failed; older cached data (within `maxStale`) served |
| `partial` | some tiles failed (see `errors`) |
| `error` | no data for this source; `errors` explains why in short text (host name only, at most 80 characters, never a key) |
| `skipped` | not applicable: all tiles outside the service area; `note:"not_in_country"` (a US-only source for Canadian-only tiles or the reverse; border tiles get both, 0.5° margin); or (event) `note:"not_in_recording"` with a `reason` |

`fetched` is the oldest upstream fetch time used for that source.

### Feature

```jsonc
{
  "type": "Feature",
  "id": "firms:N21:2026-12-01:0922:48.3990:-114.5210",  // stable, source-prefixed, unique in the bundle
  "bbox": [-114.521, 48.399, -114.521, 48.399],
  "geometry": { "type": "Point", "coordinates": [-114.521, 48.399] },   // Point | MultiPoint | Polygon | MultiPolygon, WGS84
  "properties": {
    "kind": "fire",            // fire | fire_perimeter | smoke | weather_alert | aqi | fire_report (kahuola-rules/4)
    "severity": 2,             // 0..4 (see §3)
    "source": "firms",         // nws | firms | hms | airnow | wfigs | nifc | eccc | cwfis | aqhi | bcws | goes
    "country": "US",           // US | CA | XX (coarse, ±~30 km near borders; label only)
    "issued": "2026-12-01T09:22:00.000Z",
    "expires": "2026-12-02T09:22:00.000Z",   // the Worker drops expired features
    "text": { "en": "...", "fr": "...", "es": "..." },   // deterministic templates or official text; no AI
    "hazard_category": "wildfire", // presentation grouping (worker/src/categories.js): wildfire | smoke | air_quality | flood | flash_flood |
                               // tornado | tropical | winter | wind | heat | thunderstorm | visibility | tsunami | earthquake | volcano |
                               // landslide | evacuation | shelter | civil | hazmat | marine | info | other (unknown event -> other).
                               // Never changes event, severity or kind; riskd ignores it. Added 2026-12-02 (additive).
    // source-specific extras, e.g. sensor, confidence, frp_mw | event (official name, unaltered), event_fr (ECCC official French name), issuer (NWS: issuing office `senderName`; ECCC: the department, plus issuer_fr), urgency, area, url | density | scale, value, pollutant | area_ha
  }
}
```

Geometry is simplified (Douglas-Peucker, ≈ 50 m; NWS zone shapes ≈ 100 m with islets < 200 m dropped) and rounded to 4 decimals (≈ 11 m).

**Rate limits** (paid plan protection, `src/limits.js`): at most 20 `/v1/hazards` requests per minute per client and
mode (client = a hash of the connecting IP, never the address) → over the limit `429` with `Retry-After: 60`; and at most
300 upstream FIRMS calls per minute for all clients together (FIRMS quota: 5000 per 10 minutes), above which FIRMS is
served from cache or reported as `error` for that tile. hazardd treats a 429 like any failed refresh (cache kept, data age
shown, then grey).

## 3. Sources and severity

| source | kind | coverage | refresh (TTL) | severity mapping |
|---|---|---|---|---|
| `nws` api.weather.gov | weather_alert | US | 2 min per tile; zone shapes 30 days | Extreme 4, Severe 3, Moderate 2, Minor 1, **Unknown (or missing) 2** (R5, approved 2026-12-02: moderate, never lowered); **R4** (decided 2026-12-02): one step lower when urgency is Future or certainty is Possible/Unlikely, never to 0, never for Unknown severity, never for Evacuation Immediate / Tsunami Warning |
| `firms` VIIRS NOAA-20 + NOAA-21 NRT (not SNPP) | fire (point) | US + CA | 5 min per tile (2026-12-04; each request 2 transactions, measured; limit 5000 / 10 min) | confidence high 3, nominal 2, low 1. Expires 24 h after acquisition. URT/RT and NRT copies of one detection (same satellite, ≤ 2 min, ≤ 100 m) count once (NRT kept); `version` kept as a property |
| `hms` NOAA HMS smoke | smoke | N. America | 30 min (global) | Light 1, Medium 2, Heavy 3 |
| `airnow` reportingarea.dat (no key) | aqi (point) | US | 30 min (global) | AQI ≤50 0, ≤100 1, ≤150 2, ≤200 3, >200 4 |
| `eccc` GeoMet weather-alerts | weather_alert | CA | 2 min per tile | warning 3, watch/advisory 2, statement 1, unknown type 2 (R5); red risk colour 4 |
| `wfigs` NIFC WFIGS current interagency perimeters (ArcGIS feature service, GeoJSON WGS84, no key) | fire_perimeter | US | 15 min (global) | perimeter time (`poly_PolygonDateTime`, else `poly_DateCurrent`) ≤1 d 3, ≤3 d 2, else 1; 100 % contained or prescribed fire (RX) 1. Not dropped for age (NIFC's own fall-off rules), `expires` null. Extras: `incident_name`, `area_ha`, `percent_contained`, `incident_type`, `discovered`, `state` |
| `nifc` NIFC WFIGS Current Incident Locations (IRWIN; ArcGIS, GeoJSON WGS84, no key; refreshed from IRWIN every 5 min) | **fire_report** (point at the origin) | US | 5 min (global) | Wildfire (WF) and Incident Complex (CX) 2; Prescribed Fire (RX) 1 (`planned: true`); other types dropped. `issued` = IRWIN record creation (report time), else discovery; `expires` null (NIFC fall-off rules); reports after the reference time dropped. Extras: `incident_name`, `incident_type`, `planned`, `time_basis: "reported"`, `discovered`, `area_ha`, `percent_contained`, `state`. riskd never gives EVACUATE from a report (SR-19) |
| `bcws` BC Wildfire Service Fire Locations – Current (ArcGIS, no key, Open Government Licence – BC; updated every 2 h) | **fire_report** | CA (BC only) | 15 min (global) | status not `Out`; prescribed type 1 (`planned`), otherwise 2. `issued` = ignition date (`time_basis: "discovered"`; BC gives no report time). Extras: `fire_number`, `status`, `area_ha`, `fire_of_note`, `url` |
| `goes` GOES via NASA FIRMS (area API product `GOES_NRT`, same key; **provisional** algorithm per the FIRMS FAQ; detections every 10 min, in FIRMS ~20–30 min later) | **fire**, severity **1** | US, CA | 5 min (tile) | Only NOAA FDC rows (satellite `G16`/`G18`/`G19`) with the documented classes 10/30 (good quality) and 11/31 (saturated); KCL/IPMA `…FRP` rows and other classes dropped. A detection within 2 km and 30 min of a VIIRS detection is dropped (`near_viirs_dropped` in the source status). Extras: `sensor`, `platform: "geostationary"`, `provisional: true`, `goes_class`, `frp_mw`. Fixture and event modes: `skipped` / `not_in_recording` (added after the recordings). Severity 1 = at most WATCH, never blocks a route (riskd unchanged) |
| `cwfis` NRCan perimeters (shapefile, EPSG:3978 → WGS84) | fire_perimeter | CA | 3 h (global) | last detection ≤1 d 3, ≤3 d 2, else 1. Only perimeters detected in the last `CWFIS_MAX_AGE_DAYS` (7) |
| `aqhi` GeoMet AQHI observations | aqi (point) | CA | 30 min per tile | AQHI 1–3 0, 4–6 1, 7–10 3, 10+ 4 |

Severity is input to `riskd`'s deterministic rules. It is **not** a threat level: the threat level depends on the vehicle's distance and heading, which only the car knows.

## 4. Versioning

Additive fields may appear at any time. Renaming or removing a field, or changing its meaning, requires a new schema id (`kahuola.hazards/2`).
