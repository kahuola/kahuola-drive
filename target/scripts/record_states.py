#!/usr/bin/env python3
"""Records the /dev/kahuola snapshots pushed by a running hmi-bridge into a JSONL file for the mock feed.
   record_states.py OUT.jsonl [--port 8080] [--duration 70]
Monotonic timestamps (mono_ns, mono_ms) are removed: differences between them would expose QNX timing (internal only).
Consecutive identical states are skipped."""
import argparse, base64, json, os, socket, time

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("out"); ap.add_argument("--port", type=int, default=8080); ap.add_argument("--duration", type=float, default=70)
    a = ap.parse_args()
    s = socket.create_connection(("127.0.0.1", a.port), timeout=10)
    s.sendall(f"GET /ws HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {base64.b64encode(os.urandom(16)).decode()}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    buf = b""
    while b"\r\n\r\n" not in buf: buf += s.recv(4096)
    buf = buf.split(b"\r\n\r\n", 1)[1]; end = time.time() + a.duration; out = []; last = None
    s.settimeout(2)
    while time.time() < end:
        try: d = s.recv(65536)
        except socket.timeout: continue
        if not d: break
        buf += d
        while len(buf) >= 2:
            ln, hl = buf[1] & 127, 2
            if ln == 126: ln, hl = int.from_bytes(buf[2:4], "big"), 4
            elif ln == 127: ln, hl = int.from_bytes(buf[2:10], "big"), 10
            if len(buf) < hl + ln: break
            m = json.loads(buf[hl:hl + ln]); buf = buf[hl + ln:]
            if m.get("type") != "state": continue
            snap = m["data"]; snap.pop("mono_ns", None)
            al = snap.get("alert", {}); al.pop("mono_ms", None)
            for r in al.get("recent", []): r.pop("mono_ms", None)
            key = json.dumps({k: v for k, v in snap.items() if k not in ("seq", "updated")}, sort_keys=True)
            if key != last: out.append(snap); last = key
    with open(a.out, "w") as f:
        for snap in out: f.write(json.dumps(snap, separators=(",", ":")) + "\n")
    print(f"{a.out}: {len(out)} distinct states")

if __name__ == "__main__":
    main()
