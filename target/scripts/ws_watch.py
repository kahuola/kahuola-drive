#!/usr/bin/env python3
"""Host-side HMI stand-in (stdlib only): connects N WebSocket clients to hmi-bridge, reconnects like the HMI page,
logs every alert change and the connection events. Raw logs go to ~/kahuola-drive/internal/ (INTERNAL, not for publication).
   ws_watch.py [--clients 2] [--duration 60] [--tag name] [--port 8080]
Prints a summary: alerts seen (id, kind, level, data), heartbeats, reconnects, and whether all clients saw the same alerts."""
import argparse, base64, json, os, socket, threading, time

def ws_connect(port):
    s = socket.create_connection(("127.0.0.1", port), timeout=5)
    key = base64.b64encode(os.urandom(16)).decode()
    s.sendall(f"GET /ws HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {key}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode())
    buf = b""
    while b"\r\n\r\n" not in buf:
        d = s.recv(4096)
        if not d: raise ConnectionError("closed during handshake")
        buf += d
    head, rest = buf.split(b"\r\n\r\n", 1)
    if b" 101 " not in head.split(b"\r\n")[0]: raise ConnectionError(head[:60])
    return s, rest

def frames(s, buf):
    s.settimeout(6)                       # > 4 s heartbeat watchdog like the HMI page
    while True:
        while len(buf) < 2: buf += recv(s)
        op, ln, hl = buf[0] & 15, buf[1] & 127, 2
        if ln == 126:
            while len(buf) < 4: buf += recv(s)
            ln, hl = int.from_bytes(buf[2:4], "big"), 4
        elif ln == 127:
            while len(buf) < 10: buf += recv(s)
            ln, hl = int.from_bytes(buf[2:10], "big"), 10
        while len(buf) < hl + ln: buf += recv(s)
        payload, buf = buf[hl:hl + ln], buf[hl + ln:]
        if op == 8: raise ConnectionError("server closed")
        if op == 1: yield payload.decode()

def recv(s):
    d = s.recv(65536)
    if not d: raise ConnectionError("eof")
    return d

def client(idx, args, stop, res, logf, lock):
    r = res[idx]
    while not stop.is_set():
        try:
            s, buf = ws_connect(args.port)
            r["connects"] += 1
            for msg in frames(s, buf):
                if stop.is_set(): break
                m = json.loads(msg); now = time.time()
                if m["type"] == "heartbeat": r["heartbeats"] += 1; continue
                al = m["data"].get("alert", {})
                for ra in al.get("recent", []):              # alerts raised while this client was disconnected
                    if r["seen_ids"] and ra["id"] not in r["seen_ids"] and ra["id"] != al.get("id") and ra["id"] > min(r["seen_ids"]):
                        r["missed"].append((ra["id"], ra["kind"], ra["level"], ra["data"], ra["reason"])); r["seen_ids"].add(ra["id"])
                if al.get("id") is not None: r["seen_ids"].add(al["id"])
                key = (al.get("id"), al.get("kind"), al.get("level"), al.get("data"), al.get("data_reason"), al.get("reason"))
                if al.get("alert") and key != r["last"]:
                    r["last"] = key; r["alerts"].append(key)
                    with lock: logf.write(json.dumps({"client": idx, "host_time": now, "alert": al}) + "\n")
                r["deadline"] = al.get("deadline")
            s.close()
        except Exception as e:
            r["drops"].append(str(e)[:40]); time.sleep(0.5)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--clients", type=int, default=2); ap.add_argument("--duration", type=float, default=60)
    ap.add_argument("--tag", default="run"); ap.add_argument("--port", type=int, default=8080); args = ap.parse_args()
    out = os.path.expanduser(f"~/kahuola-drive/internal/m4/ws_{args.tag}.jsonl"); os.makedirs(os.path.dirname(out), exist_ok=True)
    stop, lock = threading.Event(), threading.Lock()
    res = [{"connects": 0, "heartbeats": 0, "alerts": [], "drops": [], "last": None, "deadline": None, "seen_ids": set(), "missed": []} for _ in range(args.clients)]
    with open(out, "w") as logf:
        ts = [threading.Thread(target=client, args=(i, args, stop, res, logf, lock), daemon=True) for i in range(args.clients)]
        for t in ts: t.start()
        time.sleep(args.duration); stop.set()
        for t in ts: t.join(timeout=8)
    for i, r in enumerate(res):
        print(f"client {i}: connects={r['connects']} heartbeats={r['heartbeats']} alerts={len(r['alerts'])} reconnect_reasons={sorted(set(r['drops']))[:3]}")
    for a in res[0]["alerts"]: print("   alert #%s %-16s level=%-8s data=%s %s %s" % a)
    for a in res[0]["missed"]: print("   recovered after reconnect: alert #%s %-16s level=%-8s data=%s %s" % a)
    print(f"all clients saw the same alerts: {all(r['alerts'] == res[0]['alerts'] for r in res)}; last deadline block: {res[0]['deadline']}")

if __name__ == "__main__":
    main()
