# Known limitations — Kahu Ola Drive (prototype)

Plain-language summary for the team, the tutorial and the Devpost write-up. **This is a hackathon prototype. It must not be
used for real driving decisions. Official evacuation orders always take priority.** Based on the safety verification pass
of 2026-12-02 (docs/SAFETY_REQUIREMENTS.md, docs/FAULT_MATRIX.md).

## What the system can and cannot know

- **Fire detections come from satellites.** They can be several hours old, can miss fires (clouds, smoke, time between passes),
  and their positions are approximate (about 375 m pixels). A detection is dropped 24 h after the satellite pass if not seen again.
- **Fire perimeters (Canada)** come from hotspot-derived areas updated once a day. An area counts as active for 7 days after
  its last detection.
- **Fire perimeters (US)** come from NIFC WFIGS: perimeters mapped by incident teams for fires not yet declared contained.
  Not every fire has a perimeter, a perimeter can be days or weeks old (older than 3 days counts as low severity), and
  NIFC removes records by its own rules. NIFC gives no warranty for these data.
- **Fires reported by fire agencies** (since kahuola-rules/4): US incident locations from NIFC/IRWIN (refreshed every 5 min)
  and, in Canada, **British Columbia only** (BC Wildfire Service, updated every 2 hours). A report is the point where the fire
  started, not its current edge, so it never gives "Evacuate" on its own; a large fire may reach beyond the distances used.
  Prescribed burns are shown as planned burns. US records include many small and planned fires; NIFC removes stale records
  by its own rules (small fires after 3 days without an update).
- **Smoke areas** are drawn by NOAA analysts several times a day. They show where smoke was seen from space, not air quality
  at ground level.
- **Weather alerts** are official (NWS, ECCC), but their shapes are simplified (see approximations) and US alerts are
  looked up through a coarse state table.
- **Air quality** comes from a limited number of stations. A station within 50 km stands for the whole area around it.
- **The real past event scenario** (docs/DEMO_DATA.md) **uses real hazard data recorded for 4 July 2026, 9:30 pm PDT; the
  vehicle drive is simulated.** It has no official alerts: NWS alerts are not in the recording (no archive with clear
  terms). The archived WFIGS perimeter is the fire's latest version (updated 7 July), so its shape may include later growth
  (the text says "archive version"). FIRMS uses the archived standard product, not the NRT product of live
  mode. AirNow keeps one snapshot per day (9 pm PDT). After the simulated vehicle turns back, the fire left behind is labelled
  "on your planned route" (kahuola-rules/5), and the road actually driven is checked too.
- **Data can be missing.** When a source fails, is partial, or is older than 15 minutes, the screen says so. It shows
  "unknown" instead of "no known hazard". It cannot know about hazards that no source reports.

- **G17 — Turning back (2026-12-04):** route rules look along the planned direction only. After the car turns back, the
  fire it leaves stays "on the route" (WARNING) until it is 100 km away by road, and hazards on the return road are
  judged only by distance from the car (can be one level lower). The HMI no longer says "ahead" in that case (D4); the
  logic fix is proposed (RULES_PROPOSAL.md P1), not implemented.
  **Closed 2026-12-04 by kahuola-rules/5 (D5, SR-20):** driving back, the route rules also cover the road actually driven;
  the fire left behind is labelled "on your planned route" and stays at its /4 level (riskd never lowers a level). Still
  open: the planned-route hazard keeps its level until it is 100 km away by road (dropping it would need a team decision).

## How decisions are made

- A fixed rules table turns hazard type, severity and distance into a level (NONE, ADVISORY, WATCH, WARNING, EVACUATE).
  The thresholds (2 / 10 / 30 / 80 km for fires, etc.) are engineering choices, not official guidance, and have not been
  validated with emergency managers.
- The system does not know about road closures, traffic, wind direction, fire spread, or the terrain.
- **Evacuation routes are chosen only from a few routes prepared in advance** for each demo area. There is no live road
  routing. "Clear" means no known fire or severe weather alert within 5 km of the route, ignoring its first 3 km. A route can
  be closed or dangerous for reasons the system does not know.
- **Official orders** (rules `kahuola-rules/3`): an NWS Evacuation Immediate or Tsunami Warning over the car gives EVACUATE by
  itself; an Evacuation Immediate area on the route ahead gives WARNING; their areas always block evacuation routes. Other
  official alerts follow their severity: "Unknown" counts as moderate, and NWS watches and outlooks (urgency Future, certainty
  Possible/Unlikely) count one step lower. Canadian evacuation orders and many local US orders (sent only to phones) are not
  received (docs/HAZARD_COVERAGE.md).
- **Evacuation routes only where driving away is the right action:** wildfire (route), evacuation, civil, tropical, volcano,
  flood, landslide (route, labelled "Not the official evacuation route"). For every other hazard (tornado, shelter in place,
  hazmat, winter, earthquake, flash flood, tsunami, wind, heat, thunderstorm, visibility, smoke, air quality, marine, other)
  the screen shows the safety instruction and no route. Our routes are not the official evacuation routes and know no elevation.
- Minor (severity 1) alerts over the car give no level, and information alerts (e.g. Child Abduction Emergency) keep their
  official severity (R6, R7 not planned).
- Rules /3, /4 and /5 were decided by the team under its approved principles and are awaiting the team's review (docs/RULES_PROPOSAL.md).
- The decision is deterministic and does not use AI. Wording on the screen comes from fixed templates.

## Approximations and their worst-case effect on a decision

| # | Approximation (where) | Worst-case effect on a decision |
|---|---|---|
| A1 | **1° tiles** (Worker request unit; hazardd corridor 90 km either side (rule reach 80 km + 10 km margin), look-ahead window 20 km back / up to 250 km ahead, shrunk to fit 64 tiles) | Hazards beyond the corridor or the window are not fetched. If the vehicle leaves the window (driving on, turning back, a position jump), hazardd fetches a new window after the jump is confirmed (two consecutive reads); until then the screen shows UNKNOWN "no hazard data for this area" (tested). A GPS that keeps jumping is rate-limited (at most 12 window fetches per 10 min). It never shows NONE for an area it has no data for. |
| A2 | **Country label** (Worker, coarse US/Canada border lines, ±~30 km) | None on decisions: the label is informational only; filtering uses tiles, and per-country source selection uses tile bounding boxes. |
| A3 | **Geometry simplification** (Worker: 50 m Douglas-Peucker on polygons; NWS zone shapes 100 m with islets < 200 m dropped; coordinates rounded to ~11 m) | Polygon edges can be off by ~110 m. "Inside an alert area" has a 0.5 km tolerance, so a vehicle just outside an area may count as inside, or vice versa within ~0.1 km. On a tiny island (< 200 m) inside a coastal alert zone, the vehicle is not counted as inside the alert. |
| A4 | **Route ahead = the planned route** (risk.c; exact closest approach) | Up to 5 km off the route, hazards are still judged against the planned route ahead. Beyond 5 km the route-ahead rules are skipped and the screen says "route ahead not checked"; only vehicle-distance rules apply then. Evacuation access legs are straight lines from the vehicle, not roads. |
| A5 | **Two distance models** (kgeo.c): great-circle on a sphere for point-to-vehicle distances; a local flat projection (111.32 km per degree of longitude, 110.574 per degree of latitude) for polygons and for the route ahead | The two disagree by about 0.1 %: about 15 m at the 15 km threshold. The flat projection is also < 1 % off within 300 km (±0.1 km at 10 km, ±0.3 km at 30 km). |
| A6 | **Pre-computed evacuation routes** (routes/*.options) | May recommend a route that is blocked by something not in the data, or that passes a hazard within its first 3 km (escape segment). If no route is clear it says "no clear route — best available". |
| A7 | **Vehicle shown at its progress along the planned route** (HMI) | If the vehicle is off the planned route, the car marker is drawn on the route, not at its true position. The decision itself uses the true position. |
| A8 | **Severity mapping** (Worker: FIRMS confidence, HMS density, NWS/ECCC categories, AQI bands → 0-4) | Coarse. For example, every "nominal confidence" fire detection counts the same, whatever its size. |
| A9 | **Feature lifetimes** (FIRMS 24 h, CWFIS 7 days, smoke analysis end + 12 h, AQI 3 h, alerts until their official expiry) | A long-burning fire that is not re-detected (e.g. under cloud) disappears after 24 h. |
| A10 | **NWS state table** (approximate state bounding boxes + 0.5° margin) | If the table is wrong for a tile, that state's alerts are silently missing. Untested gap G6. |
| A11 | **Data freshness thresholds** (configuration values: data stale after 15 min; riskd silent after 15 s; alertd after 6 s; link after 4-5 s) | Within these windows the screen may show data or a level that is up to that old. |
| A13 | **Coverage is checked per 1° tile** (risk.c): every tile within 80 km of the vehicle and within 16 km of the next 100 km of route must be in the data | A tile counts as covered if it is listed, even if one of its sources returned nothing (failed sources are flagged separately). Off the route by more than 5 km, only the 80 km vehicle radius is checked. |
| A12 | **Basemap** (Natural Earth 1:10 m, only demo areas) | Map context only; roads and towns are incomplete. No effect on decisions. |

## Independent review (2026-12-02)

A separate reviewer checked risk.c, riskd and alertd against the safety requirements. It verified 6 findings with its own test
programs and reported 7 more from reading. Fixed, one commit each with a test:
- a missing or wrong bounding box in the data could hide a fire at the vehicle (#1)
- unknown source statuses, missing source lists, missing tile lists and a missing data timestamp read as complete data (#2, #8)
- invalid hazard records were dropped silently (#3)
- NaN/Infinity and out-of-range numbers were accepted (#4)
- the route-ahead distance was sampled every 1 km and could miss a nearby alert area (#5)
- unescaped text could block an EVACUATE from being published (#6)
- a brief data gap skipped the de-escalation hold (configured 60 s) (#7)
- a failed reload kept old data marked fresh, and wall-clock steps stopped riskd's heartbeat (#8, #11)
- alertd could under-count deadline misses (#10)
- the initial placeholder said NONE, and the README rules table wording differed from the code (#13)

**#9 and #12 were approved by the team and fixed on 2026-12-02:** coverage of every tile the rules can reach (missing tiles →
"incomplete data", UNKNOWN when no threat is known), and off-route handling (more than 5 km off the planned route: route-ahead
rules skipped, route shown as "not checked"; evacuation options must also be reachable by a clear access leg). The demo
fixtures were re-recorded on 2026-12-02 with full corridor coverage.

## Robustness found and fixed in this pass

During the safety pass, six cases were found where the screen looked normal during a fault. All were fixed, and each fix
has a test: a dead alertd, a dead /dev/kahuola, failed or partial sources in the hazard data, a wrong system clock, and a
data age that stopped counting when hazardd died. Before M5, two more problems were fixed: grey (not green) when data is
unavailable, and reconnecting after the bridge restarts. Details: docs/FAULT_MATRIX.md and the git log.

## Recovery after a network outage

After the network comes back, hazardd only fetches again at its next automatic retry (configured: 30 s × number of failures, at most
120 s). A refresh in the first seconds after the link returns can still fail while the car's network gets its settings back.
The screen shows "data out of date" until then. Idea for the team: retry immediately when the network comes back.

- **G18 — Fixture mode trusts the bundle's coverage (release review E4, 2026-12-04):** in fixture mode (every demo scene)
  riskd does not require a tile list, a source list or a generated time. A recorded bundle with an empty `tiles` or
  `sources` field gives "no known hazard" instead of grey. Live mode requires all three. The recorded fixtures carry
  them, so the demo is unaffected. Closing it (applying the live checks in fixture mode) changes riskd's coverage
  decision and many synthetic test bundles. **Decision (owner, 2026-12-05): kept as a documented limitation.**

## Security limits of the prototype (release review, 2026-12-04)

- **Services run as root** on the QNX target. hazardd (remote data) and hmi-bridge (network input) do not drop privileges;
  `/dev/kahuola` and the log folder are world-readable on the target. **Planned after the hackathon** (owner decision
  2026-12-05): a dedicated user and group for the services, `/dev/kahuola` writable only by its writers, hmi-bridge
  read-only, and procmgr abilities for the scheduling priorities.
- **The screen link is not authenticated.** hmi-bridge accepts WebSocket upgrades only from its own page (Origin check)
  or from non-browser clients, but anyone who can reach port 8080 can read the vehicle state (route progress, alerts).
  QEMU forwards 8080 and ssh on 127.0.0.1 only (`qemu/run_target.sh`), so other machines on the network cannot reach it.
- **Bundles are not signed.** TLS (certificate and host name verified) is the only protection. A mis-issued certificate or
  a compromised Worker account could serve a valid-looking bundle with no hazards, which would read as "no known hazard".
- **The Worker has no rate limit.** Per-tile caching and a 64-tile cap limit the load, but a stranger can still use up
  the FIRMS quota for a few minutes; FIRMS then shows as degraded on every screen (never as safe).
- **Coarse location.** The 1° tiles requested for the road section ahead reveal the vehicle's area to about one tile,
  and the Worker sees the request's IP address.
- **Cloudflare Network Error Logging on the site.** Cloudflare adds `NEL`/`Report-To` headers to every response from
  `demo.kahuola.org` and `hazards.kahuola.org`; they were still sent on 2026-12-05 after the setting was turned off in
  the dashboard. Browsers then report failed requests (URL with the live page's tile ids, status, timing) to
  `a.nel.cloudflare.com`. The pages say so; the car (hazardd, libcurl) is not affected.

## Not yet verified

- Long runs (hours), power loss of the target, and the production 15-minute staleness budget end to end.
- Position privacy on the device: the recommended route line starts near the vehicle, and the screen server is reachable
  from the host network in this QEMU setup.
- **Supervision (M6):** a crashed or hung daemon is restarted, but the supervisor itself is not supervised; after 5 restarts in
  60 s (configuration values) a daemon is given up (the screen then shows the grey state). A restarted alertd (alone,
  or with kahuolafs) continues the alert on screen: same numbering, no second tone, and a pending de-escalation waits for
  its full hold again, counted from the restart, because the part already elapsed is not known (later, never earlier;
  fixed 2026-12-06/07). After a kahuolafs restart this relies on a RAM copy of the alert section, which a reboot of the
  target loses. A scene or system start (`kahuola-start.sh`) is deliberately fresh: no level is carried over (decided
  by the owner 2026-12-07). The PLMS backend is a stub until QNX confirms the documentation and licence.
- CPU starvation by a rogue high-priority process: the screen link can be cut (it shows "connection lost"); QNX 8.0 offers
  no documented group CPU guarantee.

## Proposed rules-table changes (for the team — NOT applied)

These are suggestions from the review; the current values are unchanged. Status of the hazard-category rules (R1-R7):
docs/RULES_PROPOSAL.md (all decided; item 1 below is R7, not planned; item 3 is partly answered by R3).

1. Weather alerts of severity 1 ("Minor", statements) produce no level even when the vehicle is inside. Consider ADVISORY inside.
2. Route-ahead distances (5 / 15 km over 100 km) do not depend on speed. Consider time-based thresholds (e.g. ETA < 10 min).
3. EVACUATE is only produced by a fire within 2 km or by an official Evacuation Immediate or Tsunami Warning over the car
   (R3). Extreme weather (severity 4) inside gives WARNING. Confirm this is intended
   (e.g. shelter-in-place events).
4. Low-confidence fire detections (severity 0–1) give at most WATCH within 10 km; consider whether repeated low-confidence
   detections should count more.
5. Air quality has no route-ahead rule; consider ADVISORY for hazardous AQI along the route ahead.
