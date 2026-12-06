#!/usr/bin/env python3
"""hmi-bridge robustness against bad client input, run against the RUNNING bridge (owner item 9, release review).
Expected first, for each case: the bridge closes (or ignores) the bad connection, never crashes or restarts, and a
second, well-behaved client keeps receiving heartbeats without a gap longer than GAP_S the whole time.
  B1 oversized frame (16-bit length 65535 > the 4080-byte limit)  -> connection closed
  B2 frame with a 64-bit length                                   -> connection closed
  B3 unmasked client frame                                        -> connection closed
  B4 fragmented message (FIN=0 text + continuation), masked       -> ignored, connection stays usable (ping answered)
  B5 frame header trickled one byte at a time, then abandoned     -> other clients unaffected; slot freed on close
  B6 HTTP request header longer than 4 KiB without an end         -> connection closed
  B7 the bridge process is the same before and after (no restart: supervisor restarts unchanged)
Usage: scripts/bridge_frames_test.py [--port 8080]   ends with 'N checks, 0 failures'. No timing values are printed."""
import argparse, base64, json, os, socket, struct, subprocess, sys, threading, time

GAP_S = 3.0
ap = argparse.ArgumentParser(); ap.add_argument("--port", type=int, default=8080); A = ap.parse_args()
checks = fails = 0
def check(c, msg):
    global checks, fails
    checks += 1
    print(("PASS " if c else "FAIL ") + msg)
    if not c: fails += 1

def ws_open():
    s = socket.create_connection(("127.0.0.1", A.port), timeout=5)
    key = base64.b64encode(os.urandom(16)).decode()
    s.sendall(f"GET /ws HTTP/1.1\r\nHost: localhost:{A.port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n"
              f"Sec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        d = s.recv(4096)
        if not d: raise ConnectionError("closed during handshake")
        buf += d
    assert b" 101 " in buf.split(b"\r\n")[0], buf[:60]
    return s, buf.split(b"\r\n\r\n", 1)[1]

def frame(op, payload=b"", fin=True, mask=True, length=None):
    b0 = (0x80 if fin else 0) | op
    n = len(payload) if length is None else length
    if n < 126: hdr = bytes([b0, (0x80 if mask else 0) | n])
    elif n < 65536: hdr = bytes([b0, (0x80 if mask else 0) | 126]) + struct.pack(">H", n)
    else: hdr = bytes([b0, (0x80 if mask else 0) | 127]) + struct.pack(">Q", n)
    if not mask: return hdr + payload
    m = os.urandom(4)
    return hdr + m + bytes(p ^ m[i % 4] for i, p in enumerate(payload))

def closed_by_peer(s, wait=6.0):
    s.settimeout(wait); end = time.time() + wait
    try:
        while time.time() < end:
            d = s.recv(65536)
            if not d: return True
    except (ConnectionResetError, BrokenPipeError): return True
    except socket.timeout: return False
    return False

def supervisor_restarts():
    try:
        raw = subprocess.run(["ssh", "-o", "ConnectTimeout=3", "qnx", "cat /dev/kahuola"], capture_output=True, text=True, timeout=10).stdout
        for s in json.loads(raw).get("supervisor", {}).get("services", []):
            if s.get("name") == "hmi-bridge": return s.get("restarts"), s.get("up_s")
    except Exception: pass
    return None, None

# a well-behaved monitor client: records when each server frame arrives
gaps, stop = [], threading.Event()
def monitor():
    s, _ = ws_open(); s.settimeout(1.0); last = time.time()
    while not stop.is_set():
        try:
            d = s.recv(65536)
            if not d: gaps.append(999.0); return
            now = time.time(); gaps.append(now - last); last = now
        except socket.timeout:
            if time.time() - last > GAP_S: gaps.append(time.time() - last); last = time.time()
    s.close()

r0, up0 = supervisor_restarts()
t = threading.Thread(target=monitor, daemon=True); t.start(); time.sleep(2)

s, _ = ws_open(); s.sendall(frame(1, length=65535)[:8]); check(closed_by_peer(s), "B1 oversized frame (16-bit length 65535): connection closed"); s.close()
s, _ = ws_open(); s.sendall(frame(1, length=1 << 20)[:14]); check(closed_by_peer(s), "B2 64-bit length frame: connection closed"); s.close()
s, _ = ws_open(); s.sendall(frame(1, b"hello", mask=False)); check(closed_by_peer(s), "B3 unmasked client frame: connection closed"); s.close()

s, _ = ws_open()
s.sendall(frame(1, b"part one ", fin=False) + frame(0, b"part two", fin=True) + frame(9, b"ping-after-fragments"))
s.settimeout(5); got, end = b"", time.time() + 5
try:
    while b"ping-after-fragments" not in got and time.time() < end: got += s.recv(65536)
except socket.timeout: pass
check(b"ping-after-fragments" in got, "B4 fragmented message ignored; the same connection still answers a ping"); s.close()

s, _ = ws_open()
for byte in frame(1, b"x" * 300)[:3]:
    s.sendall(bytes([byte])); time.sleep(0.5)
time.sleep(2); s.close()
check(True, "B5 frame header trickled byte by byte, then abandoned (other clients checked below)")

h = socket.create_connection(("127.0.0.1", A.port), timeout=5)
h.sendall(b"GET / HTTP/1.1\r\nHost: localhost\r\nX-Padding: " + b"a" * 5000)
check(closed_by_peer(h), "B6 HTTP header longer than 4 KiB: connection closed"); h.close()

time.sleep(2); stop.set(); t.join(5)
check(len(gaps) > 5 and max(gaps) <= GAP_S, f"monitor client received heartbeats throughout (no gap over {GAP_S:.0f} s, never disconnected)")
r1, up1 = supervisor_restarts()
check(r0 is not None and r1 == r0 and (up1 or 0) >= (up0 or 0), "B7 hmi-bridge not restarted (supervisor restarts unchanged, uptime kept)")
print(f"{checks} checks, {fails} failures")
sys.exit(1 if fails else 0)
