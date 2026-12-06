# Pre-release review — Kahu Ola Drive (prototype), 2026-12-04/05

Feature freeze: fixes only. Three independent reviewers, each with only the repository and its documents, reported
before anything was fixed:
- **Part 1, QA:** does it work.
- **Part 2, QC:** is what we ship correct and consistent.
- **Part 3, Security and privacy.**

Then every blocker and should-fix item that changes neither the rules table nor needs an owner decision, an install, a
secret, a deploy or a dashboard action was fixed: one commit per fix, each with a test (C, web, or the public-release
lint `scripts/check_public.py`).

**Severity:** blocker / should fix / note.
**Status:**
- **Fixed** (commit): fixed in this review.
- **Owner:** needs a decision, install, secret, deploy or dashboard action (listed again at the end).
- **Open:** accepted note, not fixed.

Licence rule for this document: no QNX timing figures; results are pass/fail or counts.

## Part 1 — QA (does it work)

Suites:
- **All passed:** host C tests (normal and ASan/UBSan), fuzzing, web tests, Worker tests, target C tests, fault matrix
  (18 cases), supervisor S1–S8 and the demo dry run.
- **60-minute soak (Chelan loop):**
  - processes: same PIDs, 0 restarts, flat memory in every sample;
  - alerts: 0 missed alert deadlines out of 755 checked;
  - data: always fresh, never grey.
- **Exploratory, all safe:** malformed and oversized bundles, two browsers, refresh and language switch during an
  alert, and a reboot with a cache on disk.

| # | Finding | Severity | Evidence | Proposed fix | Effort | Status |
|---|---|---|---|---|---|---|
| W1 | README promised a grey "cannot confirm" scene in the mock gallery; the gallery has none | should fix | `gallery-states.jsonl`: all 102 states have data ok | Correct README | S | Fixed (10ed80f) |
| W2 | Tutorial step 4 reads `/dev/kahuola` right after `make deploy`, which stops every service | should fix | `ls: /dev/kahuola: No such file` | Start the services first | S | Fixed (cb95cf0) |
| W3 | Tutorial step 5: with a CPU hog at priority 30 "alerts keep arriving"; the HMI link is starved and the screen goes grey | should fix | Harness: grey "connection lost" for the whole load; alertd 0 misses | Priority 19 for the claim, describe the fail-safe at 30 | S | Fixed (cb95cf0) |
| W4 | SETUP §4 boots QEMU without creating the overlay disk (only in §6 Reset) | should fix | `run_target.sh` opens `target-overlay.qcow2` | Create it in §4 | S | Fixed (f2748bb) |
| W5 | alertd treated a threat without `data_state` as valid data (a hand-written `{"level":"NONE"}` would read as confirmed) | should fix | Tutorial example produced `ESCALATION WATCH` with data ok | Treat as unavailable | S | Fixed (1616a10, test_alert W5) |
| W6 | Hard-coded `~/kahuola-drive` paths in SETUP, DEMO_SCRIPT, target/README | note | — | Relative paths | S | Fixed (e3b7826) |
| W7 | `make fuzz` not documented | note | — | Add to README | S | Fixed (fe9d84b) |
| W8 | SAFETY_REQUIREMENTS SR-7 cites rules/3 and an old boundary count | note | — | Update | S | Fixed (8388280) |
| E4 | Fixture mode (all demo scenes) trusts the bundle's coverage: empty `tiles` or `sources` gives "no known hazard" | should fix | `hz.c` checks tiles/sources/generated only in live mode | Apply the live checks in fixture mode | S–M | **Owner**: changes riskd's coverage decision and many test bundles; recorded as gap G18 (6fc9454) |
| E11 | Detail-view banner kept its level colour while the link was lost | should fix | `model.js` banner class ignored the connection | UNKNOWN when not connected | S | Fixed (9350048, hmi E11) |
| E12 | After ksupervisor dies, the pane still shows every service "running" | should fix | Frozen `supervisor` section | Report a section unchanged > 75 s | S | Fixed (0b75668, test_demo_pane.py) |
| S-n1 | Fault scripts print timelines but give no PASS/FAIL exit status | note | Always exit 0 | Assert expected results | M | Open |
| S-n2 | `supervisor-faults.sh` echoed a measured value in ms | note | S2 output | Mask ms values | S | Fixed (d663e99) |
| S-n3 | Fault scripts leave files in the target's `/tmp`, overwrite the cache (F12) and end with services stopped | note | 76 leftovers in `/tmp` | Cleanup trap, restore the scene | S | Open |
| S-n4 | UBSan findings would not fail `make test` | note | No `-fno-sanitize-recover` | Add the flag | S | Fixed (d663e99) |
| Soak-1 | Logs grow without rotation (about 0.7 MB/day) | note | Log folder +28 KB/h | Rotate or cap | S–M | Open |
| E5 | Clock set wrong in fixture mode is no longer detected after the next refresh | note | Fixture mode skips the plausibility check; live F13a/b pass | — | — | Open (documented behaviour of fixture mode) |
| E6 | Real disk-full in the cache folder not testable (31 GB free, no ramdisk) | note | Read-only `cache_dir` substitute: "cache write failed", offline, safe | Test on a small partition | M | Open |
| E7 | QEMU forwards 8080 on all host interfaces; 16 LAN connections could lock the screen out (visible "connection lost") | should fix | `qemu/run_target.sh:10` | Forward on 127.0.0.1 | S | **Owner**: needs a QEMU restart; idle HTTP connections are now closed after 10 s (66aa9ca) |
| E10 | Services do not start at boot | note | Clean reboot test | Boot script | S | Open (by design for the demo) |
| E13 | Target clock drifted about 2 min behind the host once | note | No NTP on the target | Clock check in `demo.sh preflight` | S | Open |
| E14 | `demo.sh plug` leaves a static and a duplicate IPv6 default route | note | `route show` | Add only when missing | S | Open |
| Flaky | Target supervisor test failed intermittently ("children gone" right after stop) | should fix | Pre-existing: the pre-review test version failed too | Allow QNX process teardown after waitpid | S | Fixed (this review, see regression) |

**Safety requirements without an automated test:**
- **SR-8:** deadline monitoring and coalesced writes; the soak observed 0 misses.
- **SR-12:** reconnect timing.
- **SR-14:** priorities; `pidin` checked manually.
- **SR-5:** host vs target byte-identical output; manual step.
- **Gaps already listed:** G1, G3–G9, G12, G14–G16.

Every other SR maps to a named test that passed: SR-1–4, 6, 7, 9–11, 13, 15–20.

## Part 2 — QC (correct and consistent)

- **Code:** clean.
  - The project flags give 0 warnings on host gcc and qcc.
  - A strict build gave 40 host and 12 qcc warnings (float-equal, shadow in tests, sign-conversion); none is a defect.
  - No TODO or FIXME.
- **EN/FR/ES:** key counts and placeholders match.

| # | Finding | Severity | Evidence | Proposed fix | Effort | Status |
|---|---|---|---|---|---|---|
| B1 | QNX timing and benchmark figures in tracked files (licence notes) | blocker | `PHASE0_REPORT.md`, `spikes/D`, `spikes/E` (self-marked internal-only); a margin claim in PHASE1_PLAN | Untrack, ignore; rewrite history before publishing | S (M with history) | Fixed in tree (fd14d3c); **Owner**: history rewrite |
| B2 | PLMS used beyond the stub: the spike copies and runs the SDP's PLMS binaries | blocker | `spikes/E/build_run.sh`; target code itself refuses PLMS | Remove spike E from tree and history | S | Fixed in tree (fd14d3c); **Owner**: history rewrite |
| L1 | Seconds figure for riskd/alertd processing in DETECTION_LATENCY | should fix | Line 31 | "negligible next to the data delays" | S | Fixed (5fd3207) |
| L2 | Configured timeouts written as numbers (alertd deadline, silence limits) | note | KNOWN_LIMITATIONS A11, target/README | Conscious decision | S | **Owner** (licence reading: configured values, not measurements) |
| L3 | OGL-Canada, OGL-BC and ECCC required statements missing | should fix | README, worker/README, screen | Add | S | Fixed (47c16b8 docs, 5587c6b screen) |
| L4 | Fonts not credited in the root README | note | — | Add | S | Fixed (47c16b8) |
| L5 | Personal Cloudflare account subdomain in the Worker URL (7 files) | should fix | `target/config/hazardd*.conf` and others | Custom domain or one setting | S | **Owner** (see Part 3 S2) |
| L6 | Team first names in public documents | note | DEVPOST header and decision records | Decide | S | **Owner** (see Part 3 S3) |
| L7 | Agency role e-mail addresses in recorded data | note | NWS/ECCC fixtures | Acceptable public data | S | Open |
| L8 | "at once" used for alertd (close to "instant") | note | DEVPOST, ARCHITECTURE, TUTORIAL | "without waiting" | S | Fixed (d38b3b0) |
| D1 | KNOWN_LIMITATIONS still described the closed turn-back gap as open | should fix | Lines 30–31 vs 39–42 | Rewrite | S | Fixed (8388280) |
| D2 | HAZARD_COVERAGE §1–§5 out of date but linked as current | should fix | NWS Unknown, R3, R4, a2 | Mark as superseded snapshot | S | Fixed (bd932f5) |
| D3 | "highest priority" overstated (it is the highest of our processes) | should fix | DEVPOST, ARCHITECTURE, SVG | Add "of our processes" | S | Fixed (ef2d71f) |
| D4 | "riskd publishes only route progress" overstated | should fix | Threat also has distances, off_route_km, route polyline | Exact wording | S | Fixed (6c4a988) |
| D5 | Corridor 80 km in docs vs 90 km in configs | should fix | `radius_km = 90` | 90 km | S | Fixed (91f48a6) |
| D6 | CONTRACT source list missing nifc, bcws, goes | should fix | `adapters/index.js` | Add | S | Fixed (a4c855e) |
| D7 | README gallery claims (grey scene, MOCK label) not backed | should fix | = W1 | Correct README | S | Fixed (10ed80f) |
| D8 | Tutorial named EINVAL for oversized writes; kahuolafs returns EMSGSIZE | note | `kahuolafs.c:113` | Correct | S | Fixed (970b44a) |
| D9 | SR-7 and KNOWN_LIMITATIONS cite rules/3; EVACUATE source incomplete | should fix | — | /5, add R3 | S | Fixed (8388280) |
| D10 | DEVPOST delay table incomplete vs the screen | note | BCWS, CWFIS | Match the screen | S | Fixed (e78ea29) |
| D11 | Small inconsistencies (stale sentence, SVG status list) | note | — | Fix | S | Fixed (5fd3207, e3b7826); SNPP date and FRP range wording Open |
| D12 | Wrong config comments (safe_km comment on off_route_km; retry cap) | note | `riskd*.conf`, `hazardd*.conf` | Fix comments | S | Fixed (a6c14cd) |
| D13 | Narration word counts | note | Header 400 vs 356 | Correct | S | Fixed (d0c2215) |
| D14 | worker/README `cd ~/…` and `npm install` | note | — | Relative path, `npm ci` | S | Fixed (e3b7826) |
| V1 | Canada and live scenes never said "recorded"/"simulated" on screen | should fix | Event line only for recorded events | Fixture/live line | S–M | Fixed (906ffbc, event V1) |
| Shot 9 | "restarts it from its heartbeat rules": a kill is detected by the exit | note | — | "automatically" | S | Fixed (d0c2215) |
| Claims | "supervisor scenarios (8 cases)": 9 runs | note | S1–S8 + S1b | Exact | S | Fixed (d0c2215) |
| Q1 | curl option returns unchecked, including TLS options | should fix | `hazardd.c` | Check, fail the fetch | S | Fixed (9c55486) |
| Q2 | Socket setup returns unchecked in hmi-bridge | note | fcntl/setsockopt | Check | S | Open |
| Q3 | Tests use fixed `/tmp` names (parallel runs collide) | should fix | test_main, test_supervisor | Per-process names | S | Fixed (bc8f19e) |
| Q4 | Script log folders default to `/tmp` | note | overridable | — | — | Open |
| Q5 | Unreferenced route file; HMI direction fallback unused with rules/5 | note | `bay-area-sacramento.csv`, `routeHeading` | Keep or remove on purpose | S | Open |
| I1 | English source names on French/Spanish screens | should fix | `ambient.js` source lines | Per-language names | S–M | Fixed (e8d88cd) |
| I2/I3 | FR/ES route-ahead headlines and reasons drop "on your route"/"ahead" | should fix | `i18n_ambient.js`, `i18n.js` | Add | S | Fixed (0bee9f8) |
| I4 | Spanish tsunami warning used the advisory word | should fix | "Aviso" | "Advertencia" | S | Fixed (801bae6) |
| I5 | Quiet pill sounded like WATCH (FR/ES) | should fix | "Vigilando" vs "Vigilancia" | Different word | S | Fixed (194764e) |
| I6 | Weather wording varies between related strings | note | FR "violente", ES "Tiempo" | Align | S | Fixed (cd7cca0) |
| I7 | Small meaning differences (coverage button, option label grammar) | note | — | — | S | Open |
| I8 | alertd WARNING text "hazard close to you" also for route-ahead warnings; ES "EVACUE" | should fix | `alertd.c` templates | Neutral text, accent | S | Fixed (7b6508a) |

## Part 3 — Security and privacy

- **Secrets:** no keys, tokens, passwords or private keys in the tree or in any of the 82 commits. `.env` and
  `.dev.vars` are ignored and were never committed.
- **Untrusted text:** a hostile bundle (`<img onerror>`, `<svg onload>`, `javascript:`, prototype keys) was escaped
  everywhere in EN/FR/ES: 15/15.
- **Parsers:** C parsers bounded, fuzzing clean.
- **Worker:** input validation correct, no cache poisoning between tiles or modes.
- **TLS:** hazardd verifies peer and host, https only, no redirects.

| # | Finding | Severity | Evidence | Proposed fix | Effort | Status |
|---|---|---|---|---|---|---|
| S1 | No secrets anywhere (tree + history) | note | Scan of 980 blobs | — | — | Pass |
| S2 | Personal account subdomain in the Worker URL, from the first commit | should fix (blocker if the account must stay private) | Configs, demo scripts, SETUP, worker/README | Custom domain + config value; history rewrite | M | **Owner** |
| S3 | Team names in docs, code comments, tests and 26 commit messages; one full name and a machine owner in KAHUOLA_DRIVE_PHASE0.md | should fix (blocker if names must go) | Locations in the reviewer's report (not repeated here) | Roles instead of names; history rewrite | M | **Owner** |
| S4 | A county forecaster's name and e-mail inside a recorded AirNow discussion | should fix | `worker/fixtures/data/51195f4a….bin` | Strip the field, re-record the fixture | S | **Owner**: fixture change needs a Worker deploy |
| S5 | KV namespace id in `wrangler.toml` | note | Line 28 | Keep or placeholder | S | Open |
| U1 | No markup/script injection; page has no CSP | note | All sinks escaped | Add a CSP (defence in depth) | S | Open |
| U2 | One malformed feature could stop screen updates | note | `model.js`, `map.js` | Validate features | S | Fixed (097e312) |
| U3 | riskd re-escapes raw JSON ids (ids with escapes lose their category on screen; level unaffected) | note | `risk.c` | Unescape | S | Open |
| U4 | Worker strings copied raw into the hazards status; return ignored | note | `summary.c`, `hazardd.c` | Safe charset, check return | S | Fixed (f2b25d3) |
| U5 | Bundle size cap (8 MiB, after decompression) and 64-tile cap | note | Tested | — | — | Pass |
| W1 | No rate limit: strangers can use up the FIRMS quota for minutes and drive Worker cost | should fix (blocker once the URL is public) | ~130–190 FIRMS transactions per uncached 64-tile request | Rate-limit rule or binding, FIRMS circuit breaker | M | **Owner**: Worker deploy and dashboard; documented in KNOWN_LIMITATIONS (f214b10) |
| W2 | Canadian adapters run for US tiles and the reverse | note | `bundle.js` | Skip by tile country | S | **Owner**: Worker deploy |
| W3 | Input validation | note | 400s, 405, de-duplication | — | — | Pass |
| W4 | Error text carries upstream URLs (key placeholder) | note | `sources.*.errors` | Error codes | S | **Owner**: Worker deploy |
| W5/W6 | CORS `*` GET-only; no cache poisoning | note | — | — | — | Pass |
| T1 | All services run as root | should fix | `pidin` uid 0 | Dedicated uid/gid | M | **Owner**: target image change; documented (f214b10) |
| T2 | `/dev/kahuola`, logs world-readable | note | `ls -l` | Restrict with T1 | S | Open |
| T3 | hmi-bridge: no Origin check (cross-site WebSocket), idle connections fill 16 slots, bound on all interfaces | should fix | `hmi-bridge.c` | Origin == Host, idle timeout, bind localhost | M | Fixed: Origin and idle timeout (66aa9ca); **Owner**: localhost forward (QEMU restart) |
| T4 | TLS correct; system CA store | note | — | Optional pinning | S | Pass |
| T5 | No bundle signing: a compromised account or mis-issued cert could serve a false all-clear | note | — | Sign bundles | M | Documented (f214b10) |
| P1 | Tiles reveal the area to about one tile; "position never leaves" and "cannot recover the route" overstated | should fix | `hazardd.c` window, `corridor.c` padding | Exact wording | S | Fixed (e5b3c0a) |
| P2 | SR-4 said no position in logs; hazardd logged km along the route | should fix | `hazardd.log` window lines | Drop km, correct SR-4 | S | Fixed (e5b3c0a) |
| D1 | `npm audit`: 3 high, dev only (ws via miniflare via wrangler) | should fix | `--omit=dev`: 0 | Bump wrangler ≥ 4.171.0 | S | **Owner**: new install |
| D2 | Pinned versions, lockfile consistent | note | — | — | — | Pass |
| D3 | No LICENSE file; the tutorial says "open source" | blocker | — | Add a licence + NOTICE | S | **Owner**: licence choice |
| D4 | Bundled fonts (OFL), basemap (public domain), road geometry (public domain), fixtures (public / OGL) | note | — | — | — | Pass |

## Owner decisions (2026-12-05) and what was done

| Item | Decision | Done (commit) | Still open |
|---|---|---|---|
| 1 Licence (D3) | Apache-2.0 + NOTICE; state that no QNX software is included | LICENSE (verbatim Apache-2.0), NOTICE (867d552) | — |
| 2 Public release (B1, B2, S2, S3) | No history rewrite. Export the cleaned tree as a fresh repository with one commit; full history stays private | `scripts/export_public.sh` + test (6eb3c87); export run once, see below | No remote, no push (by decision) |
| 3 Names (S3, L6) | Personal names → "the team" in tracked docs, comments and tests | 25 files (ce56bfc); hashed name check `no_personal_names` | Worker URL subdomain waits for the kahuola.org move (SETUP §7b) |
| 4 Internal documents | `KAHUOLA_DRIVE_PHASE0.md`, `PHASE1_PLAN.md` not exported | `scripts/public_exclude.txt`, references removed (fafa85d) | — |
| 5 Worker (W1, W2, W4, S4) | Rate limit for the paid plan; short errors; per-country sources; remove forecaster contact; fixture check | REQ_LIMIT 20/min per client, FIRMS_GUARD 300/min, short error text, `not_in_country`, fixture cleaned + `fixtures_pii` test (73d6fec); deployed 2026-12-05 and checked on the deployed Worker (short errors, `not_in_country` for Canadian sources on a US tile, no contact details in the AirNow fixture, HTTP 429 + Retry-After 60 over the per-client limit) | — |
| 6 wrangler (D1) | Upgrade if a fixing version is at least two weeks old | — | No version qualifies: only 4.171.0 (published 2026-12-03) clears the findings; left at 4.163.0 (dev-only findings) |
| 7 Target (T1, T3, E7) | 8080 on localhost only; non-root later | `qemu/run_target.sh` 127.0.0.1 forward; non-root plan in KNOWN_LIMITATIONS (be05263) | Non-root services: after the hackathon |
| 8 E4 / L2 | G18 stays a documented limitation; configured timeouts may be numbers labelled as configuration values | Labels + measured values removed (e407042); G18 decision (70e579c); check `timeouts_labelled` | — |
| 9 hmi-bridge input | Oversized, fragmented, unmasked frames and an over-long header against the running bridge | `target/scripts/bridge_frames_test.py` (B1–B7 + an unaffected second client) | — (8 checks, 0 failures, before and after the regression) |

**Regression after the owner items (2026-12-05, QEMU restarted with the 127.0.0.1 forwards, target redeployed):**
- **Host:** C tests normal and ASan/UBSan (2000 checks each, 0 failures), fuzzing (no sanitizer findings), web tests
  (104 pass, 0 fail), Worker tests (63 pass, 0 fail), `test_demo_pane.py` (8/0), `check_public.py` (30/0),
  `test_export_public.py` (10/0).
- **Target:** C tests on QNX (2000 checks, 0 failures); fault matrix, all 18 cases in their expected state; supervisor
  S1–S8 as specified; `bridge_frames_test.py` (8/0); only 127.0.0.1:2222 and 127.0.0.1:8080 listen on the host.
- **Demo dry run:** first run 1 failure. The US scene check "ends on the way back at WARNING" recorded for a window that
  ended right at the drop from EVACUATE (behaviour correct, check timing too tight). Window lengthened; the full dry run
  then had 0 failures. Fixed in the commit that records this regression.
- **Export:** `scripts/export_public.sh` run outside the project. The first export failed `check_public.py`
  (`no_personal_names`: a test HTTP header name in `bridge_frames_test.py` matched a name; renamed). The export from the
  commit that records this passes `check_public.py` (30/0) and `test_export_public.py` (10/0).

## Before the repository goes public (owner actions, as reviewed on 2026-12-05 — superseded by the decisions above)

1. **Licence:** choose one (for example MIT or Apache-2.0) and add LICENSE plus a NOTICE for data and font licences (D3).
2. **History rewrite** (one `git filter-repo` pass, after a backup):
   - remove `PHASE0_REPORT.md`, `spikes/D`, `spikes/E` (B1, B2);
   - if decided, remove names and the account subdomain from files and commit messages (S2, S3).
3. **Names (S3, L6):** keep or replace with roles.
4. **Internal documents:** `KAHUOLA_DRIVE_PHASE0.md` (instructions, names, machine owner) and `PHASE1_PLAN.md`. Code
   comments still cite PHASE1_PLAN section numbers.
5. **Worker URL (S2, L5):** custom domain (SETUP §7 already plans one), then one setting in the configs and scripts.
6. **Worker protection (W1):** rate-limit rule or binding, FIRMS circuit breaker. Optionally W2 and W4. All need a deploy.
7. **AirNow fixture (S4):** strip the forecaster's name and e-mail, re-record, deploy.
8. **wrangler bump (D1):** a new install.
9. **Target hardening (T1, T3, E7):** non-root services, QEMU forward on 127.0.0.1 (QEMU restart).
10. **Decisions:**
    - fixture-mode coverage checks (E4 / G18);
    - configured timeouts as numbers (L2).
