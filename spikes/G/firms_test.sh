#!/bin/bash
# Spike G: test NASA FIRMS VIIRS NOAA-20 + NOAA-21 NRT (NOT SNPP) for one US and one Canada bbox.
# Reads FIRMS_MAP_KEY from ~/kahuola-drive/.env. The key is never printed or written to any file.
set -euo pipefail
ENV_FILE="$HOME/kahuola-drive/.env"
[ -f "$ENV_FILE" ] || { echo "ERROR: $ENV_FILE not found. Create it with a line FIRMS_MAP_KEY=<your key>."; exit 2; }
KEY=$(grep -E '^FIRMS_MAP_KEY=' "$ENV_FILE" | head -1 | cut -d= -f2- | tr -d '"'"'"' \r')
[ -n "$KEY" ] || { echo "ERROR: FIRMS_MAP_KEY is missing or empty in $ENV_FILE"; exit 2; }
cd "$(dirname "$0")"; mkdir -p firms_samples
declare -A BBOX=( [US_California]="-125,32,-114,42" [CA_BritishColumbia]="-139,48,-114,60" )
for sensor in VIIRS_NOAA20_NRT VIIRS_NOAA21_NRT; do
  for region in US_California CA_BritishColumbia; do
    out="firms_samples/${sensor}_${region}.csv"
    code=$(curl -sS -m 60 -o "$out" -w '%{http_code}' \
      "https://firms.modaps.eosdis.nasa.gov/api/area/csv/${KEY}/${sensor}/${BBOX[$region]}/1" 2>/dev/null || echo ERR)
    # data rows = non-empty lines minus the header; robust to a missing trailing newline
    lines=$(awk 'NF' "$out" 2>/dev/null | wc -l)
    rows=$(( lines > 0 ? lines - 1 : 0 ))
    head1=$(head -c 120 "$out" 2>/dev/null | head -1)
    echo "$sensor $region bbox=${BBOX[$region]} days=1 -> HTTP $code, rows=$rows, header: $head1"
  done
done
echo "--- key status (FIRMS mapserver/mapkey_status, transaction counts only)"
curl -sS -m 30 "https://firms.modaps.eosdis.nasa.gov/mapserver/mapkey_status/?MAP_KEY=${KEY}" 2>/dev/null | tr -d '\n' | sed -E 's/"[A-Za-z_]*key[A-Za-z_]*": *"[^"]*"/"key":"<hidden>"/Ig' | head -c 300; echo
