#!/usr/bin/env python3
"""Mock hmi-bridge for HMI development without QEMU (stdlib only).
   mock_bridge.py [--port 8090] [--states web/mock/montana-states.jsonl] [--bundle web/mock/montana-bundle.json]
                  [--page build/www/index.html] [--interval 1.5] [--loop] [--silence-after N]
Serves the page at /, the bundle at /hazards.json, and on /ws replays recorded /dev/kahuola snapshots (one per line) as
{"type":"state","data":...} every --interval seconds, plus a heartbeat every second.
--silence-after N stops all messages after N states (to test the HMI's "connection lost" state)."""
import argparse, base64, hashlib, json, os, socket, socketserver, threading, time

GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"

def frame(text):
    b = text.encode(); n = len(b)
    if n < 126: h = bytes([0x81, n])
    elif n < 65536: h = bytes([0x81, 126]) + n.to_bytes(2, "big")
    else: h = bytes([0x81, 127]) + n.to_bytes(8, "big")
    return h + b

class Handler(socketserver.BaseRequestHandler):
    def handle(self):
        a = self.server.args
        req = b""
        while b"\r\n\r\n" not in req:
            d = self.request.recv(4096)
            if not d: return
            req += d
        head = req.split(b"\r\n\r\n")[0].decode("latin1"); line = head.split("\r\n")[0]
        hdrs = {k.strip().lower(): v.strip() for k, v in (l.split(":", 1) for l in head.split("\r\n")[1:] if ":" in l)}
        if line.startswith("GET /ws") and "sec-websocket-key" in hdrs:
            acc = base64.b64encode(hashlib.sha1((hdrs["sec-websocket-key"] + GUID).encode()).digest()).decode()
            self.request.sendall(f"HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: {acc}\r\n\r\n".encode())
            states = self.server.states; i, sent, beat, t0 = 0, 0, 0, time.time(); next_state = 0.0
            try:
                while True:
                    now = time.time() - t0
                    if a.silence_after and sent >= a.silence_after:
                        time.sleep(0.2); continue                      # stay connected, send nothing
                    if now >= next_state and (i < len(states) or a.loop):
                        self.request.sendall(frame(json.dumps({"type": "state", "ages_ms": {"threat": 500, "hazards": 2000, "alert": 500}, "data": states[i % len(states)]}))); i += 1; sent += 1
                        next_state = now + a.interval
                    if now >= beat:
                        self.request.sendall(frame(json.dumps({"type": "heartbeat", "seq": int(beat) + 1, "clients": 1, "uptime_s": int(now), "state_available": True, "ages_ms": {"threat": 500, "hazards": 2000, "alert": 500}})))
                        beat += 1
                    time.sleep(0.05)
            except OSError:
                return
        path = line.split(" ")[1] if " " in line else "/"
        if path in ("/", "/index.html"): body, ctype = open(a.page, "rb").read(), "text/html; charset=utf-8"
        elif path == "/hazards.json": body, ctype = open(a.bundle, "rb").read(), "application/json"
        else: body, ctype = b"not found\n", "text/plain"
        st = "200 OK" if body != b"not found\n" else "404 Not Found"
        self.request.sendall(f"HTTP/1.1 {st}\r\nContent-Type: {ctype}\r\nContent-Length: {len(body)}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n".encode() + body)

class Server(socketserver.ThreadingTCPServer):
    allow_reuse_address = True; daemon_threads = True

def main():
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8090)
    ap.add_argument("--states", default=os.path.join(root, "web/mock/montana-states.jsonl"))
    ap.add_argument("--bundle", default=os.path.join(root, "web/mock/montana-bundle.json"))
    ap.add_argument("--page", default=os.path.join(root, "build/www/index.html"))
    ap.add_argument("--interval", type=float, default=1.5)
    ap.add_argument("--loop", action="store_true")
    ap.add_argument("--silence-after", type=int, default=0)
    a = ap.parse_args()
    srv = Server(("127.0.0.1", a.port), Handler); srv.args = a
    srv.states = [json.loads(l) for l in open(a.states) if l.strip()]
    print(f"mock hmi-bridge on http://127.0.0.1:{a.port}/  ({len(srv.states)} states from {os.path.basename(a.states)})")
    srv.serve_forever()

if __name__ == "__main__":
    main()
