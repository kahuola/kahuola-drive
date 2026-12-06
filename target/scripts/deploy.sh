#!/bin/bash
# Copies our binaries, configs, routes and scripts to the QEMU target (ssh alias "qnx", see SETUP.md §5).
# Only our own build output is copied; libcurl/OpenSSL come from the target image itself.
set -euo pipefail
cd "$(dirname "$0")/.."
K=/data/kahuola
ssh qnx "mkdir -p $K/bin $K/etc $K/routes $K/gps $K/cache $K/log $K/tests/data $K/www; for p in ksupervisor riskd hazardd hmi-bridge alertd cpuhog kwatch kahuolafs; do slay -f \$p 2>/dev/null; done; rm -f $K/bin/*; true"
scp -q build/x86_64/kahuolafs build/x86_64/hazardd build/x86_64/riskd build/x86_64/alertd build/x86_64/hmi-bridge build/x86_64/cpuhog build/x86_64/setclock build/x86_64/kwatch build/x86_64/ksupervisor scripts/kahuola-start.sh scripts/kahuola-stop.sh scripts/offline-test.sh qnx:$K/bin/
scp -q config/*.conf qnx:$K/etc/
scp -q routes/*.csv routes/*.options qnx:$K/routes/
scp -q gps/*.csv qnx:$K/gps/
python3 -I scripts/build_hmi.py >/dev/null
scp -q build/www/index.html qnx:$K/www/
scp -q build/x86_64/test_main build/x86_64/sup_child qnx:$K/tests/
scp -q tests/data/*.json qnx:$K/tests/data/
ssh qnx "chmod 755 $K/bin/*; ls -l $K/bin"
