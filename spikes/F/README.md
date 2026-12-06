# Spike F — host bridge (WebSocket)
`ws_server.c` on the target (port 8080): serves a test page on `GET /` and upgrades `GET /ws` to an RFC 6455 WebSocket, pushing a JSON message every second. Handshake uses SHA-1/base64 from the target's libcrypto (`-lsocket -lcrypto`).
Path: target :8080 → QEMU user-net `hostfwd` → Ubuntu (WSL2) 0.0.0.0:8080 → Windows `localhost:8080` (WSL localhost forwarding).
Run: `./build_run.sh`; host check `python3 ws_client_test.py 127.0.0.1 8080 5` → `101 Switching Protocols` then 1 msg/s (1.03 s spacing).
**Browser: confirmed 2026-12-01** — the human opened **http://localhost:8080/** in a Windows browser and the counter increased every second.
**PASS** (Ubuntu host client + Windows browser).
Single-client demo only; Phase 1 hmi-bridge needs multi-client + reconnect.
