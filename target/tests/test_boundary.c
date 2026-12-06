/* Boundary tests for the rules table (kahuola-rules/5: /1 rows unchanged, plus the fire_report rows of /4, plus every 'R' row on the road the car drives when driving back (/5); event-name rules (R3) and category rules (R1) are tested in test_rules.c). The oracle below restates the DOCUMENTED table
 * (target/README.md "riskd (M3)") independently of common/risk.c's RULES array. Every threshold is tested just below
 * (-10 m), at (computed distance <= threshold: rules are inclusive) and just above (+10 m), for every kind and severity. */
#include "../common/hz.h"
#include "../common/risk.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int t_fails, t_checks;

/* ---- oracle: documented table ---- */
typedef enum { K_FIRE, K_PERIM, K_SMOKE, K_WEATHER, K_AQI, K_REPORT } kind;
static const char *KN[] = { "fire", "fire_perimeter", "smoke", "weather_alert", "aqi", "fire_report" };
static int lv_max(int a, int b) { return a > b ? a : b; }
static int oracle(kind k, int sev, double vd, double rd) {
    int l = 0;
    if (k == K_FIRE || k == K_PERIM) {
        if (sev >= 2) {
            if (vd <= 2) l = lv_max(l, 4);
            if (vd <= 10) l = lv_max(l, 3);
            if (rd <= 5) l = lv_max(l, 3);
            if (vd <= 30) l = lv_max(l, 2);
            if (rd <= 15) l = lv_max(l, 2);
            if (vd <= 80) l = lv_max(l, 1);
        } else {
            if (vd <= 10) l = lv_max(l, 2);
            if (vd <= 30) l = lv_max(l, 1);
        }
    } else if (k == K_REPORT) {          /* kahuola-rules/4: reported fires, never EVACUATE */
        if (sev >= 2) {
            if (vd <= 10) l = lv_max(l, 3);
            if (rd <= 5) l = lv_max(l, 3);
            if (vd <= 30) l = lv_max(l, 2);
            if (rd <= 15) l = lv_max(l, 2);
            if (vd <= 80) l = lv_max(l, 1);
        } else {
            if (vd <= 10) l = lv_max(l, 2);
            if (vd <= 30) l = lv_max(l, 1);
        }
    } else if (k == K_SMOKE) {
        if (sev >= 3) { if (vd <= 0.5) l = lv_max(l, 2); if (rd <= 0.5) l = lv_max(l, 1); }
        else if (sev >= 1) { if (vd <= 0.5) l = lv_max(l, 1); }
    } else if (k == K_WEATHER) {
        if (sev == 4) { if (vd <= 0.5) l = lv_max(l, 3); if (rd <= 0.5) l = lv_max(l, 2); }
        if (sev == 3) { if (vd <= 0.5) l = lv_max(l, 2); if (rd <= 0.5) l = lv_max(l, 1); }
        if (sev == 2) { if (vd <= 0.5) l = lv_max(l, 1); }
    } else if (k == K_AQI) {
        if (sev == 4 && vd <= 50) l = lv_max(l, 2);
        if ((sev == 2 || sev == 3) && vd <= 50) l = lv_max(l, 1);
    }
    return l;
}

/* ---- geometry helpers matching the distance functions used by risk.c ---- */
#define LAT0 48.0
#define LON0 -114.0
#define KM_PER_DEG_GC (6371.0088 * M_PI / 180.0)      /* great circle: points */
#define KM_LAT_PROJ 110.574                             /* local projection: polygon edges (kgeo.c) */

static char bundle[16384];
static int bundle_one(kind k, int sev, const char *geom) {
    return snprintf(bundle, sizeof bundle,
        "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
        "\"tiles\":[],\"sources\":{},\"features\":[{\"type\":\"Feature\",\"id\":\"b:1\",\"bbox\":[-180,-90,180,90],\"geometry\":%s,"
        "\"properties\":{\"kind\":\"%s\",\"severity\":%d,\"source\":\"test\",\"country\":\"US\",\"issued\":null,\"expires\":null,\"text\":{\"en\":\"x\"}}}]}",
        geom, KN[k], sev);
}
/* Point exactly d km north of p (great circle), nudged so the computed distance is <= d. */
static kg_pt north_of(kg_pt p, double d) {
    kg_pt q = { p.lon, p.lat + d / KM_PER_DEG_GC };
    while (kg_dist_km(p, q) > d) q.lat -= 1e-12;
    return q;
}
/* Square polygon (side ~20 km) whose south edge is d km north of p (projected distance), nudged to <= d. */
static void square_north(kg_pt p, double d, char *geom, size_t len) {
    double s = p.lat + d / KM_LAT_PROJ, n = s + 0.18, w = p.lon - 0.15, e = p.lon + 0.15;
    for (;;) {
        kg_pt ring[5] = { { w, s }, { w, n }, { e, n }, { e, s }, { w, s } }; kg_ring r = { 5, ring };
        if (kg_poly_dist_km(p, &r, 1) <= d || d <= 0) break;
        s -= 1e-12;
    }
    snprintf(geom, len, "{\"type\":\"Polygon\",\"coordinates\":[[[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f]]]}",
             w, s, w, n, e, n, e, s, w, s);
}

static int g_dir = RISK_DIR_UNKNOWN;                     /* /5: direction given to riskd */
static int eval_level(const char *b, int blen, kg_pt veh, const kg_pt *route, int rn, double *vd_out) {
    hz_set hz; char err[64];
    if (hz_load(&hz, b, (size_t)blen, err, sizeof err)) { fprintf(stderr, "bundle: %s\n", err); return -9; }
    if (vd_out) *vd_out = hz_dist_km(&hz.f[0], veh);
    risk_input in = { .have_pos = 1, .pos = veh, .speed_kmh = 90, .route = route, .route_n = rn, .route_km_hint = -1, .route_id = "b",
                      .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .direction = g_dir };
    risk_output o; risk_eval(&in, &o);
    hz_free(&hz);
    return o.unknown ? -1 : (int)o.level;
}

static int fails_here;
static void expect(const char *what, kind k, int sev, double vd, double rd, int got) {
    int want = oracle(k, sev, vd, rd);
    t_checks++;
    if (got != want) { t_fails++; fails_here++; fprintf(stderr, "FAIL boundary %s %s sev%d vd=%.6f rd=%.6f: want %d got %d\n", what, KN[k], sev, vd, rd, want, got); }
}

void test_boundary(void) {
    const kg_pt veh = { LON0, LAT0 };
    int checks0 = t_checks;
    char geom[1024];
    const double eps = 0.01;
    /* ---- vehicle-distance thresholds, no route (rd = infinity) ---- */
    const double vthr[] = { 0.5, 2, 10, 30, 50, 80 };
    for (int k = 0; k <= K_REPORT; k++)
        for (int sev = 0; sev <= 4; sev++)
            for (size_t t = 0; t < sizeof vthr / sizeof *vthr; t++)
                for (int side = -1; side <= 1; side++) {
                    double d = vthr[t] + side * eps; int bl; double vd;
                    if (k == K_FIRE || k == K_AQI || k == K_REPORT) {   /* points: great-circle distance */
                        kg_pt q = north_of(veh, d);
                        snprintf(geom, sizeof geom, "{\"type\":\"Point\",\"coordinates\":[%.15f,%.15f]}", q.lon, q.lat);
                    } else square_north(veh, d, geom, sizeof geom); /* polygons: projected edge distance */
                    bl = bundle_one((kind)k, sev, geom);
                    int got = eval_level(bundle, bl, veh, NULL, 0, &vd);
                    expect(side < 0 ? "V below" : side == 0 ? "V at" : "V above", (kind)k, sev, vd, INFINITY, got);
                }
    /* inside polygons (distance 0) */
    for (int k = K_PERIM; k <= K_WEATHER; k++)
        for (int sev = 0; sev <= 4; sev++) {
            snprintf(geom, sizeof geom, "{\"type\":\"Polygon\",\"coordinates\":[[[%f,%f],[%f,%f],[%f,%f],[%f,%f],[%f,%f]]]}",
                     LON0 - .1, LAT0 - .1, LON0 - .1, LAT0 + .1, LON0 + .1, LAT0 + .1, LON0 + .1, LAT0 - .1, LON0 - .1, LAT0 - .1);
            int bl = bundle_one((kind)k, sev, geom); double vd;
            int got = eval_level(bundle, bl, veh, NULL, 0, &vd);
            expect("V inside", (kind)k, sev, vd, INFINITY, got);
        }
    /* ---- route-ahead thresholds: straight route north from the vehicle; hazard abeam the sample 60 km ahead ---- */
    kg_pt route_fwd[2] = { veh, { LON0, LAT0 + 150.0 / KM_PER_DEG_GC } };
    kg_pt abeam = kg_line_at(route_fwd, 2, 60.0);
    /* /5 (P1): the same hazards with the route REVERSED (it runs from 150 km north down to the vehicle, which is at its end).
     * pass 0: route north, direction unknown (as /4); pass 1: reversed route, driving back (reverse) -> the road behind in
     * planned terms is the road ahead: every 'R' row applies (oracle with rd); pass 2: reversed route, forward -> the
     * planned route ends here: no 'R' row may apply (oracle with rd = infinity). */
    kg_pt route_rev[2] = { route_fwd[1], veh };
    for (int pass = 0; pass < 3; pass++) {
    const kg_pt *route = pass == 0 ? route_fwd : route_rev;
    g_dir = pass == 0 ? RISK_DIR_UNKNOWN : pass == 1 ? RISK_DIR_REVERSE : RISK_DIR_FORWARD;
    const char *tag[3][3] = { { "R below", "R at", "R above" }, { "Rrev below", "Rrev at", "Rrev above" }, { "Rfwd-end below", "Rfwd-end at", "Rfwd-end above" } };
    const double rthr[] = { 0.5, 5, 15 };
    static const kind RK[] = { K_FIRE, K_PERIM, K_SMOKE, K_WEATHER, K_REPORT };
    for (size_t ki = 0; ki < sizeof RK / sizeof *RK; ki++)
        for (int sev = 0, k = RK[ki]; sev <= 4; sev++)
            for (size_t t = 0; t < sizeof rthr / sizeof *rthr; t++)
                for (int side = -1; side <= 1; side++) {
                    double d = rthr[t] + side * eps; double rd, vd;
                    if (k == K_FIRE || k == K_REPORT) {                      /* point d km east of the route (documented projection) */
                        kg_pt q = { abeam.lon + d / (111.320 * cos(abeam.lat * M_PI / 180)), abeam.lat };
                        rd = (q.lon - LON0) * 111.320 * cos(q.lat * M_PI / 180);    /* analytic: distance to the route meridian */
                        while (rd > d) { q.lon -= 1e-12; rd = (q.lon - LON0) * 111.320 * cos(q.lat * M_PI / 180); }
                        snprintf(geom, sizeof geom, "{\"type\":\"Point\",\"coordinates\":[%.15f,%.15f]}", q.lon, q.lat);
                    } else {                                                 /* polygon whose west edge is d km east */
                        /* narrow north-south extent: the edge's km-distance to other route samples barely changes */
                        double w = abeam.lon + d / (111.320 * cos(abeam.lat * M_PI / 180)), s = abeam.lat - 0.002, n = abeam.lat + 0.002, e = w + 0.2;
                        for (;;) { kg_pt ring[5] = { { w, s }, { w, n }, { e, n }, { e, s }, { w, s } }; kg_ring r = { 5, ring };
                                   rd = kg_poly_dist_km(abeam, &r, 1); if (rd <= d) break; w -= 1e-12; }
                        snprintf(geom, sizeof geom, "{\"type\":\"Polygon\",\"coordinates\":[[[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f]]]}",
                                 w, s, w, n, e, n, e, s, w, s);
                    }
                    int bl = bundle_one((kind)k, sev, geom);
                    /* rd: analytic closest approach to the route meridian (independent of the code's distance functions);
                       for polygons the closest edge point is the west edge at the polygon's northern corner (smallest cos) */
                    if (k != K_FIRE && k != K_REPORT) { double w = 0, n = 0; sscanf(strstr(geom, "[[[") + 3, "%lf,%lf", &w, &n);
                                       (void)n; double nlat = abeam.lat + 0.002; rd = (w - LON0) * 111.320 * cos(nlat * M_PI / 180); }
                    int got = eval_level(bundle, bl, veh, route, 2, &vd);
                    expect(tag[pass][side + 1], (kind)k, sev, vd, pass == 2 ? INFINITY : rd, got);
                }
    }
    g_dir = RISK_DIR_UNKNOWN;
    const kg_pt *route = route_fwd;
    /* Review #5 regression: small polygon 0.40 km from the route, between the former 1 km sample points */
    {
        kg_pt mid = kg_line_at(route, 2, 60.5);
        double w = mid.lon + 0.40 / (111.320 * cos(mid.lat * M_PI / 180)), s0 = mid.lat - 0.0009, n0 = mid.lat + 0.0009, e = w + 0.01;
        snprintf(geom, sizeof geom, "{\"type\":\"Polygon\",\"coordinates\":[[[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f],[%.15f,%.15f]]]}",
                 w, s0, w, n0, e, n0, e, s0, w, s0);
        int bl = bundle_one(K_WEATHER, 4, geom); double vd;
        int got = eval_level(bundle, bl, veh, route, 2, &vd);
        t_checks++; if (got != 2) { t_fails++; fails_here++; fprintf(stderr, "FAIL review #5: sev-4 polygon 0.40 km from route between samples: want WATCH(2) got %d\n", got); }
    }
    printf("  rule boundaries: %d checks (below/at/above every threshold, every kind x severity), %d failures\n", t_checks - checks0, fails_here);
}
