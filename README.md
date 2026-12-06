# Kahu Ola Drive — hazard alerts on QNX 8.0 (prototype)

An in-car hazard alert pipeline: public hazard data (wildfire, smoke, air quality, official weather and civil alerts) for
the US and Canada, turned into calm, deadline-bound alerts on a car screen. It runs on **QNX 8.0 in QEMU** with a browser
as the car screen.

> **Prototype — not for real driving decisions.** Official evacuation orders take priority.
> - **Real:** the hazard data (public sources, live or recorded).
> - **Simulated:** the vehicle position, a GPS replay along a public-domain road.
> - **Stand-ins:** the "car" is QEMU on a PC, and the screen is a browser.

- **Architecture:** [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) ([picture](docs/architecture.svg)).
- **Demo:** [docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md) (runner `target/scripts/demo.sh`); demo data in
  [docs/DEMO_DATA.md](docs/DEMO_DATA.md).
- **Repository:** https://github.com/kahuola/kahuola-drive
- **Tutorial:** [docs/TUTORIAL.md](docs/TUTORIAL.md) (online: https://github.com/kahuola/kahuola-drive/blob/main/docs/TUTORIAL.md).
- **Honest limits:** [docs/KNOWN_LIMITATIONS.md](docs/KNOWN_LIMITATIONS.md), [docs/HAZARD_COVERAGE.md](docs/HAZARD_COVERAGE.md)
  (what is and is not monitored), [docs/DETECTION_LATENCY.md](docs/DETECTION_LATENCY.md) (typical data delays).
- **Rules and safety:** [docs/RULES_PROPOSAL.md](docs/RULES_PROPOSAL.md) (kahuola-rules/5),
  [docs/SAFETY_REQUIREMENTS.md](docs/SAFETY_REQUIREMENTS.md).

| Folder | What |
|---|---|
| `worker/` | Cloudflare Worker: one hazard API over the public sources, cache, recorded fixtures ([worker/README.md](worker/README.md)) |
| `target/` | QNX services (hazardd, riskd, alertd, kahuolafs, hmi-bridge, ksupervisor), the web HMI, tests ([target/README.md](target/README.md)) |
| `qemu/` | Scripts to boot the QNX 8.0 Quick Start image in QEMU (the image itself is not in the repository) |
| `docs/` | Architecture, demo, rules, safety requirements, limits |

## Quick start

Tested from a clean clone in a fresh folder on Ubuntu 24.04 (WSL2) with Node.js 22, 2026-12-04:
- **Clean clone:** all of step 1, and the `make` cross-compile of step 3, with no warnings.
- **Working copy:** `npm ci` (step 2), and `make deploy` and the demo commands (step 3). These were not repeated from the
  clone, because that would download wrangler again and overwrite the running target.

### 1. Without QNX and without any key (about 5 minutes)

You need `git`, `gcc`, `make`, `python3` and Node.js 22.

```bash
git clone https://github.com/kahuola/kahuola-drive.git kahuola-drive && cd kahuola-drive

# Worker: unit tests and the recorded fixtures (no network, no key, no npm install needed for the tests)
(cd worker && node --test test/*.test.mjs)

# QNX services built for the HOST: rules, boundary, alert policy, supervisor tests (normal and AddressSanitizer)
(cd target && make test)

# Parser fuzzing (AddressSanitizer/UBSan; FUZZ_ITERS sets the iterations)
(cd target && make fuzz FUZZ_ITERS=20000)

# Web HMI: builds the single page (build/www/index.html) and runs its tests
(cd target && make test-web)

# Replay site (site/README.md): recordings of runs on the QNX target, replayed by the real HMI page; no QNX needed.
# Deployed: https://demo.kahuola.org (replay) and https://demo.kahuola.org/live/ (Try it live)
python3 -I site/tools/build_site.py && node --test site/tests/*.test.mjs

# Public-release checks (docs vs code, licence and wording rules) and the demo pane formatter
python3 -I scripts/check_public.py
python3 -I target/scripts/test_demo_pane.py

# Look at the HMI without QNX: a mock bridge plays a gallery of SYNTHETIC alert scenes (made-up data, not a real event)
(cd target && python3 -I scripts/mock_bridge.py --port 8090 --states web/mock/gallery-states.jsonl --bundle web/mock/gallery-bundle.json --loop)
# then open http://localhost:8090 (Ctrl-C stops it)
```

Expected:
- every test run ends with `fail 0` or `0 failures`;
- the gallery cycles through quiet, ADVISORY, WATCH, WARNING and EVACUATE screens (the grey "cannot confirm" state is
  shown on QNX by the fault matrix, `target/scripts/ambient-faults.sh`);
- the EN / FR / ES buttons switch the language.

### 2. The Worker on your machine (optional)

```bash
cd worker && npm ci            # installs wrangler (dev dependency)
npm run dev                    # http://127.0.0.1:8787
curl 'http://127.0.0.1:8787/v1/hazards?tile=-120_47&mode=fixture&event=us-wa-chelan-hills-2026-07-04'
```

- **Recorded data needs no key:** fixture mode and the recorded Chelan Hills Fire event work without one.
- **Live data needs a free NASA FIRMS MAP_KEY:** put it in a `.env` file at the repository root as `FIRMS_MAP_KEY=…`. That file is
  ignored by git; never commit it.
- **Deploying the Worker:** requires your own Cloudflare account. Set the key with `npx wrangler secret put FIRMS_MAP_KEY`.

### 3. On QNX 8.0 in QEMU

You need QNX SDP 8.0 (installed in `~/qnx800`) and the QNX 8.0 Quick Start image for QEMU. Neither is in this
repository. To get them: create a myQNX account at https://www.qnx.com/account with the free QNX Everywhere
(non-commercial) licence, install QNX Software Center, then install SDP 8.0 and *QNX SDP 8.0 Quick Start Target Image
for QEMU* from it, accepting QNX's licence terms. [SETUP.md](SETUP.md) has every step, including an ssh key login: no
passwords in scripts.

```bash
source ~/qnx800/qnxsdp-env.sh
cd target && make            # cross-compiles for x86_64 QNX (build/x86_64/)
make deploy                  # copies binaries, configs, routes, the HMI page and tests to the target (ssh alias "qnx")
ssh qnx 'cd /data/kahuola/tests && ./test_main | tail -1'   # the same C tests, on QNX: "… 0 failures"
scripts/demo.sh preflight    # target, HMI, Worker and recordings reachable
scripts/demo.sh us           # the real-event scene; open http://localhost:8080
```

Scene commands, the `/dev/kahuola` pane, unplugging the internet and killing riskd are in
[docs/DEMO_SCRIPT.md](docs/DEMO_SCRIPT.md).

## Licence

Apache License 2.0 ([LICENSE](LICENSE)). Third-party fonts, basemap, road geometry and recorded data keep their own
licences, listed in [NOTICE](NOTICE). No QNX software is included; QNX SDP 8.0 and the Quick Start image are obtained
separately under their own licence.

## Data sources and attribution

- **Hazard data:**
  - NASA FIRMS (VIIRS NOAA-20/21; GOES provisional detections);
  - NOAA/NWS; NOAA NESDIS Hazard Mapping System; AirNow / US EPA;
  - National Interagency Fire Center (WFIGS perimeters, incident locations from IRWIN);
  - Environment and Climate Change Canada (MSC GeoMet); Natural Resources Canada (CWFIS); BC Wildfire Service. The
    Canadian sources are under their Open Government Licences.
  - Required statements: "Contains information licensed under the Open Government Licence – Canada." "Contains
    information licensed under the Open Government Licence – British Columbia." "Data Source: Environment and Climate
    Change Canada".
- **Road geometry:** USDOT BTS NTAD North American Roads (public domain).
- **Basemap:** Natural Earth (public domain).
- **Fonts:** Barlow and Barlow Semi Condensed, SIL Open Font Licence 1.1 (`target/web/fonts/OFL.txt`).

Full list with licences in [worker/README.md](worker/README.md).

## Publication rules this repository follows

- **QNX timing:** no QNX timing or benchmark figures; tests report pass or fail only.
- **No QNX files:** no files from the QNX SDP or the target image.
- **PLMS:** only as a stub backend that refuses to run.
- **No secrets and no personal data:** the vehicle's coordinates never leave the target. The Worker sees only 1° tile
  names for the road section ahead (plus random padding tiles in live mode), which reveal the area to about one tile.
- **Wording:** the system is never described as "real-time" or "instant"; each source's typical delay is stated instead.
