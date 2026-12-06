# Architecture — Kahu Ola Drive (prototype)

Kahu Ola Drive is a **prototype** in-car hazard alert pipeline on **QNX 8.0 running in QEMU**. It is not for real driving
decisions. What is real and what is simulated:

| Part | Real or simulated |
|---|---|
| Hazard data | **Real public data**: live, the Dec 2 recordings, or the recorded Chelan Hills Fire event (4 July 2026) |
| Vehicle position | **Simulated**: a GPS replay file on the target, along a public-domain road geometry, time-compressed |
| Car screen | A web page in a desktop browser standing in for the head unit (1280×720) |
| "Car computer" | QNX 8.0 in QEMU on a PC |
| Infotainment background (map, "Now playing") | A mock, labelled as such |

Picture: [architecture.svg](architecture.svg) (used as the intro slide of the video).

```mermaid
flowchart LR
  subgraph Cloud["Cloudflare Worker (kahuola-hazards)"]
    W["/v1/hazards?tile=…<br/>adapters: NWS, NASA FIRMS (VIIRS, GOES provisional), NOAA HMS, AirNow,<br/>NIFC WFIGS + incident reports, ECCC, CWFIS, AQHI, BC Wildfire Service<br/>KV cache per source/tile · fixture + recorded-event modes"]
  end
  subgraph QNX["QNX 8.0 target (QEMU)"]
    H["hazardd<br/>libcurl HTTPS<br/>requests 1° tiles only"]
    C[("cache/bundle.json")]
    R["riskd<br/>rules kahuola-rules/5<br/>simulated GPS replay"]
    D[["/dev/kahuola<br/>kahuolafs resource manager"]]
    A["alertd<br/>SCHED_FIFO, highest priority of our processes<br/>escalate now, lower after a hold"]
    B["hmi-bridge<br/>WebSocket server"]
    S["ksupervisor<br/>start order, restart, heartbeats"]
  end
  Browser["Browser = car screen<br/>ambient overlay + detail view<br/>EN / FR / ES"]
  W -- "hazard bundle (tiles)" --> H
  H --> C
  H -- "status" --> D
  C --> R
  R -- "threat (level, reason, route)" --> D
  D -- "ionotify" --> A
  A -- "alert" --> D
  D --> B
  C --> B
  B -- "ws://…:8080 (QEMU port forward)" --> Browser
  S -. "supervises" .-> H & R & A & B & D
```

## Data flow, step by step

1. **hazardd** turns the planned route into a corridor of 1° tiles (rule reach + margin), adds random padding tiles in
   live mode, and asks the Worker for them over HTTPS (libcurl, certificate verified). **The vehicle position is never
   sent**, only tile names. The bundle is cached on disk, so it survives a restart or a lost network.
2. The **Worker** fetches each public source, normalises it into one GeoJSON schema (`kahuola.hazards/1`, see
   `worker/docs/CONTRACT.md`), and caches it per source or tile. Every source reports `ok`, `cached`, `partial`,
   `stale`, `error` or `skipped`, so a missing source never reads as "no hazard". FIRMS is cached for 5 min and the
   others according to their own update rates.
3. **riskd** reads the simulated GPS fix and the cached bundle every tick, places the car on the planned route, and applies
   the rules table (`common/risk.c`) by vehicle distance and along the route. Since rules/5 it checks both directions
   when the car drives back. It also checks data age and coverage, and chooses an evacuation route from pre-computed
   options. It publishes the threat to `/dev/kahuola`; **the coordinates never leave riskd** (it publishes progress, distances
   and the recommended route line), and nothing with the position leaves the target.
4. **kahuolafs** is a QNX resource manager: one device holding the latest status of every service. Writers replace
   their section and readers get a consistent snapshot. `ionotify` wakes alertd and hmi-bridge when something changes.
5. **alertd** runs at the highest priority of our processes (SCHED_FIFO). It raises the alert level without waiting and lowers it only after a
   hold, so a flicker never reads as all-clear. It repeats and reminds, and it marks the data "unavailable" whenever
   riskd or hazardd go silent.
6. **hmi-bridge** pushes `/dev/kahuola` to the browser over a WebSocket, with a heartbeat. It also serves the page and
   the cached bundle (for the map).
7. **The HMI** shows a quiet pill (no known hazard), an ADVISORY or WATCH card, or a WARNING or EVACUATE panel. Whenever
   it cannot confirm safety (data stale or incomplete, a service silent, connection lost, no GPS, off route), it shows
   a **grey "cannot confirm"** state, never a level colour.
8. **ksupervisor** starts the services in dependency order and restarts them on a crash or a missed heartbeat. A
   service that keeps failing is marked FAILED and left down, and the screen goes grey. It sits behind a small
   interface: `watchdog` is our own implementation, and `plms` is **only a stub** that refuses to run until official
   documentation and licence terms are available.

## What is not monitored (honest limits)

See `docs/HAZARD_COVERAGE.md` and `docs/KNOWN_LIMITATIONS.md`. In short:
- **Not monitored:** earthquakes, landslides; in Canada also flash floods, tsunami and civil alerts (no open
  machine-readable feed was found).
- **Official alerts:** only those that NWS or ECCC publish.
- **Data delays:** every source has its own delay, listed in "What we monitor" and in `docs/DETECTION_LATENCY.md`. For
  example, a FIRMS satellite detection reaches the car minutes to about 15 min after the satellite pass, and passes are
  hours apart. US fire reports arrive within about 15 min, and weather alerts within about 7 min of publication. The
  system is not called "real-time" or "instant" anywhere.

## Licence and publication rules applied to this repository

- **QNX timing:** no QNX timing or benchmark numbers are published; tests report pass or fail only.
- **No QNX files:** no QNX SDP or target-image files are in the repository.
- **PLMS:** appears only as the stub backend.
- **No secrets:** none in the repository. The FIRMS key is a Worker secret, and locally it is in a `.env` file that git
  ignores.
- **Zero PII:** the vehicle's coordinates stay on the target. The Worker sees only 1° tile names for the road section
  ahead (plus random padding in live mode), which reveal the area to about one tile, and the request's IP address.
