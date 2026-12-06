#!/usr/bin/env python3
"""Host-side check (stdlib only): connect to ws://HOST:PORT/ws, print N messages with arrival times."""
import base64, os, socket, sys, time
host, port, n = (sys.argv[1] if len(sys.argv) > 1 else "127.0.0.1"), int(sys.argv[2]) if len(sys.argv) > 2 else 8080, int(sys.argv[3]) if len(sys.argv) > 3 else 5
s = socket.create_connection((host, port), timeout=5)
key = base64.b64encode(os.urandom(16)).decode()
s.sendall(f"GET /ws HTTP/1.1\r\nHost: {host}:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
buf = b""
while b"\r\n\r\n" not in buf: buf += s.recv(1024)
hdr, buf = buf.split(b"\r\n\r\n", 1); print(hdr.split(b"\r\n")[0].decode())
def need(k):
    global buf
    while len(buf) < k: buf += s.recv(4096)
t0 = time.time()
for i in range(n):
    need(2); ln = buf[1] & 0x7f; off = 2
    if ln == 126: need(4); ln = int.from_bytes(buf[2:4], "big"); off = 4
    need(off + ln); msg = buf[off:off + ln].decode(); buf = buf[off + ln:]
    print(f"+{time.time() - t0:5.2f}s  {msg}")
