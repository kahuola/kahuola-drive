# Hazard coverage audit — Kahu Ola Drive (prototype)

Status: **audit, 2026-12-02.** Update 2026-12-02: **tier (a) presentation part implemented** (a1 Worker `hazard_category`, a2 official
name + category icon/name/safety line on the HMI with the safety line above the route action where our advice is wrong or
risky, a3 "What Kahu Ola monitors" card). a4/a5: R1 (four shelter-type categories), R3 and R5 approved by the team (kahuola-rules/2); full R1 list, R3 route ahead and order areas blocking, R4 decided by the team 2026-12-02 for the team's review (kahuola-rules/3); R6/R7 not planned (docs/RULES_PROPOSAL.md). For scoping with the team before the Dec 12 feature freeze. Nothing in this
document changes the rules table; every rules change listed here needs the team's approval of the values.

Evidence: the recorded Worker fixtures (5 corridors, recorded 2026-12-02T11:06Z), one live Worker fetch (Montana US-93 +
Vancouver→Kamloops corridors, 30 tiles, 2026-12-02T15:24Z), the national NWS and ECCC active-alert lists and the NWS event-type
list fetched the same day, one test request per candidate source (§3), and the code (worker/src/adapters, target/common/risk.c,
target/common/hz.c, target/web/src).

> **Reading guide (2026-12-04):** sections 1 to 5 are the **audit snapshot of 2026-12-02** and describe the code *before*
> the changes it proposed. They are kept as the record of the decision and are **superseded** where they disagree with the
> code: NWS `Unknown` severity now maps to 2 (R5), urgency and certainty are used (R4), official orders can reach EVACUATE
> (R3), the HMI shows the official event name (a2), and the rules are now kahuola-rules/5
> ([RULES_PROPOSAL.md](RULES_PROPOSAL.md)). Section 6 (coverage matrix) is current.

## 1. What we received at the audit (snapshot, 2026-12-02)

### 1.1 How official alerts flow

| Step | NWS (US) | ECCC (Canada) |
|---|---|---|
| Fetch | `api.weather.gov/alerts/active?status=actual&area=<state>` for every state overlapping the tile. **No event filter**: every event type the API carries for that state is taken. | GeoMet `collections/weather-alerts/items?bbox=<tile>`. Meteorological alerts only (§1.4). |
| Geometry | alert polygon, else merged forecast/county/fire/public zone shapes. Marine zones are not resolved, so marine-only alerts (Small Craft, Gale, Hazardous Seas, Heavy Freezing Spray) never reach a road tile. | alert polygon |
| `kind` | always `weather_alert` | always `weather_alert` |
| `severity` (0–4) | CAP severity: Extreme 4, Severe 3, Moderate 2, Minor 1, **Unknown 1**. `urgency` and `certainty` are copied but **not used**. | warning 3, watch 2, advisory 2, statement 1; **red** risk colour → 4 |
| Kept in the bundle | `event`, `urgency`, `certainty`, `area`, `url`, headline text (EN), "Alerte NWS : <event>" (FR), "Alerta NWS: <event>" (ES) | `event` (alert name), `alert_type`, `alert_code`, `risk_colour`, area, EN/FR text, 600-character detail |

### 1.2 Rules applied at the audit (kahuola-rules/1; superseded)

| Severity | Vehicle inside the polygon (0.5 km tolerance) | On the route ahead (within 0.5 km) | Blocks an evacuation route? |
|---|---|---|---|
| 4 | **WARNING** "Extreme weather alert" | WATCH "Extreme weather ahead" | yes |
| 3 | WATCH "Severe weather alert" | ADVISORY "Severe weather ahead" | yes |
| 2 | ADVISORY "Weather alert" | — | no |
| 0–1 | — (no level) | — | no |

A WARNING triggers the evacuation-route choice (risk.c: level ≥ WARNING), and the HMI then shows the route action
("Stay on …" / "Take …"). EVACUATE is produced only by fire within 2 km; **no official alert can reach EVACUATE**.

### 1.3 How it was worded on the HMI at the audit (superseded by a2)

The HMI never shows the event name. For every official alert it shows the kind ("Weather alert"), the rule reason
("Extreme weather alert", "Severe weather alert", "Weather alert", "… ahead"), the distance, "issued N min ago", and for
WARNING the route action. The event name and official text are in the bundle the page already downloads (`/hazards.json`)
and the threat's hazard `id` equals the bundle feature `id`, so the page *could* look them up without any riskd change.

So a Tornado Warning, a Flood Warning, a Tsunami Warning and an Evacuation Immediate order all appear as
"Extreme/Severe weather alert", and an Extreme one comes with "Stay on US-93 north" or "Take <route>".

### 1.4 Event types seen

| Event type | Source | CAP severity / ECCC type | → severity → level inside | Seen in |
|---|---|---|---|---|
| Flood Warning | NWS | Severe | 3 → WATCH | fixtures, live national |
| Flood Watch | NWS | Severe (urgency Future) | 3 → WATCH | fixtures, live national |
| Flood Advisory | NWS | Minor | 1 → none | fixtures, live national |
| Coastal Flood Advisory | NWS | Minor | 1 → none | fixtures, live corridor, national |
| Winter Storm Warning / Watch | NWS | Severe | 3 → WATCH | fixtures, live national |
| Winter Weather Advisory | NWS | Moderate | 2 → ADVISORY | fixtures, live national |
| High Wind Warning / Watch | NWS | Severe | 3 → WATCH | live national |
| Wind Advisory | NWS | Moderate | 2 → ADVISORY | fixtures |
| Brisk Wind Advisory | NWS | Minor | 1 → none (marine) | live national |
| Dense Fog Advisory | NWS | Moderate / Minor | 2 → ADVISORY / none | fixtures, live national |
| Fire Weather Watch | NWS | Severe | 3 → WATCH | live national |
| Air Quality Alert | NWS | **Unknown** | 1 → none | live national |
| Special Weather Statement | NWS | Moderate | 2 → ADVISORY | live national |
| Frost Advisory | NWS | Minor | 1 → none | fixtures, live national |
| Beach Hazards Statement, High Surf Advisory, Rip Current Statement | NWS | Moderate / Minor | 2 → ADVISORY / none | fixtures, live national |
| Small Craft Advisory, Gale Warning/Watch, Hazardous Seas, Heavy Freezing Spray, Marine Weather Statement | NWS | Minor–Severe | marine zones, dropped (no road geometry) | live national |
| rainfall warning | ECCC | warning (yellow) | 3 → WATCH | fixtures, live corridor |
| snowfall warning | ECCC | warning (yellow) | 3 → WATCH | fixtures, live national |
| winter storm warning, wind warning | ECCC | warning (yellow) | 3 → WATCH | live national |
| fog advisory, blowing snow advisory | ECCC | advisory | 2 → ADVISORY | live corridor (fog), national |
| special weather statement | ECCC | statement | 1 → none | fixtures, live corridor |

Live national snapshot: 359 NWS alerts (26 event types), 252 ECCC alerts (7 types). It is early December, so no tornado,
hurricane, heat, flash flood or tsunami alert was active. Their mapping follows the same rules from their CAP severity.

### 1.5 Non-weather events through the NWS API

**Yes.** `api.weather.gov/alerts/types` lists 111 event types. Besides weather, they include Evacuation Immediate,
Shelter In Place Warning, Civil Danger Warning, Civil Emergency Message, Local Area Emergency, Hazardous Materials Warning,
Nuclear Power Plant Warning, Radiological Hazard Warning, Fire Warning, Earthquake Warning, Volcano Warning, Ashfall
Advisory/Warning, Tsunami Warning/Watch/Advisory, Avalanche Warning, Law Enforcement Warning, Child Abduction Emergency and
911 Telephone Outage. Because the adapter has no event filter, **any of these that NWS carries for a state already reaches
the bundle as a `weather_alert`**. Two caveats (details in §3.6):
- NWS carries a non-weather message only when the issuing authority sends it through NWS. Many local evacuation orders go
  out only through IPAWS/Wireless Emergency Alerts or local systems, so they never reach us.
- Their CAP severity decides the level. An Evacuation Immediate gives at most WARNING with "Extreme weather alert" wording
  and *our* pre-computed route, not the official one.

## 2. Hazard taxonomy

"Route guidance" means our single answer for WARNING and above: a pre-computed evacuation route ("Stay on …", "Take …").

| Category | US sources | Canada sources | Correct driver action (summary of official public guidance) | Our route guidance is… |
|---|---|---|---|---|
| Wildfire | FIRMS (monitored), NWS Red Flag / Fire Warning / Evacuation (monitored as weather_alert), WFIGS perimeters (monitored since 2026-12-02, `wfigs` source), fires reported by fire agencies (NIFC/IRWIN incident locations, `nifc`, since 2026-12-04); possible fires from GOES via FIRMS (`goes`, provisional, severity 1, live only, since 2026-12-04) | FIRMS, CWFIS perimeters (monitored); fires reported by BC Wildfire Service (`bcws`, BC only, since 2026-12-04); possible fires from GOES via FIRMS (`goes`, provisional); provincial evacuation orders (gap) | Follow evacuation orders; leave early along a route away from the fire; headlights on, windows closed. | **appropriate** (what it was designed for) |
| Smoke | HMS (monitored), NWS Dense Smoke Advisory | HMS (monitored), ECCC special air quality statements (§3.6) | Windows closed, air recirculation, slow down in low visibility. | not needed; "evacuation" wording is excessive |
| Air quality | AirNow (monitored), NWS Air Quality Alert | AQHI (monitored) | Recirculate air, limit exposure. | not needed |
| Flood (river, coastal) | NWS Flood / Coastal Flood Warning, Watch, Advisory | ECCC rainfall warning only; flood warnings are provincial (e.g. BC River Forecast Centre) (gap) | Avoid low roads; never drive through water ("Turn around, don't drown"). | **partly**: only if the route avoids the flood area; our straight-line access legs and pre-computed routes ignore terrain and water |
| Flash flood / debris flow | NWS Flash Flood Warning (CAP severity typically Severe → WATCH; Extreme, e.g. a flash flood emergency → WARNING) | ECCC rainfall warning (no flash flood product) | Move to higher ground immediately; never cross flowing water. | **wrong** as worded: "Stay on route" can lead along a flooded valley road |
| Tornado | NWS Tornado Warning (CAP severity typically Extreme → WARNING; not observed live) | ECCC tornado warning | Do not try to outrun it in traffic; get to a sturdy building; as a last resort, park out of traffic and get low. | **wrong**: shelter, not drive |
| Hurricane / tropical storm | NWS Hurricane / Tropical Storm Warning | ECCC hurricane / tropical storm warning | Evacuate *before* landfall if ordered, using official evacuation routes; do not drive in the storm. | **partly**: right idea, but must defer to official routes and timing |
| Winter storm / blizzard / freezing rain | NWS Winter Storm / Blizzard / Ice Storm Warning | ECCC snowfall, winter storm, blizzard, freezing rain warnings | Delay travel; slow down; if stranded, stay in the vehicle. | **wrong**: no evacuation; "delay or avoid travel" |
| Extreme wind | NWS High Wind / Extreme Wind Warning | ECCC wind warning | Slow down, watch for debris; high-profile vehicles avoid exposed roads. | not needed |
| Extreme heat | NWS Extreme Heat / Heat Advisory | ECCC heat warning | Never leave people or pets in the car; carry water; keep A/C on. | not needed |
| Tsunami | NWS (relays Tsunami Warning for coastal zones), tsunami.gov | provincial (EMBC) via NAAD / Alert Ready (gap) | Move inland or to high ground immediately; leave the car if traffic stops. | **wrong unless** the route leads inland/uphill; direction matters, distance does not |
| Earthquake | USGS feed (after the event; gap); ShakeAlert early warning only through licensed partners; NWS "Earthquake Warning" relay is rare | NRCan (gap) | Early warning: slow down, pull over away from bridges and overpasses, stay in the car. After: expect damaged roads. | **wrong** |
| Volcano / ashfall / lahar | NWS Volcano Warning, Ashfall Advisory/Warning (relay); USGS HANS (gap) | — (no monitored-volcano alerts on our routes) | Avoid driving in ashfall; lahar zones: move to high ground. | **partly** (lahar: route to high ground); ashfall: avoid travel |
| Landslide / rockfall | no national feed (NWS Flash Flood Warning text may mention debris flows) | DriveBC road events (not a hazard feed) | Avoid the area; follow road closures. | not applicable (we know no closures) |
| Civil emergency / evacuation order | NWS relay of Evacuation Immediate, Shelter In Place, Civil Danger, Civil Emergency, Local Area Emergency (partial); IPAWS/WEA (not available to us) | NAAD / Alert Ready (gap); provincial sites | **Follow the official order and its routes.** Shelter in place: get indoors, close vents. | **secondary at best**: evacuation → show the official text first, our route only as context; shelter in place → **wrong** |
| Hazmat / nuclear / radiological | NWS relay (Hazardous Materials, Nuclear Power Plant, Radiological Hazard Warning) | NAAD (gap) | Follow the order: shelter in place (vents closed) or leave upwind/crosswind. | **wrong or unsafe** (we know no wind or plume) |
| Other (law enforcement, child abduction, 911 outage, avalanche, marine) | NWS relay | NAAD | Information; avalanche: avoid the closed area. | not applicable; should not raise a driving alert level |

## 3. Candidate sources (one test request each, 2026-12-02)

One GET per source, generic User-Agent (no contact details, no vehicle data). Terms are from the official documentation
pages listed; items marked *unverified* could not be confirmed on an official page.

| Source | Endpoint tested | Result | Auth | Format | Update | Coverage | Terms of use |
|---|---|---|---|---|---|---|---|
| **USGS earthquakes** | `earthquake.usgs.gov/earthquakes/feed/v1.0/summary/2.5_day.geojson` | 200, 49 events M2.5+ (max 5.3); per event `mag`, `time`, `alert` (PAGER), `tsunami` flag, point | none | GeoJSON | every minute (`max-age=60`) | worldwide | US public domain; credit "U.S. Geological Survey". **After-the-fact** reports only. **ShakeAlert early warning is not an open feed**: signed USGS licence (pilot → licence to operate), WA/OR/CA only |
| **USGS volcano alerts (HANS)** | `volcanoes.usgs.gov/hans-public/api/volcano/getElevatedVolcanoes` (the old `hans2` path redirects to an empty response) | 200, 3 elevated: Great Sitkin ORANGE/WATCH, Kīlauea YELLOW/ADVISORY, Ahyi YELLOW/ADVISORY; volcano name, colour code, alert level, notice URL, **no area geometry** | none | JSON | on notice | US volcanoes (some unmonitored) | US public domain. USGS: these endpoints "may change without warning", documentation limited |
| **NIFC / WFIGS US fire perimeters** | `services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Interagency_Perimeters_Current/FeatureServer/0/query` (attributes only) | 200, 49 current perimeters (WI 15, OR 13, MT 7, …), all wildfire | none | ArcGIS REST (JSON/GeoJSON) | refreshed every 5 min (`max-age=300`); perimeter changes up to 15 min | US; not every fire has a perimeter | no explicit licence; credit NIFC; "no warranty… as to the accuracy". Metadata asks not to poll repeatedly with relative-date / `CURRENT_TIMESTAMP` filters (cache in the Worker as for the other sources) |
| **NIFC WFIGS Current Incident Locations** (2026-12-04) | `services3.arcgis.com/T4QMspbfLg3qTGWY/arcgis/rest/services/WFIGS_Incident_Locations_Current/FeatureServer/0/query` | 200, 536 incidents (165 WF, 371 RX), 97 fields; 456 WF/CX/RX recorded into the fixtures | none | ArcGIS REST GeoJSON | "refreshed from IRWIN every 5 minutes"; measured median 7 min discovery → record | US; small fires included; prescribed burns included (labelled planned) | public US government data, no warranty (item 4181a117dc9e43db8598533e29972015) |
| **BC Wildfire Service Fire Locations – Current** (2026-12-04) | `services6.arcgis.com/ubm4tcTYICKBpist/arcgis/rest/services/BCWS_ActiveFires_PublicView/FeatureServer/0/query` | 200; season's points, filtered to status ≠ Out (9 on 2026-12-04) | none | ArcGIS REST GeoJSON | "updated from the operational systems every two hours" | British Columbia only | Open Government Licence – British Columbia |
| **Canada NAAD (Alert Ready, Pelmorex)** | **not requested** (see below) | — | no key; LMD registration "encouraged"; terms **accepted by use** | CAP 1.2, CAP-CP profile, XML-signed | push (TCP streaming, RSS; host names in the LMD guide, *unverified*) | Canada, weather and non-weather (wildfire, civil emergency, tsunami, earthquake, hazmat, landslide, Amber…) | "as is"; redistribution, commercial use and alteration **not addressed** |
| **NOAA tsunami (tsunami.gov)** | `www.tsunami.gov/events/xml/PAAQAtom.xml` | 200; one Information Statement (M4.6 near Palmer AK, "NO tsunami danger"); epicentre point, no warning-area geometry in the Atom feed | none | Atom, CAP-TSU (signed) | on event | NTWC: continental US, Alaska, Canada; PTWC: Hawaii, Pacific, Caribbean | NWS public domain |

**NAAD stopped for your decision.** Its terms of use are accepted by use and Pelmorex encourages registering as a Last Mile
Distributor. That counts as an agreement under your instruction, so no request was sent. Please decide (with the team) whether we
accept the terms and register before anyone connects to it.

Other findings from the documentation:
- **NWS** requires a User-Agent (a key is planned) and asks for no more than one request per 30 s per resource (the Worker caches
  per state for 2 min). NWS CAP carries non-weather alerts **only when the issuing authority routes them to NWS**; the docs say
  NWS CAP "does not include all non-weather emergency alerts". The complete US all-hazards feed is the **FEMA IPAWS All-Hazards
  Information Feed: free, but needs IPAWS portal registration** (an agreement: not probed).
- **Tsunami warnings already reach api.weather.gov** (TSW/TSA are NWS event codes), with coastal zone geometry. So the
  NWS adapter already covers US tsunami alerts; tsunami.gov adds epicentre information but no road-usable areas.
- **ECCC GeoMet** is meteorological only (incl. tornado, hurricane, heat, coastal flooding, snow squall, and Air Quality
  Warnings, which replaced the special air quality statement). Licence: free, commercial use allowed, attribution "Data
  Source: Environment and Climate Change Canada", and **watches and warnings must be reproduced without altering content or
  intent**. Our category wording must therefore be *added* next to the official event name, never replace it.
- **Canada, non-weather:** BC "Evacuation Orders and Alerts" is an open ArcGIS FeatureServer (Open Government Licence – BC,
  updated continually, "reference only"); NRCan earthquakes have an Atom feed (after-the-fact; early warning goes only through
  Alert Ready); Alberta Emergency Alert has per-alert CAP files but no documented feed. All provincial intrusive alerts go
  through NAAD.
- No source states "not to be used as the sole basis for life-safety decisions"; all are "as is / no warranty".


## 4. Rules impact

| Change | Presentation only? | Why |
|---|---|---|
| Show the official event name ("Tornado Warning", "Evacuation Immediate") and a per-category icon and headline | **Yes.** The page looks the event up in `/hazards.json` by hazard id and maps event → category with a fixed table. Level, sound and frame unchanged. | Level and route are still decided by riskd |
| Show a per-category safety line ("Take shelter in a sturdy building", "Move to high ground", "Delay travel") **in addition to** the route action | Yes (fixed templates, like today's wording) | Adds information; removes nothing |
| **Replace or suppress** the route action for categories where it is wrong (tornado, shelter in place, earthquake, winter storm, hazmat, flash flood) | **No: decision logic.** | SR-13 says when a route is recommended. Should be done in riskd (route guidance per category) so the HMI and alertd agree. Needs a team decision. |
| Use NWS `urgency` / `certainty` (e.g. a Watch with urgency Future gives WATCH today, like a Warning) | No (riskd / Worker severity mapping) | Changes levels. Needs the team's values. |
| Map Evacuation Immediate / Civil Danger / Tsunami Warning inside the area to **EVACUATE** (today at most WARNING) | No: new rules rows | Changes levels. Needs the team's values. |
| Severity "Unknown" (e.g. NWS Air Quality Alert) → 1 → no level | No | Mapping change. Needs a team decision. |
| Event → category in the Worker (`category` property on `weather_alert`) | Data only, backward-compatible: hz.c ignores unknown properties | Safe to ship first |
| **New `kind` values** (earthquake, volcano, tsunami, civil) | No: riskd rules rows + hz.c kind list | **Order matters:** hz.c counts an unknown kind as rejected, so data would read as "incomplete" (grey everywhere). riskd must ship before the Worker emits a new kind. |
| WFIGS perimeters as `fire_perimeter` (existing kind, US) | Uses existing rules rows (same as CWFIS) | Changes what triggers existing levels. Approval of the source rather than new values. |

## 5. Effort and risk against the Dec 12 feature freeze

Days are working days for one developer, including tests and FR/ES. Freeze: Dec 12 (7 working days after today, Dec 3–11).

**(a) Categorise the alerts we already receive** — recommended for the freeze.

| Item | Effort | Risk | Needs a team decision? |
|---|---|---|---|
| a1. Worker: `category` on every `weather_alert` from a fixed event → category table (NWS 111 event types, ECCC types), unknown → `other`. Backward-compatible; fixtures re-recorded. | 0.5 d | low (hz.c ignores the property) | no |
| a2. HMI: show the official event name + category icon + category headline; per-category safety line *in addition to* today's route action; detail view lists the official text. Presentation only. | 1.5 d | low; ECCC licence → keep the official name verbatim | no |
| a3. HMI: coverage card in the detail view (§6.2). | 0.5 d | low | no |
| a4. riskd: route guidance per category (no evacuation route for tornado, shelter in place, hazmat, earthquake, winter storm, flash flood; show "take shelter" / "move to high ground" / "delay travel" instead). | 1 d + full regression | **medium**: decision logic, SR-13 change, boundary tests | **yes** (rules + SR-13) |
| a5. Rules: Evacuation Immediate / Civil Danger / Tsunami Warning inside → EVACUATE; use NWS `urgency` (Watch ≠ Warning); "Unknown" severity. | 0.5 d + regression | **medium**: changes levels | **yes** (values) |

**(b) New sources** — only one fits before the freeze.

| Item | Effort | Risk | Recommendation |
|---|---|---|---|
| b1. **Done 2026-12-02.** WFIGS US fire perimeters as `fire_perimeter` (existing kind and rules, like CWFIS) | 1–1.5 d (adapter, geometry simplification, 64-tile budget, fixtures re-recorded, coverage check) | medium: larger polygons and fixtures; perimeters can be days old | **yes, if time after (a)**; closes the main US wildfire gap |
| b2. BC Evacuation Orders and Alerts (ArcGIS, OGL-BC) | 2 d + new kind/category, riskd rows first | medium-high: new kind ordering, demo-area only | after the freeze |
| b3. NAAD / Alert Ready | 3–4 d (CAP-CP parsing, signature check, TCP or RSS polling in the Worker) | high; **terms decision pending** | after the freeze; document as not monitored |
| b4. USGS HANS volcano, USGS earthquakes, tsunami.gov | 1 d each + new kinds | low value for driving (no area geometry or after-the-fact); tsunami already via NWS | out of scope (c) |
| b5. FEMA IPAWS All-Hazards feed | registration + 3 d | needs an agreement | after the freeze |

**(c) Out of scope for the freeze — document as "not monitored"**: earthquake (incl. early warning: licensed), volcano and
ashfall beyond the NWS relay, landslide/rockfall, road closures, provincial flood forecasts, Canadian civil emergencies and
evacuation orders (NAAD / provincial), US local evacuation orders not relayed through NWS (IPAWS/WEA), marine alerts,
non-driving alerts (Amber/child abduction, law enforcement, 911 outage) — the last group should never raise a driving level.

Suggested freeze scope: a1 + a2 + a3 (presentation, ~2.5 d) now; a4 + a5 if the team approves the values by ~Dec 7; b1 if a
day is left. Everything else documented below.


## 6. Coverage matrix

### 6.1 Hazard × country

**Monitored** = a source we use covers it and the HMI handles it as that hazard. **Partially** = it reaches the bundle but
is handled as a generic weather alert (no event name, generic wording, route action that may be wrong), or the source
covers only part of it. **Not monitored** = no source we use carries it.

| Hazard | US | Canada | Why |
|---|---|---|---|
| Wildfire | **Monitored** | **Monitored** | FIRMS satellite detections both; perimeters: NIFC WFIGS (US, incident-mapped, added 2026-12-02) and CWFIS (CA, hotspot-derived); fires reported by fire agencies: NIFC/IRWIN (US) and BC Wildfire Service (BC only), added 2026-12-04 (kahuola-rules/4). Possible fires from GOES via FIRMS (geostationary, provisional, unconfirmed; at most WATCH), added 2026-12-04 (D3). Official evacuation orders: see civil emergency |
| Smoke | **Monitored** | **Monitored** | HMS covers North America |
| Air quality | **Monitored** | **Monitored** | AirNow / AQHI stations (no route-ahead rule) |
| Flood (river, coastal) | Partially | Partially | NWS flood alerts as generic weather alerts; Canada: ECCC rainfall/coastal flooding only, provincial flood warnings not monitored |
| Flash flood | Partially | Not monitored | NWS Flash Flood Warning generic; ECCC has no flash flood product |
| Tornado | Partially | Partially | received; at WARNING no route, the safety line "get into a sturdy building" (R1) |
| Hurricane / tropical | Partially | Partially | received; official evacuation routes and timing not known |
| Winter storm | Partially | Partially | received; at WARNING no route, "delay travel" (R1) |
| Extreme wind | Partially | Partially | received, generic |
| Extreme heat | Partially | Partially | received, generic |
| Tsunami | Partially | Not monitored | NWS relays tsunami alerts for US coastal zones; Tsunami Warning over the car EVACUATE, no route (R1/R3). Canada: provincial via NAAD |
| Earthquake | Not monitored | Not monitored | USGS/NRCan are after-the-fact; early warning only via licensed operators / Alert Ready |
| Volcano / ashfall | Partially (NWS relay only) | Not monitored | USGS HANS not integrated (no area geometry) |
| Landslide / rockfall | Not monitored | Not monitored | no national alert feed |
| Civil emergency / evacuation order | Partially | Not monitored | US: only orders relayed through NWS (not IPAWS/WEA-only); Evacuation Immediate over the car EVACUATE, on the route ahead WARNING (R3); route labelled "not the official route". Canada: NAAD/provincial not integrated |
| Hazmat / nuclear / radiological | Partially | Not monitored | NWS relay only; action (shelter/upwind) not modelled |
| Other (law enforcement, Amber, 911 outage, avalanche, marine) | Received or dropped, not a driving hazard | Not monitored | should not raise a driving level |

### 6.2 Proposal: coverage list in the detail view

A **"What Kahu Ola monitors"** card in the detail view (below the route card), static text from fixed EN/FR/ES templates,
no network:
- A country switch defaulting to the country of the current tile (bundle `country`), showing three groups with the shape
  language of the overlay: **✓ Monitored**, **◐ Partially** (with the one-line reason from §6.1), **✗ Not monitored**
  (with the reason, e.g. "Earthquake — no public warning feed").
- Under each monitored hazard, the live source status from the bundle (ok / cached / error / skipped) and its data age, so
  "monitored" never reads as "fine" when the source is down (same honesty rule as SR-10).
- A fixed footer: "Kahu Ola does not know about hazards no source reports. Official alerts and orders take priority."
- Reached from the detail view only (not on the pill), one tap from any alert ("Details").

