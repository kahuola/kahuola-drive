#!/bin/sh
# Runs ON THE TARGET (M2 done-when). Fixed timeline; the HOST unplugs the network at ~t=25 s and
# plugs it back at ~t=105 s (qemu/monitor.py 'set_link net0 off|on'). Results: /tmp/offline_test.log
K=/data/kahuola; L=/tmp/offline_test.log; C=/tmp/hazardd-offline-test.conf
sed -e 's/^stale_after_s.*/stale_after_s = 60/' -e 's/^retry_s.*/retry_s = 10/' -e 's/^status_s.*/status_s = 5/' -e 's/^timeout_s.*/timeout_s = 8/' $K/etc/hazardd.conf > $C
: > $L
snap() { echo "== t=$1 $2" >> $L; cat /dev/kahuola >> $L; }
slay -f hazardd 2>/dev/null; rm -rf $K/cache
$K/bin/hazardd -c $C -v >> /tmp/hazardd-offline.log 2>&1 &
sleep 20;  snap 20 "online, first live refresh"
sleep 10;  slay -s SIGHUP hazardd                       # t=30, network unplugged at ~25
sleep 15;  snap 45 "unplugged, refresh failed -> serving cache"
slay -f hazardd; sleep 1
$K/bin/hazardd -c $C -v >> /tmp/hazardd-offline.log 2>&1 &   # restart while offline: must load the disk cache
sleep 10;  snap 56 "restarted while unplugged -> cache from disk"
sleep 44;  snap 100 "unplugged, data older than stale_after_s=60 -> stale"
sleep 10;  slay -s SIGHUP hazardd                       # t=110, plugged back at ~105
sleep 15;  snap 125 "plugged back in -> fresh from network"
echo "== done" >> $L
