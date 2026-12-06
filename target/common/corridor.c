#include "corridor.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

#define DEG (M_PI / 180.0)

double corr_dist_km(corr_pt a, corr_pt b) {
    double dlat = (b.lat - a.lat) * DEG, dlon = (b.lon - a.lon) * DEG;
    double h = sin(dlat / 2) * sin(dlat / 2) + cos(a.lat * DEG) * cos(b.lat * DEG) * sin(dlon / 2) * sin(dlon / 2);
    return 2 * 6371.0 * asin(fmin(1.0, sqrt(h)));
}

int corr_load_route(const char *path, corr_pt *pts, int max) {
    FILE *f = fopen(path, "r");
    if (!f) return -1;
    char line[256]; int n = 0;
    while (fgets(line, sizeof line, f) && n < max) {
        char *h = strchr(line, '#'); if (h) *h = 0;
        double lat, lon;
        if (sscanf(line, " %lf , %lf", &lat, &lon) == 2 && lat >= -90 && lat <= 90 && lon >= -180 && lon <= 180)
            pts[n++] = (corr_pt){ lat, lon };
    }
    fclose(f);
    return n;
}

static int has(const corr_tiles *ts, int lon, int lat) {
    for (int i = 0; i < ts->n; i++) if (ts->t[i].lon == lon && ts->t[i].lat == lat) return 1;
    return 0;
}
static void add(corr_tiles *ts, int lon, int lat) {
    if (lat < -90 || lat > 89 || lon < -180 || lon > 179 || has(ts, lon, lat)) return;
    if (ts->n >= CORR_MAX_TILES) { ts->truncated = 1; return; }
    ts->t[ts->n++] = (corr_tile){ lon, lat };
}
static void add_circle(corr_tiles *ts, corr_pt p, double r_km) {
    double dlat = r_km / 111.0, dlon = r_km / (111.0 * fmax(0.05, cos(p.lat * DEG)));
    for (int lon = (int)floor(p.lon - dlon); lon <= (int)floor(p.lon + dlon); lon++)
        for (int lat = (int)floor(p.lat - dlat); lat <= (int)floor(p.lat + dlat); lat++) add(ts, lon, lat);
}

void corr_tiles_for_route(const corr_pt *pts, int n, double radius_km, corr_tiles *out) {
    memset(out, 0, sizeof *out);
    if (radius_km < 0) radius_km = 0;
    for (int i = 0; i < n; i++) {
        add_circle(out, pts[i], radius_km);
        if (i + 1 < n) {
            double d = corr_dist_km(pts[i], pts[i + 1]);
            int steps = (int)ceil(d / 5.0);
            for (int s = 1; s < steps; s++) {
                double f = (double)s / steps;
                add_circle(out, (corr_pt){ pts[i].lat + f * (pts[i + 1].lat - pts[i].lat), pts[i].lon + f * (pts[i + 1].lon - pts[i].lon) }, radius_km);
            }
        }
    }
}

void corr_add_padding(corr_tiles *ts, int count, unsigned (*rnd)(unsigned n)) {
    if (ts->n == 0 || count <= 0) return;
    corr_tile cand[CORR_MAX_TILES * 48]; int nc = 0;
    for (int i = 0; i < ts->n; i++)
        for (int dx = -3; dx <= 3; dx++) for (int dy = -3; dy <= 3; dy++) {
            int lon = ts->t[i].lon + dx, lat = ts->t[i].lat + dy;
            if ((dx || dy) && !has(ts, lon, lat) && nc < (int)(sizeof cand / sizeof cand[0])) {
                int dup = 0; for (int k = 0; k < nc; k++) if (cand[k].lon == lon && cand[k].lat == lat) { dup = 1; break; }
                if (!dup) cand[nc++] = (corr_tile){ lon, lat };
            }
        }
    for (int added = 0; added < count && nc > 0 && ts->n < CORR_MAX_TILES; added++) {
        unsigned k = rnd((unsigned)nc);
        add(ts, cand[k].lon, cand[k].lat);
        cand[k] = cand[--nc];
    }
}

void corr_shuffle(corr_tiles *ts, unsigned (*rnd)(unsigned n)) {
    for (int i = ts->n - 1; i > 0; i--) { unsigned j = rnd((unsigned)i + 1); corr_tile x = ts->t[i]; ts->t[i] = ts->t[j]; ts->t[j] = x; }
}

int corr_format(const corr_tiles *ts, char *buf, size_t len) {
    size_t o = 0;
    if (len) buf[0] = 0;
    for (int i = 0; i < ts->n; i++) {
        int w = snprintf(buf + o, len - o, "%s%d_%d", i ? "," : "", ts->t[i].lon, ts->t[i].lat);
        if (w < 0 || (size_t)w >= len - o) return -1;
        o += (size_t)w;
    }
    return (int)o;
}

double corr_route_len_km(const corr_pt *pts, int n) {
    double s = 0;
    for (int i = 0; i + 1 < n; i++) s += corr_dist_km(pts[i], pts[i + 1]);
    return s;
}

/* Sub-route [a, b] km (interpolated end points). Returns point count. */
static int slice(const corr_pt *pts, int n, double a, double b, corr_pt *out, int max) {
    int k = 0; double acc = 0;
    for (int i = 0; i + 1 < n && k < max - 1; i++) {
        double seg = corr_dist_km(pts[i], pts[i + 1]), s0 = acc, s1 = acc + seg;
        if (s1 >= a && s0 <= b && seg > 0) {
            double ta = a > s0 ? (a - s0) / seg : 0, tb = b < s1 ? (b - s0) / seg : 1;
            corr_pt pa = { pts[i].lat + ta * (pts[i + 1].lat - pts[i].lat), pts[i].lon + ta * (pts[i + 1].lon - pts[i].lon) };
            corr_pt pb = { pts[i].lat + tb * (pts[i + 1].lat - pts[i].lat), pts[i].lon + tb * (pts[i + 1].lon - pts[i].lon) };
            if (k == 0) out[k++] = pa;
            if (k < max) out[k++] = pb;
        }
        acc = s1;
    }
    if (k == 0 && n > 0) out[k++] = pts[n - 1];
    return k;
}

double corr_window(const corr_pt *pts, int n, double progress_km, double back_km, double ahead_km, double radius_km,
                   int max_tiles, corr_tiles *out, double *win_start, double *win_end) {
    static corr_pt sub[CORR_MAX_POINTS];
    double len = corr_route_len_km(pts, n);
    if (progress_km < 0) progress_km = 0;
    if (progress_km > len) progress_km = len;
    if (max_tiles > CORR_MAX_TILES) max_tiles = CORR_MAX_TILES;
    double a = progress_km - back_km < 0 ? 0 : progress_km - back_km;
    for (;;) {
        double b = progress_km + ahead_km > len ? len : progress_km + ahead_km;
        int k = slice(pts, n, a, b, sub, CORR_MAX_POINTS);
        corr_tiles_for_route(sub, k, radius_km, out);
        if ((out->n <= max_tiles && !out->truncated) || ahead_km <= 20) {
            if (out->n > max_tiles) out->n = max_tiles, out->truncated = 1;
            if (win_start) *win_start = a;
            if (win_end) *win_end = b;
            return b - progress_km;
        }
        ahead_km *= 0.9;
        if (ahead_km < 20) ahead_km = 20;
    }
}
