# Kahu Ola Drive — QNX target code (Phase 1, M2–M5)

```
common/     portable C (also unit-tested on the host): kjson (JSON tokenizer), kconf (config), corridor (route -> tiles,
            look-ahead window), summary (bundle validation + counts), kgeo (geometry), hz (bundle -> hazard geometry),
            risk (rules table + deterministic decision)
kahuolafs/  resource manager for /dev/kahuola
hazardd/    hazard data daemon (libcurl -> Worker -> on-disk cache -> /dev/kahuola)
riskd/      threat evaluation (simulated GPS x hazards -> threat level + evacuation route -> /dev/kahuola)
alertd/     deadline-bound alerting (SCHED_FIFO 63): threat changes -> alerts, own deadline monitoring
hmi/        hmi-bridge: WebSocket bridge /dev/kahuola -> car screen (multi-client, heartbeat)
web/        car-screen HMI: src/ (built into one offline page by scripts/build_hmi.py), data/ (Natural Earth basemap, labels),
            mock/ (recorded states for the mock feed), tests/ (node tests + headless harness)
tools/      kwatch: prints /dev/kahuola on every change, using ionotify · cpuhog: CPU load generator for tests
config/     hazardd*.conf / riskd*.conf: live Vancouver->Kamloops, BC fixture, Montana fixture, I-5 long-route test,
            Chelan Hills real past event (hazardd-chelan-event.conf + riskd-chelan.conf; docs/DEMO_DATA.md)
routes/     synthetic demo routes (public highway waypoints; not real trips) + *.options evacuation alternatives
gps/        synthetic GPS replay tracks (scripts/mktrack.py ROUTE OUT speed_kmh dt_s)
scripts/    deploy.sh (host), kahuola-start.sh / kahuola-stop.sh / offline-test.sh (run on the target)
tests/      unit tests (host gcc AND cross-compiled for the target) + fixture bundles from the deployed Worker (public data)
```

## Build, test, deploy

```bash
source ~/qnx800/qnxsdp-env.sh
cd target          # from the repository root
make test          # host unit tests (gcc), also under ASan/UBSan
make               # cross-compile for QNX x86_64 -> build/x86_64/ (git-ignored)
make deploy        # target must be running (SETUP.md §6); copies to /data/kahuola/{bin,etc,routes}
ssh qnx 'cd /data/kahuola/tests && ./test_main'                               # unit tests on the target
ssh qnx /data/kahuola/bin/kahuola-start.sh                                      # live, Vancouver -> Kamloops (supervised, M6)
ssh qnx /data/kahuola/bin/kahuola-start.sh /data/kahuola/etc/hazardd-montana-fixture.conf /data/kahuola/etc/riskd-montana.conf  # repeatable demo
ssh qnx /data/kahuola/bin/kahuola-start.sh /data/kahuola/etc/hazardd-chelan-event.conf /data/kahuola/etc/riskd-chelan.conf  # real past event*
ssh qnx cat /dev/kahuola
ssh qnx KAHUOLA_SUPERVISOR=none /data/kahuola/bin/kahuola-start.sh               # without supervision (ambient fault matrix)
ssh qnx /data/kahuola/bin/kahuola-stop.sh
```

Data delays: see docs/DETECTION_LATENCY.md ("Typical delay to the car"): e.g. satellite fire detections minutes to ~15 min
after a satellite pass, fire reports ≤ ~15 min (US), weather alerts ≤ ~7 min after publication. The system is not
described as "real-time" anywhere (wording rule).

\* **Real past event (docs/DEMO_DATA.md): the hazard data is real, recorded for 4 July 2026, 9:30 pm PDT (Chelan Hills Fire,
WA; FIRMS, NIFC WFIGS, NOAA HMS, AirNow archives; no NWS alerts); the vehicle drive on US-97 is simulated.** hazardd sends
`&event=us-wa-chelan-hills-2026-07-04` (fixture mode only) and refuses any bundle or cache of another scenario. Expected:
WARNING `FIRE_ON_ROUTE_AHEAD` (return to Wenatchee recommended) → EVACUATE `FIRE_AT_VEHICLE` near Chelan Falls → WARNING
on the way back (alert held 60 s). Verified on host and target (tests/test_risk.c, one full loop on QEMU).

Only our own binaries are copied. libcurl, OpenSSL and libsocket come from the target image at run time and are never stored in the repo.

## /dev/kahuola

- `cat /dev/kahuola` → one JSON line: `{"seq":N,"updated":"…","threat":{…},"hazards":{…}}`.
  Each `open()` reads a consistent snapshot; `lseek(fd, 0, SEEK_SET)` takes a fresh one.
- Writing needs root (node is `root:root 0644`). Each `write()` is one message: `threat <json-object>` (riskd, from M3) or
  `hazards <json-object>` (hazardd), at most 3 KiB. Anything else → `EINVAL`.
- `ionotify(…, _NOTIFY_COND_INPUT, …)` fires when the state changed since this open's last snapshot (see `tools/kwatch.c`).
- State is in memory only. After a restart, hazardd republishes from its disk cache within `status_s`, and riskd will republish threat.
  Under the supervisor, a restarted kahuolafs also restarts its dependants, which republish when they reconnect (M6, S6).
- Section `supervisor` (M6): written by ksupervisor on every change and every 30 s (configured), at most 1 KiB:
  `{"backend":"watchdog","services":[{"name":"riskd","state":"running","restarts":1,"heartbeat_kills":0,"up_s":42,"last_exit":"signal 9"},…]}`.
  The plan's `/dev/kahuola/supervisor` path is not possible because /dev/kahuola is a single file node; the status is a
  fourth section of the same snapshot instead (`cat /dev/kahuola`). alertd and the HMI ignore it.

## hazardd

1. Route file → **look-ahead window** [progress − `window_back_km`, progress + `window_ahead_km`] (progress = `threat.route_km`
   from riskd, 0 before riskd runs) → 1° tiles within `radius_km`, plus `padding_tiles` random tiles from the ring around the corridor,
   in random order (`shuffle_tiles = 1`). If the window needs more than 64 − padding tiles, `window_ahead_km` shrinks (10 % steps, ≥ 20 km).
   The window is refreshed early (common/winpolicy.c, tests/test_winpolicy.c) when the vehicle is outside it, within
   `window_margin_km` of either edge (not the route start or end), past its middle, or after a position jump of more
   than `window_jump_km`. The first position and every jump must be confirmed by `window_confirm_reads` consecutive
   reads, so a GPS glitch is ignored; at most one window refresh per `window_min_interval_s` and `window_max_refreshes`
   per `window_rate_period_s`. The progress is read every second. Until 2026-12-02 only "past the middle" triggered,
   and only while driving forward: turning back or the demo loop restart left the vehicle without data until the
   routine refresh. Only tile ids are sent; never a position.
2. `GET <worker_url>/v1/hazards?tile=…&mode=…` over HTTPS (certificate verified, https only, size cap `max_bytes`).
3. Valid bundle (schema `kahuola.hazards/1`) → atomic write to `/data/kahuola/cache/bundle.json` + `meta.json`. On failure the old cache stays.
   After a failure it calls `res_init()`, so DNS works again once the link is back (dhcpcd removes the nameserver while the link is down).
4. Publishes the `hazards` section: `state` fresh | stale | empty, `stale`, `online`, `source` network | cache | none, `age_s`, `last_success`,
   `last_attempt`, `request_tiles` ("corridor+padding"), `error`, plus bundle summary (`features`, `by_kind`, `max_severity`, per-source status).
   Starts by publishing the disk cache (offline-first). Republishes every `status_s`.
5. Refresh every `refresh_s`; after failures it retries after 30 / 60 / 90 / 120 s (configuration values; capped at `refresh_s`). `SIGHUP` refreshes now.

`hazardd -1` performs one refresh + publish and exits (exit 0 online, 3 failed); used for fixture tests.
The full bundle stays in the cache file for riskd (M3). `/dev/kahuola` carries only the status.

## Priorities

| process | priority | why |
|---|---|---|
| alertd | 63 SCHED_FIFO, memory locked | highest of our processes; owns the alert deadline |
| (QNX io-sock network stack) | 21 | system default on the image |
| hmi-bridge | 20 RR | alert delivery path; below the network stack it depends on |
| ksupervisor (M6) | 40 RR | above the services it watches, below alertd; it only waits in select() and spawns. Children get their own priority from services.conf, never 40 |
| riskd, hazardd, kahuolafs | 10 RR | kahuolafs serves each request at the caller's priority (QNX message passing), so alertd's reads/writes run at 63 |

## alertd (M4)

Woken by `ionotify` on /dev/kahuola (pulse at its own priority) and a `tick_ms` timer (riskd silence, missed notifications).
The policy lives in `common/alertpolicy.c` (pure, host-tested):

| situation | alert | priority / sound |
|---|---|---|
| level rises | ESCALATION, immediately (cancels a pending de-escalation) | EVACUATE/WARNING urgent+sound, WATCH caution+sound, ADVISORY info |
| level falls | after `deescalate_hold_s` (configured 60 s) at the lower level: DEESCALATION / ALL_CLEAR (highest level seen during the hold wins) | info, silent |
| same level again | suppressed; changed details → silent UPDATE | — |
| WARNING/EVACUATE persists | REMINDER every `reminder_s` (configured 300 s) | urgent+sound |
| riskd UNKNOWN (no data, data not covering the position, stale & no threat, no GPS) | DATA_UNAVAILABLE immediately; last known level stays shown (`last_known:true`) | caution+sound once |
| riskd silent > `threat_timeout_s` (configured 15 s) | DATA_UNAVAILABLE `RISKD_SILENT` | caution+sound once |
| data back | DATA_RESTORED immediately; a higher level → ESCALATION; a lower level keeps the last known level and starts the normal hold (configured 60 s) (a short data gap cannot skip it) | info |
| threat known, data stale | DATA_STALE notice, level unchanged | caution, silent |

**Deadline (configured: level change → alert ≤ 1 s).** For every threat write by riskd (heartbeats included), alertd measures from the
time kahuolafs stored it (`mono_ns.threat`, CLOCK_MONOTONIC) to the moment alertd finished handling it (alert published if needed).
Over `deadline_ms` = miss: counted, logged (`DEADLINE MISS #n`) and shown in the alert section (`deadline: {checked, misses}`).
Per-update timings go only to `timing_log` on the target and `~/kahuola-drive/internal/` on the host. These are **internal only, not for
publication** (QNX licence §4.6(i)), and git-ignored. `test_delay_ms` (test only) injects a delay to prove misses are detected.

Alert section: `id, epoch, kind, alert, priority, sound, level, last_known, data (ok|stale|unavailable), data_reason, reason,
pending_deescalation, message{en,fr,es}` (fixed templates), `route{id,label,status}`, `threat_seq`, `deadline_ms`,
`deadline{checked,misses}`, `recent[]` (last 5 alerts, so a screen that was disconnected can show what it missed).

**alertd restarts** (fixed 2026-12-06 and 2026-12-07; found while recording the video). An alert is `(epoch, id)`:
alertd numbers its alerts 1, 2, … within an epoch. A restarted alertd continues as the uninterrupted alertd would have
(`al_resume`, test_alert.c restart cases): it takes over its predecessor's alert section (same epoch and numbering, the
level shown, data state, a pending de-escalation with its highest level, the time of the last alert for reminders, the
recent alerts). The restart itself raises no alert and no tone. How much of a pending hold had passed is not known, so
the hold restarts in full: a level is lowered later than without the restart (by up to the part already elapsed), never
earlier. Escalation stays immediate.

Where the predecessor's section comes from:
- **alertd alone restarted:** the alert section still in `/dev/kahuola`.
- **kahuolafs restarted** (the supervisor restarts its dependants, alertd included): `/dev/kahuola` starts empty, so alertd
  resumes from the RAM copy of its alert section that it rewrites on every publish (`state_file`, configured
  `/dev/shmem/kahuola-alertd.state`, written in place since `/dev/shmem` has no `rename()`; lost on a reboot of the
  target). On screen: grey "Connection to vehicle system lost" with the level shown before as "last known" while
  hmi-bridge restarts (one grey tone), and the screen stays grey until the bridge's first fresh state. If riskd is not
  back yet, alertd reports data unavailable and the grey card keeps that level as "last known" (SR-2). Then riskd's
  level: higher → escalation immediately; the same → the level again, no tone; lower → the last known level stays shown and
  the full hold runs from when data came back. Grey is shown in between in every case; a lower level is never shown
  before the hold allows it. In S6 (target, parked at a WARNING) the screen was grey for about a second, then the WARNING
  panel again, no alert tone.
- **system or scene start** (`kahuola-start.sh`, `kahuola-stop.sh`): both delete the RAM copy, so a start is fresh: new
  epoch from 1, no level carried (the quiet start of each scene). A page left open across a scene start shows the new
  scene's levels as alertd raises them; it plays no second tone for the alert it was showing unless the level comes back
  higher (`alertTrack` in web/src/ambient.js; web/tests/tones.test.mjs).

Before the fixes, the screen kept the old, higher number after a restart and sounded on every update of the new alert,
and a restarted alertd showed riskd's level immediately, so a pending de-escalation skipped its hold.

## hmi-bridge (M4)

`GET /` serves `index_html`. `GET /ws` is a WebSocket: `{"type":"state","data":<snapshot>}` on connect and on every /dev/kahuola change
(select() on the resource manager), and `{"type":"heartbeat",…}` every `heartbeat_ms`. Up to 16 clients; a client that can't keep up is
dropped and reconnects. The test page reconnects with backoff and treats more than 4 s (configured) without a heartbeat as "connection lost".
It shows DATA UNAVAILABLE / stale states and the alerts missed while disconnected.

## riskd (M3)

Inputs, all local to the target: simulated GPS (`gps_replay`, "t_s,lat,lon,speed_kmh", interpolated, `replay_speed` multiplier),
hazardd's cache file, the `hazards` status in /dev/kahuola, the planned route and its `.options` file.
Every `tick_ms` it calls `risk_eval()` (common/risk.c): a **pure, deterministic function**. It has no I/O, no network, no randomness
and no AI. Expiry uses the bundle time in fixture mode, so frozen data gives the same answer forever.
Output: the `threat` section, written on every change plus a `heartbeat_s` refresh.

**Privacy:** the coordinates never leave riskd. They are not in /dev/kahuola or any log. riskd publishes `route_km` (progress
along the planned route, which hazardd uses for its window), distances to hazards, `off_route_km` and the recommended route
polyline (which starts near the vehicle). Nothing with the position leaves the target.

Rules (`kahuola-rules/5`, table in common/risk.c; /4 adds fires reported by fire agencies (D2), /5 the direction of travel (D5); /2 = /1 + R1 and R3 approved by the team 2026-12-02; /3 = full R1, R3 (a)/(d), decided by the team 2026-12-02 for the team's review; docs/RULES_PROPOSAL.md). Per hazard, the highest matching level wins. `V` = distance from the vehicle,
`R` = closest approach of the route in the next `lookahead_km`. Inside a polygon = 0 km.
Driving back (/5, SR-20): riskd infers the direction from its own `route_km` (≥ 1 km hysteresis; a jump > 20 km or off route
= unknown = forward behaviour) and then applies every `R` row to both the planned route ahead (`where: "planned_route"`) and
the road actually driven, i.e. the route behind in planned terms (`where: "route_ahead"`); the highest level wins.

| hazard | severity | rule → level |
|---|---|---|
| fire / fire perimeter | 2–4 | V ≤ 2 km EVACUATE · V ≤ 10 WARNING · R ≤ 5 WARNING · V ≤ 30 WATCH · R ≤ 15 WATCH · V ≤ 80 ADVISORY |
| fire (low confidence) / old perimeter | 0–1 | V ≤ 10 WATCH · V ≤ 30 ADVISORY |
| **fire report** (`fire_report`, /4): wildfire reported by fire agencies (NIFC/IRWIN, BC Wildfire Service), point at the origin | 2–4 | V ≤ 10 WARNING · R ≤ 5 WARNING · V ≤ 30 WATCH · R ≤ 15 WATCH · V ≤ 80 ADVISORY · **never EVACUATE** (`FIRE_REPORTED_*`) · blocks routes like a fire detection |
| fire report: prescribed (planned) burn | 0–1 | V ≤ 10 WATCH · V ≤ 30 ADVISORY (`PLANNED_BURN_*`) · no route rule, does not block |
| smoke | 3–4 | V ≤ 0.5 km (inside or within 0.5 km) WATCH · R ≤ 0.5 ADVISORY |
| smoke | 1–2 | V ≤ 0.5 ADVISORY (no route rule) |
| weather alert | 4 | V ≤ 0.5 WARNING · R ≤ 0.5 WATCH |
| weather alert | 3 | V ≤ 0.5 WATCH · R ≤ 0.5 ADVISORY |
| weather alert | 2 | V ≤ 0.5 ADVISORY (no route rule). Severity "Unknown" counts as 2 (R5, Worker); NWS urgency Future or certainty Possible/Unlikely lowers a known severity one step, minimum 1, not for R3 events (R4, Worker) |
| NWS Evacuation Immediate, Tsunami Warning (R3) | any | V ≤ 0.5 (inside) EVACUATE (EVACUATION_ORDER / TSUNAMI_WARNING), by event name alone · Evacuation Immediate only: R ≤ 0.5 WARNING (EVACUATION_AREA_AHEAD) · their areas always block routes |
| air quality | 4 / 2–3 | station V ≤ 50 km: WATCH / ADVISORY (no route rule) |
| smoke 0, weather 0–1, air quality 0–1 | — | produce no level |

Route (R1, /3): at WARNING or above the categories of the hazards at that level decide. Wildfire or no category: a route is
chosen from the pre-computed options. Evacuation, civil, tropical, volcano, flood, landslide: a route is chosen and flagged
`route.not_official` (HMI: "Not the official evacuation route"). Any other category: route status `NOT_APPLICABLE`, no route
action on the HMI. The most route-friendly hazard at the deciding level wins.

All thresholds are inclusive (≤). V = distance from the vehicle (great-circle for points, local projection for polygons; inside a
polygon = 0). R = exact closest approach of the route within the next `lookahead_km` (local projection). Severity must be an
integer 0–4; anything else is rejected and flagged (`invalid_features`).

Coverage (review #9): every 1° tile within the largest vehicle rule distance (80 km) and within the largest route rule
distance + 1 km (16 km) of the next `lookahead_km` of route must be in the bundle; otherwise `uncovered_tiles` > 0 and
`coverage` is listed in `sources_degraded` (UNKNOWN when no threat is known). hazardd's `radius_km = 90` fetches these tiles.

Off route (review #12): more than `off_route_km` (5 km) from the planned route → `off_route:true`, route-ahead rules and the
route coverage buffer are skipped, and the route status is `OFF_ROUTE`. Evacuation candidates are checked including the
straight access leg from the vehicle (`leg_km`).

Data honesty (never "no threat" by default):
- no bundle / no hazardd status → `UNKNOWN` `NO_HAZARD_DATA`
- bundle does not cover the vehicle's tile → `UNKNOWN` `NO_HAZARD_DATA_FOR_POSITION`
- data older than riskd's own `stale_after_s` (computed from `last_success`, so a dead hazardd is detected) → `data_state:"stale"`.
  The level is kept if a threat is found; otherwise `UNKNOWN` `STALE_DATA_NO_KNOWN_THREAT`.
- no GPS fix → `UNKNOWN` `NO_GPS_FIX`

Evacuation route (level ≥ WARNING): the current route, then each option in file order. The first whose next `lookahead_km`
(skipping the first `escape_km`) stays ≥ `safe_km` from every blocking hazard (fire sev ≥ 2, weather sev ≥ 3) is chosen →
`CURRENT_ROUTE_CLEAR` / `ALTERNATIVE`. If none is clear → `BEST_AVAILABLE` (largest clearance). Up to 30 polyline points.

Threat JSON (≤ 3 KiB): `level` (NONE | ADVISORY | WATCH | WARNING | EVACUATE | UNKNOWN), `reason`, `data_state` (fresh | stale | missing),
`data_age_s`, `rules`, `note`, `route_km`, `off_route_km`, `considered`, `hazards[]` (top 4: id, kind, severity, level, reason,
where, distance_km, along_km, eta_min), `route{id,label,status,min_hazard_km,polyline}`, `ts`.

`riskd -c conf -a lat,lon [-s fresh|stale|missing]` evaluates once and prints the JSON without publishing (tests, debugging).

## HMI (M5)

`make www` builds `build/www/index.html`: a single offline page (no external URLs) with an embedded Natural Earth basemap
(public domain) for the demo areas and the demo routes. `make test-web` runs the node tests.
- Develop without QEMU: `python3 scripts/mock_bridge.py --port 8090`, then open http://127.0.0.1:8090/ (replays recorded states;
  `--silence-after N` tests "connection lost").
- Headless check against any bridge: `node web/tests/harness.mjs http://127.0.0.1:8080 30 en`.
- The screen never receives the vehicle position: the car is drawn at `threat.route_km` along the planned route (`route_planned`).
- Grey whenever data is unavailable (never a level colour). Section ages from hmi-bridge detect a dead alertd/riskd.
  `state_available:false` means /dev/kahuola is gone.

M5 verification (2026-12-02): node tests pass. Mock feed: full alert sequence, map with car and fires, "connection lost" and
reconnect. Real bridge on QNX: full sequence, bridge kill/restart → "connection lost" then reconnect; riskd killed → grey
"Threat system not responding". Fixed during M5: truncated large HTTP replies, case-sensitive WebSocket headers, bind retry,
green banner while data unavailable, reconnect after a refused connection. **Human visual check: confirmed 2026-12-02** (Windows
browser, Vancouver → Kamloops demo loop: works as described).

### Ambient overlay (redesign, 2026-12-02; docs/HMI_AMBIENT_REQUIREMENTS.md)

Presentation only: `web/src/ambient.js` maps the existing view model (`model.js`, unchanged) to one of four overlay modes,
drawn over a **mock** infotainment screen (map, navigation card, media card, icon rail — not part of the product):
pill (no threat), card (ADVISORY; WATCH with a 10 px frame and one tone; or a minimized WARNING/EVACUATE), panel
(WARNING/EVACUATE: right 600 px, 18 px frame, sound) and grey (data unavailable or any fault: dashed border and frame,
reason, "last known" for ADVISORY+). "Details" (cards and panels) opens the former dashboard as the detail view (Back).
Design size 1280×720, scaled; Barlow / Barlow Semi Condensed bundled (web/fonts, SIL OFL 1.1); frame brightness in
`config/hmi-ui.conf`. Tests: `web/tests/ambient.test.mjs` (expected screen state per model state, F1–F16 mapping, contrast,
FR/ES fit). The harness prints the overlay mode (`OVERLAY mode/level/variant frame=…`).
`scripts/ambient-faults.sh [a|b|c]` (host, target booted and deployed) re-runs the fault matrix against the real bridge.

### Hazard categories (2026-12-02; docs/HAZARD_COVERAGE.md tier (a), presentation only)

Every hazard shows the **official name as issued** ("Official alert: Tornado Warning"; ECCC in French uses the official French
name; satellite/station data shows the source label) next to our category icon, name and one safety line
(`web/src/i18n_hazards.js`, EN/FR/ES). Categories come from the Worker (`hazard_category`); an unknown event shows the neutral icon and
"Read the official alert for instructions", never dropped. Where our route advice is wrong or risky for the category, the
safety line comes **above** the route action at the same size; the route action is still shown (hiding it is
docs/RULES_PROPOSAL.md R1, not approved). The detail view has a "What we monitor" button: monitored / partially / not
monitored per country with reasons and the live status and age of each source. Tests: `web/tests/category.test.mjs`.
Visual check without QEMU: `python3 scripts/make_category_gallery.py`, then
`python3 scripts/mock_bridge.py --port 8090 --states web/mock/gallery-states.jsonl --bundle web/mock/gallery-bundle.json --loop`
(synthetic MOCK alerts; levels hand-written, not from riskd).

## Supervisor (M6)

- **One manifest we own:** `config/services.conf` (format and behaviour in `common/supervisor.h`): path, args with
  `${HCONF}`/`${RCONF}`/`${ACONF}` from the start script, priority + policy, `restart = always | on-failure | never`,
  `max_restarts` per `restart_window_s`, `restart_delay_ms` (doubles per consecutive failure, max 10 s, reset after 30 s up; configuration values),
  `heartbeat_ms`, `depends`, `ready_path`, `log`.
- **Small C interface:** `sup_load`, `sup_start_all`, `sup_stop_all`, `sup_status`, `sup_restart`, `sup_heartbeat` (+ `sup_poll`
  for the backend loop). Daemons call only `sup_heartbeat()` in their main loop: one byte at most every 100 ms (configured) over a pipe
  the supervisor passes as `KAHUOLA_SUP_FD`; without a supervisor it does nothing.
- **Backend `watchdog` (default):** `ksupervisor` spawns with `posix_spawn` at the manifest priority, reaps with `waitpid`
  (SIGCHLD self-pipe), restarts by policy with back-off, kills a process whose heartbeat stops (hung or SIGSTOPped) and
  restarts it, restarts the dependants of a restarted service once it is ready (`/dev/kahuola` back), marks a crash loop
  FAILED after `max_restarts`, logs every change to `/data/kahuola/log/supervisor.log` and publishes its status in
  /dev/kahuola. SIGTERM stops everything (SIGKILL after 2 s, configured).
- **Backend `plms`:** a stub that refuses to start, until the official PLMS documentation and licence are confirmed (§7 a).
  The Phase 0 inferred syntax is not used.
- **Selection:** `KAHUOLA_SUPERVISOR=watchdog|plms|none` for `kahuola-start.sh` (`none`: the M5 launcher behaviour, used by
  the ambient fault matrix, where a killed daemon must stay dead).
- Heartbeat limits (configuration values): riskd 5 s (well inside alertd's 15 s riskd timeout), alertd and hmi-bridge 10 s, hazardd 60 s (a
  Worker fetch can block up to `timeout_s`). The supervisor itself is not supervised (KNOWN_LIMITATIONS).

## M6 verification (2026-12-02; expected results written before each run; pass/fail only)

Host and target unit tests (`tests/test_supervisor.c`, real child processes from `tests/sup_child.c`): manifest validation
(never half-applied), dependency order and `ready_path`, restart after crash and SIGKILL, the three policies, back-off
doubling and FAILED after `max_restarts`, heartbeat kill of a hung and of a SIGSTOPped child (a healthy one untouched),
dependants restarted with their dependency, manual restart, SIGKILL escalation on stop, spawn failure, backend selection. PASS.

`scripts/supervisor-faults.sh` on the QEMU target, during a WARNING (Vancouver -> Kamloops fixture, parked by a fire), the
screen recorded by the harness against the real hmi-bridge:

| # | Fault | Expected | Result |
|---|---|---|---|
| S1 | `slay riskd` during the alert (plan acceptance) | restarted, logged, WARNING panel never leaves the screen | PASS |
| S1b | `slay -s SIGKILL riskd` | same, logged as signal 9 | PASS |
| S2 | `slay -s SIGSTOP riskd` (hung) | killed at its heartbeat limit (configured 5 s), restarted before alertd's riskd timeout; panel stays | PASS |
| S3 | `slay hazardd` | restarted; panel stays | PASS |
| S4 | `slay alertd` | restarted; panel back within 5 s (configured budget); since 2026-12-06 also: same epoch, no alert tone; since 2026-12-07 the restart raises no alert (same number) | PASS (panel never left; same epoch and number, no tone) |
| S5 | `slay hmi-bridge` | restarted; panel back within 5 s (configured budget) | PASS (brief "connection lost") |
| S6 | `slay kahuolafs` | restarted, dependants restarted once /dev/kahuola is back; panel back within 5 s (configured budget); since 2026-12-07 also: alertd resumes from its RAM copy (same epoch, WARNING kept), exactly one grey tone | PASS (brief grey); before the dependant restart the grey lasted until hazardd's next status ("No hazard data"), fixed |
| S7 | riskd SIGKILLed every second | 5 restarts with back-off, then FAILED, not restarted; screen ends grey | PASS |
| S8 | `kahuola-stop.sh` | supervisor stops every service, nothing restarted, no process left | PASS |
| S9 | `kahuola-start.sh` again with the page left open (2026-12-06) | fresh /dev/kahuola, new epoch from #1; the same WARNING comes back with no alert tone; exactly one grey tone (2026-12-07) | PASS |
| S10 | `slay alertd` during a pending de-escalation (WARNING shown, WATCH pending; 2026-12-07) | WARNING kept until the full hold (configured 60 s) has run after the restart, never lowered earlier than without the restart; no alert tone; the lowering is silent | PASS (with the previous alertd: FAIL, lowered to WATCH immediately) |

Since 2026-12-06 every run also checks the tones the page starts (sound on in the harness): S1-S6, S9 and S10 play no
alert tone after the inject. Re-run on the target after the fixes of 2026-12-06 and 2026-12-07: all PASS.

## M4 verification (2026-12-01; expected results written before each run; pass/fail only — timing numbers are internal)

| # | scenario | result |
|---|---|---|
| S0 | unit tests incl. 24-step alert-policy script, host + target | PASS (410 checks) |
| S1 | Montana replay, 2 HMI clients: DATA_UNAVAILABLE → WATCH → WARNING → (hold) WATCH → ADVISORY; heartbeats raise no alerts | PASS; both clients identical; deadline 0 misses |
| S2 | riskd killed → DATA_UNAVAILABLE `RISKD_SILENT`, last known level kept; restart → ESCALATION | PASS |
| S3 | hazardd killed → riskd stale → DATA_UNAVAILABLE `STALE_DATA_NO_KNOWN_THREAT` (visible, not silence); restart → DATA_RESTORED | PASS |
| S4a | CPU load at riskd's priority (8 threads, prio 10) | PASS; alerts as S1, deadline 0 misses |
| S4b | CPU load above everything except alertd (prio 30) | alertd PASS (RISKD_SILENT raised, 0 misses). HMI did not receive that alert live (see findings) |
| S4c | same load, with `recent[]` | PASS; HMI recovered the missed DATA_UNAVAILABLE after reconnect, 0 misses |
| S5 | injected delay above the configured deadline (test only) | PASS; misses detected, logged and visible on the HMI |
| S6 | **done-when:** 10 min, looping replay + CPU load (8 threads, prio 10) the whole time, 2 clients | **PASS**: deadline-miss counter 0 (165 threat updates checked); both clients stayed connected (no reconnects) and received the same 30 alerts |

Findings:
- A process running above the network stack (io-sock, 21) starves the HMI link whatever hmi-bridge's priority is. The HMI shows "connection
  lost" within 4 s (configured; not silence), alertd keeps detecting and recording, and the screen gets the current state plus missed alerts on reconnect.
  The QNX 8.0 docs describe FIFO, RR and per-thread SCHED_SPORADIC budgets only; nothing documented guarantees CPU to a process group. Rule
  for Phase 1: nothing except alertd runs above priority 20. Any future high-priority helper should use SCHED_SPORADIC so it can't run away.
- Test tooling bug found and fixed: cpuhog's controller thread inherited the shell priority and was starved by its own prio-30 load. The VM had
  to be reset once. The controller now runs at load priority + 1.

## M3 verification (2026-12-01; expected results written before each run)

- **Unit tests** (`tests/test_risk.c`, 362 checks incl. M2): T1–T13 level/reason/route-status scenarios on real fixture data,
  D1 determinism (repeat + reversed feature order → identical bytes), R1 alternative route, R2 best available, window tests on
  I-5 LA→Seattle. **Pass on the host (gcc, also ASan/UBSan) and on the QNX target.**
- **Cross-platform determinism:** `riskd -a` at 4 positions → byte-identical JSON on host and target.
- **Montana replay (fixture):** UNKNOWN (no data yet) → WATCH → WARNING (route `CURRENT_ROUTE_CLEAR`) → WATCH → ADVISORY, as predicted.
- **Stale/missing on the daemon:** parked at Kamloops: NONE → (hazardd killed) UNKNOWN `STALE_DATA_NO_KNOWN_THREAT` → (cache deleted) UNKNOWN `NO_HAZARD_DATA`.
- **Look-ahead window (live, I-5 1 659 km, replay ×600):** windows [0,250] → [530,800] → [1138,1408] km, 14–17 + 4 tiles per request.
  When the vehicle outran the window → UNKNOWN `NO_HAZARD_DATA_FOR_POSITION` (never "NONE" for an uncovered area).

## M2 verification (2026-12-01, QEMU target)

- `kahuolafs`: read/snapshot, valid writes, invalid JSON / unknown section / missing section → `EINVAL`, non-root write → `Permission denied`,
  `kwatch` received one ionotify event per update.
- Fixture mode: request = exactly the 5 recorded tiles, 15 features, all sources `ok`. **Byte-identical** bundles across runs and with
  `tests/data/bundle_bc_corridor_fixture.json`.
- Offline (`scripts/offline-test.sh`; the host toggles `qemu/monitor.py 'set_link net0 off|on'`):

  | t (test schedule) | situation | /dev/kahuola hazards |
  |---|---|---|
  | 20 s | online | `fresh`, `online:true`, `source:network`, 21+4 tiles |
  | 45 s | unplugged, refresh failed | `fresh`, `online:false`, `source:cache`, error "Could not resolve host" |
  | 56 s | hazardd restarted while unplugged | cache loaded from disk, `source:cache` |
  | 100 s | still unplugged, data > `stale_after_s` (configured 60 s for the test) | `stale`, `stale:true` |
  | 125 s | plugged back in | `fresh`, `online:true`, `source:network` |
