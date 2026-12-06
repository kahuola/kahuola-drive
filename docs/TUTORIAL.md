# Build a supervised hazard-alert pipeline with deadline-bound alerting on QNX 8.0 in QEMU

**Written 4–5 December 2026, during the QNX Global Hackathon submission period.** This tutorial follows the project's
build milestones. Every step uses the code in this
repository, which is our own and open source, and only documented QNX usage. Licence rules for this text:
- no QNX timing or benchmark figures (results are pass or fail);
- PLMS appears only as a stub;
- the system is never described as "real-time" or "instant";
- what is simulated is said plainly. The vehicle position is a **simulated GPS replay**, the "car" is QEMU on a PC, the
  car screen is a browser, and the hazard data is real public data.

> Prototype, not for real driving decisions. Official evacuation orders take priority.

## Before you start

| | |
|---|---|
| QNX | QNX SDP 8.0, with a free QNX Everywhere (non-commercial) licence |
| Target | The QNX 8.0.0 Quick Start image for QEMU (x86_64), with KVM |
| Toolchain | `qcc` with GCC 12.2.0, target `gcc_ntox86_64` |
| Host | Ubuntu 24.04 (WSL2 works), with `gcc`, `make`, `python3` and Node.js 22 for the host-side tests |
| Without QNX | Run the host tests (README step 1) or watch the replay site (https://demo.kahuola.org, built from `site/`): recordings of runs on QNX 8.0 in QEMU; https://demo.kahuola.org/live/ runs the decision core in the browser with live data |

What you will build: [docs/ARCHITECTURE.md](ARCHITECTURE.md) ([picture](architecture.svg)). What you will learn to do on
QNX 8.0, one task per step:

| Step | You learn | Our code |
|---|---|---|
| 1 | Set up QNX 8.0 in QEMU with an ssh key login | `SETUP.md`, `qemu/run_target.sh` |
| 2 | Cross-compile with `qcc`, copy, run | `target/Makefile`, `target/scripts/deploy.sh` |
| 3 | HTTPS from QNX with libcurl | `target/hazardd/hazardd.c` |
| 4 | A resource manager: `/dev/kahuola`, read/write and `ionotify` | `target/kahuolafs/kahuolafs.c` |
| 5 | Scheduling priorities: the alert path above a CPU hog | `target/alertd/alertd.c`, `target/tools/cpuhog.c` |
| 6 | Supervision behind an interface: restart on crash and on a missed heartbeat | `target/common/supervisor.[ch]`, `target/supervisor/ksupervisor.c` |
| 7 | Bridge to a browser: a WebSocket server on QNX, QEMU port forwarding | `target/hmi/hmi-bridge.c`, `target/web/` |
| 8 | Putting it together, with privacy by design | `target/riskd/riskd.c`, `target/scripts/demo.sh` |

---

## Step 1 — Set up: QNX 8.0 in QEMU

**Goal:** a QNX 8.0 target running in QEMU on Linux (WSL2 works), reachable with `ssh qnx` using a key, never a password
in a script.

1. **Licence:** get a free **QNX Everywhere** (non-commercial) licence from qnx.com. You log in to the QNX Software Center
   yourself. No script handles your password.
2. **SDP and image:** install **QNX SDP 8.0** into `~/qnx800`, and download the **QNX 8.0 Quick Start image for QEMU**.
3. **Boot:** use `qemu/run_target.sh`. It runs `qemu-system-x86_64` with KVM and user networking, and forwards two
   ports to the host, on localhost only: `127.0.0.1:2222` → target port 22 (ssh), and `127.0.0.1:8080` → target port 8080
   (the HMI).
4. **ssh:** put your public key on the target, and add a `Host qnx` entry (port 2222) to `~/.ssh/config`. Full commands:
   `SETUP.md` §4–§6.

**Check:** `ssh qnx uname -a` prints a QNX 8.0 line.

**Troubleshooting:**
- **KVM:** "Could not access KVM kernel module" means your user is not in the `kvm` group, or nested virtualisation is
  off in WSL2.
- **ssh:** asked for a password means the key was not installed for the user you log in as.

## Step 2 — Hello target: cross-compile, copy, run

**Goal:** build for x86_64 QNX on the host and run it on the target.

```bash
source ~/qnx800/qnxsdp-env.sh        # puts qcc on the PATH
qcc -V                                # lists gcc_ntox86_64 among the targets
cd target && make                     # every service, cross-compiled into build/x86_64/
make deploy                           # scripts/deploy.sh: our binaries, configs, routes, the HMI page, tests
ssh qnx 'cd /data/kahuola/tests && ./test_main | tail -1'
```

**Expected:** the last line ends in `0 failures`. These are the same C tests as on the host (`make test`): rules,
boundaries, alert policy, supervisor.

**Note:** `deploy.sh` copies only our own build output. libcurl and OpenSSL come from the target image; nothing from
the SDP or the image is stored in the repository.

## Step 3 — HTTPS from QNX with libcurl

**Goal:** fetch public data over HTTPS from the target, with the certificate verified.

First by hand, with a public feed that needs no key (Environment and Climate Change Canada weather alerts, GeoMet API):

```bash
ssh qnx "curl -s 'https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=1' | head -c 300"
```

Then in C (`target/hazardd/hazardd.c`). These options are the whole security story:

```c
curl_easy_setopt(h, CURLOPT_SSL_VERIFYPEER, 1L);       /* verify the server certificate */
curl_easy_setopt(h, CURLOPT_SSL_VERIFYHOST, 2L);       /* and its host name */
curl_easy_setopt(h, CURLOPT_PROTOCOLS_STR, "https");   /* never fall back to plain http */
curl_easy_setopt(h, CURLOPT_NOSIGNAL, 1L);             /* safe in a multi-threaded daemon */
```

Link with `-lcurl -lsocket` (see `target/Makefile`). hazardd asks our Worker for **1° tiles along the route**, and in live
mode adds random padding tiles. It never sends the vehicle position. It keeps the last good bundle on disk, so a lost
network shows "cached, N min old" instead of "no hazard".

**Troubleshooting:**
- **No DNS or connect error:** check the target's default route (`netstat -rn` shows `default 10.0.2.2`).
- **Certificate errors:** the target clock may be wrong. riskd also refuses data when the clock is implausible, and
  shows grey.

## Step 4 — Your first resource manager: `/dev/kahuola`

**Goal:** one device that every service writes its status to and readers watch, using QNX's resource manager framework.

`target/kahuolafs/kahuolafs.c` (about 200 lines) follows the documented pattern. A resource manager is a server built on
QNX message passing: each `open()`, `read()` and `write()` that another process makes on `/dev/kahuola` arrives as a
message, and the framework hands it to one of our handlers.

```c
dispatch_t *dpp = dispatch_create();
iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &cf, _RESMGR_IO_NFUNCS, &iof);
iof.read = io_read; iof.write = io_write; iof.notify = io_notify; iof.close_ocb = io_close_ocb;
iofunc_attr_init(&attr, S_IFNAM | 0644, NULL, NULL);          /* root may write, everyone may read */
resmgr_attach(dpp, &rattr, "/dev/kahuola", _FTYPE_ANY, 0, &cf, &iof, &attr);
/* then: dispatch_block() / dispatch_handler() in a loop */
```

- **write():** takes exactly one message, `"<section> <json>\n"`, where the section is `threat` (riskd), `hazards`
  (hazardd), `alert` (alertd) or `supervisor`. It replaces that section and calls
  `iofunc_notify_trigger(..., IOFUNC_NOTIFY_INPUT)`.
- **read():** returns one JSON snapshot. Each open file description gets a consistent copy, taken at offset 0.
- **io_notify():** reports `_NOTIFY_COND_INPUT` when the state changed since this reader's last snapshot, so readers
  sleep in `ionotify()` instead of polling.
- **Before any writer:** the device says `UNKNOWN / RISKD_NOT_RUNNING`, never "no threat".

**Try it:**

```bash
ssh qnx /data/kahuola/bin/kahuola-start.sh     # make deploy (step 2) stops every service; start them again
ssh qnx 'cat /dev/kahuola'                    # one JSON line
ssh qnx 'echo "threat {\"level\":\"WATCH\"}" > /dev/kahuola; cat /dev/kahuola'   # as root, on a test target only
# alertd treats a threat without data_state as incomplete (grey); riskd overwrites it at its next write
```

**Troubleshooting:** a `write` returning `EMSGSIZE` means the message is longer than a section allows; `EINVAL` means an
unknown section, a section JSON of 3 KiB or more, or not one JSON object.

## Step 5 — Scheduling priorities: the alert path stays on top

**Goal:** the process that turns a threat into an alert keeps running when the CPU is busy.

`target/alertd/alertd.c` sets its own thread to `SCHED_FIFO` at the highest priority of our processes and locks its
memory:

```c
struct sched_param sp = { .sched_priority = c.priority };     /* 63 in config/alertd.conf */
pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
```

It sleeps in `ionotify(fd, _NOTIFY_ACTION_POLLARM, _NOTIFY_COND_INPUT, &ev)` on `/dev/kahuola` and is woken by a pulse.
A periodic timer also catches riskd going silent: alertd then marks the data "unavailable", and the screen goes grey.

**Try it:** start the demo (`scripts/demo.sh ca`), then run the CPU hog (`target/tools/cpuhog.c`, deployed as
`/data/kahuola/bin/cpuhog`; usage `cpuhog threads priority seconds`) at a lower priority on every CPU, for example
`ssh qnx '/data/kahuola/bin/cpuhog 4 19 60'`. Watch the HMI and `scripts/demo.sh pane`: alerts keep
arriving and alertd reports no missed deadline. Then try priority 30, above the network stack (21): alertd still misses
no deadline, but the screen link is starved, so the HMI turns grey with "Connection to vehicle system lost" until the
load ends. That is the fail-safe: the screen never keeps showing an old state as if it were current.

**We show this qualitatively only.** Licence rule: no timing figures are published, and the test reports pass or fail.

**Policy:**
- alertd raises a level without waiting and lowers it only after a hold (`deescalate_hold_s`), so a flicker never reads as
  all-clear;
- it repeats and reminds;
- the HMI shows the held level with "lowering to …".

## Step 6 — Supervision behind an interface

**Goal:** crashed or hung services come back by themselves, and the daemons never depend on which supervisor runs them.

On the QNX microkernel every service is a separate process with its own address space, so a crash in riskd cannot
corrupt alertd or the resource manager. Supervision then only has to restart the process that failed.

- **Interface:** `target/common/supervisor.h` defines the manifest format (`config/services.conf`) and the expected
  behaviour:
  - start in dependency order, waiting for `ready_path` (for example `/dev/kahuola`);
  - restart by policy, with a doubling delay;
  - more than `max_restarts` within a window → `FAILED`, no further restarts, and the screen goes grey;
  - `heartbeat_ms`: a service that stops sending heartbeats is killed and restarted, so a hang is treated like a crash;
  - a restarted service restarts its dependants once it is ready again.
- **Daemon side:** one call, `sup_heartbeat()`. It does nothing when no supervisor runs, and never blocks.
- **Backends:** `watchdog` is ours and the default. `plms` is **a stub that refuses to run** until the official
  documentation and licence terms are available.

**Try it:**

```bash
scripts/demo.sh ca                 # all services under ksupervisor
scripts/demo.sh kill-riskd         # slay riskd: restarted, the alert level is kept
ssh qnx 'slay -s SIGSTOP riskd'    # a hang: killed after its heartbeat limit, then restarted
```

`target/scripts/supervisor-faults.sh` runs eight such cases (crash, kill, hang, each service, repeated crashes until
FAILED, clean stop) and records what the screen showed.

## Step 7 — Bridge to a browser

**Goal:** the car screen is a web page. A small WebSocket server on QNX pushes `/dev/kahuola` to it.

- **The server:** `target/hmi/hmi-bridge.c` is a single-threaded `select()` server. It upgrades `GET /ws` (the RFC 6455
  handshake: `Sec-WebSocket-Key` → `Sec-WebSocket-Accept`).
- **What it sends:** every change of `/dev/kahuola` (watched with `select()`, which uses the resource manager's notify handler from step 4), plus a heartbeat every second.
- **What it serves:** the page, and the cached hazard bundle for the map.
- **QEMU:** forwards host port 8080 to it (step 1).

**The page** (`target/web/`, built into one file by `scripts/build_hmi.py`):
- **Ambient overlay:** a quiet pill when no hazard is known, ADVISORY and WATCH cards, WARNING and EVACUATE panels,
  and a **grey "cannot confirm"** state whenever data is stale or incomplete, a service is silent, or the connection is
  lost. Never a level colour then.
- **Languages:** English, French and Spanish.
- **Typical delays:** stated per source in "What we monitor".

**Try it:** open http://localhost:8080. To work on the page without QNX:

```bash
python3 -I scripts/mock_bridge.py --port 8090 --states web/mock/gallery-states.jsonl --bundle web/mock/gallery-bundle.json --loop
```

The mock scenes are synthetic and labelled MOCK.

## Step 8 — Putting it together, with privacy by design

**Goal:** the whole pipeline on a real past event, with the data flow kept private.

```bash
scripts/demo.sh preflight
scripts/demo.sh us        # the Chelan Hills Fire (WA), hazard data recorded for 4 July 2026; the drive is SIMULATED
scripts/demo.sh pane      # in a second terminal: the real cat /dev/kahuola, formatted
```

**What you see:**
- the quiet pill on US-2, then ADVISORY, WATCH and WARNING with a recommended route to turn back;
- EVACUATE near Chelan Falls;
- on the way back, "on your planned route" (riskd's rules, version 5, know the direction of travel).

The screen says on every view: "Hazard data is real, recorded for July 4, 2026 at 9:30 PM PDT. The vehicle drive is
simulated."

**Privacy by design:**
- **riskd** is the only process that knows the position. It publishes progress along the planned route (`route_km`),
  distances to hazards and the recommended route line, never the coordinates. Nothing with the position leaves the target.
- **hazardd** requests 1° tiles with random padding.
- **The Worker** sees tile names only and stores no vehicle data.

**Resilience:** `scripts/demo.sh unplug` cuts the target's internet (its default route). hazardd serves its cache, marked
offline, and alerts keep working. `plug` restores it.

---

### To do before submission

- **Screenshots:** to add for steps 4–8, from the demo recording.
- **Clean-target run:** steps 1–2 must be re-run on a clean QEMU image by someone who did not write them.
- **Licence review:** check again against the QNX Everywhere terms; no timing numbers anywhere, PLMS only as the stub.
- **Delays and limits:** link the per-source delay table (docs/DETECTION_LATENCY.md) and the limits
  (docs/KNOWN_LIMITATIONS.md) from the introduction.
