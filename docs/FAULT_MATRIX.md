# Fault matrix — Kahu Ola Drive (safety verification pass, 2026-12-02)

The expected HMI state for each fault was written down **before** testing (columns 2–3). The predicted current behaviour
(column 4) comes from reading the code before testing. Column 5 records the outcome once tested. "Normal-looking" means the
screen shows an ordinary level (e.g. green NONE or a stale threat) with no fault indication.
Timing: "within N s" and the "Within" column are configured design budgets (configuration values, never measurements; pass/fail only).

| # | Fault | Expected HMI state (requirement) | Within (configured budget) | Predicted before testing | Result |
|---|---|---|---|---|---|
| F1 | hazardd dies (data no longer refreshed) | data age keeps increasing on screen; after `stale_after_s` (configured 900 s): grey DATA UNAVAILABLE (no threat known) or level + "data out of date" (threat known) | 900 s + 1 s | **normal-looking**: the screen shows hazardd's last published `age_s`, which freezes when hazardd dies (riskd's own age is correct) | **Defect (partly observed: the header kept saying "fresh") → fixed** (37d325b): screen now uses riskd's data age/state; target test PASS (age keeps counting, grey + "stale" at the limit) |
| F2 | riskd dies | grey DATA UNAVAILABLE "Threat system not responding", last known level labelled | 16 s (configured) | OK (tested M4 S2, M5 R-c) | PASS (M4 S2, M5 R-c) |
| F3 | alertd dies | grey "Alert system not responding"; nothing frozen looks current | 6 s (configured) | **normal-looking**: the alert section freezes at its last value, and there is no alertd heartbeat | **Predicted defect → fixed** (41a72f5; not reproduced before the fix): alertd heartbeat + bridge section ages; target test PASS (grey "Alert system not responding" within budget) |
| F4 | hmi-bridge dies | "Connection to vehicle system lost" | 5 s (configured) | OK (tested M5 R-b) | PASS (M5 R-b, after the M5 reconnect fix) |
| F5 | kahuolafs (/dev/kahuola) dies | grey "Vehicle system unavailable" | 5 s (configured) | **normal-looking**: bridge heartbeats keep the connection "ok" with `state_available:false`, which the page ignores | **Predicted defect → fixed** (6301332; not reproduced before the fix): target test PASS (grey "Vehicle system unavailable" within budget) |
| F6 | network to the Worker down | source "cache", data age increasing; stale after 900 s | 900 s (configured) | OK for riskd; screen age has the F1 defect | **PASS** (2026-12-02, corrected test: absolute paths, target-side timeline; `stale_after_s` shortened to 60 s): offline → `online:false`, source cache, data still fresh at 48 s; at 86 s `data_state:stale`, alert DATA_STALE with ADVISORY kept; page showed [STALE] "Hazard data is out of date". Recovery waited for the next automatic retry (a refresh 3 s after link-up failed DNS while DHCP restored the nameserver; a later refresh succeeded). The HMI link shares the QEMU interface, so the screen state was read from the alert section and confirmed on the page after reconnecting. |
| F7 | Worker: one source errors (e.g. NWS down) | "Some hazard sources unavailable: NWS"; a NONE result must not read as safe → UNKNOWN "incomplete data" | next refresh + 1 s | **normal-looking**: riskd ignores per-source status | **Predicted defect → fixed** (02ce438; not reproduced before the fix): T14-T17; target test PASS (ECCC error while NONE → grey "cannot confirm it is safe") |
| F8 | Worker: source partial (some tiles failed) | as F7 | as F7 | **normal-looking** (as F7) | Fixed with F7 (T15: partial) |
| F9 | Worker: source served stale from its cache | as F7 (source marked out of date) | as F7 | **normal-looking** (as F7) | Fixed with F7 (T16: stale) |
| F10 | Worker returns malformed / wrong-schema / HTTP error | hazardd rejects it, keeps the previous cache, `online:false`; screen shows source cache + age | next refresh | OK (unit tests; HTTP error path tested M2) | PASS (target: HTTP 404 → rc 3, online:false, cache unchanged) |
| F11 | bundle download truncated | as F10 | next refresh | OK (summary rejects truncated JSON: unit test) | PASS (unit: truncated bundle rejected; fuzz) |
| F12 | cache file corrupt on disk at start-up | grey DATA UNAVAILABLE until a valid bundle is fetched | 16 s (configured) | OK (invalid cache ignored → no data) | PASS (target: truncated cache → both daemons reject it, grey "No hazard data") |
| F13a | system clock far **ahead** (e.g. +2 days) | grey DATA UNAVAILABLE (data cannot be trusted as current) | 1 s (configured) | **normal-looking**: every feature looks expired → NONE with "fresh" data | **Predicted defect → fixed** (386402c; not reproduced before the fix): T18; target test PASS (+2 d → grey "data out of date") |
| F13b | system clock far **behind** (e.g. −2 days) | grey DATA UNAVAILABLE "clock not plausible" | 1 s (configured) | **normal-looking**: negative data age reads as fresh in riskd; expired features look valid | **Predicted defect → fixed** (386402c; not reproduced before the fix): T19; target test PASS (−2 d → grey "clock not plausible") |
| F14 | no GPS fix | grey DATA UNAVAILABLE "No GPS position" | 1 s (configured) | OK (unit test T11) | PASS (T11) |
| F15 | bundle does not cover the vehicle | grey "No hazard data for this area" | 1 s (configured) | OK (M3 I-5 run, unit test T13) | PASS (T13, M3 I-5) |
| F16 | page script / browser stalls or link stalls without close | "connection lost" | 5 s (configured) | OK after M5 fix (heartbeat watchdog) | PASS (M5 mock silence test) |

## Summary

Every fault predicted to look normal (F1, F3, F5, F7-F9, F13a/b) was fixed, one commit each with its test. The defects were
found by reading the code. Only F1 was also observed on screen; the others were not reproduced before fixing. Each fix was then
verified on the target. All faults that were tested now produce a visible non-normal state within budget. F6 was not re-run in this pass.
No case was found where the HMI shows a normal state during a tested fault after the fixes.

## Ambient overlay re-run (2026-12-02, after the HMI redesign)

The page changed (presentation only, docs/HMI_AMBIENT_REQUIREMENTS.md), so every fault was re-run against the new overlay.
Requirement: **no fault may leave the quiet pill looking normal.** Expected overlay written before running: grey card
(circle-slash, dashed border, 8 px dashed grey frame, the model's reason text, never a level colour) for every fault, except
F6/F10 while the data is still fresh: the pill switches to its **offline** variant ("Offline · using data N min old"), then grey
when the data goes stale. Unit level: `target/web/tests/ambient.test.mjs` maps each fault state to the presentation.
Target: `target/scripts/ambient-faults.sh` on the QEMU target, real daemons and hmi-bridge, headless harness, baseline =
Montana fixture parked at Kalispell (normal pill), fault injected at t ≈ 6 s. Shortened `stale_after_s` = 20 s (configured for the test) for F1/F6/F10.

| # | Injection on the target | Overlay seen (harness) | Result |
|---|---|---|---|
| F1 | `slay hazardd` | pill → grey "Data out of date — cannot confirm it is safe" | PASS (within stale limit) |
| F2 | `slay riskd` | pill → grey "Threat system not responding" | PASS (within the configured 16 s budget) |
| F3 | `slay alertd` | pill → grey "Alert system not responding" | PASS (within the configured 6 s budget) |
| F4 | `slay hmi-bridge` | pill → grey "Connection to vehicle system lost" | PASS (within the configured 5 s budget) |
| F5 | `slay kahuolafs` | pill → grey "Vehicle system unavailable" | PASS (within the configured 5 s budget) |
| F6 | hazardd restarted with an unreachable Worker URL (network down for hazardd; the HMI link stays up) | pill → **offline pill** (source cache) → grey "Data out of date" | PASS |
| F7/F8/F9 | NWS status in the cache set to error / partial / stale | pill → grey "Some hazard sources unavailable — cannot confirm it is safe" | PASS |
| F10 | hazardd restarted against a 404 URL | pill → offline pill → grey "Data out of date" | PASS |
| F11 | not injectable without changing hazardd/the Worker (HTTPS with verified certificate only). After rejecting a download hazardd takes the F10 path (keep cache, `online:false`), verified above; rejection itself: unit + fuzz tests | — | PASS (by F10 path + unit) |
| F12 | cache truncated to 200 bytes, start with the Worker unreachable | grey "No hazard data" from start | PASS |
| — | cache truncated to 200 bytes while running (hazardd dead) | pill → grey "No hazard data" | PASS |
| F13a | clock +2 days (**live** mode) | pill → grey "Data out of date" | PASS |
| F13b | clock −2 days (live mode) | pill → grey "System clock not plausible" | PASS |
| F14 | riskd restarted without a GPS fix | pill → grey "No GPS position" | PASS |
| F15 | riskd restarted with GPS outside the bundle | pill → grey "No hazard data for this area" | PASS |
| — | off route (10 km west of US-93), no threat | pill → grey "Off the planned route — route ahead not checked" | PASS |
| F16 | `SIGSTOP` hmi-bridge (link stalls, socket open) | pill → grey "Connection to vehicle system lost" | PASS (within the configured 5 s budget) |

Test notes: F13 must run in live mode. In fixture mode, hazardd re-fetches after the clock jump and a fixture bundle counts as
fresh from its fetch time, so after a brief grey the pill returned (expected for fixtures, which carry a recorded timestamp; not a
product path). Two of my own test-script bugs were found and fixed before recording (target has no `date`; a truncation length
larger than the cache file). No fault left the normal pill on screen after its budget.

**Re-run 2026-12-02 with kahuola-rules/2 (R1, R3, R5) and the hazardd window policy:** `scripts/ambient-faults.sh all` on the
target, same injections and expectations as above: F1-F10, F12, F13a/b (live), F14-F16, cache corrupted while running and
off route all end in the grey state with the expected reason; no fault left the normal pill on screen. PASS.

**Re-run 2026-12-02 with kahuola-rules/3 (full R1, R3 (a)/(d), not-official label; Worker R4 not yet deployed):**
`scripts/ambient-faults.sh all` on the target: all 18 cases (F1-F10, F12, F13a/b, F14-F16, cache corrupted while hazardd is
dead, off route) end in the grey state with the expected reason; no fault left the normal pill on screen. PASS.

**Re-run 2026-12-02 after M6 (supervisor, /dev/kahuola `supervisor` section, daemon heartbeats), unsupervised mode
(`KAHUOLA_SUPERVISOR=none`):** all 18 cases end in the grey state with the same reasons as above; no fault left the normal
pill on screen. PASS. Supervised faults (process restarts during an alert): target/README.md "M6 verification" (S1-S8, PASS).
