#!/bin/bash
set -e
source ~/qnx800/qnxsdp-env.sh >/dev/null
cd "$(dirname "$0")"; mkdir -p build
qcc -Vgcc_ntox86_64 -Wall -O2 -o build/ws_server ws_server.c -lsocket -lcrypto
ssh qnx 'slay -f ws_server 2>/dev/null; rm -f /tmp/ws_server; true'
scp -q build/ws_server qnx:/tmp/ws_server
ssh -f qnx 'nohup /tmp/ws_server 8080 </dev/null >/tmp/ws_server.log 2>&1 &'
sleep 1
echo "--- host check through QEMU port forward (host :8080 -> target :8080)"
python3 ws_client_test.py 127.0.0.1 8080 5
echo "Open http://localhost:8080/ in a browser (Windows or Ubuntu) to see the live page."
