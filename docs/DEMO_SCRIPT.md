# Demo script — Kahu Ola Drive (video ≤ 3 min, recorded on QEMU + browser)

Everything runs from one host script: `target/scripts/demo.sh` (run `demo.sh` alone for the list of commands).
Screen layout for the recording: browser at http://localhost:8080 (1280×720) on the left, a terminal on the right running
`demo.sh pane`, which shows the real `cat /dev/kahuola` of the target, formatted. A second terminal runs the scene commands.

Rules for the video:
- No timing figures on screen. The pane leaves out the deadline counters, the clock values and curl's error text.
- "Prototype — not for real driving decisions" and "Official evacuation orders take priority" are always visible on the HMI.
- **Real-event scene:** every screen says "Hazard data is real, recorded for July 4, 2026 at 9:30 PM PDT. The vehicle
  drive is simulated." Never call the system "real-time" or "instant".

## Before recording

```bash
cd target          # from the repository root
scripts/demo.sh preflight   # target, HMI, Worker, and the 15-tile Chelan recording
scripts/demo.sh dry-run     # every scene once with its checks (about 9 min); exit 0 = ready
```

## Scenes

| # | Video time | Command (terminal 2) | What the viewer sees | Say |
|---|---|---|---|---|
| 0 | 0:00–0:20 | (architecture slide) | — | "Location never leaves the car. QNX 8.0 on QEMU, the HMI in a browser." |
| 1 | 0:20–1:20 | `scripts/demo.sh us` | The quiet pill, then ADVISORY card, WATCH card with a tone, WARNING panel "Fire area … km ahead on your route" with "Recommended route: Turn back the way you came…", then EVACUATE near Chelan Falls. Event line on every screen. | "A real fire, the Chelan Hills Fire, recorded for July 4, 2026. The drive is simulated." |
| 1b | (cut) | — | On the way back: "Fire area … km away on your planned route" (never "ahead"); EVACUATE held for the configured 60 s hold, then WARNING | "Alerts step down only after a hold, so a flicker never reads as all-clear." |
| 2 | 1:20–2:00 | `scripts/demo.sh ca`, then the FR button | Canada, Vancouver → Kamloops (Dec 2 fixtures): ADVISORY → WATCH → WARNING "Feu détecté à … km de vous", in French | "Same pipeline in Canada, bilingual." |
| 3 | 2:00–2:40 | `scripts/demo.sh unplug` … `scripts/demo.sh kill-riskd` … `scripts/demo.sh plug` | Pane: hazards `source cache`, `online False`, and the alert still escalates. Then riskd killed: a short grey "cannot confirm", riskd restarted (restarts=1), the alert level kept. Then back online. | "Unplug the internet: the car keeps alerting from its cache. Kill the risk engine: the supervisor restarts it." |
| 4 | 2:40–3:00 | `scripts/demo.sh live` (10 s) then `scripts/demo.sh stop` | Today's live data for 10 s | "That was live data; the rest was recorded so the demo is repeatable." |

Scene 1 is one replay loop of 241 s (set by the track and the configured replay speed); the video uses cuts. **Always start it fresh** (`demo.sh us`): from the second loop
on, alertd holds the last level for the configured 60 s hold across the jump back to the start (by design), so the quiet start is only seen once.

`demo.sh resilience` runs scene 3 by itself with checks: unplug, a WARNING while offline, `slay riskd`, plug back.

## Expected results (written before the dry runs; checked by `demo.sh dry-run`)

**Scene 1, us (Chelan):**
- event data fresh within 20 s (check limit);
- the quiet pill first, then the levels in order NONE, ADVISORY, WATCH, WARNING, EVACUATE;
- never grey, unavailable or disconnected;
- ends at WARNING on the way back;
- the way back says "away on your planned route";
- nothing degraded, no tile uncovered.

**Scene 2, ca:**
- fixture data fresh within 20 s (check limit);
- ADVISORY, WATCH and WARNING seen within 160 s (check limit), with the HMI in French;
  - The check limit was first written as "within 100 s", which was wrong: the simulated drive reaches WARNING 2 min into the replay (304 km track at
    the configured ×60 replay speed). Corrected after the first dry run; the video uses a cut.
- never grey, unavailable or disconnected;
- all sources ok.

**Scene 4, live:** fresh live data within 30 s (check limit), not grey, from the network, nothing degraded. Today's level is whatever the
live data gives.

**Scene 3, resilience:**
- after unplugging, hazardd serves its cache marked offline;
- a WARNING still arrives while offline (within 160 s of the start, check limit; see scene 2);
- after `slay riskd`, ksupervisor restarts it and the threat is back;
- the alert level stays WARNING;
- after plugging back in, data is fresh from the network;
- the HMI never loses its connection to the car;
- a short grey "cannot confirm" while riskd is down is expected (fault matrix S5) and reported as INFO, not a failure.

**"Unplug" here means:** the target's internet is cut by removing its default route. The HMI link to the host stays up, as a
car screen wired to its head unit would. Cutting the QEMU NIC (`qemu/monitor.py 'set_link net0 off'`) would also cut the
HMI and ssh, because both share it.

## Dry-run results (pass/fail only)

| Date | Scene | Result |
|---|---|---|
| 2026-12-04 | ca (French HMI) | pass, 4/4 checks; first run failed one check because the 100 s expectation was wrong (see above) |
| 2026-12-04 | live | pass, 3/3 checks |
| 2026-12-04 | resilience | pass, 7/7 checks; no grey frame was caught during the riskd restart this time |
| 2026-12-04 | us (Chelan) | waited for the Worker deploy (15 tiles); after it, pass in 3/3 runs |
| 2026-12-04 | dry-run 3 (before rules/5) | Chelan 3/3 pass. Two checks failed: (1) ca "all sources ok", every run, because GOES is "skipped / not in this recording" in the Dec 2 fixtures; the expectation was out of date and now accepts that; (2) live "nothing degraded" once in 3. The check now prints the state on failure |
| **2026-12-04** | **M7 acceptance: `demo.sh dry-run 3` on the final build (rules/5, translated labels)** | **0 failures, 66/66 checks, 3 runs in a row, no manual fix.** No grey frame was caught during the riskd restarts |
