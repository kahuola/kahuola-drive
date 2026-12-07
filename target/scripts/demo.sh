#!/bin/bash
# Demo runner (HOST side; target booted and deployed, HMI at http://localhost:8080). docs/DEMO_SCRIPT.md has the script.
#   demo.sh preflight        target, HMI, Worker and the recorded event reachable; nothing started
#   demo.sh us               scene 1: real past event, Chelan Hills Fire (fresh start; the quiet start is ~20 s long)
#   demo.sh ca               scene 2: Canada, Vancouver -> Kamloops (Dec 2 fixtures)
#   demo.sh live             today's live data (show for ~10 s), Vancouver -> Kamloops
#   demo.sh pane             the /dev/kahuola pane (real `cat /dev/kahuola` on the target, formatted; Ctrl-C ends)
#   demo.sh rec-shell        a neutral shell for recording: prompt 'demo $', title 'Kahu Ola Drive', no history
#   demo.sh unplug | plug    internet cut / restored on the target (default route removed / added back; the HMI link
#                            to the host stays up, like a car screen wired to its head unit) + hazardd refresh (SIGHUP)
#   demo.sh kill-riskd       slay riskd; ksupervisor restarts it
#   demo.sh resilience       scripted: unplug, wait for a WARNING while offline, slay riskd, plug back (with checks)
#   demo.sh status           one line from /dev/kahuola
#   demo.sh stop             stop Kahu Ola on the target (also restores the default route)
#   demo.sh dry-run [N]      every scene N times (default 1) with the expected results checked; exit 1 on any failure
#   demo.sh check <scene>    one scene with its checks: us | ca | live | resilience
# Logs: $OUT (default /tmp/kahuola-demo). Prints pass/fail only (no timing figures; licence rules).
set -u
cd "$(dirname "$0")/.."
source ~/.nvm/nvm.sh >/dev/null 2>&1; nvm use 22 >/dev/null 2>&1
OUT=${OUT:-/tmp/kahuola-demo}; mkdir -p "$OUT"
B=/data/kahuola/bin; E=/data/kahuola/etc
WORKER=https://hazards.kahuola.org
EVENT=us-wa-chelan-hills-2026-07-04
HMI=http://127.0.0.1:8080
UA=kahuola-drive-prototype-audit

dev() { ssh -o ConnectTimeout=5 qnx 'cat /dev/kahuola' 2>/dev/null; }
# q '<python expression on d>' : evaluates against the current /dev/kahuola JSON (d); prints the result
q() { dev | python3 -I -c "import sys,json
try: d=json.load(sys.stdin)
except Exception: d={}
th,hz,al,sv=d.get('threat') or {},d.get('hazards') or {},d.get('alert') or {},d.get('supervisor') or {}
print($1)"; }
# wait_for '<python condition>' seconds
wait_for() { local i; for ((i = 0; i < $2; i++)); do [ "$(q "$1")" = True ] && return 0; sleep 1; done; return 1; }
# Every scene starts with the target clock set to the host's UTC. The QEMU guest clock drifts over a long session, and
# riskd rightly refuses live data from a clock far behind the Worker's (CLOCK_NOT_PLAUSIBLE, grey). Fixture scenes do not
# need it, but a scene never inherits a clock from an earlier one. Fault tests that set a wrong clock do so themselves.
clock_sync() {
  ssh qnx "$B/setclock $(date -u +%s)" >/dev/null 2>&1 || { echo "  FAIL could not set the target clock"; return 1; }
  local t h; t=$(ssh qnx 'echo $EPOCHSECONDS' 2>/dev/null); h=$(date -u +%s)
  [[ "$t" =~ ^[0-9]+$ ]] && (( t - h <= 5 && h - t <= 5 )) || { echo "  FAIL target clock does not match the host"; return 1; }
}
start() { clock_sync; ssh qnx "$B/kahuola-start.sh $E/$1 $E/$2" | sed 's/^/  /'; }
net() {
  if [ "$1" = off ]; then ssh qnx 'route delete default >/dev/null 2>&1; route delete -inet6 default >/dev/null 2>&1; slay -s SIGHUP hazardd 2>/dev/null; true'
  else ssh qnx 'route add default 10.0.2.2 >/dev/null 2>&1; route add -inet6 default fe80::2%vtnet0 >/dev/null 2>&1; slay -s SIGHUP hazardd 2>/dev/null; true'; fi
}
FAILS=0
check() { if [ "$(q "$2")" = True ]; then echo "  PASS $1"; else echo "  FAIL $1"; FAILS=$((FAILS + 1))
  echo "       state: $(q "dict(mode=hz.get('mode'), source=hz.get('source'), online=hz.get('online'), degraded=th.get('sources_degraded'), sources=hz.get('sources'))")"; fi; }
checkv() { if [ "$2" = 0 ]; then echo "  PASS $1"; else echo "  FAIL $1"; FAILS=$((FAILS + 1)); fi; }

preflight() {
  local ok=0
  ssh -o ConnectTimeout=5 qnx true 2>/dev/null && echo "  PASS target reachable (ssh qnx)" || { echo "  FAIL target not reachable"; ok=1; }
  curl -s -m 5 -o /dev/null "$HMI/" && echo "  PASS HMI port 8080 forwarded" || echo "  INFO HMI not served yet (starts with a scene)"
  curl -s -m 10 -A "$UA" "$WORKER/v1/health" | grep -q '"ok":true' && echo "  PASS Worker /v1/health" || { echo "  FAIL Worker health"; ok=1; }
  local n; n=$(curl -s -m 10 -A "$UA" "$WORKER/v1/fixtures" | python3 -I -c "import sys,json; print(json.load(sys.stdin)['events']['$EVENT']['tiles'].count(',')+1)" 2>/dev/null)
  [ "$n" = 15 ] && echo "  PASS Worker serves the 15-tile Chelan recording" || { echo "  FAIL Worker serves ${n:-no} Chelan tiles, the route needs 15: deploy the Worker"; ok=1; }
  return $ok
}

# --- dry-run checks, expected results (docs/DEMO_SCRIPT.md, written before the runs) -----------------------------
harness() { node web/tests/harness.mjs $HMI "$1" "${2:-en}" > "$OUT/$3.log" 2>&1; grep '^SUMMARY' "$OUT/$3.log" | cut -c9-; }
sum() { python3 -I -c "import sys,json; s=json.loads(sys.argv[1]); print($2)" "$1"; }

dry_us() {
  echo "### us (Chelan Hills, real event)"; start hazardd-chelan-event.conf riskd-chelan.conf
  wait_for "th.get('data_state')=='fresh' and hz.get('event')=='$EVENT'" 20; checkv "event data fresh within 20 s" $?
  local s; s=$(harness 275 en us)   # long enough to see EVACUATE held, then lowered to WARNING (the earlier window ended right at the drop: intermittent FAIL)
  checkv "starts with the quiet pill (NONE, monitoring)" "$(sum "$s" "0 if s['normalPillSeen'] else 1")"
  checkv "levels appear in order NONE, ADVISORY, WATCH, WARNING, EVACUATE" "$(sum "$s" "0 if [l for l in s['levels'] if l in ('NONE','ADVISORY','WATCH','WARNING','EVACUATE')]==['NONE','ADVISORY','WATCH','WARNING','EVACUATE'] else 1")"
  checkv "never grey, never unavailable, never disconnected" "$(sum "$s" "0 if not (s['unavailable'] or s['lost'] or 'grey' in s['modes']) else 1")"
  checkv "ends on the way back at WARNING (EVACUATE held 60 s, then lowered)" "$(sum "$s" "0 if 'WARNING' in s['final'] else 1")"
  local wb; wb=$(grep -c 'away on your planned' "$OUT/us.log"); [ "$wb" -gt 0 ]; checkv "way back: 'km away on your planned route', not 'ahead' (B)" $?
  check "nothing degraded, no tile uncovered" "th.get('sources_degraded')==[] and th.get('uncovered_tiles')==0"
  checkv "one tone per alert change: WATCH, WARNING, EVACUATE (none on updates or the way back)" "$(sum "$s" "0 if [x['kind'] for x in s['tones']]==['tone','urgent','evacuate'] else 1")"
}
dry_ca() {
  echo "### ca (Vancouver -> Kamloops, Dec 2 fixtures)"; start hazardd-fixture.conf riskd.conf
  wait_for "th.get('data_state')=='fresh'" 20; checkv "fixture data fresh within 20 s" $?
  local s; s=$(harness 160 fr ca)   # WARNING comes ~2 min after a fresh start (304 km at x60)
  checkv "ADVISORY, WATCH and WARNING seen (French HMI)" "$(sum "$s" "0 if {'ADVISORY','WATCH','WARNING'} <= set(s['levels']) else 1")"
  checkv "never grey, never unavailable, never disconnected" "$(sum "$s" "0 if not (s['unavailable'] or s['lost'] or 'grey' in s['modes']) else 1")"
  checkv "one tone per alert change: WATCH, WARNING" "$(sum "$s" "0 if [x['kind'] for x in s['tones']]==['tone','urgent'] else 1")"
  check "all recorded sources ok (GOES: not in this recording)" "th.get('sources_degraded')==[] and all(v=='ok' or (k=='goes' and v=='skipped') for k,v in hz.get('sources',{}).items())"
}
dry_live() {
  echo "### live (today's data, ~10 s on screen)"; start hazardd.conf riskd.conf
  wait_for "th.get('data_state')=='fresh' and hz.get('mode')=='live'" 30; checkv "live data fresh within 30 s" $?
  local s; s=$(harness 12 en live)
  checkv "not grey, not unavailable" "$(sum "$s" "0 if not (s['unavailable'] or s['lost'] or 'grey' in s['modes']) else 1")"
  check "live, from the network, nothing degraded" "hz.get('mode')=='live' and hz.get('source')=='network' and th.get('sources_degraded')==[]"
}
resilience() {
  echo "### resilience (on the Canada scene)"; start hazardd-fixture.conf riskd.conf
  wait_for "th.get('data_state')=='fresh'" 20; checkv "fixture data fresh" $?
  node web/tests/harness.mjs $HMI 230 en > "$OUT/resilience.log" 2>&1 & local h=$!
  sleep 3; echo "  unplug (internet cut on the target)"; net off
  wait_for "hz.get('online') is False and hz.get('source')=='cache'" 20; checkv "hazardd serves its cache, marked offline" $?
  wait_for "al.get('level')=='WARNING'" 160; checkv "a WARNING still arrives while offline (alerts work from the cache)" $?
  local r0; r0=$(q "[s.get('restarts',0) for s in sv.get('services',[]) if s.get('name')=='riskd'][0]")
  echo "  slay riskd (mid-alert)"; ssh qnx 'slay -f riskd'
  wait_for "[s.get('restarts',0) for s in sv.get('services',[]) if s.get('name')=='riskd'][0] > $r0 and th.get('level') in ('WATCH','WARNING')" 15
  checkv "ksupervisor restarted riskd and the threat is back" $?
  check "the alert level was kept (WARNING) through the restart" "al.get('level')=='WARNING'"
  echo "  plug back in"; net on
  wait_for "hz.get('online') is True and hz.get('source')=='network'" 30; checkv "back online, fresh from the network" $?
  wait $h; local s; s=$(grep '^SUMMARY' "$OUT/resilience.log" | cut -c9-)
  checkv "HMI never lost its connection to the car" "$(sum "$s" "0 if not s['lost'] else 1")"
  checkv "alert tones: WATCH, WARNING once each; none again through the riskd restart (a grey tone may sound)" "$(sum "$s" "0 if [x['kind'] for x in s['tones'] if x['kind']!='grey']==['tone','urgent'] else 1")"
  local grey; grey=$(grep -c 'OVERLAY grey' "$OUT/resilience.log"); echo "  INFO grey overlay lines during the riskd restart: $grey (expected: a short 'cannot confirm' while riskd is down)"
}

case "${1:-}" in
  preflight) preflight ;;
  us) preflight >/dev/null || { preflight; exit 1; }; start hazardd-chelan-event.conf riskd-chelan.conf ;;
  ca) start hazardd-fixture.conf riskd.conf ;;
  live) start hazardd.conf riskd.conf ;;
  pane) exec python3 -I scripts/demo_pane.py ;;
  rec-shell) cd .. && exec env -i HOME="$HOME" PATH="$PATH" TERM="${TERM:-xterm-256color}" LANG="${LANG:-C.UTF-8}" \
               ${SSH_AUTH_SOCK:+SSH_AUTH_SOCK="$SSH_AUTH_SOCK"} HISTFILE=/dev/null bash --noprofile --rcfile target/scripts/rec_shell.rc -i ;;
  unplug) net off; echo "  internet cut on the target (default route removed)" ;;
  plug) net on; echo "  internet restored on the target" ;;
  kill-riskd) ssh qnx 'slay -f riskd' && echo "  riskd killed; ksupervisor restarts it" ;;
  resilience) resilience; echo "resilience: $FAILS failure(s)"; [ $FAILS = 0 ] ;;
  status) python3 -I scripts/demo_pane.py --once | sed -n '3p;8p;11p' ;;
  stop) net on; ssh qnx "$B/kahuola-stop.sh" ;;
  dry-run)
    N=${2:-1}; preflight || exit 1
    for ((k = 1; k <= N; k++)); do echo "=== dry run $k/$N"; dry_us; dry_ca; dry_live; resilience; done
    net on; echo "dry-run: $FAILS failure(s) in $N run(s); logs in $OUT"; [ $FAILS = 0 ] ;;
  check)
    case "${2:-}" in us) preflight >/dev/null || { preflight; exit 1; }; dry_us ;; ca) dry_ca ;; live) dry_live ;; resilience) resilience ;; *) exit 2 ;; esac
    net on; echo "check ${2}: $FAILS failure(s); logs in $OUT"; [ $FAILS = 0 ] ;;
  *) sed -n '2,17p' "$0"; exit 2 ;;
esac
