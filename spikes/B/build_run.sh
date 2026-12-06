#!/bin/bash
set -e
source ~/qnx800/qnxsdp-env.sh >/dev/null
cd "$(dirname "$0")"; mkdir -p build
qcc -Vgcc_ntox86_64 -Wall -O2 -o build/https_get https_get.c -lcurl
scp -q build/https_get qnx:/tmp/https_get
echo "--- shell curl on target"; ssh qnx 'curl -sS -m 20 -o /dev/null -w "HTTP %{http_code} verify=%{ssl_verify_result} %{time_total}s\n" -A kahuola-phase0 https://api.github.com'
echo "--- libcurl C program on target"; ssh qnx '/tmp/https_get https://api.github.com && /tmp/https_get "https://api.weather.gc.ca/collections/weather-alerts/items?f=json&limit=1"'
