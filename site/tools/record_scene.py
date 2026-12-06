#!/usr/bin/env python3
"""Records one scene from the RUNNING hmi-bridge on the QNX target (QEMU, port 8080 on localhost) for the replay site.
   record_scene.py NAME --duration S [--lang en] [--out site/recordings] [--wait 90]
Waits until the bridge accepts a WebSocket (start the scene just before or after), then records for S seconds:
  - every state and heartbeat message, as the HMI page receives them;
  - every hazard bundle the page would fetch (/hazards.json, fetched when the bundle key changes, like app.js);
  - at the same moment, web/tests/harness.mjs runs the real HMI page against the same bridge. The sequence of overlay
    levels it saw (NAME.levels.json, no times) is the ground truth the replay test compares against; its raw,
    timestamped log stays private in internal/site-recordings/ (not published).
Licence rules (no QNX timing figures): times are whole seconds from the start of the recording; section ages are
rounded UP to whole seconds (keeps every "age > limit" decision for whole-second limits); monotonic clocks and alertd's
deadline self-check fields are removed. Output: OUT/NAME.json, OUT/NAME.levels.json."""
import argparse, base64, json, math, os, re, socket, subprocess, sys, time, urllib.request

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "..", ".."))
PRIVATE = os.path.join(ROOT, "internal", "site-recordings")   # git-ignored: raw timestamped screen logs


def levels_from_log(text):
    """Overlay mode/level sequence (consecutive duplicates removed) from a harness.mjs log."""
    seq = []
    for line in text.splitlines():
        m = re.match(r"^t=\s*\d+s OVERLAY (\S+)", line)
        if m:
            ml = "/".join(m.group(1).split("/")[:2])
            if not seq or seq[-1] != ml:
                seq.append(ml)
    return seq


def ws_connect(port, wait):
    end = time.time() + wait
    while True:
        try:
            s = socket.create_connection(("127.0.0.1", port), timeout=3)
            s.sendall(f"GET /ws HTTP/1.1\r\nHost: localhost:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
                      f"Sec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
            buf = b""
            while b"\r\n\r\n" not in buf:
                d = s.recv(4096)
                if not d:
                    raise ConnectionError
                buf += d
            if b" 101 " not in buf.split(b"\r\n")[0]:
                raise ConnectionError
            return s, buf.split(b"\r\n\r\n", 1)[1]
        except (OSError, ConnectionError):
            if time.time() > end:
                sys.exit("bridge not reachable")
            time.sleep(0.2)


def clean_state(d):
    d = json.loads(json.dumps(d))
    d.pop("mono_ns", None)
    al = d.get("alert") or {}
    for k in ("mono_ms", "deadline_ms", "deadline"):
        al.pop(k, None)
    for r in al.get("recent", []) or []:
        r.pop("mono_ms", None)
    return d


def clean_ages(a):
    return {k: (v if not isinstance(v, (int, float)) or v < 0 else int(math.ceil(v / 1000.0)) * 1000) for k, v in a.items()}


def bundle_key(hz):   # the same key as app.js maybeFetchBundle
    if not hz or hz.get("state") == "empty":
        return ""
    def js(k):   # JavaScript template-string conversion of hz[k]
        if k not in hz: return "undefined"
        v = hz[k]
        return "null" if v is None else ("true" if v is True else "false" if v is False else str(v))
    return f"{js('last_success')}|{js('generated')}"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("name"); ap.add_argument("--duration", type=float, required=True); ap.add_argument("--lang", default="en")
    ap.add_argument("--out", default=os.path.join(ROOT, "site", "recordings")); ap.add_argument("--port", type=int, default=8080)
    ap.add_argument("--wait", type=float, default=90)
    a = ap.parse_args()
    os.makedirs(a.out, exist_ok=True)
    s, buf = ws_connect(a.port, a.wait)
    t0 = time.time()
    os.makedirs(PRIVATE, exist_ok=True)
    log_path = os.path.join(PRIVATE, a.name + ".screen.log")
    log = open(log_path, "w")
    harness = subprocess.Popen(["node", os.path.join(ROOT, "target", "web", "tests", "harness.mjs"), f"http://127.0.0.1:{a.port}",
                                str(int(a.duration)), a.lang], stdout=log, stderr=subprocess.STDOUT, cwd=os.path.join(ROOT, "target"))
    events, bundles, last_key, beat_sec = [], {}, None, None
    s.settimeout(1.0)
    while time.time() - t0 < a.duration:
        try:
            d = s.recv(65536)
        except socket.timeout:
            continue
        if not d:
            events.append({"t": int(time.time() - t0), "close": True}); break
        buf += d
        while len(buf) >= 2:
            ln, hl = buf[1] & 127, 2
            if ln == 126: ln, hl = int.from_bytes(buf[2:4], "big"), 4
            elif ln == 127: ln, hl = int.from_bytes(buf[2:10], "big"), 10
            if len(buf) < hl + ln: break
            payload, buf = buf[hl:hl + ln], buf[hl + ln:]
            try: m = json.loads(payload)
            except ValueError: continue
            t = int(time.time() - t0)
            out = {"type": m.get("type")}
            if "ages_ms" in m: out["ages_ms"] = clean_ages(m["ages_ms"])
            if m.get("type") == "heartbeat":
                out["state_available"] = m.get("state_available", True)
                if beat_sec == t and events and events[-1]["m"]["type"] == "heartbeat":
                    events[-1]["m"] = out; continue          # one heartbeat per second is enough for the page
                beat_sec = t
                events.append({"t": t, "m": out})
            elif m.get("type") == "state":
                out["data"] = clean_state(m["data"])
                key = bundle_key(out["data"].get("hazards"))
                if key and key != last_key and key not in bundles:
                    try:
                        with urllib.request.urlopen(f"http://127.0.0.1:{a.port}/hazards.json", timeout=10) as r:
                            bundles[key] = json.loads(r.read())
                    except Exception as e:
                        print(f"bundle fetch failed for {key}: {e}", file=sys.stderr)
                last_key = key or last_key
                events.append({"t": t, "m": out})
    s.close()
    harness.wait(timeout=a.duration + 30); log.close()
    with open(os.path.join(a.out, a.name + ".levels.json"), "w") as f:
        json.dump({"scene": a.name, "screen_levels": levels_from_log(open(log_path).read())}, f)
    rec = {"scene": a.name, "recorded": time.strftime("%Y-%m-%d", time.gmtime(t0)), "duration_s": int(a.duration),
           "events": events, "bundles": bundles}
    with open(os.path.join(a.out, a.name + ".json"), "w") as f:
        json.dump(rec, f, separators=(",", ":"), ensure_ascii=False)
    n_states = sum(1 for e in events if "m" in e and e["m"]["type"] == "state")
    print(f"{a.name}: {n_states} states, {len(bundles)} bundles")


if __name__ == "__main__":
    main()
