#!/bin/bash
set -e
source ~/qnx800/qnxsdp-env.sh >/dev/null
cd "$(dirname "$0")"; mkdir -p build
qcc -Vgcc_ntox86_64 -Wall -O2 -o build/kahuola_resmgr kahuola_resmgr.c
scp -q build/kahuola_resmgr qnx:/tmp/kahuola_resmgr
ssh qnx 'slay -f kahuola_resmgr 2>/dev/null; /tmp/kahuola_resmgr & sleep 1; ls -l /dev/kahuola; echo "--- cat /dev/kahuola"; cat /dev/kahuola; echo "--- second read"; cat /dev/kahuola; slay kahuola_resmgr; sleep 0.3; ls /dev/kahuola 2>&1 | head -1'
