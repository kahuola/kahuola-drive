# How fast can a new wildfire be known from open data? (US and Canada)

Research, 2026-12-03/04 (Hawaii time; the measurements are in UTC). No code was changed.
- **Measured:** a 65-minute live FIRMS poll, the Dec 2 recordings, one probe per incident feed, and AWS file listings.
- **Documentation:** the official pages cited under each source. Anything not confirmed is marked **UNVERIFIED**.

## 1. Summary table

The delay is "fire burning and visible → data downloadable".

| Source | Kind of data | Delay to data | Coverage | Key / agreement | Main limits |
|---|---|---|---|---|---|
| **FIRMS VIIRS URT** (NOAA-20/21), what we use now | Satellite detection, 375 m | **1.8–6.1 min** after the pass (measured) | Most of CONUS, southern Canada, northern Mexico | Existing MAP_KEY | Only 3–4 passes a day; misses fires under cloud or smoke, small or cool fires, and fires that start and stop between passes |
| FIRMS VIIRS NRT | Same detections, later processing | **110–174 min** (measured), "within 3 hours" (doc) | Global | Existing MAP_KEY | Fills passes not covered by URT (East Coast, Gulf, Mexico in our sample) |
| **FIRMS GOES_NRT** (GOES-18/19 ABI) | Geostationary detection, ~2 km pixel | **~20–30 min** (doc); newest detection 18 min old at our probe | The Americas | Existing MAP_KEY (served by the area API) | "Provisional"; coarse location. The meaning of its confidence values is **UNVERIFIED** |
| GOES ABI L2 FDC on NOAA AWS | Raw geostationary fire product (NetCDF) | **~3 min** after scan start for the CONUS sector (measured); full disk ~10 min | CONUS sector; full disk for Canada | None (anonymous) | NetCDF/HDF5 files of 0.3–1.8 MB every 5–10 min. Decoding them is a large job |
| FIRMS LANDSAT_NRT | Detection, 30 m | 30–60 min (doc); newest 229 min old at our probe | US / Canada | Existing MAP_KEY | A few scenes a day per area, daytime only |
| **NIFC WFIGS Current Incident Locations** | Fires **reported** by agencies (IRWIN) | Refreshed "every 5 minutes"; median **7 min** from discovery to record (measured) | US | None | Includes prescribed burns (371 of 536 records); positions as reported; no-warranty disclaimer |
| **BC Wildfire Service – Fire Locations Current** | Reported fires (points) | Updated "every two hours" | British Columbia | None (Open Government Licence – BC) | "may not reflect the most current fire situation" |
| CWFIS Active Wildfires in Canada (CIFFC data) | Reported fires (points), all agencies | Updated **daily** | Canada | None (Open Government Licence – Canada) | Too slow for a new fire. The CSV location is **UNVERIFIED** |
| NOAA Next Generation Fire System (NGFS) | GOES-based new-fire alerts | **UNVERIFIED** | **UNVERIFIED** | **UNVERIFIED** | No official page could be read. No open machine-readable feed was found |

**Our own pipeline adds delay** on top of these:
- FIRMS is cached per tile for **5 min** in the Worker (`ttl: 300`; 15 min until 2026-12-04, decision D1 below).
- hazardd refreshes every **5 min** (`refresh_s = 300`).
- Worst case: a URT detection reaches the car about **10 min** after it appears at FIRMS (about 20 min before D1).

### Typical delay to the car, per source (2026-12-04)

Source delay as documented by the source (or measured, where stated), plus **Kahu Ola's own delay**: Worker cache (per
source) + hazardd refresh (every 5 min) + riskd/alertd (negligible next to the data delays). These are typical/upper values, not
guarantees. The same lines are on the HMI ("What we monitor").

| Source | Source delay (documented / measured) | + Kahu Ola (Worker cache + hazardd) | Data reaches the car |
|---|---|---|---|
| NASA FIRMS VIIRS (URT/NRT) | URT "less than 60 seconds" after the pass (measured 2–6 min); NRT within 3 h; 3–4 passes a day | ≤ 5 + 5 min | minutes to ~15 min after a pass in the URT area, up to ~3 h 10 min elsewhere |
| NIFC incident reports (IRWIN) | "refreshed from IRWIN every 5 minutes"; median 7 min discovery → record (measured) | ≤ 5 + 5 min | ≤ ~15 min after the agency records the fire |
| BC Wildfire Service fire reports | "every two hours" | ≤ 15 + 5 min | ≤ ~2 h 20 min |
| NIFC WFIGS perimeters | updated when incident teams map them (often days apart); service refreshed every 5 min | ≤ 15 + 5 min | ≤ ~25 min after publication |
| CWFIS perimeters | daily | ≤ 3 h + 5 min | up to ~1 day + 3 h |
| NWS / ECCC alerts | published when issued (API delay UNVERIFIED) | ≤ 2 + 5 min | ≤ ~7 min after publication |
| NOAA HMS smoke | several analyses a day | ≤ 30 + 5 min | hours |
| AirNow / AQHI | hourly | ≤ 30 + 5 min | ≤ ~1 h 35 min |

**Wording rule (the team, 2026-12-04):** nowhere in the HMI, the docs, the tutorial or the Devpost text is the system
called "real-time" or "instant" (nor "temps réel", "instantané", "tiempo real", "instantáneo"). State the typical delay
per source as above, with our own pipeline delay. Official product names may be quoted as names (e.g. FIRMS "NRT",
"URT"). The HMI is checked by a test (`target/web/tests/wording.test.mjs`); the public documents (README, tutorial, Devpost
text, video narration) are checked by `scripts/check_public.py`.

## 2. FIRMS (what we use now)

**Version field:**

| Data | NOAA-20 | NOAA-21 |
|---|---|---|
| Dec 2 recording (202 detections, newest 20 min old when recorded) | 93 × `2.1URT` | 109 × `2.0URT` |
| Live poll, 910 detections over 65 min, North America, days = 1 | 428 × `2.1URT`, 6 × `2.0NRT` | 414 × `2.0URT`, 62 × `2.0NRT` |
| Chelan event | `2` (standard product) | `2` (standard product) |

No `RT` value was seen.

**Measured delay**, from acquisition time to the first poll that returned the detection (polls every ~5.3 min, so these are upper bounds):

| Pass | Version | Region | Delay |
|---|---|---|---|
| NOAA-21, 08:26–08:32 UTC | URT | Southern Plains, Mexico | 1.4–5.7 min |
| NOAA-20, 09:20–09:28 UTC | URT | Canada (55–58° N), Pacific NW, West | 1.8–6.1 min |
| NOAA-21, 06:44–06:52 UTC | NRT | Eastern US, Gulf, Mexico | 110–123 min |
| NOAA-20, 05:59–06:03 UTC | NRT | Quebec, Virginia | 170–174 min |

**Duplicates:** **66 of the 68** NRT records repeat a detection we had already received as URT: same satellite, positions within 2 m, acquisition minute usually 1 min later. (A first count matched the exact minute only and found 9; corrected.) The other 2 are 165–230 m away, i.e. neighbouring pixels. FIRMS removes the URT copy within 6 h ("RT and URT data are removed when corresponding NRT detections are processed or RT/URT is older than 6 hours"). **Since D1 the Worker counts such a pair once** (same satellite, ≤ 2 min, ≤ 100 m; the NRT record is kept).

**Documentation:**
- **NRT, RT and URT** ([FIRMS FAQ](https://www.earthdata.nasa.gov/data/tools/firms/faq)): "FIRMS makes the NRT data available within 3 hours of a satellite observation … the RT data are available within 30 minutes of overpass and the URT within 5 minutes."
  - The [area API page](https://firms.modaps.eosdis.nasa.gov/api/area/) says: "FIRMS makes URT data available in less than 60 seconds of satellite fly over for much of the US and Canada."
  - RT latency is stated as 30 min (FAQ) and "within 60 minutes" (the EOSDIS definition on the API page). **The exact RT figure is UNVERIFIED.**
- **URT coverage:** "most of the conterminous U.S. plus S Canada and N Mexico" (FAQ). This was extracted from a summary and is not confirmed verbatim, so **UNVERIFIED** as a quote. Our measurement saw URT up to 58° N in Canada.
- **Overpasses and pixels** ([VIIRS attributes](https://www.earthdata.nasa.gov/data/tools/firms/active-fire-data-attributes-modis-viirs)):
  - Day observations on the ascending node, night on the descending node.
  - "NOAA-21 is about 50 minutes ahead of NOAA-20."
  - "mid-latitudes will experience 3 to 4 looks a day".
  - Pixels are about 375 m at nadir. The FAQ puts the equator crossing near 12:40 and 00:40 local; **the exact crossing time for each satellite is UNVERIFIED**.
- **Sensors that have stopped** (FIRMS banners): Suomi NPP production "ceased … on November 2, 2026", and Terra observations ceased on December 1, 2026. Neither affects us; we use NOAA-20/21.
- **Limits** (FAQ): fires can be missed because they "started and ended between satellite observations", were hidden by "cloud cover, heavy smoke, or tree canopy", or were "too small or too cool". The FAQ also lists false-alarm cases: bright roofs, the South Atlantic Anomaly, and artefacts after calibration manoeuvres.
- **The version strings:**
  - The VIIRS attributes page lists only `1.0NRT` and `1.0`; the MODIS entries list URT/RT/NRT.
  - The `2.0URT` / `2.1URT` / `2.0NRT` values we see are therefore **not documented on that page (UNVERIFIED meaning of 2.0 vs 2.1)**.

## 3. Geostationary (GOES)

**FIRMS, existing key:** `data_availability` lists `GOES_NRT` (2022-08-09 → today) next to the other sources. One area request over North America returned **935** detections in 24 h:
- **Satellites:** G19 / G18 / G19FRP / G18FRP.
- **Version:** `1.1NRT`.
- **Confidence:** numeric values such as 30 and 86–90.
- **Pixel size:** scan/track about 1760 m.
- **Freshness:** the newest detection was 18 min old.
- **Documentation:**
  - The FIRMS FAQ table lists "Provisional Geostationary Active Fire Detections | ABI (GOES-16 & 19) | NOAA | 2km sub-satellite | ~20-30 mins (Americas)", based on the FDC (Fire Detection and Characterization) algorithm.
  - The [area API page](https://firms.modaps.eosdis.nasa.gov/api/area/) does **not** list GOES_NRT among its sources. It works, but it is undocumented there.
- **UNVERIFIED:** the meaning of the confidence values, the "FRP" satellite suffix, and the `daynight` field (all records said D, even at night).

**NOAA open data on AWS** ([registry](https://registry.opendata.aws/noaa-goes/)): buckets `noaa-goes19` and `noaa-goes18`, "No AWS account required".
- **Licence:** "NOAA data disseminated through NODD are open to the public and can be used as desired". NOAA asks for attribution and forbids implying endorsement.
- **Measured:**
  - `ABI-L2-FDCC` (CONUS): a file every 5 min, on S3 2.9–3.2 min after the scan starts, 265–432 KB.
  - `ABI-L2-FDCF` (full disk): every 10 min, about 9.8 min after the scan starts, 1.1–1.8 MB.
- **Product** ([NOAA STAR fire product page](https://www.star.nesdis.noaa.gov/goesr/product_land_fire.php)):
  - Fire pixel location, sub-pixel fire size and temperature, fire radiative power and a classification flag, from ABI channels 7 and 14.
  - False alarms are filtered with "block-out zones due to solar reflection and select surface types" and with previous detections.
  - The ATBD is linked from [NESDIS GOES-R products](https://www.nesdis.noaa.gov/our-satellites/currently-flying/goes-east-west/goes-r-series-data-products) but could not be read.
- **UNVERIFIED:** the official scan intervals and latency (our figures are measured), the minimum detectable fire size, the mask and confidence categories, and the pixel size at Canadian latitudes (larger than 2 km).

**NGFS:**
- No official NGFS page could be read (the NESDIS news pages returned 403).
- No public machine-readable NGFS feed was found.
- **Everything about NGFS is UNVERIFIED.** It is not proposed.

## 4. Incident reports

**NIFC WFIGS Current Incident Locations** (US):
- **Official item:** <https://www.arcgis.com/home/item.html?id=4181a117dc9e43db8598533e29972015>.
- **FeatureServer:** `services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0`.
- **What is in it** (item description):
  - "all wildland fire incidents from the IRWIN … Categorized in IRWIN as a Wildfire (WF), Prescribed Fire (RX), or Incident Complex (CX) record".
  - Only incidents that have "not been declared contained, controlled, nor out".
  - "Data are refreshed from IRWIN every 5 minutes. Fall-off rules are enforced hourly."
  - Fires under 10 acres drop off after 3 days without an update.
- **Licence:** no-warranty disclaimer, no key.
- **One probe** (2026-12-04 ~08:20 UTC): 536 records, 97 fields, including IncidentName, FireDiscoveryDateTime, CreatedOnDateTime_dt, IncidentSize, DiscoveryAcres, IncidentTypeCategory, POOState, InitialLatitude/Longitude and PercentContained.
  - **Types:** 165 wildfires (WF) and 371 prescribed burns (RX).
  - **Small fires are included:** 323 records under 1 acre.
  - **Discovery → record created:** median **7 min** (p10 0 min, p90 about 68 h, from late data entry).
  - 33 records were created in the previous 24 h. The newest wildfire was created 1 min after discovery.
- **UNVERIFIED:** the delay between record creation in IRWIN and appearance in this service. It is at most 5 min plus fall-off if the "every 5 minutes" statement holds, but this was not measured.

**Canada:**
- **BC Wildfire Service, "Fire Locations - Current"** (BC catalogue `bc-wildfire-fire-locations-current`; ArcGIS item `397a1defe7f04c2b8ef6511f6c087dbf`; FeatureServer `services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/BCWS_ActiveFires_PublicView/FeatureServer`):
  - "Wildfire location points for the current fire season … both active and inactive fires … updated from the operational systems every two hours." Open Government Licence – BC.
  - Not probed (no request made). Whether small new fires appear is **UNVERIFIED**.
- **CWFIS "Active Wildfires in Canada"** (metadata PDF `cwfis.cfs.nrcan.gc.ca/downloads/reportedfires/METADATA_EN_Active_Fires_Dataset_…pdf`):
  - "Information about new and active wildland fires is updated daily from fire management agencies", through the CIFFC Data Integration Project.
  - Fields: agency, fire ID, latitude, longitude, discovery date, size, stage of control. Open Government Licence – Canada.
  - WMS layer `public:cwfif_national_activefires`. The WFS request for that layer was refused, and the CSV URL could not be read from the catalogue (JavaScript page): **UNVERIFIED**.
- **CIFFC's own API, Alberta, Ontario:** not checked (**UNVERIFIED**).

## 5. Decisions (the team, 2026-12-04, under the team's approved principles "wildfire first", for the team's review)

- **D1 (done):** FIRMS cache 5 min; URT/NRT duplicates counted once. Request budget, measured with FIRMS' key-status
  endpoint (`/mapserver/mapkey_status/`, the status call itself costs 0): **one 1° tile request = 2 transactions**, a
  North-America request = 4. Per tile per 10 min: 2 sensors × 2 refreshes × 2 = 8. One car (corridor ≤ 21 tiles + 4 random
  padding tiles per refresh) ≤ 200 per 10 min = **4 % of the 5,000 limit**. The 15-min cron pre-warm only refreshes the
  global sources (HMS, AirNow, WFIGS, CWFIS, incident reports), never FIRMS. Cars on the same roads share the KV cache.
  At scale, one North-America FIRMS request per sensor every 5 min (16 transactions per 10 min in total) would replace the
  per-tile requests; not needed for the prototype.

- **D2 (done, kahuola-rules/4):** fires reported by fire agencies, new kind `fire_report`: NIFC WFIGS Current Incident
  Locations (US, `nifc`, 5-min cache) and BC Wildfire Service fire points (BC, `bcws`, 15-min cache). Rules as proposed in
  §6 item 2; never EVACUATE from a report alone (SR-19). riskd was deployed to the target before the Worker sends the kind.
  HMI: "Fire reported … / Reported by fire agencies: … ago / Source: …", planned burns "Planned burn (prescribed fire)" with
  their own safety line, BC "Fire discovered: … ago"; map diamonds (red wildfire, amber planned burn).

- **D3 (confirmed by the team 2026-12-04 and implemented the same day; Worker source `goes`, HMI labelling, riskd unchanged): GOES through FIRMS.** Official documentation of the confidence values
  was found on 2026-12-04 in the [FIRMS FAQ](https://www.earthdata.nasa.gov/data/tools/firms/faq), "What are the attributes
  of the geostationary fire data?" and "Why are the geostationary fire data filtered in FIRMS?":
  - NOAA FDC rows (satellite `G18`/`G19`): "FDC-HSC: class values range from 10-15 and 30- 35 and are indicative, but not a
    measure of fire confidence level"; FIRMS "filters and displays only: 10 or 30: Good quality (highest confidence)" and
    "11 or 31: Saturated fire pixel". Classes 30-35 are temporally filtered (two or more co-located detections within
    12 hours). Observed 2026-12-04: G18 = 100 × 30 + 7 × 10, G19 = 272 × 30 + 12 × 10 (all documented values).
  - KCL/IPMA FRP-PIXEL rows (`G18FRP`/`G19FRP`): documented as "Value range 0-1"; observed 66–98, i.e. apparently ×100,
    **not documented** → excluded.
  - Status in the FAQ: algorithm "(provisional)", "is still under development"; "data from geostationary satellites can yield
    spurious fire detections" (sunglint, bright water, bright deserts/soils, coastlines, navigation); "users are requested to
    use the data with caution"; "look for coincident fire detections from MODIS or VIIRS in the vicinity". "GOES active fire
    detections occur every 10 minutes and should be available within FIRMS in approximately 20 to 30 minutes."
  - Inconsistencies (UNVERIFIED): the FAQ lists G16/G19 but we receive G18/G19 rows; version "1.0 NRT" in the FAQ vs
    `1.1NRT` received; the FAQ's GOES column names differ from the CSV; the area API page does not list `GOES_NRT`.
  - **Proposed mapping (lowest fire severity), for your confirmation:** only `G18`/`G19` rows with class 10, 11, 30 or 31
    → existing kind `fire`, **severity 1** (riskd unchanged: ≤ 10 km WATCH `POSSIBLE_FIRE_NEAR`, ≤ 30 km ADVISORY
    `POSSIBLE_FIRE_NEARBY`; never WARNING or EVACUATE, never blocks a route); `…FRP` rows and every other class dropped; a
    GOES detection within ~2 km and 30 min of a VIIRS detection is not added again. Worker: GOES_NRT per tile like VIIRS
    (2 transactions per tile, 5-min cache → +8 transactions per tile per 10 min; one car ≤ ~370 per 10 min, 7 % of the limit).
    HMI: "Possible fire seen by weather satellite (GOES) · {age} ago" with the caveat "Weather-satellite fire signals are
    coarse (about 2 km) and can be false alarms." Effort about 1 day. If not confirmed, GOES stays out of the submission.
  - **As implemented (2026-12-04):** as proposed, with these details. The HMI headline is "Possible fire … km from you",
    the label "Possible fire from a geostationary satellite · provisional, unconfirmed", and the time row "Geostationary
    satellite (provisional): … ago". The budget is 3 products × 2 refreshes × 2 = 12 transactions per tile per 10 min;
    one car ≤ 300 per 10 min (6 %). The "+8 per tile" above was wrong: GOES adds 4 per tile per 10 min. The source is
    optional: riskd does not require it, so a Worker without it does not degrade live mode. An error status does, like any
    source. Live only: the Dec 2 fixtures and the Chelan recording say "not in this recording".

## 6. Recommendation before the Dec 12 freeze (written 2026-12-04, before the decisions)

The order follows value for the demo and safety per day of work.

1. **Cut our own delay** (½ day; no rules impact):
   - Lower the Worker FIRMS cache from 15 min to 5 min. The cost is 2 transactions per tile per 5 min, far below the 5,000 per 10 min limit.
   - Keep hazardd at 5 min.
   - A new URT detection then reaches the car in about **10 min** worst case instead of about 20.
   - Needs one Worker deploy (you).
2. **NIFC incident reports + BC Wildfire Service points** (1½ days):
   - **Why:** this is the fastest way to learn about a *new* fire from people on the ground. US records appear minutes after discovery, at any hour and under cloud.
   - **Rules impact:** reported incidents are not satellite detections. A new kind `fire_report` should **ship in riskd first**, with its own rules row, decided by the team or by you under the approved principles. My proposal:
     - wildfire reports (WF/CX) at fire severity 2: 10 km WARNING, 30 km WATCH, route-ahead 5 km WARNING;
     - prescribed burns (RX) at severity 1 (POSSIBLE_FIRE …);
     - **never EVACUATE** from a report alone, because the point is the origin, not the fire edge.
   - Then the Worker adapters (`wfigs_incidents`, `bcws`), fixtures, coverage matrix and HMI.
3. **GOES through FIRMS** (1 day, **only after** the confidence values are documented):
   - **Why:** it fills the hours between polar passes, especially at night and in the East where URT is absent.
   - **Rules impact:**
     - Treat it as the existing kind `fire` at **severity 1** (low confidence, POSSIBLE_FIRE_NEAR within 10 km). No riskd change is needed.
     - Severity 2 should not be used until the confidence codes are confirmed. A false GOES alarm must never give WARNING.
     - The HMI must not label it as a polar-satellite fire.
   - **Stop condition:** if the FIRMS docs don't define GOES confidence by Dec 8, drop it for this submission.
4. **Not before the freeze:**
   - raw GOES from AWS (NetCDF/HDF5 decoding, about 3 min latency, several days of work and risk);
   - CWFIS active fires (daily);
   - LANDSAT_NRT (few scenes, hours old);
   - NGFS (no open feed confirmed).

**HMI wording per source** (EN; FR/ES to be translated with the same structure):

| Source | Headline / detail line | Caveat line |
|---|---|---|
| FIRMS VIIRS (URT/NRT) | "Fire detected by satellite · {age} ago" (current) | current satellite caveat |
| GOES via FIRMS | "Possible fire seen by weather satellite · {age} ago" | "Weather-satellite fire signals are coarse (about 2 km) and can be false alarms." |
| NIFC incidents (WF/CX) | "Fire reported by fire agencies · reported {age} ago" | "Reported location is where the fire started, not its current edge." |
| NIFC incidents (RX) | "Prescribed burn reported · {age} ago" | "Planned burn managed by fire agencies." |
| BC Wildfire Service | "Fire reported by BC Wildfire Service · updated every 2 hours" | same as NIFC incidents |
| CWFIS active fires (if added later) | "Fire reported by Canadian agencies · updated daily" | "Daily list: new fires may not appear yet." |

None of the recommended sources needs a new key or an agreement. FIRMS uses the existing MAP_KEY; NIFC, BCWS, CWFIS and NOAA AWS need none.
