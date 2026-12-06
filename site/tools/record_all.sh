#!/bin/bash
# Records the replay site's scenes from real runs on the QNX target (QEMU booted, `make deploy` done, ssh alias "qnx").
# On-target code is unchanged: the scenes use the deployed binaries and configs; the gallery adds configs and a
# synthetic bundle in the target's cache (network off for hazardd), like the fault matrix does.
#   site/tools/record_all.sh [us|ca|resilience|gallery|all]     -> site/recordings/*.json + *.screen.log
set -u
cd "$(dirname "$0")/../.."
REC=site/tools/record_scene.py; OUT=site/recordings; B=/data/kahuola/bin; E=/data/kahuola/etc
mkdir -p "$OUT"
source ~/.nvm/nvm.sh >/dev/null 2>&1; nvm use 22 >/dev/null 2>&1
stop() { ssh qnx "$B/kahuola-stop.sh >/dev/null 2>&1; true"; }
# scene NAME SECONDS LANG HAZARDD_CONF RISKD_CONF : fresh start, recorded from the first moment the bridge is up
scene() {
  echo "### $1"; stop
  python3 -I $REC "$1" --duration "$2" --lang "$3" --out "$OUT" & local r=$!
  ssh qnx "$B/kahuola-start.sh $4 $5" | sed 's/^/  /'
  wait $r
}
us() { scene us 290 en $E/hazardd-chelan-event.conf $E/riskd-chelan.conf; }
ca() { scene ca 175 fr $E/hazardd-fixture.conf $E/riskd.conf; }
resilience() {
  echo "### resilience"; stop
  python3 -I $REC resilience --duration 250 --lang en --out "$OUT" & local r=$!
  target/scripts/demo.sh resilience | sed 's/^/  /'
  wait $r
}
gallery() {
  local G; G=$(mktemp -d)
  tnow() { ssh qnx 'python3 -c "import time; print(int(time.time()))"'; }   # the target clock: data must not look newer than it
  python3 -I site/tools/gallery_bundles.py "$G" "$(tnow)" >/dev/null
  ssh qnx "sed -e 's#^worker_url.*#worker_url = https://127.0.0.1:9#' -e 's/^retry_s.*/retry_s = 300/' -e 's/^timeout_s.*/timeout_s = 5/' -e 's/^status_s.*/status_s = 5/' $E/hazardd-montana-fixture.conf > /tmp/hz-gallery.conf
           sed -e 's#^gps_replay.*#gps_replay = /tmp/gps-gallery.csv#' $E/riskd-montana.conf > /tmp/riskd-gallery.conf"
  for d in "$G"/[0-9][0-9]; do
    local n; n=$(basename "$d"); stop
    python3 -I site/tools/gallery_bundles.py "$G" "$(tnow)" >/dev/null       # fresh timestamps for each scene
    scp -q "$d/bundle.json" "$d/meta.json" qnx:/data/kahuola/cache/ && scp -q "$d/pos.csv" qnx:/tmp/gps-gallery.csv
    scene "gallery-$n" 24 en /tmp/hz-gallery.conf /tmp/riskd-gallery.conf
  done
  cp "$G/scenes.json" "$OUT/gallery-scenes.json"; rm -rf "$G"
}
case "${1:-all}" in
  us) us ;; ca) ca ;; resilience) resilience ;; gallery) gallery ;;
  all) us; ca; resilience; gallery ;;
  *) echo "usage: record_all.sh [us|ca|resilience|gallery|all]"; exit 2 ;;
esac
stop; target/scripts/demo.sh stop >/dev/null 2>&1; echo "recordings in $OUT"
