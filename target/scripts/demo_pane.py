#!/usr/bin/env python3
"""Demo pane: reads the REAL /dev/kahuola of the target (ssh qnx cat /dev/kahuola) once a second and prints the fields a
viewer can follow: threat, hazard data, alert, supervised services. Host-side formatting only; nothing is invented.
Left out on purpose (public video, licence rules): monotonic clock values, the alert deadline and its counters, and
curl's error text (it carries a time in ms).
   demo_pane.py [--once] [--interval 1]"""
import argparse, json, subprocess, sys, time

SV_STALE_S = 75   # ksupervisor rewrites its section at least every 30 s (up_s changes); older = not running (review E12)
_sv = {"key": None, "since": None}

def sv_line(sv, now):
    """Services line; the section carries no timestamp, so a section unchanged for SV_STALE_S is reported as not updated."""
    key = json.dumps(sv, sort_keys=True)
    if key != _sv["key"]:
        _sv["key"], _sv["since"] = key, now
    if sv and now - _sv["since"] > SV_STALE_S:
        return "services status not updated for over a minute (ksupervisor not running?)"
    return f"services ({sv.get('backend', '-')})  " + "  ".join(f"{s.get('name')}:{s.get('state')}" + (f" restarts={s['restarts']}" if s.get("restarts") else "")
                                                         for s in sv.get("services") or [])

def fmt(d, now=None):
    now = time.monotonic() if now is None else now
    th, hz, al, sv = d.get("threat") or {}, d.get("hazards") or {}, d.get("alert") or {}, d.get("supervisor") or {}
    top = (th.get("hazards") or [{}])[0]
    where = ""
    if top:
        where = (f"{top.get('along_km', 0):.0f} km along route" if top.get("where") == "route_ahead"
                 else f"{top.get('distance_km', 0):.1f} km from vehicle")
    rt = th.get("route") or {}
    lines = [
        "cat /dev/kahuola   (QNX resource manager, written by riskd / hazardd / alertd / ksupervisor)",
        "",
        f"threat   {th.get('level', '-'):<9} {th.get('reason', '-')}",
        f"         rules {th.get('rules', '-')}   route {th.get('route_planned', '-')} km {th.get('route_km', '-')}"
        f"   data {th.get('data_state', '-')}   degraded {','.join(th.get('sources_degraded') or []) or 'none'}",
        f"         top hazard {top.get('kind', '-')} {top.get('id', '')[:40]}  {where}" if top else "         no hazard",
        f"         route advice {rt.get('status', '-')}: {rt.get('label', '-')}",
        "",
        f"hazards  {hz.get('state', '-')}   source {hz.get('source', '-')}   online {hz.get('online', '-')}   mode {hz.get('mode', '-')}"
        f"{'   event ' + hz['event'] if hz.get('event') else ''}",
        f"         {hz.get('features', '-')} features in {hz.get('tiles', '-')} tiles   last success {hz.get('last_success', '-')}"
        f"{'   (refresh failed)' if hz.get('error') else ''}",
        "",
        f"alert    #{al.get('id', '-')} {al.get('kind', '-')} {al.get('level', '-')} ({al.get('reason', '-')})   data {al.get('data', '-')}"
        f"{'   lowering to ' + al['pending_deescalation'] if al.get('pending_deescalation') else ''}",
        f"         \"{(al.get('message') or {}).get('en', '')}\"",
        "",
        sv_line(sv, now),
    ]
    return "\n".join(lines)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--once", action="store_true"); ap.add_argument("--interval", type=float, default=1.0)
    a = ap.parse_args()
    while True:
        try:
            raw = subprocess.run(["ssh", "-o", "ConnectTimeout=3", "qnx", "cat /dev/kahuola"], capture_output=True, text=True, timeout=8).stdout
            out = fmt(json.loads(raw)) if raw.strip() else "/dev/kahuola not available (Kahu Ola stopped?)"
        except (subprocess.TimeoutExpired, json.JSONDecodeError) as e:
            out = f"/dev/kahuola: cannot read ({type(e).__name__})"
        if a.once:
            print(out); return
        sys.stdout.write("\x1b]0;Kahu Ola Drive: cat /dev/kahuola\x07\x1b[H\x1b[2J" + out + "\n"); sys.stdout.flush()   # neutral window title (video)
        time.sleep(a.interval)

if __name__ == "__main__":
    main()
