# Devpost draft — Kahu Ola Drive (first draft, 2026-12-04)

> Draft for the team and the team. The wording rules hold:
> - **Prototype:** said plainly.
> - **Simulated:** the vehicle position; QEMU stands in for the car and a browser for the screen.
> - **Delays:** typical delays stated per source; never "real-time" or "instant".
> - **QNX:** no timing figures; PLMS only as the stub.
>
> Mapped to the Official Rules in [JUDGING_MAP.md](JUDGING_MAP.md). Still to check before submission: the QNX licence
> answers (the rules point entrants to free QNX Everywhere access; benchmarks: we publish none; PLMS: stub only).

## Submission form

- **Category:** Automotive & Mobility.
- **Bonus prizes** (judges consider every eligible submission): Best use of QNX-specific Technologies; Best Codelab /
  Tutorial (tutorial URL in its own field).
- **Repository:** https://github.com/kahuola/kahuola-drive (public, Apache-2.0 licence shown in About; organization "kahuola"). It holds the public
  export (`scripts/export_public.sh`), pushed before submitting.
- **Video:** public on YouTube, under three minutes ([VIDEO_SHOT_LIST.md](VIDEO_SHOT_LIST.md)). Link added at submission.
  Narration uses a synthetic voice.
- **Tutorial:** https://github.com/kahuola/kahuola-drive/blob/main/docs/TUTORIAL.md
- **Try it without QNX:** the replay site, https://demo.kahuola.org (recordings of runs on QNX 8.0 in QEMU, replayed by
  the real HMI page).
- **Try it live:** https://demo.kahuola.org/live/. Pick a place in the US or Canada and see what the car screen would show
  there, with live hazard data. It runs the same C decision code (`target/common/risk.c`) and alertd's policy, compiled
  unchanged to WebAssembly, in the browser. It is not the QNX system, and the page says so: the QNX system is shown in the
  replay and the repository. Prototype, not for driving decisions, do not use while driving. No route is planned there,
  so only the rules based on the distance from the car apply. Old, missing or refused data shows grey, never "no
  hazard". The place stays in the browser; only padded 1° tile ids are requested.
- **Images:** one per screen state (quiet pill, ADVISORY/WATCH card, WARNING/EVACUATE panel, grey "cannot confirm",
  "What we monitor"), each labelled as a recording with a simulated drive.
- **New project:** built during the submission period, starting on 30 November 2026.

## Tagline

Calm, honest hazard alerts for drivers in the US and Canada, from public data, on QNX 8.0. Prototype.

## Inspiration

Wildfire smoke, evacuation zones and severe weather increasingly cross the roads people are driving on. The information is
public, but it is spread over a dozen feeds, each with its own format and delay. A driver cannot check them, and a car
screen must not add panic or false comfort. We wanted to see how far a small, safety-minded pipeline on QNX, an operating
system built for cars and embedded devices, can go in turning public data into alerts a driver can act on, while saying
clearly what it does not know.

## What it does

- **Data:** pulls hazard data for the road ahead from public sources:
  - **Wildfire:** NASA FIRMS satellite detections, NIFC fire perimeters, fires reported by fire agencies (US) and the BC
    Wildfire Service, and provisional GOES geostationary detections;
  - **Smoke:** NOAA HMS; **air quality:** AirNow, Canada AQHI;
  - **Official alerts:** NWS and Environment and Climate Change Canada.
- **Rules:** a documented rules table judges each hazard by distance from the car and along the planned route, in the
  direction the car is really driving. It recommends a pre-computed evacuation route when one fits the hazard.
- **On screen:**
  - a quiet "Monitoring" pill;
  - an ADVISORY or WATCH card;
  - a WARNING or EVACUATE panel naming the hazard, its distance, the source, how old the information is and what to do;
  - English, French and Spanish.
- **Honesty:**
  - When it cannot confirm that the road is safe (stale or incomplete data, a service down, the connection lost, no
    GPS, off route), the screen turns grey and says so. It never shows a reassuring colour by default.
  - Possible fires from geostationary satellites are labelled provisional and unconfirmed. Fire reports are labelled
    "reported by fire agencies".
  - Every source's typical delay is listed on screen.

## Why QNX

Driver alerts belong on the car computer, and car computers are a market QNX already serves. A hazard alert system
there has to keep working when the rest of the system is busy or failing, and it must say so when it cannot. QNX 8.0
gives us the pieces for that directly:
- **Priority scheduling:** the process that raises alerts runs with SCHED_FIFO above our other processes; under a CPU hog
  at a lower priority, alerts keep arriving and alertd reports no missed deadline (pass/fail test).
- **Isolation:** each service is a separate process on the QNX microkernel, so a crash in one cannot corrupt another. The
  supervisor restarts the crashed service while the alert stays on screen.
- **One observable state:** a resource manager makes the car's whole state a device that any process, or a person with
  `cat`, can read, and that readers can wait on instead of polling.

## How we built it

- **On QNX 8.0 (in QEMU):** six small C services.
  - **hazardd** fetches 1° tiles over HTTPS with libcurl. It never sends the vehicle position.
  - **riskd** applies the rules to a **simulated** GPS replay.
  - **kahuolafs** is a QNX **resource manager** (`/dev/kahuola`) that holds the shared state and wakes readers with
    **ionotify**. Every open, read and write by the other services reaches it as a QNX message.
  - **alertd** runs with **SCHED_FIFO** at the highest priority of our processes. It raises alerts without waiting and lowers them only after a hold.
  - **hmi-bridge** pushes the state to the browser over a WebSocket.
  - **ksupervisor** starts everything in dependency order and restarts crashed or hung services (heartbeats). It sits
    behind a small interface; a PLMS backend exists only as a stub until documentation and licence terms are confirmed.
- **In the cloud:** a Cloudflare Worker normalises the public sources into one schema, caches them, reports each source's
  status, and can replay recorded data, including a real past wildfire.
- **Testing:**
  - about 2,000 C checks on host and target, plus fuzzing of the parsers;
  - boundary tests at every rule threshold, in both driving directions;
  - web and Worker test suites;
  - a fault matrix (18 cases) and supervisor scenarios (S1–S8, plus a SIGKILL variant of S1), all reported as pass/fail.
- **AI-assisted development:** Developed with AI coding assistance (Claude Code). The product uses deterministic,
  rule-based logic: no AI model makes alert or safety decisions.

## Evidence of QNX use

Where reviewers can verify that the project builds for and runs on QNX 8.0:
- **Build:** `target/Makefile` cross-compiles every service with `qcc -Vgcc_ntox86_64` (QNX SDP 8.0).
- **Resource manager:** `target/kahuolafs/kahuolafs.c`, with `resmgr_attach()`, `dispatch_create()`, the `io_read`,
  `io_write` and `io_notify` handlers, and `iofunc_notify_trigger()`.
- **Waiting without polling:** `target/alertd/alertd.c` uses `ionotify()` with a pulse; `target/hmi/hmi-bridge.c` uses
  `select()` on `/dev/kahuola`, which goes through the same notify handler.
- **Scheduling:** `target/alertd/alertd.c`, with `pthread_setschedparam(..., SCHED_FIFO, ...)` at priority 63
  (`target/config/alertd.conf`).
- **Supervision:** `target/supervisor/ksupervisor.c` and `target/common/supervisor.c`, covering dependency order,
  restarts and the heartbeat kill; the PLMS backend is a stub.
- **On the target:** the C tests run on QNX (`ssh qnx 'cd /data/kahuola/tests && ./test_main'`). In the video, `uname -a`
  shows QNX 8.0.0 in QEMU, and `pidin` shows alertd at priority 63 with FIFO scheduling and the services waiting in
  RECEIVE.

## Build and run on QNX 8.0

- **QNX:** QNX SDP 8.0, with a free QNX Everywhere licence.
- **Target:** the QNX 8.0.0 Quick Start image for QEMU (x86_64), run by `qemu/run_target.sh`.
- **Toolchain:** `qcc` with GCC 12.2.0 (`gcc_ntox86_64`).
- **Host:** Ubuntu 24.04 (WSL2 works).
- **Steps:** `source ~/qnx800/qnxsdp-env.sh`, then `cd target && make && make deploy`, then
  `scripts/demo.sh us`. Full steps are in the README §3, SETUP.md and the tutorial.

## Challenges we ran into

- **Saying "unknown" instead of "safe":** every source can fail, be stale or be partial. Making those cases visible
  without crying wolf took most of the design.
- **Data delays:** satellite detections arrive minutes to hours after a fire starts, depending on satellite passes.
  Fire-agency reports and geostationary detections fill part of that gap. We measured and documented the delays instead
  of promising speed.
- **Turning back:** our first rules only looked along the planned direction. After a driver turned back, the screen
  still said "ahead". We fixed the wording first, then the rules (kahuola-rules/5): the road actually driven is checked
  too, and a level is never lowered by the change.
- **Demo data that is honest:** live data is rarely dramatic on demo day. We replay a real past event (the Chelan Hills
  Fire, Washington, 4 July 2026) from the sources' public archives. Every screen says the hazard data is recorded and the
  drive is simulated.

## Accomplishments that we're proud of

- **QNX as the car's single source of truth:** the resource manager makes the whole state readable with `cat`. Every
  service, the screen bridge and the demo pane read the same device.
- **Deterministic by choice:** alert decisions come from a documented rules table with boundary tests, not from machine
  learning, so every level on screen can be traced to a rule.
- **Privacy:** the vehicle's coordinates never leave the car computer; the cloud sees only coarse 1° tiles of the road
  section ahead.
- **Resilience:**
  - unplug the internet, and alerts keep working from the cache, clearly marked offline;
  - kill the risk engine, and the supervisor restarts it while the alert stays on screen.
- **Documentation:** every rule decision is written down with its tests, for review by a safety-minded second person.

## What we learned

- QNX's resource manager and ionotify make a clean, observable heart for a small system. You can `cat` the whole state of
  the car, which made both debugging and the demo easier.
- Being exact about what you don't know ("cannot confirm", "provisional", "not in this recording") is a feature.

## What's next

- **Coverage gaps:**
  - official evacuation orders in Canada (no open machine-readable feed found yet);
  - earthquakes and landslides;
  - better geostationary detections.
- **Real vehicles:** a real vehicle position source, and a review with drivers and emergency managers.
- **Rules review:** the decisions recorded for the team's review, especially lowering the level for a fire left behind.

## Limits (stated plainly)

- **Status:** a prototype, not for real driving decisions; official evacuation orders always take priority.
- **What is simulated:** the vehicle position (a GPS replay along a public-domain road, time-compressed). The "car" is
  QEMU on a PC and the screen is a browser.
- **Not monitored:**
  - earthquakes, landslides;
  - in Canada also flash floods, tsunami and civil emergency alerts;
  - official alerts only as published by NWS and ECCC.
- **Typical data delays,** as published by each source plus our own delay (`docs/DETECTION_LATENCY.md`):

  | Source | Typical delay |
  |---|---|
  | Satellite fire detections (NASA FIRMS) | minutes after each pass, 3–4 passes a day (up to 3 h in some areas), plus up to 10 min |
  | GOES (provisional) | about 20–30 min, plus up to 10 min |
  | US fire-agency reports | refreshed every 5 min, plus up to 10 min |
  | BC Wildfire Service | every 2 h, plus up to 20 min |
  | Fire perimeters, US (NIFC WFIGS) | when mapped, plus up to 20 min |
  | Fire perimeters, Canada (CWFIS) | daily, plus up to 3 h 5 min |
  | Weather alerts | when issued, plus up to 7 min |
  | Smoke and air quality | several analyses a day (smoke) or hourly (air quality), plus up to 35 min |

- **The demo** uses recorded data (the Chelan Hills Fire, 4 July 2026, and recordings from 2 December 2026) so it can be
  repeated. Live data is shown briefly.
- **The live page** runs the decision code in the browser, not on QNX: no planned route, no QNX scheduling, supervision
  or vehicle link. It shows what the rules say for a place, not what a car on QNX would do while driving.

## Built with

QNX SDP 8.0 · QEMU · C (libcurl, OpenSSL from the QNX image) · Cloudflare Workers + KV · JavaScript (no framework) · Python
(tooling) · NASA FIRMS · NOAA/NWS · NOAA HMS · AirNow · NIFC WFIGS/IRWIN · ECCC MSC GeoMet · NRCan CWFIS · BC Wildfire
Service · USDOT BTS NTAD · Natural Earth
