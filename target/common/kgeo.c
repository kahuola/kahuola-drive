#include "kgeo.h"
#include <math.h>

#define DEG (M_PI / 180.0)
#define KM_LAT 110.574

static void proj(kg_pt ref, kg_pt p, double *x, double *y) {
    double c = cos(ref.lat * DEG);
    double dlon = p.lon - ref.lon;
    if (dlon > 180) dlon -= 360; else if (dlon < -180) dlon += 360;
    *x = dlon * 111.320 * c;
    *y = (p.lat - ref.lat) * KM_LAT;
}

double kg_dist_km(kg_pt a, kg_pt b) {
    double dlat = (b.lat - a.lat) * DEG, dlon = (b.lon - a.lon) * DEG;
    double h = sin(dlat / 2) * sin(dlat / 2) + cos(a.lat * DEG) * cos(b.lat * DEG) * sin(dlon / 2) * sin(dlon / 2);
    return 2 * 6371.0088 * asin(fmin(1.0, sqrt(h)));
}

double kg_seg_dist_km(kg_pt p, kg_pt a, kg_pt b, double *t_out) {
    double ax, ay, bx, by;
    proj(p, a, &ax, &ay); proj(p, b, &bx, &by);
    double dx = bx - ax, dy = by - ay, l2 = dx * dx + dy * dy;
    double t = l2 > 0 ? -(ax * dx + ay * dy) / l2 : 0;
    if (t < 0) t = 0; else if (t > 1) t = 1;
    if (t_out) *t_out = t;
    double qx = ax + t * dx, qy = ay + t * dy;
    return sqrt(qx * qx + qy * qy);
}

static double cross2(double ax, double ay, double bx, double by) { return ax * by - ay * bx; }

double kg_segseg_dist_km(kg_pt a, kg_pt b, kg_pt c, kg_pt d, double *t_out) {
    double ax = 0, ay = 0, bx, by, cx, cy, dx, dy;
    proj(a, b, &bx, &by); proj(a, c, &cx, &cy); proj(a, d, &dx, &dy);
    /* proper intersection */
    double rx = bx - ax, ry = by - ay, sx = dx - cx, sy = dy - cy, den = cross2(rx, ry, sx, sy);
    if (fabs(den) > 1e-12) {
        double t = cross2(cx - ax, cy - ay, sx, sy) / den, u = cross2(cx - ax, cy - ay, rx, ry) / den;
        if (t >= 0 && t <= 1 && u >= 0 && u <= 1) { if (t_out) *t_out = t; return 0; }
    }
    /* otherwise the minimum is at an endpoint of one of the segments */
    double best, t, tt;
    best = kg_seg_dist_km(c, a, b, &t);
    { double x = kg_seg_dist_km(d, a, b, &tt); if (x < best) { best = x; t = tt; } }
    { double x = kg_seg_dist_km(a, c, d, NULL); if (x < best) { best = x; t = 0; } }
    { double x = kg_seg_dist_km(b, c, d, NULL); if (x < best) { best = x; t = 1; } }
    if (t_out) *t_out = t;
    return best;
}

int kg_in_ring(kg_pt p, kg_ring r) {
    int in = 0;
    for (int i = 0, j = r.n - 1; i < r.n; j = i++) {
        double xi = r.p[i].lon, yi = r.p[i].lat, xj = r.p[j].lon, yj = r.p[j].lat;
        if ((yi > p.lat) != (yj > p.lat) && p.lon < (xj - xi) * (p.lat - yi) / (yj - yi) + xi) in = !in;
    }
    return in;
}

double kg_poly_dist_km(kg_pt p, const kg_ring *rings, int nrings) {
    if (nrings <= 0) return INFINITY;
    if (kg_in_ring(p, rings[0])) {
        int in_hole = 0;
        for (int h = 1; h < nrings; h++) if (kg_in_ring(p, rings[h])) { in_hole = 1; break; }
        if (!in_hole) return 0;
    }
    double best = INFINITY;
    for (int r = 0; r < nrings; r++)
        for (int i = 0; i + 1 < rings[r].n; i++) {
            double d = kg_seg_dist_km(p, rings[r].p[i], rings[r].p[i + 1], NULL);
            if (d < best) best = d;
        }
    return best;
}

int kg_bbox_near(const double b[4], kg_pt p, double km) {
    double dlat = km / KM_LAT, dlon = km / (111.320 * fmax(0.05, cos(p.lat * DEG)));
    return p.lon >= b[0] - dlon && p.lon <= b[2] + dlon && p.lat >= b[1] - dlat && p.lat <= b[3] + dlat;
}

double kg_line_len_km(const kg_pt *pts, int n) {
    double s = 0;
    for (int i = 0; i + 1 < n; i++) s += kg_dist_km(pts[i], pts[i + 1]);
    return s;
}

double kg_line_locate(const kg_pt *pts, int n, kg_pt p, double from_km, double to_km, double *off_km) {
    double acc = 0, best = INFINITY, best_km = 0;
    if (n == 1) { if (off_km) *off_km = kg_dist_km(pts[0], p); return 0; }
    for (int i = 0; i + 1 < n; i++) {
        double seg = kg_dist_km(pts[i], pts[i + 1]);
        if (acc + seg >= from_km && (to_km < 0 || acc <= to_km)) {
            double t, d = kg_seg_dist_km(p, pts[i], pts[i + 1], &t);
            if (d < best) { best = d; best_km = acc + t * seg; }
        }
        acc += seg;
    }
    if (best == INFINITY) {          /* window empty: fall back to the whole line */
        return from_km > 0 || to_km >= 0 ? kg_line_locate(pts, n, p, 0, -1, off_km) : 0;
    }
    if (off_km) *off_km = best;
    return best_km;
}

kg_pt kg_line_at(const kg_pt *pts, int n, double km) {
    if (n <= 0) return (kg_pt){ 0, 0 };
    if (km <= 0) return pts[0];
    double acc = 0;
    for (int i = 0; i + 1 < n; i++) {
        double seg = kg_dist_km(pts[i], pts[i + 1]);
        if (acc + seg >= km) {
            double t = seg > 0 ? (km - acc) / seg : 0;
            return (kg_pt){ pts[i].lon + t * (pts[i + 1].lon - pts[i].lon), pts[i].lat + t * (pts[i + 1].lat - pts[i].lat) };
        }
        acc += seg;
    }
    return pts[n - 1];
}

int kg_line_slice(const kg_pt *pts, int n, double a_km, double b_km, kg_pt *out, int outmax) {
    if (n <= 0 || outmax < 2) return 0;
    double len = kg_line_len_km(pts, n);
    if (a_km < 0) a_km = 0;
    if (b_km > len) b_km = len;
    if (b_km < a_km) b_km = a_km;
    int k = 0;
    out[k++] = kg_line_at(pts, n, a_km);
    double acc = 0;
    for (int i = 0; i + 1 < n && k < outmax - 1; i++) {
        acc += kg_dist_km(pts[i], pts[i + 1]);          /* acc = km at vertex i+1 */
        if (acc > a_km && acc < b_km) out[k++] = pts[i + 1];
    }
    out[k++] = kg_line_at(pts, n, b_km);
    return k;
}
