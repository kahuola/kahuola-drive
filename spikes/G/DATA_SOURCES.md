# Spike G — Hazard data sources (US + Canada)

Probed from the Ubuntu host on 2026-12-01 (UTC). One live request per source. No keys stored anywhere.
Raw sample responses are kept next to this file (`*.json`, `hms.kml`) for reference; they are public data, no PII.

| # | Source | Country | Endpoint tested | Auth | Format | Update freq. | Coverage | Result |
|---|---|---|---|---|---|---|---|---|
| 1 | NASA FIRMS — VIIRS **NOAA-20** / **NOAA-21** NRT (not SNPP) | US + CA | `https://firms.modaps.eosdis.nasa.gov/api/area/csv/{MAP_KEY}/VIIRS_NOAA20_NRT/{W,S,E,N}/{days}` (also `VIIRS_NOAA21_NRT`) | **Free MAP_KEY required** (in `.env`); limit **5000 transactions / 10 minutes** | CSV (also JSON/KML) | NRT, ~3 h after overpass; several passes/day | Global; bbox query | ✅ **Pass** (2026-12-01, `firms_test.sh`, 1-day window): HTTP 200 + valid CSV header for all 4 requests. Data rows: NOAA-20 California 0, NOAA-20 BC 0, NOAA-21 California 1, NOAA-21 BC 5 (all `N21`, acq_date 2026-12-01). |
| 2 | NWS active alerts | US | `https://api.weather.gov/alerts/active?status=actual` | None (must send a `User-Agent`) | GeoJSON (CAP-derived) | Published when issued; poll ≤ every 30–60 s | US + territories + marine | ✅ 200 — 401 active alerts. **Only 18/401 carried polygons**; the rest reference UGC zones → geometry must be resolved via `/zones/{type}/{id}` (cache zone shapes). Note: `limit` param not supported on `/alerts/active`. |
| 3 | ECCC weather alerts (MSC GeoMet OGC API) | CA | `https://api.weather.gc.ca/collections/weather-alerts/items?f=json` | None | GeoJSON (polygons, EN+FR text) | Published when issued | Canada | ✅ 200 — 60 active alerts, every feature with Polygon geometry, bilingual text, expiry times. Raw CAP also on Datamart `https://dd.weather.gc.ca/today/alerts/cap/YYYYMMDD/`. |
| 4 | CWFIS (NRCan) active fire perimeters | CA | `https://cwfis.cfs.nrcan.gc.ca/downloads/hotspots/perimeters.shp` (+ `.dbf/.shx/.prj`); WFS `…/geoserver/public/wfs` | None | Shapefile (static download); WFS/GeoJSON when GeoServer is up | Daily (perimeters.shp last-modified 2026-11-30 18:15 UTC, 3.9 MB); hotspot CSVs daily `downloads/hotspots/YYYYMMDD.csv` | Canada | ⚠️ Partial — static files ✅ 200; **GeoServer WFS returned 502 on 2 attempts**. Plan: Worker downloads shapefile daily and converts to GeoJSON; switch to WFS if it comes back. Catalogue: `https://cwfis.cfs.nrcan.gc.ca/en/catalogue/results/bd641635-d30d-4b77-abc0-d6b59b1e8a00` |
| 5 | NOAA HMS smoke polygons | US + CA (N. America) | `https://satepsanone.nesdis.noaa.gov/pub/FIRE/web/HMS/Smoke_Polygons/KML/YYYY/MM/hms_smokeYYYYMMDD.kml` (also `Shapefile/…zip`) | None | KML / Shapefile | Several updates/day (analyst-drawn); file for 2026-11-30 modified 03:24 UTC | North America | ✅ 200 — 98 polygons (81 Light, 16 Medium, 1 Heavy density). |
| 6a | AirNow API (US AQI) | US | `https://www.airnowapi.org/aq/observation/latLong/current/?format=application/json&latitude=…&longitude=…&distance=25&API_KEY=…` | **Free API key required** | JSON / CSV / XML | Hourly | US (+ some CA/MX monitors) | ⏸ `401` without key. **2026-12-01: no `AIRNOW_API_KEY` → we use the no-key file products (6b) for US AQI.** |
| 6b | AirNow file products (no-key alternative) | US (+ CA monitors) | `https://files.airnowtech.org/airnow/today/HourlyData_YYYYMMDDHH.dat`, `reportingarea.dat` | None | Pipe-delimited text | Hourly | US, Canada, Mexico monitors | ✅ 200 — usable fallback for the Worker; raw concentrations (AQI must be computed or taken from `reportingarea.dat`). Preliminary/unvalidated data; attribution required. |
| 7 | Canada AQHI (MSC GeoMet) | CA | `https://api.weather.gc.ca/collections/aqhi-observations-realtime/items?f=json&latest=true` (also `aqhi-forecasts-realtime`) | None | GeoJSON (station points) | Hourly | Canada (~121 stations reporting) | ✅ 200 — e.g. Buffalo Narrows AQHI 1.12 at 01:00Z. |

## Keys the human needs to request (free signups)

1. **NASA FIRMS MAP_KEY** — https://firms.modaps.eosdis.nasa.gov/api/map_key/ (email only, issued at once). ✅ Obtained and stored in `.env` (2026-12-01).
2. **AirNow API key** — https://docs.airnowapi.org/account/request/ (free account). **Not needed:** the decision is to use the no-key file products (6b).

Put them only in `~/kahuola-drive/.env` (already in `.gitignore`):
```
FIRMS_MAP_KEY=...
AIRNOW_API_KEY=...
```
Then run `spikes/G/firms_test.sh`. It tests VIIRS NOAA-20 and NOAA-21 NRT (not SNPP) for California `-125,32,-114,42` and British Columbia `-139,48,-114,60`, reads the key from `.env` without printing it, and saves samples to `firms_samples/` (git-ignored).

## Architecture notes

- All sources are pulled by the **cloud Worker** (regional data only); the car never sends its location.
- NWS needs a zone-geometry cache; ECCC/CWFIS/HMS already ship polygons.
- Canada sources are all keyless (GeoMet, CWFIS, HMS). US needs FIRMS key (+ optionally AirNow key).
- Worker must convert KML/Shapefile (HMS, CWFIS) → compact GeoJSON before sending to the car.

## FIRMS test details (2026-12-01)

`spikes/G/firms_test.sh` reads the key from `~/kahuola-drive/.env` and never prints it. Samples are saved in `firms_samples/` (git-ignored). The script checked only that the key appears in no project file other than `.env`.

| Sensor | Region | bbox (W,S,E,N) | HTTP | Data rows |
|---|---|---|---|---|
| VIIRS_NOAA20_NRT | US – California | -125,32,-114,42 | 200 | 0 |
| VIIRS_NOAA20_NRT | CA – British Columbia | -139,48,-114,60 | 200 | 0 |
| VIIRS_NOAA21_NRT | US – California | -125,32,-114,42 | 200 | 1 |
| VIIRS_NOAA21_NRT | CA – British Columbia | -139,48,-114,60 | 200 | 5 |

CSV columns: `latitude,longitude,bright_ti4,scan,track,acq_date,acq_time,satellite,instrument,confidence,version,bright_ti5,frp,daynight`.
Key status endpoint: `transaction_limit 5000`, `transaction_interval 10 minutes` (24 used at test time).

Notes:
- Row counts move between runs (an earlier run gave NOAA-21 CA 4 / California 0) because `days=1` is a rolling window and new overpasses arrive. Zero rows with a valid header is a normal "no detections" answer, not an error.
- **Bug fixed:** FIRMS CSVs end **without a trailing newline**, so `wc -l − 1` gave `rows=-1` for header-only files. The script now counts non-empty lines minus the header (minimum 0).
- Worker design: cache FIRMS per tile and refresh no more often than every 10–15 min. 2 sensors × the tiles in use must stay far below 5000 per 10 min.
