#!/bin/bash
# Host driver (run on the Ubuntu host, target booted and deployed): the ambient overlay under faults F1-F16.
# Starts a baseline, runs web/tests/harness.mjs against the real hmi-bridge, injects the fault at harness t~6 s, prints
# the overlay timeline. Logs in $OUT (default /tmp/kahuola-faults). Usage: ambient-faults.sh [all|a|b|c]
cd "$(dirname "$0")/.."; source ~/.nvm/nvm.sh >/dev/null; nvm use 22 >/dev/null
OUT=${OUT:-/tmp/kahuola-faults}; mkdir -p "$OUT"; B=/data/kahuola/bin
# One-time setup on the target: derived configs in /tmp (parked at Kalispell, Montana fixture; short stale limits for F1/F6/F10).
setup() { ssh qnx 'cd /tmp; K=/data/kahuola/etc
sed -e "s/^stale_after_s.*/stale_after_s = 900/" -e "s#^gps_replay.*#gps_replay = /tmp/gps-park.csv#" $K/riskd-montana.conf > riskd-park.conf
sed -e "s/^stale_after_s.*/stale_after_s = 20/" riskd-park.conf > riskd-park20.conf
sed -e "s#^gps_replay.*#gps_replay = /tmp/gps-offroute.csv#" riskd-park.conf > riskd-offroute.conf
sed -e "s#^gps_replay.*#gps_replay = /data/kahuola/gps/vancouver-kamloops-100kmh.csv#" riskd-park.conf > riskd-uncovered.conf
sed -e "s#^gps_replay.*#gps_replay = /tmp/no-such-gps.csv#" riskd-park.conf > riskd-nofix.conf
sed -e "s/^status_s.*/status_s = 5/" $K/hazardd-montana-fixture.conf > hz-park.conf
sed -e "s/^stale_after_s.*/stale_after_s = 20/" hz-park.conf > hz-park20.conf
sed -e "s#^worker_url.*#worker_url = https://127.0.0.1:9#" -e "s/^retry_s.*/retry_s = 10/" -e "s/^timeout_s.*/timeout_s = 5/" hz-park20.conf > hz-netdown.conf
sed -e "s#^worker_url.*#worker_url = https://hazards.kahuola.org/nope#" -e "s/^mode.*/mode = live/" -e "s/^retry_s.*/retry_s = 10/" hz-park20.conf > hz-404.conf
sed -e "s/^mode.*/mode = live/" hz-park.conf > hz-live.conf
printf "# parked at Stryker (route end; quiet: since rules/4 a real planned burn 6 km from Kalispell gives WATCH there)\n0,48.686600,-114.660000,0\n" > gps-park.csv
printf "# 10 km west of US-93 at Stryker\n0,48.686600,-114.796000,0\n" > gps-offroute.csv'; }
setup
CACHE=/data/kahuola/cache/bundle.json
start() { ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; KAHUOLA_SUPERVISOR=none $B/kahuola-start.sh $1 $2 >/dev/null"; sleep 12; }   # no supervisor: a killed daemon must stay dead
run() {  # name, hz conf, riskd conf, seconds, inject command (host shell)
  local n=$1; echo "### $n"; start "$2" "$3"
  node web/tests/harness.mjs http://127.0.0.1:8080 "$4" en > "$OUT/$n.log" 2>&1 &
  local h=$!; sleep 6; echo "inject at t~6: $5" >> "$OUT/$n.inject"; eval "$5"; wait $h
  ssh qnx "pidin -p kahuolafs ar >/dev/null 2>&1 || true"; cut -c1-200 "$OUT/$n.log" | sed 's/ conn=.*SUMMARY/ SUMMARY/' | tail -12
}
P="/tmp/hz-park.conf /tmp/riskd-park.conf"
case "${1:-all}" in all|a)
run F1  /tmp/hz-park20.conf /tmp/riskd-park20.conf 45 "ssh qnx 'slay -f hazardd'"
run F2  $P 30 "ssh qnx 'slay -f riskd'"
run F3  $P 20 "ssh qnx 'slay -f alertd'"
run F4  $P 20 "ssh qnx 'slay -f hmi-bridge'"
run F5  $P 20 "ssh qnx 'slay -f kahuolafs'"
run F6  /tmp/hz-park20.conf /tmp/riskd-park20.conf 45 "ssh qnx 'slay -f hazardd; sleep 1; $B/hazardd -c /tmp/hz-netdown.conf -v >> /data/kahuola/log/hazardd.log 2>&1 &'"
;; esac
case "${1:-all}" in all|b)
for s in F7:error F8:partial F9:stale; do n=${s%%:*}; v=${s#*:}
run $n $P 20 "ssh qnx 'slay -f hazardd; sed -e \"s/\\\"nws\\\":{\\\"label\\\":\\\"NWS active alerts\\\",\\\"status\\\":\\\"ok\\\"/\\\"nws\\\":{\\\"label\\\":\\\"NWS active alerts\\\",\\\"status\\\":\\\"$v\\\"/\" $CACHE > /data/kahuola/cache/.b.tmp; grep -c \\\"$v\\\" /data/kahuola/cache/.b.tmp; mv /data/kahuola/cache/.b.tmp $CACHE'"
done
run F10 /tmp/hz-park20.conf /tmp/riskd-park20.conf 45 "ssh qnx 'slay -f hazardd; sleep 1; $B/hazardd -c /tmp/hz-404.conf -v >> /data/kahuola/log/hazardd.log 2>&1 &'"
run CACHE-CORRUPT-WHILE-HAZARDD-DEAD $P 20 "ssh qnx 'slay -f hazardd; head -c 200 $CACHE > /data/kahuola/cache/.b.tmp; mv /data/kahuola/cache/.b.tmp $CACHE'"
;; esac
case "${1:-all}" in all|c)
# F12: corrupt cache at start-up, Worker unreachable (404)
echo "### F12"; ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; head -c 200 $CACHE > /tmp/trunc.json; cp /tmp/trunc.json $CACHE; KAHUOLA_SUPERVISOR=none $B/kahuola-start.sh /tmp/hz-404.conf /tmp/riskd-park.conf >/dev/null"; sleep 4
node web/tests/harness.mjs http://127.0.0.1:8080 20 en > $OUT/F12.log 2>&1; cut -c1-200 $OUT/F12.log | sed 's/ conn=.*SUMMARY/ SUMMARY/' | tail -6
run F13a /tmp/hz-live.conf /tmp/riskd-park.conf 25 "ssh qnx \"$B/setclock $(( $(date +%s) + 172800 ))\""; ssh qnx "$B/setclock $(date +%s)"   # live mode: fixture bundles are fresh from their fetch time
run F13b /tmp/hz-live.conf /tmp/riskd-park.conf 25 "ssh qnx \"$B/setclock $(( $(date +%s) - 172800 ))\""; ssh qnx "$B/setclock $(date +%s)"
run F14 $P 20 "ssh qnx 'slay -f riskd; sleep 1; $B/riskd -c /tmp/riskd-nofix.conf >> /data/kahuola/log/riskd.log 2>&1 &'"
run F15 $P 25 "ssh qnx 'slay -f riskd; sleep 1; $B/riskd -c /tmp/riskd-uncovered.conf >> /data/kahuola/log/riskd.log 2>&1 &'"
run OFFROUTE $P 25 "ssh qnx 'slay -f riskd; sleep 1; $B/riskd -c /tmp/riskd-offroute.conf >> /data/kahuola/log/riskd.log 2>&1 &'"
run F16 $P 20 "ssh qnx 'slay -s SIGSTOP hmi-bridge'"; ssh qnx 'slay -s SIGCONT hmi-bridge'
;; esac
ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1"; echo DONE
