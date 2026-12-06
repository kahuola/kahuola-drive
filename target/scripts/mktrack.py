#!/usr/bin/env python3
"""Make a simulated GPS replay track from a route file (host tool).
   mktrack.py ROUTE.csv OUT.csv [speed_kmh=90] [dt_s=1]
   Output: "t_s,lat,lon,speed_kmh", one row per dt along the route at constant speed (synthetic, not a real trip)."""
import math, sys

def load(path):
    pts = []
    for line in open(path):
        line = line.split('#', 1)[0].strip()
        if line:
            lat, lon = map(float, line.split(','))
            pts.append((lat, lon))
    return pts

def dist(a, b):
    p1, p2 = math.radians(a[0]), math.radians(b[0])
    dl, dp = math.radians(b[1] - a[1]), p2 - p1
    h = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * 6371.0088 * math.asin(min(1, math.sqrt(h)))

def main():
    route, out = sys.argv[1], sys.argv[2]
    speed = float(sys.argv[3]) if len(sys.argv) > 3 else 90.0
    dt = float(sys.argv[4]) if len(sys.argv) > 4 else 1.0
    pts = load(route)
    seg = [dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1)]
    total = sum(seg)
    step = speed * dt / 3600.0
    with open(out, 'w') as f:
        f.write(f"# synthetic GPS replay from {route.split('/')[-1]}: {total:.1f} km at {speed:.0f} km/h, dt {dt:g} s\n")
        f.write("# t_s,lat,lon,speed_kmh\n")
        d, t, i, acc = 0.0, 0.0, 0, 0.0
        while d <= total + 1e-9:
            while i < len(seg) - 1 and acc + seg[i] < d:
                acc += seg[i]; i += 1
            fr = (d - acc) / seg[i] if seg[i] else 0
            lat = pts[i][0] + fr * (pts[i + 1][0] - pts[i][0]); lon = pts[i][1] + fr * (pts[i + 1][1] - pts[i][1])
            f.write(f"{t:.0f},{lat:.6f},{lon:.6f},{speed:.0f}\n")
            d += step; t += dt
        f.write(f"{t:.0f},{pts[-1][0]:.6f},{pts[-1][1]:.6f},0\n")
    print(f"{out}: {total:.1f} km, {int(t / dt) + 1} rows")

if __name__ == '__main__':
    main()
