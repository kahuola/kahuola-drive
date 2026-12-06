#!/usr/bin/env python3
"""Send one command to the QEMU monitor (./monitor.sock) and print the reply.
   e.g.  ./monitor.py 'set_link net0 off'   (simulate an unplugged network cable)
         ./monitor.py 'info network'"""
import os, socket, sys, time
s = socket.socket(socket.AF_UNIX)
s.connect(os.path.join(os.path.dirname(os.path.abspath(__file__)), "monitor.sock"))
s.settimeout(1.0)
def drain():
    out = b""
    try:
        while True:
            d = s.recv(65536)
            if not d: break
            out += d
    except socket.timeout:
        pass
    return out.decode(errors="replace")
drain()
s.sendall(sys.argv[1].encode() + b"\n")
time.sleep(0.3)
print("\n".join(l for l in drain().splitlines() if l.strip() and not l.startswith("(qemu)") and sys.argv[1] not in l))
