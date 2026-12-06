# Kahu Ola Drive — Host setup log (Phase 0)

Started: 2026-11-30

## 1. Host verification

| Check | Result |
|---|---|
| OS | Ubuntu 24.04.5 LTS (noble) — **running under WSL2** (kernel 6.6.87.2-microsoft-standard-WSL2) |
| Arch | x86_64 ✅ |
| Free disk | ~954 GB on / ✅ |
| RAM | 15 GiB (+4 GiB swap), 14 vCPU ✅ |
| KVM | `kvm-ok`: KVM acceleration can be used. `/dev/kvm` present (nested virtualization exposed by WSL2) ✅ — owner `root:kvm`, user `kahuola` **not yet in `kvm` group** |
| GUI | WSLg available (`DISPLAY=:0`, `WAYLAND_DISPLAY=wayland-0`) — needed for QNX Software Center |
| systemd | enabled in /etc/wsl.conf |
| Missing | gcc/build-essential, qemu-system-x86, cpu-checker (kvm-ok) |

Note: the Phase 0 brief assumes native Ubuntu. WSL2 works for QNX SDP + QEMU/KVM, but networking
between Windows browser ↔ WSL ↔ QEMU guest needs an extra hop (see Spike F).

## 2. Host packages (needs sudo — run by the human)

```bash
sudo apt update
sudo apt install -y build-essential qemu-system-x86 qemu-utils cpu-checker
sudo usermod -aG kvm $USER
# then in Windows PowerShell:  wsl --shutdown   and reopen Ubuntu (so kvm group applies)
kvm-ok
```

## 3. QNX Software Center + SDP 8.0 (human does the login)

1. In a browser, log in at https://www.qnx.com/account (myQNX, free QNX Everywhere license). Never paste the password into Claude Code.
2. Download **QNX Software Center for Linux hosts** into `~/Downloads`.
   Used: `qnx-setup-2.0.4-202501021438-linux.run` (Makeself archive, `--check` → MD5 OK).
3. Install it (the human reads and accepts the EULA in the terminal):
   ```bash
   ~/Downloads/qnx-setup-2.0.4-202501021438-linux.run -- --target ~/qnx
   # → ~/qnx/qnxsoftwarecenter, config in ~/.qnx; GUI auto-launches via WSLg
   ```
   Relaunch later with `~/qnx/qnxsoftwarecenter/qnxsoftwarecenter &`.
   A command-line tool `~/qnx/qnxsoftwarecenter/qnxsoftwarecenter_clt` is also shipped.
4. In Software Center: log in with myQNX → **Add Installation** → **QNX Software Development Platform 8.0** → install to `~/qnx800`.
   Installed: *QNX Software Development Platform 8.0, Stable, 8.0 Build 141 (Dec 7, 2023)* (GA base; package set includes later updates, e.g. qplms 2.0.1 from Feb 2026).
5. **Available** tab → search "quick start" → **Reference Images** → *QNX SDP 8.0 Quick Start Target Image for QEMU* → **Install**.
   Installed: *Experimental, 8.0 Build 50 (Sep 16, 2026)* → files in `~/qnx800/images/qemu/` (3 split tarballs, ~2.5 GB).
6. Check: `source ~/qnx800/qnxsdp-env.sh && qcc -V` → GCC 12.2.0, targets `gcc_ntox86_64`, `gcc_ntoaarch64le`.

## 4. Unpack and boot the QEMU target

```bash
cd ~/qnx800/images/qemu && ./unpack_qemu_image.sh      # → ~/qnx800/images/qemu/qemu/output/{disk-qemu,ifs.bin} (48 GB raw disk)
cd -                                                   # back to the repository root
# the target writes to an overlay; the base image stays untouched (delete the overlay to reset, §6)
qemu-img create -f qcow2 -b ~/qnx800/images/qemu/qemu/output/disk-qemu -F raw qemu/target-overlay.qcow2
(cd qemu && ./run_target.sh &)                         # headless; see script header
```
`run_target.sh` (ours, instead of the documented `mkqnximage --run`, which wants a GUI window + bridge networking + sudo):
- KVM, 4 vCPU, 4 GB, disk via IDE (image uses `devb-eide`), `virtio-net-pci` (image uses `vtnet`), no display
  (the image's Screen/demolauncher fails without `virtio-vga-gl` — harmless, we don't need it).
- Writes go to a **qcow2 overlay** `qemu/target-overlay.qcow2`; delete it to reset the target to factory state.
- QEMU user networking: target gets 10.0.2.15 via DHCP; port forwards host `127.0.0.1:2222→22` and `0.0.0.0:8080→8080`.
- Serial console → `qemu/serial.sock` (log in `qemu/boot.log`); helper `qemu/console.py 'cmd'`.
- Boot to login prompt ≈ 30 s. The image starts services with **SLM**.

Console login: user `root` with the default password documented on QNX's *Additional QEMU specifications* page
(https://www.qnx.com/developers/docs/qnxeverywhere/com.qnx.doc.target_images/topic/qsti_qemu/additional_specs.html). Not stored here.

## 5. SSH access (dev VM only)

- Host key `~/.ssh/qnx_qemu` (ed25519, generated for this VM only), public key appended to `/data/home/root/.ssh/authorized_keys` on the target.
- Image ships `PermitRootLogin no` → added `/etc/ssh/sshd_config.d/00-kahuola-dev.conf` with `PermitRootLogin prohibit-password` (key-only root; passwords still refused) and `slay -s HUP sshd`.
- `~/.ssh/config` host alias `qnx` (127.0.0.1:2222, user root). Then `ssh qnx`, `scp file qnx:/tmp/`.
- These changes live only in the overlay disk.

## 6. Boot, use and stop the target again

```bash
# Start (from any terminal on the Ubuntu host; ~30 s to login prompt)
cd qemu                     # from the repository root
nohup ./run_target.sh > qemu.out 2>&1 &

# Wait until ssh answers, then use it
until ssh -o ConnectTimeout=3 -o BatchMode=yes qnx true 2>/dev/null; do sleep 3; done
ssh qnx 'uname -a'

# Serial console (if ssh is not up): one command at a time
./console.py 'pidin info'

# Re-run a spike (each builds with qcc and copies to the target)
~/kahuola-drive/spikes/F/build_run.sh      # then open http://localhost:8080/ in a browser

# Clean stop: stop spike processes, halt QNX, then quit QEMU
ssh qnx 'for p in ws_server plms dummy; do slay -f $p 2>/dev/null; done; sync; shutdown -b'
sleep 8
python3 -c "import socket;s=socket.socket(socket.AF_UNIX);s.connect('monitor.sock');s.sendall(b'quit\n')"
rm -f boot.log qemu.out    # console log: may contain image default-credential notices, never commit
```

Notes:
- `shutdown -b` halts QNX but does not power off the virtual machine, so QEMU is closed with the monitor `quit` command.
- Reset the target to factory state: delete `qemu/target-overlay.qcow2` and recreate it with
  `qemu-img create -f qcow2 -b ~/qnx800/images/qemu/qemu/output/disk-qemu -F raw qemu/target-overlay.qcow2` (from the
  repository root).
  After a reset, redo §5: put the ssh public key on the target and allow key-only root login. Also remove the old host key from `~/.ssh/known_hosts_qnx`.
- Last clean shutdown: 2026-12-01 00:01 HST (`qemu-img check`: no errors).

## 7. Cloud Worker (hazard data) — Node, local dev, deploy

Node 22 via nvm (no sudo; nvm adds its loader to `~/.bashrc`), Wrangler 4.163.0 as a local devDependency:
```bash
cd worker && npm ci        # from the repository root, Node.js 22
npm test                 # unit tests
npm run dev              # local Worker on http://127.0.0.1:8787, FIRMS key read from ../.env; stop with Ctrl+C
```

Deployed Worker: **https://hazards.kahuola.org** (custom domain; Cloudflare Workers Paid plan, cron every 15 min).
Full steps and privacy settings: `worker/README.md` → "Deployment". Summary:
1. Human: `npx wrangler login` (browser), check `npx wrangler whoami`.
2. `npx wrangler kv namespace create HAZARD_CACHE` → id in `worker/wrangler.toml`.
3. Human: `npx wrangler secret put FIRMS_MAP_KEY`, then paste the key **at the prompt only** (never as a command-line argument).
4. `npx wrangler deploy` → check `/v1/health` (`firms_key: true`, `kv: true`) and run `node scripts/validate.mjs <url>`.

Notes:
- No account id or API token is stored in the project. `wrangler.toml` holds only the KV namespace id, which deploying requires. Wrangler's login token lives in `~/.config/.wrangler` (outside the project).
- `npm run dev` deletes Wrangler's local trace store on exit, because it records FIRMS request URLs (the key is in the URL path).

### 7b. Moving the Worker to a kahuola.org subdomain (done 2026-12-05, steps 1-7)

Goal: serve the Worker at `https://hazards.kahuola.org` (suggested name) instead of the personal `*.workers.dev`
subdomain. Only a human can do the dashboard steps (Cloudflare login). Nothing in the project changes until step 6.
The site's "Try it live" page (https://demo.kahuola.org/live/) calls this address (`site/config.json` `live_worker_url`);
without it, the page shows grey (site/README.md, "For the live page").

1. **Zone on Cloudflare.** Dashboard → the account that owns the `kahuola-hazards` Worker → *Websites*: `kahuola.org` must be
   listed and **Active**. If it is not: *Add a site* → `kahuola.org` → Free plan → change the nameservers at the domain
   registrar to the two Cloudflare names shown → wait until the zone shows Active (minutes to hours). Check first that no
   existing DNS record named `hazards` is in use (*DNS → Records*).
2. **Custom domain.** *Workers & Pages* → `kahuola-hazards` → *Settings* → *Domains & Routes* → *Add* → *Custom domain* →
   enter `hazards.kahuola.org` → *Add domain*. Cloudflare creates the DNS record and the certificate; wait until the
   domain shows **Active**.
3. **Bots and security for that hostname.** hazardd is an automated client (libcurl). *Security → Bots*: Bot Fight Mode
   must be **off** (or add a WAF custom rule *Skip* → all bot/security features for `http.host eq "hazards.kahuola.org"`);
   otherwise hazardd receives challenge pages and the car shows "Some hazard sources unavailable".
4. **Privacy (contract §1).** Add no logging for this hostname: *Analytics & Logs → Logpush*: no job for the zone; do
   not enable *Web Analytics* or *Zaraz* for `hazards.kahuola.org`. (The Worker's own logs/traces stay off in
   `wrangler.toml`.) Cloudflare itself adds Network Error Logging headers (`NEL`, `Report-To`) to every response, so
   browsers (the live page; not hazardd, whose libcurl ignores them) report failed requests to Cloudflare; still the
   case on 2026-12-05 after it was turned off in the dashboard (site/README.md, hosting step 3).
5. **Check:** `curl -s https://hazards.kahuola.org/v1/health` shows `firms_key: true` and `kv: true`, the same as the
   workers.dev URL. The rate limits (`[[ratelimits]]` in `wrangler.toml`) apply to every hostname of the Worker and need
   no dashboard step; a WAF rate-limiting rule on the zone is optional on top.
6. **Then tell Claude**, which will (one commit, then a deploy you run):
   - add `routes = [{ pattern = "hazards.kahuola.org", custom_domain = true }]` to `worker/wrangler.toml`, so later
     deploys keep the domain;
   - change `worker_url` in `target/config/hazardd*.conf`, the URL in `target/scripts/demo.sh` and
     `target/scripts/ambient-faults.sh`, this file and `worker/README.md`;
   - redeploy the target, run the live checks and the fault matrix.
   You run: `! cd worker && npx wrangler deploy` (from the repository root).
7. **Retire the workers.dev URL** (after step 6 works on the target): set `workers_dev = false` in `wrangler.toml` (Claude)
   and deploy (you), or *Settings → Domains & Routes → workers.dev → Disable*. The old subdomain then remains only in the
   private git history; the public export (`scripts/export_public.sh`) starts from the current tree. Renaming the account's workers.dev subdomain itself (*Workers & Pages → Account details →
   Subdomain → Change*) is optional and affects every Worker in that account.

## 8. Target daemons (M2–M4: /dev/kahuola, hazardd, riskd, alertd, hmi-bridge)

Boot the target first (§6). Then on the host:
```bash
source ~/qnx800/qnxsdp-env.sh && cd target   # from the repository root
make test && make && make deploy                 # unit tests, cross-compile, copy to /data/kahuola on the target
ssh qnx 'cd /data/kahuola/tests && ./test_main'   # unit tests on the target
ssh qnx /data/kahuola/bin/kahuola-start.sh       # kahuolafs, alertd, hmi-bridge, hazardd, riskd (live, Vancouver -> Kamloops)
# test HMI: http://localhost:8080/ in a browser on the host (Windows or Ubuntu)
python3 scripts/ws_watch.py --clients 2 --duration 60 --tag check   # host-side HMI stand-in; raw logs in ~/kahuola-drive/internal/ (not for publication)
ssh qnx /data/kahuola/bin/kahuola-start.sh /data/kahuola/etc/hazardd-montana-fixture.conf /data/kahuola/etc/riskd-montana.conf   # repeatable demo
ssh qnx cat /dev/kahuola
ssh qnx /data/kahuola/bin/kahuola-stop.sh
```
- Simulate an unplugged network cable: `~/kahuola-drive/qemu/monitor.py 'set_link net0 off'` (and `on`). SSH also drops while the link is off.
- Target layout: `/data/kahuola/bin`, `etc` (configs), `routes`, `gps` (simulated tracks), `cache` (bundle.json, meta.json), `log`, `tests`.
- Details and verification: `target/README.md`.

## Log
- 2026-11-30: build-essential, qemu-system-x86 8.2.2, qemu-utils, cpu-checker installed; user added to `kvm` group.
  The current shell session does not yet show `kvm` in `groups` (WSL not fully restarted) → QEMU may need `sg kvm -c '…'` or a `wsl --shutdown`.
- 2026-11-30 23:25–23:32: SDP 8.0 + QEMU Quick Start image installed by the human (~25 min incl. download).
- 2026-11-30 23:39: first boot; target = `QNX qnxqemu 8.0.0 2026/06/05 x86pc x86_64`, ssh/scp OK.
- 2026-11-30 23:53: spikes A–F done. Total wall time for Phase 0 ≈ 1 h 15 min (22:39 → 23:54 HST).
- 2026-12-01 00:01: Spike F server stopped, QNX halted with `shutdown -b`, QEMU quit via monitor; console log deleted.
- 2026-12-01: Node 22 (nvm) + Wrangler 4.163.0; Worker M1 built and deployed to Cloudflare (KV HAZARD_CACHE, secret FIRMS_MAP_KEY set by the human, preview URLs off). Cron full refresh 316 ms CPU.
- 2026-12-01: local git repository created (branch `main`, no remote).
- 2026-12-01: M2 — kahuolafs (/dev/kahuola) and hazardd built, deployed and verified on the QEMU target (offline cache, stale flag, recovery).
- 2026-12-01: M3 — riskd (deterministic rules, evacuation route choice, stale/missing/coverage handling) + hazardd look-ahead window; unit tests pass on host and target.
- 2026-12-01: M4 — alertd (SCHED_FIFO 63, alert policy, self-checked 1 s deadline) + hmi-bridge (multi-client WebSocket) + test HMI page.
