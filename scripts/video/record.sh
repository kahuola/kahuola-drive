#!/bin/bash
# Records the real captures for the submission video into internal/video/capture/ (docs/VIDEO_BUILD.md).
# Needs: the QNX 8.0 target running in QEMU and deployed (demo.sh preflight passes), Chrome and Node.js on Windows.
#   scripts/video/record.sh us|ca|shot3|site2|site12|all
# Each session: the stage server (real /dev/kahuola reads, logged to pane.jsonl), headless Chrome filming the stage page
# (capture.mjs), and the scene driven by target/scripts/demo.sh. Taps in the HMI are logged to actions.jsonl.
set -u
cd "$(dirname "$0")/../.."
ROOT=$(pwd); CAP=$ROOT/internal/video/capture; mkdir -p "$CAP"
DEMO=$ROOT/target/scripts/demo.sh; PORT=8123
CAPJS=$(wslpath -w "$ROOT/scripts/video/capture.mjs")
TODAY=$(date -u +"%-d %B %Y")
L1="Captured from QNX 8.0 running in QEMU, $TODAY · Prototype — not for real driving decisions"

server() {  # server NAME [extra args]: (re)start the stage server for one session
  stop_server
  local n=$1; shift
  python3 -I scripts/video/stage_server.py --port $PORT "$@" > "$CAP/$n/server.log" 2>&1 &
  SRVPID=$!; sleep 1.5
}
capture() {  # capture NAME URL SECONDS: films URL in the background (waits with wait_capture)
  local n=$1 url=$2 secs=$3
  powershell.exe -NoProfile -Command "node '$CAPJS' video --url '$url' --out '$(wslpath -w "$CAP/$n")' --seconds $secs --cmd '$(wslpath -w "$CAP/$n/cmd.jsonl")'" \
    > "$CAP/$n/capture.log" 2>&1 &
  CAPPID=$!
  for i in $(seq 1 60); do [ -s "$CAP/$n/meta.json" ] && break; sleep 0.5; done
}
act() { printf '%s\n' "{\"frame\":\"$2\",\"js\":$(python3 -I -c 'import json,sys; print(json.dumps(sys.argv[1]))' "$3")}" >> "$CAP/$1/cmd.jsonl"; }
mark() { printf '{"t":%s,"event":"%s"}\n' "$(date +%s.%N | cut -c1-14)" "$2" >> "$CAP/$1/events.jsonl"; }
wait_alert() {  # wait_alert NAME LEVEL TIMEOUT: until the real /dev/kahuola alert level (from pane.jsonl) is LEVEL
  for i in $(seq 1 "$3"); do tail -1 "$CAP/$1/pane.jsonl" 2>/dev/null | grep -q "\"alert\": \"$2\"" && return 0; sleep 1; done; return 1
}
tap() { act "$1" child "$2"; mark "$1" "tap: $3"; }   # a tap in the HMI (child frame)
# JS for a tap on SELECTOR in the HMI, retried for up to 3 s (the HMI redraws its panels); returns 1 if tapped, 0 if not
click() { echo "new Promise(function(r){var n=0;(function f(){var e=document.querySelector(\"$1\");if(e&&(!$2||e.offsetParent)){e.click();r(1)}else if(++n>30)r(0);else setTimeout(f,100)})()})"; }
wait_online() {  # wait_online NAME true|false TIMEOUT: until hazardd reports online True/False in the real reads
  for i in $(seq 1 "$3"); do tail -1 "$CAP/$1/pane.jsonl" 2>/dev/null | grep -q "\"online\": $2" && return 0; sleep 1; done; return 1
}
fresh() { rm -rf "$CAP/$1"; mkdir -p "$CAP/$1"; }
# the HMI plays its tones only after its sound button is pressed; that press plays one tone itself (logged, not an alert)
sound_on() { tap "$1" "$(click '#sound' 0)" "sound on"; }
wait_services() {  # wait_services NAME TIMEOUT: until the real reads show all five services running, none restarted
  for i in $(seq 1 "$2"); do
    tail -1 "$CAP/$1/pane.jsonl" 2>/dev/null | python3 -I -c 'import sys,json,re; t=json.loads(sys.stdin.read()).get("text",""); m=re.search(r"services.*",t); s=m.group(0) if m else ""; sys.exit(0 if s.count(":running")==5 and "restarts=" not in s else 1)' && return 0
    sleep 1; done; return 1
}
stop_server() { [ -n "${SRVPID:-}" ] && kill "$SRVPID" 2>/dev/null; SRVPID=; sleep 0.3; }
enc() { python3 -I -c 'import sys,urllib.parse; print(urllib.parse.quote(sys.argv[1]))' "$1"; }

rec_us() {  # shots 4-7 (and the run during which shot 3's target output is taken)
  # demo.sh stop first: otherwise the old supervisor's last "stopped" write can land after the new one's first "running"
  # write and stay in the pane until the next 30 s publish (after the quiet start)
  # The HMI page comes from hmi-bridge on the target, so filming starts once demo.sh us has returned (the quiet start
  # still has about 20 s to run then).
  "$DEMO" stop > /dev/null 2>&1; sleep 6
  fresh us; server us --pane "$CAP/us/pane.jsonl"
  mark us "demo.sh us"; "$DEMO" us > "$CAP/us/demo.log" 2>&1; mark us "demo.sh us returned"
  capture us "http://localhost:$PORT/stage.html?mode=hmi&l1=$(enc "$L1")&l2=$(enc "Real past event: Chelan Hills Fire, Washington · hazard data recorded for 4 July 2026 from public archives · vehicle drive simulated and time-compressed")" 300
  sound_on us; sleep 1; tap us "$(click '[data-act=startup-ok]' 0)" "start-up notice OK"
  wait_services us 20 && mark us "pane: every service running, no restarts"
  rec_shot3_output
  wait $CAPPID; stop_server
}
rec_shot3_output() {  # the real target output for shot 3, taken while the us scene runs
  mkdir -p "$CAP/shot3"
  python3 -I - "$CAP/shot3/term.json" <<'PY'
import json, subprocess, sys, time
steps = []
for cmd, pause in (("ssh qnx uname -a", 2400), ("ssh qnx pidin -p alertd", 3200), ("ssh qnx pidin -p kahuolafs", 3600)):
    out = subprocess.run(cmd.split(), capture_output=True, text=True, timeout=20).stdout
    steps.append({"cmd": cmd, "out": out, "taken": time.time(), "pause": pause})
json.dump(steps, open(sys.argv[1], "w"), indent=1)
PY
  mark us "shot 3 output taken from the target"
}
rec_shot3() {  # shot 3: the target output above, typed out in the neutral terminal page (prompt "demo $")
  [ -s "$CAP/shot3/term.json" ] || { echo "run 'record.sh us' first (shot 3's output is taken during that run)"; return 1; }
  rm -rf "$CAP/shot3/frames" "$CAP/shot3/frames.jsonl" "$CAP/shot3/meta.json"
  server shot3 --term "$CAP/shot3/term.json"
  capture shot3 "http://localhost:$PORT/stage.html?mode=term&wait=800" 18; wait $CAPPID; stop_server
}
rec_ca() {  # shots 8-11: Canada in French, language switch, internet cut, riskd killed, back online, What we monitor
  fresh ca; server ca --pane "$CAP/ca/pane.jsonl"
  capture ca "http://localhost:$PORT/stage.html?mode=hmi&l1=$(enc "$L1")&l2=$(enc "Canada, Vancouver to Kamloops · hazard data real, recorded 2 December 2026 · vehicle drive simulated")" 260
  sleep 3; mark ca "demo.sh ca"; "$DEMO" ca > "$CAP/ca/demo.log" 2>&1; mark ca "demo.sh ca returned"
  sleep 3; sound_on ca; sleep 3; tap ca "$(click '[data-act=startup-ok]' 0)" "start-up notice OK"
  local D B   # Details: data-act "details" on cards and the pill, "map" on WARNING/EVACUATE panels
  D=$(click '#overlay [data-act=details], #overlay [data-act=map]' 1); B=$(click '#back' 1)
  L() { click "#detail .langs button[data-l=$1]" 1; }   # only a visible button: Details must be open
  sleep 90; tap ca "$D" "Details"; sleep 1.5; tap ca "$(L fr)" "FR"; sleep 1.5; tap ca "$B" "Back"
  wait_alert ca WARNING 90 && mark ca "alert WARNING (French)"
  sleep 5; tap ca "$D" "Details"; sleep 1.5; tap ca "$(L en)" "EN"; sleep 1.3; tap ca "$(L es)" "ES"; sleep 1.3; tap ca "$(L fr)" "FR"
  sleep 1.3; tap ca "$(L en)" "EN"; sleep 1.3; tap ca "$B" "Back"
  sleep 3; mark ca "demo.sh unplug"; "$DEMO" unplug >> "$CAP/ca/demo.log" 2>&1
  wait_online ca false 40 && mark ca "hazardd offline (cache)"
  sleep 10; mark ca "demo.sh kill-riskd"; "$DEMO" kill-riskd >> "$CAP/ca/demo.log" 2>&1
  sleep 12; mark ca "demo.sh plug"; "$DEMO" plug >> "$CAP/ca/demo.log" 2>&1
  wait_online ca true 40 && mark ca "hazardd online"
  sleep 4; tap ca "$D" "Details"; sleep 1.5; tap ca "$(click '#covbtn' 1)" "What we monitor"
  wait $CAPPID; stop_server
}
rec_site2() {  # shot 2: the architecture diagram on the public site, then a zoom on the QNX box
  # The diagram is sized to fit the view whole; before the zoom, everything not wholly inside the QNX box fades out, so no
  # word is ever cut by the frame's edge.
  fresh site2; server site2
  capture site2 "http://localhost:$PORT/stage.html?mode=site&addr=$(enc https://demo.kahuola.org)&src=$(enc https://demo.kahuola.org/)" 26
  sleep 1; act site2 child "(function(){var f=document.querySelector('figure.arch'),v=f.querySelector('svg');v.style.height=(innerHeight-28)+'px';v.style.width='auto';v.style.maxWidth='100%';v.style.display='block';v.style.margin='0 auto';return 1})()"
  sleep 3; act site2 child "document.querySelector('figure.arch svg').scrollIntoView({behavior:'smooth',block:'center'}),1"; mark site2 "scroll to diagram"
  sleep 8; act site2 child "$(cat <<'JS'
(function(){var v=document.querySelector('figure.arch svg'),t=[...v.querySelectorAll('text')].find(e=>/QNX 8\.0 target/.test(e.textContent));
var box=[...v.querySelectorAll('rect')].filter(r=>{var a=r.getBoundingClientRect(),b=t.getBoundingClientRect();return a.left<=b.left&&a.top<=b.top&&a.right>=b.right&&a.bottom>=b.bottom}).sort((x,y)=>x.getBoundingClientRect().width-y.getBoundingClientRect().width)[0];
var B=box.getBoundingClientRect(),n=0;
v.querySelectorAll('text,rect,path,line,polyline,polygon,circle,ellipse,image').forEach(e=>{if(e===box)return;var a=e.getBoundingClientRect();
 if(a.left<B.left-0.5||a.top<B.top-0.5||a.right>B.right+0.5||a.bottom>B.bottom+0.5){e.style.transition='opacity 1s';e.style.opacity='0';n++}});
window.__qnxbox={l:B.left,t:B.top,w:B.width,h:B.height};return n})()
JS
)"; mark site2 "fade out all but the QNX box"
  sleep 1.6; act site2 child "$(cat <<'JS'
(function(){var b=window.__qnxbox,f=document.querySelector('figure.arch'),R=f.getBoundingClientRect(),m=24,s=Math.min((innerWidth-2*m)/b.w,(innerHeight-2*m)/b.h);
var cx=b.l+b.w/2,cy=b.t+b.h/2,dx=innerWidth/2-cx,dy=innerHeight/2-cy;
f.style.transformOrigin=(cx-R.left)+'px '+(cy-R.top)+'px';f.style.transition='transform 2.5s ease';f.style.transform='translate('+dx+'px,'+dy+'px) scale('+s+')';return s})()
JS
)"
  mark site2 "zoom"; wait $CAPPID; stop_server
}
rec_site12() {  # shot 12: the replay starting, then Try it live -> Kelowna, BC on /live/, Continue on the car screen
  fresh site12; server site12
  capture site12 "http://localhost:$PORT/stage.html?mode=site&addr=$(enc https://demo.kahuola.org)&src=$(enc https://demo.kahuola.org/)" 36
  sleep 7; act site12 child "document.querySelector('a.primary').click(),1"; act site12 main "setAddr('https://demo.kahuola.org/live/'),1"; mark site12 "Try it live"
  sleep 5; act site12 child "[...document.querySelectorAll('#presets button')].find(b=>/Kelowna/.test(b.textContent)).click(),1"; mark site12 "Kelowna, BC"
  # scroll so the notice (prototype, runs in your browser, not the QNX system) and the car screen are both in view
  sleep 4; act site12 child "(function(){var n=document.querySelector('.notice'),h=document.getElementById('hmi'),top=n.getBoundingClientRect().top+scrollY-12;scrollTo({top:top,behavior:'smooth'});return Math.round(h.getBoundingClientRect().bottom-n.getBoundingClientRect().top)})()"; mark site12 "scroll to the notice and the car screen"
  sleep 2.5; act site12 child "new Promise(function(r){var k=0;(function f(){var d=document.getElementById('hmi').contentDocument,e=d&&d.querySelector('[data-act=startup-ok]');if(e&&e.offsetParent){e.click();r(1)}else if(++k>40)r(0);else setTimeout(f,100)})()})"; mark site12 "Continue on the car screen"
  wait $CAPPID; stop_server
}

case "${1:-}" in
  us) rec_us ;; ca) rec_ca ;; shot3) rec_shot3 ;; site2) rec_site2 ;; site12) rec_site12 ;;
  all) rec_us && rec_shot3 && rec_ca && rec_site2 && rec_site12 ;;
  *) sed -n '2,6p' "$0"; exit 2 ;;
esac
