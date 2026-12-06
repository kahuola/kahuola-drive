#!/usr/bin/env python3
"""Send a command to the QNX serial console and print output. Usage: console.py 'cmd' [wait_s]"""
import socket, sys, time
import os
s = socket.socket(socket.AF_UNIX); s.connect(os.path.join(os.path.dirname(os.path.abspath(__file__)), "serial.sock"))
s.settimeout(0.5)
def drain(t):
    out=b''; end=time.time()+t
    while time.time()<end:
        try:
            d=s.recv(65536)
            if not d: break
            out+=d
        except socket.timeout: pass
    return out
drain(0.5)
if len(sys.argv)>1 and sys.argv[1]:
    s.sendall(sys.argv[1].encode()+b'\r')
sys.stdout.write(drain(float(sys.argv[2]) if len(sys.argv)>2 else 3).decode(errors='replace'))
