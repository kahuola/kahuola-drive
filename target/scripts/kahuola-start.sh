#!/bin/sh
# Runs ON THE TARGET. Starts kahuolafs (/dev/kahuola), alertd, hmi-bridge, hazardd and riskd.
# Usage: kahuola-start.sh [hazardd.conf] [riskd.conf] [alertd.conf]      (defaults: live Vancouver -> Kamloops)
# Supervision (M6): KAHUOLA_SUPERVISOR = watchdog (default: ksupervisor starts and restarts the services from
# etc/services.conf) | plms (stub: refused until the official PLMS docs + licence) | none (no supervision; used by the
# ambient fault matrix, where a killed daemon must stay dead).
K=/data/kahuola
HCONF=${1:-$K/etc/hazardd.conf}
RCONF=${2:-$K/etc/riskd.conf}
ACONF=${3:-$K/etc/alertd.conf}
SUP=${KAHUOLA_SUPERVISOR:-watchdog}
mkdir -p $K/log
rm -f /dev/shmem/kahuola-alertd.state    # a system (scene) start is fresh: alertd resumes only after a restart (see alertd.c)
slay -f ksupervisor 2>/dev/null
for p in riskd hazardd hmi-bridge alertd; do pidin -p $p ar 2>/dev/null | grep -q $p && slay -f $p; done
if [ "$SUP" != "none" ]; then
    slay -f kahuolafs 2>/dev/null; sleep 1
    export HCONF RCONF ACONF KAHUOLA_SUPERVISOR=$SUP
    $K/bin/ksupervisor -c $K/etc/services.conf -p 40 >> $K/log/supervisor.log 2>&1 &
    waitfor /dev/kahuola 5 || { echo "supervisor ($SUP) did not start the services, see $K/log/supervisor.log"; tail -3 $K/log/supervisor.log; exit 1; }
    echo "started under ksupervisor ($SUP): kahuolafs, alertd ($ACONF), hmi-bridge, hazardd ($HCONF), riskd ($RCONF)"
    exit 0
fi
if ! pidin -p kahuolafs ar 2>/dev/null | grep -q kahuolafs; then
    $K/bin/kahuolafs >> $K/log/kahuolafs.log 2>&1 &
fi
waitfor /dev/kahuola 5 || { echo "kahuolafs did not start"; exit 1; }
sleep 1
$K/bin/alertd -c "$ACONF" >> $K/log/alertd.log 2>&1 &
$K/bin/hmi-bridge -c $K/etc/hmi-bridge.conf >> $K/log/hmi-bridge.log 2>&1 &
$K/bin/hazardd -c "$HCONF" -v >> $K/log/hazardd.log 2>&1 &
$K/bin/riskd -c "$RCONF" >> $K/log/riskd.log 2>&1 &
echo "started (no supervisor): kahuolafs, alertd ($ACONF), hmi-bridge, hazardd ($HCONF), riskd ($RCONF)"
