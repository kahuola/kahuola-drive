# Rules proposal: hazard categories — all decided (kahuola-rules/5); for the team's review

Status: 2026-12-02. R1 (part), R3 and R5 were approved by the team. The remaining items were **decided by the team under the team's
approved principles, for the team's review afterwards** (marked "the team" below). R6 and R7 are not planned. The proposal table
further down is the original text, unchanged.
Implemented in `kahuola-rules/3` (target/common/risk.c; tests target/tests/test_rules.c) and the Worker (R4, R5).

Categories come from the Worker (`hazard_category` on each feature, worker/src/categories.js). riskd reads it since kahuola-rules/2
(optional field: missing → the kahuola-rules/1 behaviour, i.e. the route is kept).

## Decisions

| # | Decided by | What is implemented | Tests |
|---|---|---|---|
| R1 | The team (tornado, shelter, hazmat, winter; /2) · **The team** (full list; /3 (b)) | Route guidance from the categories of the hazards at the deciding level (WARNING or above). **Route**: wildfire, or no category (fire detections, old data). **Route labelled "not the official route"** (/3 (c), the team): evacuation, civil, tropical, volcano, flood, landslide; riskd sets `route.not_official`, the HMI shows "Not the official evacuation route" under the route action and in the detail view. **No route** (status `NOT_APPLICABLE`, safety line instead): tornado, shelter, hazmat, winter, earthquake, flash flood, tsunami, wind, heat, thunderstorm, visibility, smoke, air quality, marine, info, other, and any unrecognised category (counts as "other"). Several hazards at the deciding level: the most route-friendly one wins (wildfire keeps the route, as approved in /2). | R1a-R1i, b (list), b1-b7, c (list), c1-c7 |
| R2 | **The team**: replaced by R1 | A tsunami warning gives no route at all (R1 full list). The interim relabelled route line ("not checked for high ground") now appears only if a route is still shown because a wildfire is at the same level; the panel shows the safety line and "Follow official tsunami evacuation routes and signs". An "inland / uphill" route attribute is not planned. | R3d, b1, b2; HMI "rules/3 tsunami NOT_APPLICABLE" |
| R3 | The team (inside; /2) · **The team** ((a), (d); /3) | NWS **Evacuation Immediate** and **Tsunami Warning** with the vehicle inside (0.5 km) → EVACUATE by event name alone. **(a)** Their areas always block in the route choice, whatever their severity (closes G13). **(d)** An Evacuation Immediate area within 0.5 km of the route ahead → WARNING `EVACUATION_AREA_AHEAD` (not for Tsunami Warning; on the planned route only, like every route-ahead rule). | R3a-R3j, a1-a7, d1-d8 |
| R4 | **The team** (Worker) | NWS severity one step lower when urgency is `Future` or certainty is `Possible` or `Unlikely`. Never to 0 (minimum 1), never below the R5 floor for Unknown severity (an Unknown severity stays 2), never for the R3 events. ECCC unchanged. The team's original proposal "certainty Unlikely → 0" is **not** used (never to 0). | worker "R4" (2 tests) |
| R5 | The team | "Unknown" severity is treated as moderate (2) for every category and never lowered below that (NWS Unknown / missing / unrecognised; ECCC unknown alert type). | worker "R5" |
| R6 | **The team: not planned, closed** | Not needed for the submission. Info and marine alerts keep their CAP severity (e.g. a Child Abduction Emergency inside the area gives a level and a tone; R1 gives it no route). Law Enforcement Warning stays `info`. | — |
| R7 | **The team: not planned, closed** | Not needed for the submission. Minor (severity 1) alerts inside the area still give no level (KNOWN_LIMITATIONS). | — |
| D2 | **The team** (2026-12-04, wildfire first; **kahuola-rules/4**) | New kind `fire_report`: fires **reported by fire agencies** (NIFC WFIGS current incident locations / IRWIN, BC Wildfire Service fire points). Reported wildfire or complex (severity 2): vehicle ≤ 10 km WARNING, route ahead ≤ 5 km WARNING, ≤ 30 km WATCH, route ahead ≤ 15 km WATCH, ≤ 80 km ADVISORY; blocks routes; wildfire category keeps the route. Prescribed burn (severity 1): ≤ 10 km WATCH, ≤ 30 km ADVISORY, no route rule, no blocking. **Never EVACUATE from a report alone** (SR-19). HMI: "reported by fire agencies", planned burns labelled as such, report time and source shown. | r1-r18, boundary oracle |
| D3 | **The team** (2026-12-04, wildfire first; Worker + HMI; riskd unchanged) | GOES through FIRMS, as proposed: only NOAA FDC rows (`G16`/`G18`/`G19`) with the documented classes 10/30 (good quality) and 11/31 (saturated) → kind `fire`, **severity 1** (at most WATCH `POSSIBLE_FIRE_NEAR` ≤ 10 km, ADVISORY ≤ 30 km; never WARNING/EVACUATE, never blocks a route); KCL/IPMA `…FRP` rows (scale undocumented) and other classes dropped; a GOES detection within 2 km and 30 min of a VIIRS detection dropped. New Worker source `goes` (optional: riskd does not require it; fixture/event modes "not in this recording"). HMI: "Possible fire from a geostationary satellite · provisional, unconfirmed", own time row and caveat, hollow amber ring on the map; never "Fire detected". Deadline Dec 8: met (implemented and tested Dec 4). | worker goes.test.mjs G1-G6, web goes.test.mjs GH1-GH5 |
| D1 | **The team** (2026-12-04, wildfire first; Worker) | FIRMS cache 5 min instead of 15 (a satellite detection reaches the car ≤ ~10 min after FIRMS has it). URT/RT and NRT copies of the same detection (same satellite, acquisition within 2 min, ≤ 100 m) count once, the NRT record is kept. Budget measured: 2 transactions per tile request, ≤ 200 per car per 10 min (4 % of 5000). | worker firms.test.mjs (3) |
| D4 | **The team** (2026-12-04; HMI only, riskd unchanged) | Interim wording after the car turns back: the HMI infers the direction of travel from riskd's `route_km` (1 km hysteresis; a jump > 20 km or no `route_km` = unknown). Driving back, a `route_ahead` hazard reads "… km away on your planned route" (direction-neutral) instead of "ahead"; reasons likewise. Levels, routes and sound unchanged. The logic fix is proposal P1 below (not implemented). | web heading.test.mjs R1-R4 |
| D5 | **The team** (2026-12-04, wildfire first; **kahuola-rules/5**) | Proposal P1 as written below: direction of travel inferred by riskd; driving back, the route rows run on both slices and the highest level wins (never lower than /4); `where: "planned_route"` for the planned slice, `route_ahead` for the road actually driven; the `route_km` search window follows the direction. Route choice unchanged. Closes G17; supersedes the D4 interim (the HMI's own guess is kept only for an older riskd without `threat.direction`). Polyline capped at 28 points so the worst-case threat still fits 3 KiB. | test_rules.c p0-p10, boundary reverse passes (1231 checks), Chelan km 140, web heading.test.mjs R5-R7 |

For the team's review: every row marked the team, in particular the R1 precedence rule (most route-friendly hazard wins, e.g. an
earthquake plus a flood warning keeps a labelled route) and the R4 floor of 1 instead of 0 for "Unlikely".

## P1 — Direction of travel in riskd (proposal 2026-12-04; **implemented as kahuola-rules/5, D5**; for the team's review)

**Problem.** riskd places the car on the planned route (`route_km`) and applies every route rule ('R') to the next
`lookahead_km` of the planned route **in the planned direction**. After the driver turns back, for example on the
recommended "turn back" route, two things go wrong:
1. **Over-warning and wrong wording (seen in the Chelan demo):** the fire the car is leaving stays
   `FIRE_ON_ROUTE_AHEAD` / WARNING until it is more than 100 km away by road, and the HMI said "ahead on your route".
   The HMI wording is fixed by D4; the level is not.
2. **Under-warning (found while writing this; not seen in a demo):** hazards on the road the car is really driving are
   only checked by the vehicle-distance rules ('V'). A fire 4 km from the return road, 20 km ahead, gives WATCH
   (`FIRE_NEARBY`, ≤ 30 km) where the route rule would give WARNING (≤ 5 km of the route ahead). The evacuation-route
   choice does check the option's path, but the level does not.

**Smallest safe fix (proposed):**
- **Direction:** riskd infers the direction from its own `route_km` with the same thresholds as the HMI: ≥ 1 km down the
  route = reverse, ≥ 1 km up = forward, a jump > 20 km or off route = unknown (forward behaviour). The `route_km` search
  window follows the direction: `[hint − 50, hint + 5]` in reverse instead of `[hint − 5, hint + 50]`.
- **Rules when reverse:** evaluate the 'R' rows on **both** slices and keep the highest level, as for any two rules today:
  - the planned slice ahead, unchanged, reported as `where: "planned_route"` (worded "on your planned route");
  - the reversed slice `[route_km − lookahead_km, route_km]`, traversed backwards, reported as `where: "route_ahead"` (truly
    ahead).
- **Why both:** the level can never be lower than today, so there is no new under-warning even if the direction is
  inferred wrongly, and the real road ahead is now covered. A wrong "reverse" only changes the wording; a wrong
  "forward" is today's behaviour.
- **Not proposed now:** dropping the planned slice in reverse, which would let the level fall as the car escapes. That
  lowers levels and needs a team decision.

**Rules impact.** Same rows and distances, applied to one more slice; a new `where` value `planned_route` (contract change
for the HMI; the HMI already has the wording). It changes outputs, so it is **kahuola-rules/5**. Levels can only rise
versus /4, and only while driving back.

**Tests to add:**
- direction unit tests: hysteresis, jitter at standstill, position jump, replay loop, off route → unknown;
- boundary tests: every 'R' row on the reversed slice below / at / above its threshold, and the max of both slices;
- the reverse search window (fast reverse movement, wrap at route start);
- the Chelan replay: the way back gives `planned_route` wording, and a synthetic fire near the return road gives WARNING
  (unit-test data only, never in the real-event scenario);
- the fault matrix and the full regression on host and target, including the riskd deadline under the second slice.

**Risk.**
- About twice the route-rule work per tick while reversing. Within the tick budget is to be confirmed on the target;
  pass/fail only is reported.
- A second `route_km` window could mis-locate the car on a route that doubles back on itself: tested with a loop route.
- A new `where` value: hmi-bridge passes it through, and the HMI shows the planned-route wording for it.
- **Estimate:** about 1 day including tests, after a decision.

## Proposed changes (original text, 2026-12-02)


| # | Topic | Current behaviour | Proposed behaviour | Reason |
|---|---|---|---|---|
| R1 | **Route action by category** | Any WARNING/EVACUATE runs the evacuation-route choice and the HMI shows "Stay on …" / "Take …", whatever the hazard. | riskd sets a route guidance per category of the hazard that decides the level: **route** for wildfire; **route, labelled "not the official route"** for evacuation, civil, tropical, volcano, flood, landslide; **no route** (new status `NOT_APPLICABLE`, HMI shows the safety line only) for tornado, shelter in place, hazmat, earthquake, winter, flash flood, tsunami, wind, heat, thunderstorm, visibility, smoke, air quality, marine, info, other. With several hazards at the deciding level, any wildfire keeps the route. | Driving an evacuation route is the wrong action for shelter-type hazards (tornado, shelter in place, hazmat), for earthquakes (stop away from bridges), winter storms (delay travel) and flash floods/tsunamis (direction to high ground matters, our routes know no elevation). Changes SR-13 wording. |
| R2 | **Tsunami route** | as R1 | no route until each pre-computed route carries an "inland / uphill" attribute; then route only if it leads inland | "Move to high ground" is direction-specific; distance-based clearance is meaningless |
| R3 | **Which events reach EVACUATE** | Only fire within 2 km (FIRE_AT_VEHICLE). Every official alert is at most WARNING (severity 4 inside). | *proposed:* **Evacuation Immediate** inside the area → EVACUATE; **Tsunami Warning** inside → EVACUATE (with R2: no route, "move inland"). Unchanged at WARNING: Shelter In Place (must not say "evacuate"), Tornado, Hazardous Materials, Civil Danger, Hurricane, Extreme Wind, Fire Warning. Route ahead: Evacuation Immediate area within 0.5 km of the route ahead → WARNING "Evacuation area ahead". | An official evacuation order for where the car is should be the strongest state; today it reads "Extreme weather alert". Tsunami Warning is an order to leave the zone now. |
| R4 | **Urgency and certainty (NWS)** | Ignored. A Flood Watch (Severe, urgency Future, certainty Possible) gives WATCH, the same as a Flood Warning (Severe, Expected, Likely). | *proposed:* lower the severity by one step when urgency is `Future` or certainty is `Possible`; certainty `Unlikely` → 0. Applied in the Worker's severity mapping (documented in worker/docs/CONTRACT.md), riskd unchanged. ECCC unchanged (watches already 2). | Watches and outlooks are "be prepared", not "act now"; equal levels blur the difference and over-alert. |
| R5 | **"Unknown" severity** | NWS `Unknown` → 1 → no level. Seen live: NWS Air Quality Alert. Non-weather relayed messages may also carry `Unknown`. | *proposed:* by category: evacuation, shelter, civil, hazmat, tsunami → **3** (never silent); air quality → 2; info → 0; everything else → 2. | A safety-critical order must never be dropped to "no level" because the sender left severity blank. |
| R6 | **Non-driving categories** | CAP severity applies: e.g. a Child Abduction Emergency (Severe) inside the area → WATCH with a tone; marine alerts are dropped only when they have no land geometry. | *proposed:* `info` and `marine` capped at severity 0: listed in the detail view, no level, no sound. **Decision needed** on Law Enforcement Warning (today `info`): it can concern road safety (e.g. an active threat on a highway). | Avoid alert fatigue from alerts with no driving action. |
| R7 | **Minor statements inside** (from KNOWN_LIMITATIONS, still open) | Severity 1 inside an alert area → no level. | *proposed:* ADVISORY inside for safety-relevant categories (flood, winter, visibility); others unchanged. | A Flood Advisory over the car is useful context, silent. |

## Implementation notes (written before approval; kept for reference)

- **Order of shipping:** riskd must read `category` before relying on it; hz.c already ignores unknown properties, so the
  Worker field is safe. New hazard *kinds* are a different matter (hz.c rejects unknown kinds → "incomplete data").
- **Tests to add:** boundary tests for every new row (below/at/above, inside/outside), route guidance per category, EVACUATE
  only for the listed events, urgency/certainty mapping, Unknown severity by category; fault matrix re-run.
- **Requirements touched:** SR-7 (rules table), SR-13 (route recommended only when appropriate for the hazard), new SR for
  "an official evacuation order inside the area is EVACUATE".
- **HMI:** with R1, the panel shows the safety line in place of the route action for `NOT_APPLICABLE`; the presentation is
  already in place (safety line first), only the action line would be dropped.
