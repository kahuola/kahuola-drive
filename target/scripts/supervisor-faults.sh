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
cd "$(dirname "$0")/.."; source ~/.nvm/nvm.sh >/dev/null; nvm use 22 >/dev/null
OUT=${OUT:-/tmp/kahuola-sup-faults}; mkdir -p "$OUT"; B=/data/kahuola/bin; L=/data/kahuola/log/supervisor.log
ssh qnx 'sed -e "s#^gps_replay.*#gps_replay = /tmp/gps-vk-warn.csv#" /data/kahuola/etc/riskd.conf > /tmp/riskd-vkwarn.conf
printf "# parked near a fixture fire (WARNING)\n0,49.958790,-120.904426,0\n" > /tmp/gps-vk-warn.csv'
start() { ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; : > $L; $B/kahuola-start.sh /data/kahuola/etc/hazardd-fixture.conf /tmp/riskd-vkwarn.conf >/dev/null"; sleep 15; }
run() {  # name, seconds, inject command
  local n=$1; echo "### $n"; start
  node web/tests/harness.mjs http://127.0.0.1:8080 "$2" en > "$OUT/$n.log" 2>&1 &
  local h=$!; sleep 6; echo "inject at t~6: $3" > "$OUT/$n.inject"; eval "$3"; wait $h
  ssh qnx "cat $L" > "$OUT/$n.sup"
  grep -E "OVERLAY" "$OUT/$n.log" | sed -E 's/^(t= *[0-9]+s) OVERLAY ([^ ]+).*/\1 \2/' | uniq -f1 | head -8
  grep -vE "backend|: started \(pid [0-9]+\)$" "$OUT/$n.sup" | cut -c22- | sed -E "s/[0-9]+ ?ms\b/<n> ms/g" | head -12
}
run S1 25 "ssh qnx 'slay -f riskd'"
run S1b 25 "ssh qnx 'slay -s SIGKILL riskd'"
run S2 30 "ssh qnx 'slay -s SIGSTOP riskd'"
run S3 25 "ssh qnx 'slay -f hazardd'"
run S4 25 "ssh qnx 'slay -f alertd'"
run S5 25 "ssh qnx 'slay -f hmi-bridge'"
run S6 30 "ssh qnx 'slay -f kahuolafs'"
run S7 50 "ssh qnx 'i=0; while [ \$i -lt 20 ]; do slay -s SIGKILL riskd 2>/dev/null; sleep 1; i=\$((i+1)); done'"
echo "### S8"; ssh qnx "$B/kahuola-stop.sh; sleep 3; pidin -f an | grep -cE 'ksupervisor|riskd|alertd|hazardd|hmi-bridge|kahuolafs'; tail -3 $L" | tee "$OUT/S8.log"
echo DONE
