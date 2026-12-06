#include "hz.h"
#include "kjson.h"
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const char *const HZ_KIND_NAMES[HZ_KIND_N] = { "fire", "fire_perimeter", "smoke", "weather_alert", "aqi", "fire_report" };

static int64_t days_from_civil(int y, unsigned m, unsigned d) {   /* Howard Hinnant's algorithm, UTC, no timezone */
    y -= m <= 2;
    const int64_t era = (y >= 0 ? y : y - 399) / 400;
    const unsigned yoe = (unsigned)(y - era * 400);
    const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
    const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    return era * 146097 + (int64_t)doe - 719468;
}

time_t hz_parse_iso(const char *s) {
    int Y, M, D, h, m, sec;
    if (!s || sscanf(s, "%4d-%2d-%2dT%2d:%2d:%2d", &Y, &M, &D, &h, &m, &sec) != 6) return 0;
    return (time_t)(days_from_civil(Y, (unsigned)M, (unsigned)D) * 86400 + h * 3600 + m * 60 + sec);
}

static kg_pt *pool_add(hz_set *s, size_t n) {
    if (s->pool_n + n > s->pool_cap) return NULL;
    kg_pt *p = s->pool + s->pool_n; s->pool_n += n; return p;
}
static kg_ring *rpool_add(hz_set *s, size_t n) {
    if (s->rpool_n + n > s->rpool_cap) return NULL;
    kg_ring *r = s->rpool + s->rpool_n; s->rpool_n += n; return r;
}

/* coords token = [[lon,lat],...] */
static int load_ring(hz_set *s, const char *js, const kj_tok *t, int arr, kg_ring *out) {
    int n = t[arr].size;
    kg_pt *p = pool_add(s, (size_t)n);
    if (!p) return -1;
    int j = arr + 1;
    for (int i = 0; i < n; i++) {
        p[i].lon = kj_num(js, t, kj_at(t, j, 0), 0);
        p[i].lat = kj_num(js, t, kj_at(t, j, 1), 0);
        j = kj_skip(t, j);
    }
    out->n = n; out->p = p;
    return 0;
}

static int load_polygon(hz_set *s, const char *js, const kj_tok *t, int arr, hz_poly *out) {
    int nr = t[arr].size;
    kg_ring *r = rpool_add(s, (size_t)nr);
    if (!r) return -1;
    int j = arr + 1;
    for (int i = 0; i < nr; i++) { if (load_ring(s, js, t, j, &r[i])) return -1; j = kj_skip(t, j); }
    out->nrings = nr; out->rings = r;
    return 0;
}

int hz_load(hz_set *s, const char *js, size_t len, char *err, size_t errlen) {
    memset(s, 0, sizeof *s);
    kj_tok *t;
    int nt = kj_parse_alloc(js, len, &t);
    if (nt <= 0) { snprintf(err, errlen, "invalid JSON (%d)", nt); return -1; }
    int rc = -1;
    if (!kj_eq(js, t, kj_get(js, t, 0, "schema"), "kahuola.hazards/1")) { snprintf(err, errlen, "unexpected schema"); goto out; }
    kj_str(js, t, kj_get(js, t, 0, "mode"), s->mode, sizeof s->mode);
    { char g[40]; kj_str(js, t, kj_get(js, t, 0, "generated"), g, sizeof g); s->generated = hz_parse_iso(g); }
    int feats = kj_get(js, t, 0, "features");
    if (feats < 0 || t[feats].type != KJ_ARRAY) { snprintf(err, errlen, "missing features"); goto out; }
    int src = kj_get(js, t, 0, "sources");
    if (src >= 0 && t[src].type == KJ_OBJECT) {
        s->have_sources = 1;
        if (t[src].size > 16) s->sources_overflow = 1;
        int j = src + 1;
        for (int q = 0; q < t[src].size && s->nsources < 16; q++) {
            int v = j + 1;
            kj_str(js, t, j, s->src_name[s->nsources], sizeof s->src_name[0]);
            kj_str(js, t, kj_get(js, t, v, "status"), s->src_status[s->nsources], sizeof s->src_status[0]);
            s->nsources++;
            j = kj_skip(t, v);
        }
    }
    int tl = kj_get(js, t, 0, "tiles");
    if (tl >= 0 && t[tl].type == KJ_ARRAY)
        for (int q = 0; q < t[tl].size && s->ntiles < 128; q++) {
            char id[16]; int lo, la;
            kj_str(js, t, kj_at(t, tl, q), id, sizeof id);
            char extra;
            if (sscanf(id, "%d_%d%c", &lo, &la, &extra) == 2 && lo >= -180 && lo <= 179 && la >= -90 && la <= 89) { s->tile_lon[s->ntiles] = lo; s->tile_lat[s->ntiles] = la; s->ntiles++; }
            else s->bad_tiles++;
        }

    /* Every number token is at most one coordinate value, so nt bounds the pools. */
    s->pool_cap = (size_t)nt / 2 + 1; s->rpool_cap = (size_t)nt / 4 + 1;
    s->pool = calloc(s->pool_cap, sizeof *s->pool); s->rpool = calloc(s->rpool_cap, sizeof *s->rpool);
    s->f = calloc((size_t)t[feats].size + 1, sizeof *s->f);
    if (!s->pool || !s->rpool || !s->f) { snprintf(err, errlen, "out of memory"); goto out; }

    int fi = feats + 1;
    for (int k = 0; k < t[feats].size; k++, fi = kj_skip(t, fi)) {
        hz_feature *f = &s->f[s->n];
        memset(f, 0, sizeof *f);
        /* Every feature is either used or counted as rejected: nothing is dropped silently. */
        int props = kj_get(js, t, fi, "properties"), geom = kj_get(js, t, fi, "geometry");
        if (props < 0 || geom < 0 || t[geom].type != KJ_OBJECT) { s->rejected++; continue; }
        f->kind = HZ_UNKNOWN;
        for (int q = 0; q < HZ_KIND_N; q++) if (kj_eq(js, t, kj_get(js, t, props, "kind"), HZ_KIND_NAMES[q])) f->kind = (hz_kind)q;
        if (f->kind == HZ_UNKNOWN) { s->rejected++; continue; }
        kj_str(js, t, kj_get(js, t, fi, "id"), f->id, sizeof f->id);
        kj_str(js, t, kj_get(js, t, props, "source"), f->source, sizeof f->source);
        { int ci = kj_get(js, t, props, "hazard_category"); if (ci >= 0 && t[ci].type == KJ_STRING) kj_str(js, t, ci, f->category, sizeof f->category); }
        { int ei = kj_get(js, t, props, "event"); if (ei >= 0 && t[ei].type == KJ_STRING) kj_str(js, t, ei, f->event, sizeof f->event); }
        { int si = kj_get(js, t, props, "severity"); double sv = kj_num(js, t, si, NAN);
          if (si < 0 || t[si].type != KJ_PRIMITIVE || !isfinite(sv) || sv != floor(sv) || sv < 0 || sv > 4) { s->rejected++; continue; }
          f->severity = (int)sv; }
        { char e[40]; int ei = kj_get(js, t, props, "expires"); f->expires = (ei >= 0 && t[ei].type == KJ_STRING) ? (kj_str(js, t, ei, e, sizeof e), hz_parse_iso(e)) : 0; }
        { char e[40]; int ii = kj_get(js, t, props, "issued"); f->issued = (ii >= 0 && t[ii].type == KJ_STRING) ? (kj_str(js, t, ii, e, sizeof e), hz_parse_iso(e)) : 0; }
        int co = kj_get(js, t, geom, "coordinates");
        if (co < 0 || t[co].type != KJ_ARRAY) { s->rejected++; continue; }
        int ok = 0;
        if (kj_eq(js, t, kj_get(js, t, geom, "type"), "Point")) {
            f->pts = pool_add(s, 1); f->npts = f->pts ? 1 : 0;
            if (f->pts) { f->pts[0].lon = kj_num(js, t, kj_at(t, co, 0), 0); f->pts[0].lat = kj_num(js, t, kj_at(t, co, 1), 0); ok = 1; }
        } else if (kj_eq(js, t, kj_get(js, t, geom, "type"), "MultiPoint")) {
            kg_ring r; if (load_ring(s, js, t, co, &r) == 0) { f->pts = (kg_pt *)r.p; f->npts = r.n; ok = 1; }
        } else if (kj_eq(js, t, kj_get(js, t, geom, "type"), "Polygon")) {
            f->polys = calloc(1, sizeof *f->polys);
            if (f->polys && load_polygon(s, js, t, co, &f->polys[0]) == 0) { f->npolys = 1; ok = 1; }
        } else if (kj_eq(js, t, kj_get(js, t, geom, "type"), "MultiPolygon")) {
            f->polys = calloc((size_t)t[co].size, sizeof *f->polys);
            int pj = co + 1; ok = f->polys != NULL;
            for (int q = 0; ok && q < t[co].size; q++, pj = kj_skip(t, pj)) ok = load_polygon(s, js, t, pj, &f->polys[f->npolys++]) == 0;
        }
        /* coordinates must be finite and on the globe */
        for (int q = 0; ok && q < f->npts; q++) ok = isfinite(f->pts[q].lon) && isfinite(f->pts[q].lat) && fabs(f->pts[q].lon) <= 180 && fabs(f->pts[q].lat) <= 90;
        for (int q = 0; ok && q < f->npolys; q++) for (int r = 0; ok && r < f->polys[q].nrings; r++) {
            ok = f->polys[q].rings[r].n >= (r == 0 ? 4 : 1);
            for (int v = 0; ok && v < f->polys[q].rings[r].n; v++) { kg_pt P = f->polys[q].rings[r].p[v]; ok = isfinite(P.lon) && isfinite(P.lat) && fabs(P.lon) <= 180 && fabs(P.lat) <= 90; }
        }
        if (ok && f->npts == 0 && f->npolys == 0) ok = 0;
        if (!ok) { free(f->polys); f->polys = NULL; f->npolys = 0; s->rejected++; continue; }
        /* bbox from the geometry itself: the bundle's bbox field is not trusted (a wrong one would hide the hazard) */
        f->bbox[0] = 180; f->bbox[1] = 90; f->bbox[2] = -180; f->bbox[3] = -90;
        #define GROW(P) do { \
                if ((P).lon < f->bbox[0]) f->bbox[0] = (P).lon; \
                if ((P).lon > f->bbox[2]) f->bbox[2] = (P).lon; \
                if ((P).lat < f->bbox[1]) f->bbox[1] = (P).lat; \
                if ((P).lat > f->bbox[3]) f->bbox[3] = (P).lat; \
            } while (0)
        for (int q = 0; q < f->npts; q++) GROW(f->pts[q]);
        for (int q = 0; q < f->npolys; q++)
            for (int r = 0; r < f->polys[q].nrings; r++)
                for (int v = 0; v < f->polys[q].rings[r].n; v++) GROW(f->polys[q].rings[r].p[v]);
        #undef GROW
        s->n++;
    }
    rc = 0;
out:
    free(t);
    if (rc) hz_free(s);
    return rc;
}

void hz_free(hz_set *s) {
    if (s->f) for (int i = 0; i < s->n; i++) free(s->f[i].polys);
    free(s->f); free(s->pool); free(s->rpool);
    memset(s, 0, sizeof *s);
}

time_t hz_reference_time(const hz_set *s, time_t wall_now) {
    return (!strcmp(s->mode, "fixture") && s->generated) ? s->generated : wall_now;
}

static const char *const WORKER_SOURCES[] = { "nws", "firms", "hms", "airnow", "wfigs", "nifc", "bcws", "eccc", "cwfis", "aqhi" };   /* live mode */

int hz_degraded_sources(const hz_set *s, const char *out[HZ_MAX_DEGRADED]) {
    int n = 0;
    if (s->rejected) out[n++] = "invalid_features";
    /* allow-list: anything other than ok / cached / skipped (including a missing or unknown status) is degraded */
    for (int i = 0; i < s->nsources && n < HZ_MAX_DEGRADED; i++)
        if (strcmp(s->src_status[i], "ok") && strcmp(s->src_status[i], "cached") && strcmp(s->src_status[i], "skipped")) out[n++] = s->src_name[i];
    if (s->sources_overflow && n < HZ_MAX_DEGRADED) out[n++] = "sources_overflow";
    if (strcmp(s->mode, "fixture")) {                                    /* live data must say what it covers */
        for (size_t k = 0; k < sizeof WORKER_SOURCES / sizeof *WORKER_SOURCES && n < HZ_MAX_DEGRADED; k++) {
            int found = 0;
            for (int i = 0; i < s->nsources; i++) if (!strcmp(s->src_name[i], WORKER_SOURCES[k])) found = 1;
            if (!found) out[n++] = WORKER_SOURCES[k];
        }
        if ((s->ntiles == 0 || s->bad_tiles) && n < HZ_MAX_DEGRADED) out[n++] = "tile_list";
        if (!s->generated && n < HZ_MAX_DEGRADED) out[n++] = "generated_time";   /* freshness cannot be checked */
    }
    return n;
}

int hz_has_tile(const hz_set *s, int lon, int lat) {
    if (s->ntiles == 0) return strcmp(s->mode, "fixture") == 0;   /* live data without a tile list covers nothing */
    for (int i = 0; i < s->ntiles; i++) if (s->tile_lon[i] == lon && s->tile_lat[i] == lat) return 1;
    return 0;
}

int hz_covers(const hz_set *s, kg_pt p) {
    if (!isfinite(p.lon) || !isfinite(p.lat)) return 0;
    return hz_has_tile(s, (int)floor(p.lon), (int)floor(p.lat));
}

double hz_dist_km(const hz_feature *f, kg_pt p) {
    double best = INFINITY;
    for (int i = 0; i < f->npts; i++) { double d = kg_dist_km(p, f->pts[i]); if (d < best) best = d; }
    for (int i = 0; i < f->npolys; i++) { double d = kg_poly_dist_km(p, f->polys[i].rings, f->polys[i].nrings); if (d < best) best = d; }
    return best;
}
