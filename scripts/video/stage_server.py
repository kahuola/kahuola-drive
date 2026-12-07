#!/usr/bin/env python3
"""Stage server for the submission video (docs/VIDEO_BUILD.md). Serves the stage page (scripts/video/stage/), the
project's fonts, and, with --pane LOG, the /dev/kahuola pane: once a second it reads the REAL device on the QNX target
(`ssh qnx cat /dev/kahuola`), formats it with target/scripts/demo_pane.py (the same formatter as `demo.sh pane`), serves
the text at /pane.json and appends every read, with the host time, to LOG. With --term FILE it serves FILE at /term.json
(shot 3: real target output captured by scripts/video/record.sh). /src/ serves the HMI's sources (target/web/src), which
tones.html uses to render the HMI's own alert tones.
   stage_server.py --port 8123 [--pane internal/video/capture/NAME/pane.jsonl] [--term internal/video/capture/shot3.json]"""
import argparse, functools, http.server, json, os, subprocess, sys, threading, time

ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(ROOT, "target", "scripts"))
import demo_pane  # noqa: E402  (fmt: the pane's formatter)

STATE = {"text": "", "t": 0.0, "ok": False}

def pane_loop(log):
    with open(log, "a", encoding="utf-8") as f:
        while True:
            t0 = time.time()
            try:
                raw = subprocess.run(["ssh", "-o", "ConnectTimeout=3", "qnx", "cat /dev/kahuola"], capture_output=True,
                                     text=True, timeout=8).stdout
                d = json.loads(raw)
                STATE.update(text=demo_pane.fmt(d), t=t0, ok=True)
                th, al, hz = d.get("threat") or {}, d.get("alert") or {}, d.get("hazards") or {}
                f.write(json.dumps({"t": round(t0, 3), "threat": th.get("level"), "reason": th.get("reason"), "alert": al.get("level"),
                                    "kind": al.get("kind"), "online": hz.get("online"), "source": hz.get("source"),
                                    "text": STATE["text"]}) + "\n"); f.flush()
            except Exception as e:  # noqa: BLE001 - a failed read is shown as such, never invented
                STATE.update(ok=False, t=t0); f.write(json.dumps({"t": round(t0, 3), "error": type(e).__name__}) + "\n"); f.flush()
            time.sleep(max(0.0, 1.0 - (time.time() - t0)))

class H(http.server.SimpleHTTPRequestHandler):
    term = None
    def log_message(self, *a): pass
    def end_headers(self):
        self.send_header("Cache-Control", "no-store"); super().end_headers()
    def do_GET(self):
        path = self.path.split("?")[0]
        if path in ("/pane.json", "/term.json"):
            body = json.dumps(STATE) if path == "/pane.json" else open(self.term, encoding="utf-8").read() if self.term else "[]"
            b = body.encode(); self.send_response(200); self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(b))); self.end_headers(); self.wfile.write(b); return
        return super().do_GET()
    def translate_path(self, path):
        p = path.split("?")[0]
        base = os.path.join(ROOT, "target", "web") if p.startswith(("/fonts/", "/src/")) else os.path.join(ROOT, "scripts", "video", "stage")
        rel = os.path.normpath(p.lstrip("/"))
        if rel.startswith(".."): return os.path.join(base, "404")
        return os.path.join(base, rel)

def main():
    ap = argparse.ArgumentParser(); ap.add_argument("--port", type=int, default=8123)
    ap.add_argument("--pane"); ap.add_argument("--term"); a = ap.parse_args()
    if a.pane:
        os.makedirs(os.path.dirname(os.path.abspath(a.pane)), exist_ok=True)
        threading.Thread(target=pane_loop, args=(a.pane,), daemon=True).start()
    H.term = a.term
    http.server.ThreadingHTTPServer(("127.0.0.1", a.port), H).serve_forever()

if __name__ == "__main__":
    main()
