#!/bin/bash
# Host driver for M6 (supervision): kills or hangs each daemon DURING AN ALERT on the target and records the screen
# (web/tests/harness.mjs against the real hmi-bridge) and the supervisor log. Run on the Ubuntu host with the target booted
# and deployed. Baseline: Vancouver -> Kamloops fixture, vehicle parked next to a fixture fire -> WARNING panel.
# Logs in $OUT (default /tmp/kahuola-sup-faults). Usage: supervisor-faults.sh
# Pass criteria (expected behaviour written before the run):
#   S1 slay -f riskd (SIGTERM) restarted (log: exited, restart 1, started); the WARNING panel never leaves the screen
#   S1b slay -s SIGKILL riskd  the same (log: exited (signal 9))
#   S2 SIGSTOP riskd (hung)     killed after its 5 s heartbeat limit and restarted, before alertd's 15 s riskd timeout; panel stays
#   S3 slay -f hazardd         restarted; panel stays (cached data)
#   S4 slay -f alertd          restarted; panel back within 5 s (a short "alert system not responding" grey is acceptable)
#   S5 slay -f hmi-bridge      restarted; panel back within 5 s (a short "connection lost" is acceptable)
#   S6 slay -f kahuolafs       restarted; its dependants restarted once /dev/kahuola is back; panel back within 5 s
#                              (grey in between is the safe state)
#   S7 riskd SIGKILLed every 1 s   5 restarts, then FAILED (logged), not restarted again; the screen ends grey
#   S8 kahuola-stop.sh         every process gone, nothing restarted
# Tones (fixed 2026-12-06; the harness switches sound on): after the inject no alert tone plays for the same WARNING, in
# every run (a grey tone is allowed where the screen goes grey). S4 also: the restarted alertd keeps the epoch and the
# alert number (since 2026-12-07 a restart raises no alert). S9 kahuola-start.sh again with the page left open (fresh /dev/kahuola, new epoch, numbering from 1): the
# same WARNING comes back without an alert tone, and never sounds on its updates.
# S10 slay -f alertd during a pending de-escalation (WARNING shown, WATCH pending; 2026-12-07): the WARNING stays until the
#     hold (configured 60 s) has run in full after the restart; it is never lowered earlier than the uninterrupted hold
#     would have; no alert tone; the lowering itself is silent.
# S6, S9 (2026-12-07): exactly one grey tone for the stay in grey, though the grey reason changes. S6 also: the restarted
#     alertd resumes from its RAM copy of the alert section (same epoch), WARNING kept.
cd "$(dirname "$0")/.."; source ~/.nvm/nvm.sh >/dev/null; nvm use 22 >/dev/null
OUT=${OUT:-/tmp/kahuola-sup-faults}; mkdir -p "$OUT"; B=/data/kahuola/bin; L=/data/kahuola/log/supervisor.log
ssh qnx 'sed -e "s#^gps_replay.*#gps_replay = /tmp/gps-vk-warn.csv#" /data/kahuola/etc/riskd.conf > /tmp/riskd-vkwarn.conf
printf "# parked near a fixture fire (WARNING)\n0,49.958790,-120.904426,0\n" > /tmp/gps-vk-warn.csv
sed -e "s#^gps_replay.*#gps_replay = /tmp/gps-vk-drop.csv#" /data/kahuola/etc/riskd.conf > /tmp/riskd-vkdrop.conf
printf "# parked near the fire (WARNING), then 30 km away (WATCH): a pending de-escalation\n0,49.958790,-120.904426,0\n1200,49.958790,-120.904426,0\n1260,50.199382,-120.714136,0\n" > /tmp/gps-vk-drop.csv'
start() { ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; : > $L; $B/kahuola-start.sh /data/kahuola/etc/hazardd-fixture.conf /tmp/riskd-vkwarn.conf >/dev/null"; sleep 15; }
FAILS=0
alert_id() { ssh qnx 'cat /dev/kahuola' | python3 -I -c "import sys,json; a=json.load(sys.stdin).get('alert') or {}; print(a.get('epoch'), a.get('id'), a.get('level'))"; }
# no alert tone after the inject (t >= 6 s): only "grey" may sound, once per grey
tone_check() {
  local t; t=$(grep '^SUMMARY' "$OUT/$1.log" | cut -c9- | python3 -I -c "import sys,json; print(' '.join(x['kind'] for x in json.load(sys.stdin)['tones'] if x['t'] >= 6 and x['kind'] != 'grey'))")
  if [ -z "$t" ]; then echo "  PASS $1 no alert tone after the inject"; else echo "  FAIL $1 alert tones after the inject: $t"; FAILS=$((FAILS + 1)); fi
}
run() {  # name, seconds, inject command
  local n=$1; echo "### $n"; [ "${NOSTART:-}" ] || start
  node web/tests/harness.mjs http://127.0.0.1:8080 "$2" en > "$OUT/$n.log" 2>&1 &
  local h=$!; sleep 6; echo "inject at t~6: $3" > "$OUT/$n.inject"; eval "$3"; wait $h
  ssh qnx "cat $L" > "$OUT/$n.sup"
  grep -E "OVERLAY" "$OUT/$n.log" | sed -E 's/^(t= *[0-9]+s) OVERLAY ([^ ]+).*/\1 \2/' | uniq -f1 | head -8
  grep -vE "backend|: started \(pid [0-9]+\)$" "$OUT/$n.sup" | cut -c22- | sed -E "s/[0-9]+ ?ms\b/<n> ms/g" | head -12
  grep ' TONE ' "$OUT/$n.log" | head -8; [ "$n" = S7 ] || tone_check "$n"
  case $n in S6|S9) local g; g=$(grep -c ' TONE grey' "$OUT/$n.log")
    if [ "$g" = 1 ]; then echo "  PASS $n exactly one grey tone for the stay in grey"; else echo "  FAIL $n grey tones: $g (expected 1)"; FAILS=$((FAILS + 1)); fi ;; esac
}
run S1 25 "ssh qnx 'slay -f riskd'"
run S1b 25 "ssh qnx 'slay -s SIGKILL riskd'"
run S2 30 "ssh qnx 'slay -s SIGSTOP riskd'"
run S3 25 "ssh qnx 'slay -f hazardd'"
start; A0=$(alert_id); NOSTART=1 run S4 25 "ssh qnx 'slay -f alertd'"; A1=$(alert_id)
read -r e0 i0 l0 <<< "$A0"; read -r e1 i1 l1 <<< "$A1"
if [ "$e0" = "$e1" ] && [ "$i1" = "$i0" ] && [ "$l1" = WARNING ]; then echo "  PASS S4 same epoch and number (#$i0: the restart raises no alert), WARNING kept"
else echo "  FAIL S4 alert before/after the restart: $A0 / $A1"; FAILS=$((FAILS + 1)); fi
run S5 25 "ssh qnx 'slay -f hmi-bridge'"
start; A0=$(alert_id); NOSTART=1 run S6 30 "ssh qnx 'slay -f kahuolafs'"; A1=$(alert_id)
read -r e0 i0 l0 <<< "$A0"; read -r e1 i1 l1 <<< "$A1"
if [ "$e0" = "$e1" ] && [ "$l1" = WARNING ]; then echo "  PASS S6 alertd resumed from its RAM copy (same epoch), WARNING kept"
else echo "  FAIL S6 alert before/after the kahuolafs restart: $A0 / $A1"; FAILS=$((FAILS + 1)); fi
run S7 50 "ssh qnx 'i=0; while [ \$i -lt 20 ]; do slay -s SIGKILL riskd 2>/dev/null; sleep 1; i=\$((i+1)); done'"
start; NOSTART=1 run S9 35 "ssh qnx '$B/kahuola-start.sh /data/kahuola/etc/hazardd-fixture.conf /tmp/riskd-vkwarn.conf >/dev/null'"
echo "### S10"   # alertd killed during a pending de-escalation
ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; : > $L; $B/kahuola-start.sh /data/kahuola/etc/hazardd-fixture.conf /tmp/riskd-vkdrop.conf >/dev/null"
TH=$(date +%s); node web/tests/harness.mjs http://127.0.0.1:8080 150 en > "$OUT/S10.log" 2>&1 & h=$!
lvl() { ssh qnx 'cat /dev/kahuola' 2>/dev/null | python3 -I -c "import sys,json
try: a=json.load(sys.stdin).get('alert') or {}
except Exception: a={}
print(a.get('level'), a.get('pending_deescalation'))"; }
T0=; for i in $(seq 1 90); do [ "$(lvl)" = "WARNING WATCH" ] && { T0=$(date +%s); break; }; sleep 1; done
if [ -z "$T0" ]; then echo "  FAIL S10 no pending de-escalation seen"; FAILS=$((FAILS + 1)); else
  sleep 20; TK=$(date +%s); ssh qnx 'slay -f alertd'; echo "inject: slay -f alertd, 20 s into the hold" > "$OUT/S10.inject"
  TL=; for i in $(seq 1 110); do l=$(lvl); case "$l" in WATCH*|ADVISORY*|NONE*) TL=$(date +%s); break ;; esac; sleep 1; done
  if [ -n "$TL" ] && [ $((TL - T0)) -ge 60 ] && [ $((TL - TK)) -ge 58 ]; then echo "  PASS S10 WARNING kept until the full hold after the restart (never earlier than without it)"
  else echo "  FAIL S10 lowered too early (or never)"; FAILS=$((FAILS + 1)); fi
fi
wait $h; ssh qnx "cat $L" > "$OUT/S10.sup"
t=$(grep '^SUMMARY' "$OUT/S10.log" | cut -c9- | python3 -I -c "import sys,json; print(' '.join(x['kind'] for x in json.load(sys.stdin)['tones'] if x['kind'] != 'grey' and x['t'] >= ${TK:-0} - $TH - 1))")
if [ -z "$t" ]; then echo "  PASS S10 no alert tone at the restart or the lowering"; else echo "  FAIL S10 alert tones after the restart: $t"; FAILS=$((FAILS + 1)); fi
echo "### S8"; ssh qnx "$B/kahuola-stop.sh; sleep 3; pidin -f an | grep -cE 'ksupervisor|riskd|alertd|hazardd|hmi-bridge|kahuolafs'; tail -3 $L" | tee "$OUT/S8.log"
echo "DONE: $FAILS tone/numbering failure(s)"
