# Demo data — Kahu Ola Drive

> **Real past event scenario: the hazard data is real, recorded for 4 July 2026, 9:30 pm PDT; the vehicle drive is simulated.**

Decision (the team, 2026-12-03): **hybrid**.
- **US wildfire:** one real 2026 fire-season event, recorded from the sources' public archives.
- **Canada and resilience:** the Dec 2 fixtures (`worker/fixtures/`), unchanged.
- **Live data:** shown for 10 s only.
- **Fallback:** if the event scenario were not solid by end of Dec 6, the demo would use the Dec 2 fixtures only.

## 1. The event: Chelan Hills Fire, Douglas County, WA — 4 July 2026

| | |
|---|---|
| Event id (Worker) | `us-wa-chelan-hills-2026-07-04` |
| Reference time (`as_of`) | 2026-07-05 04:30 UTC = **4 July 2026, 9:30 pm PDT** |
| Fire | Discovered 4 July 2026 00:29 PDT; perimeter mapped the same day (20:13 UTC); final size 9,805 ac; human-caused |
| Highway | The perimeter touches **US-97** at Chelan Falls (0.0 km, USDOT BTS NTAD road geometry) |
| FIRMS that day | 117 VIIRS NOAA-20/21 detections in the area on 4 July, 77 on 5 July, then 14, then none |

### Why this fire

Skillet and GANN were checked first. Both failed for the reasons in the table.

| Fire (2026) | Nearest demo route / major highway | Perimeter date usable? | Verdict |
|---|---|---|---|
| Skillet (MT) | 14 km from US-93 (our Montana route) | No: the archived perimeter was mapped 24 Nov, after containment (4 Sep) | rejected |
| GANN (CA) | 78 km from I-80, 38 km from I-5; nearest state highway 20 km | Yes (mapped the day after discovery) | rejected: not near a major highway |
| FOX (OR, 78,903 ac) | Touches I-84 | No: the polygon time is 4 h after discovery, but the record holds the final 78,903 ac | rejected: the shape cannot be dated |
| **Chelan Hills (WA)** | **Touches US-97** | **Yes: mapped the same day it started** | **chosen** |

Other 2026 fires checked near major highways (perimeter distance to the highway):

| Fire | Highway | Distance |
|---|---|---|
| Hastings (UT) | I-80 | 0.9 km |
| Twin Sisters (WA) | US-12 | 0.2 km |
| 4170 Tule Rd (WA) | US-97 | 0.0 km |
| Davis Coulee (MT) | I-90 | 2.0 km |
| Colwash (WA) | I-82 | 3.9 km |

Chelan Hills was preferred because it is the only fire that combines all three:
- a perimeter mapped the same day,
- FIRMS coverage on that day,
- a highway that runs through the fire area.

## 2. What is recorded (all public, no new key, no agreement)

| Source | Archive used | Rule so nothing after `as_of` is used |
|---|---|---|
| NASA FIRMS | VIIRS NOAA-20/21 **standard product** (`_SP`), area API with a date (the existing MAP_KEY) | 2 UTC days from the day before; detections after `as_of` dropped, older than 24 h dropped |
| NIFC WFIGS | 2026 year-to-date perimeters (no key) | discovered and mapped by `as_of`, not contained, controlled or out at `as_of` |
| NOAA HMS | daily smoke KML of the UTC day and the day before (no key) | smoke whose start time is after `as_of` dropped |
| AirNow | daily file archive, `reportingarea.dat` of 4 July (no key) | observations valid after `as_of` dropped (the file's last values are 9 pm PDT) |

**Not in this recording:**
- **NWS alerts:**
  - `api.weather.gov` keeps only recent alerts.
  - The Iowa State (IEM) archive was not used because its terms are unclear: "public domain" on the disclaimer page, "All rights reserved" in every page footer.
  - So the scenario has **no official alerts**, and the HMI says so.
- **ECCC, CWFIS, AQHI:** these sources are Canada only.

These sources are reported as `skipped` / `not_in_recording` with the reason. They never appear as "no hazard".

### Caveats of the archives (also on screen where it matters)

- **WFIGS:**
  - The archive keeps the **latest version** of each perimeter. The Chelan Hills record was last updated on 7 July, so the
    shape may include growth after 4 July. The feature text says "archive version 2026-07-07".
  - The final containment (100 %) is **not** shown, because it is not the value at `as_of`.
  - Other fires in the recording carry their own archive-version date.
- **FIRMS:** the standard product is the reprocessed, science-quality version of the NRT data the live system uses.
- **AirNow:** the archive holds one snapshot per day, the day's last values (9 pm PDT). That is why `as_of` is 9:30 pm.

Recording: 172 features (FIRMS 126, WFIGS 12, HMS 7, AirNow 27), 34 archive responses, 3.8 MB, 15 tiles. The replay
from the files is identical to the recording, and the bundle passes `validate.mjs`.
- **2026-12-04 extension (demo story A):** three tiles west of -122° were added for the drive from Skykomish.
  - Recorded with `record-event.mjs --extend`: the 28 earlier responses are kept byte-identical (sha256 in the
    manifest, checked by a test); only the 6 FIRMS responses of the new tiles were fetched.
  - The global sources (WFIGS, HMS, AirNow) are the same files; the new tiles add 4 FIRMS detections (near Bellingham)
    and 12 AirNow stations (Puget Sound).

## 3. The simulated drive

- **Route:** US-2 east from Skykomish over Stevens Pass, via Leavenworth and Cashmere to Wenatchee (km 0–111.5), then
  US-97 from East Wenatchee via Orondo and Chelan Falls to Pateros, 197 km in all.
  - Geometry from the USDOT BTS NTAD North American Roads, a US government work in the public domain.
  - Files: `target/routes/wa-us97-chelan.csv`.
  - **Why US-2 and not US-97 south (2026-12-04):** a quiet start needs a place more than 80 km from every real fire in
    the recording and more than 100 km by road from the Chelan Hills fire (the route-ahead look-ahead). On US-97 south of
    Wenatchee there are other real fires: three detections ~25 km south of Ellensburg and one near Moses Lake. The whole
    Ellensburg–Wenatchee road is within 80 km of a fire (WATCH at Ellensburg, ADVISORY elsewhere). US-2 west of
    Stevens Pass is the only approach that starts with no threat.
- **Option:** "Turn back the way you came (US-97 south, then US-2 west)", id `turn-back`, the only one.
  - It is the whole route reversed, so the label is right wherever the car is. Before the extension it was "Return
    south on US-97 to Wenatchee", which would be wrong on US-2.
  - The west-bank US-97A cannot be reached from this route, because there is no bridge before Chelan Falls.
- **Track:** `target/gps/wa-us97-chelan-100kmh.csv`, **simulated**, not a real trip.
  - From km 12 (US-2, east of Skykomish) east and north to km 164.5 near Chelan Falls, then back to km 102.5 (US-2
    west of Wenatchee), following the recommended route.
  - 214.5 km at 100 km/h, replayed ×32: **one loop is about 241 s**. The quiet start lasts about 20 s (km 12 rather
    than 18, 2026-12-04, so hazardd's first fetch after a fresh start does not eat it).
  - The 62 km way back (70 s) outlasts alertd's 60 s de-escalation hold, so EVACUATE is seen to step down to WARNING.
  - **From the second loop on**, alertd holds the last level for 60 s across the jump back to the start (by design), so
    the quiet start is only seen on a fresh start. The demo runner restarts the scene for each take.
- **Configs:** `target/config/hazardd-chelan-event.conf` (`mode = fixture`, `event = us-wa-chelan-hills-2026-07-04`) and
  `target/config/riskd-chelan.conf`.
  - hazardd refuses any bundle or cache whose event differs, so this scenario never shows another scenario's data.
  - This was tested against the Worker before the update: the Dec 2 bundle was refused and no cache was written.

## 4. Expected level sequence (written before riskd was run on this data) and results

No rules change. The look-ahead stays 100 km.

| Drive (km on the route) | Expected | riskd, host replay of the track (tick 0.5 s, ×32, as riskd) |
|---|---|---|
| 12 → ~30 (US-2) | NONE: every fire > 80 km away; the route ahead (100 km) does not reach the fire | NONE 0–20.5 s |
| ~30 → ~50 | ADVISORY `FIRE_IN_REGION` (Chelan Hills fire < 80 km from the vehicle) | from km 30.2 (20.5 s) |
| ~50 → ~60 | WATCH `FIRE_NEAR_ROUTE_AHEAD` (route ahead within 15 km of the fire) | from km 48.4 (41 s) |
| ~60 → ~162 | WARNING `FIRE_ON_ROUTE_AHEAD`, route ALTERNATIVE turn-back | from km 59.1 (53 s) |
| ~162 → turn at 164.5 → ~162 | EVACUATE `FIRE_AT_VEHICLE`, BEST_AVAILABLE turn-back | km 162.7, 169.5–174 s |
| way back | threat WARNING, riskd labels the fire `planned_route` (rules/5, direction reverse); the road toward Wenatchee has nothing within the route rows; the HMI says "on your planned route"; alert holds EVACUATE 60 s (alertd), then WARNING | WARNING from 174 s; alert WARNING from ~234 s |

- No tile uncovered and no source degraded anywhere on the track.
- The host test (`tests/test_risk.c`) checks 9 points: km 5 and 25 NONE, 40 ADVISORY, 55 WATCH, 70, 116.5, 151.5 and
  160.5 WARNING/ALTERNATIVE, 163.5 EVACUATE/BEST_AVAILABLE.
- **One expectation was corrected (2026-12-03):** at old km 49 (now 160.5) I first wrote `FIRE_NEAR_VEHICLE`. The model's
  tie-break was wrong: with equal levels, the smaller distance decides (risk.c). The level, WARNING, was right.

## 5. Running it

```bash
# needs the Worker with the 15-tile recording deployed (cd ~/kahuola-drive/worker && npx wrangler deploy):
ssh qnx /data/kahuola/bin/kahuola-start.sh /data/kahuola/etc/hazardd-chelan-event.conf /data/kahuola/etc/riskd-chelan.conf
# back to the Dec 2 demo:
ssh qnx /data/kahuola/bin/kahuola-start.sh /data/kahuola/etc/hazardd-fixture.conf /data/kahuola/etc/riskd.conf   # or: target/scripts/demo.sh ca
```

Re-recording (only if needed; reads the FIRMS key from `.env` in memory):
`cd worker && node scripts/record-event.mjs us-wa-chelan-hills-2026-07-04 [--extend]`. With `--extend`, the files already
recorded are kept byte-identical and only missing responses are fetched.

## 6. Attribution

- **Hazard data:** NASA FIRMS (VIIRS NOAA-20/21 standard product) · NIFC WFIGS (public US government data, no warranty) ·
  NOAA NESDIS HMS · AirNow / US EPA.
- **Road geometry:** USDOT BTS NTAD North American Roads (public domain).
- **Basemap:** Natural Earth 1:10m (public domain).

**Personal data removed (release review S4, 2026-12-05):** the Dec 2 AirNow file (`reportingarea.dat`,
`worker/fixtures/data/51195f4a….bin`) carried a county forecaster's signature with name and e-mail in one discussion
field. It now reads "Forecaster: [contact removed]"; nothing else changed (manifest `bytes` updated). The Worker test
`fixtures_pii.test.mjs` fails if any recorded file holds an e-mail address other than the agency role addresses, or a
forecaster signature.
