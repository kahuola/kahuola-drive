/* riskd decision tests (host gcc and QNX target). Expected results are fixed in the table BEFORE running. */
#include "../common/hz.h"
#include "../common/risk.h"
#include "../common/kjson.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

extern int t_fails, t_checks;
#define RCHECK(c, ...) do { t_checks++; if (!(c)) { t_fails++; fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__); fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } } while (0)

static char *slurp(const char *p, size_t *len) {
    FILE *f = fopen(p, "rb"); if (!f) return NULL;
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    char *b = malloc((size_t)n + 1); if (fread(b, 1, (size_t)n, f) != (size_t)n) { fclose(f); free(b); return NULL; }
    fclose(f); b[n] = 0; *len = (size_t)n; return b;
}
static int load_route(const char *path, kg_pt *out, int max) {
    FILE *f = fopen(path, "r"); if (!f) return -1;
    char line[256]; int n = 0;
    while (fgets(line, sizeof line, f) && n < max) {
        char *h = strchr(line, '#'); if (h) *h = 0;
        double lat, lon; if (sscanf(line, " %lf , %lf", &lat, &lon) == 2) out[n++] = (kg_pt){ lon, lat };
    }
    fclose(f); return n;
}
/* Rule-scenario tests isolate the RULES: they explicitly declare the neighbourhood (+-2 tiles around the bundle's tiles)
 * covered. Coverage itself (review #9) is tested separately in C1-C4 with the bundles' real tile lists. */
static void declare_cover(hz_set *s) {
    if (s->ntiles == 0) return;
    int w = 999, e = -999, so = 999, n = -999;
    for (int i = 0; i < s->ntiles; i++) {
        if (s->tile_lon[i] < w) w = s->tile_lon[i];
        if (s->tile_lon[i] > e) e = s->tile_lon[i];
        if (s->tile_lat[i] < so) so = s->tile_lat[i];
        if (s->tile_lat[i] > n) n = s->tile_lat[i];
    }
    s->ntiles = 0;
    for (int lo = w - 2; lo <= e + 2; lo++) for (int la = so - 2; la <= n + 2 && s->ntiles < 128; la++) { s->tile_lon[s->ntiles] = lo; s->tile_lat[s->ntiles] = la; s->ntiles++; }
}

static int load_bundle_raw(hz_set *s, const char *path) {
    size_t len; char *js = slurp(path, &len); char err[128];
    if (!js) { fprintf(stderr, "cannot read %s\n", path); return -1; }
    int r = hz_load(s, js, len, err, sizeof err);
    free(js); return r;
}

static int load_bundle(hz_set *s, const char *path) {
    size_t len; char *js = slurp(path, &len); char err[128];
    if (!js) { fprintf(stderr, "cannot read %s\n", path); return -1; }
    int r = hz_load(s, js, len, err, sizeof err);
    if (r) fprintf(stderr, "hz_load %s: %s\n", path, err);
    else declare_cover(s);
    free(js); return r;
}

typedef struct {
    const char *name, *bundle;       /* bundle: NULL = no data */
    const char *route;               /* NULL = no route */
    int have_pos; double lat, lon;
    data_state data;
    const char *now_iso;             /* NULL = 2026-12-01T18:00:00Z */
    const char *exp_level, *exp_reason, *exp_route_status;   /* exp_route_status NULL = not checked */
} scenario;

/* ---------------- expected results (written before the first run) ---------------- */
static const scenario SC[] = {
    { "T1 at fire point (off route)",       "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 1, 48.4000, -114.5200, DATA_FRESH, NULL, "EVACUATE", "FIRE_AT_VEHICLE", NULL },
    { "T2 US-93 ~8.8 km from fire",         "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 1, 48.4700, -114.4700, DATA_FRESH, NULL, "WARNING", "FIRE_NEAR_VEHICLE", "CURRENT_ROUTE_CLEAR" },
    { "T3 Whitefish, fire 8.6 km off route ahead", "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 1, 48.4106, -114.3375, DATA_FRESH, NULL, "WATCH", "FIRE_NEAR_ROUTE_AHEAD", "NOT_NEEDED" },
    { "T4 Kalispell, route ahead passes fire", "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 1, 48.1958, -114.3129, DATA_FRESH, NULL, "WATCH", "FIRE_NEAR_ROUTE_AHEAD", NULL },
    { "T5 ~49 km from fire, no route",      "data/bundle_mt_fixture.json", NULL, 1, 48.0600, -114.0800, DATA_FRESH, NULL, "ADVISORY", "FIRE_IN_REGION", NULL },
    { "T6 Coquitlam in rainfall warning",   "data/bundle_ca_fixture.json", NULL, 1, 49.2838, -122.7932, DATA_FRESH, NULL, "WATCH", "SEVERE_WEATHER_ALERT", NULL },
    { "T7 Sechelt, nothing near",           "data/bundle_bc_corridor_fixture.json", NULL, 1, 49.4700, -123.7600, DATA_FRESH, NULL, "NONE", "NO_THREAT_FOUND", NULL },
    { "T8 Sechelt, stale data",             "data/bundle_bc_corridor_fixture.json", NULL, 1, 49.4700, -123.7600, DATA_STALE, NULL, "UNKNOWN", "STALE_DATA_NO_KNOWN_THREAT", NULL },
    { "T9 T2 with stale data",              "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 1, 48.4700, -114.4700, DATA_STALE, NULL, "WARNING", "FIRE_NEAR_VEHICLE", NULL },
    { "T10 no hazard data",                 NULL, "../routes/montana-us93.csv", 1, 48.4700, -114.4700, DATA_MISSING, NULL, "UNKNOWN", "NO_HAZARD_DATA", NULL },
    { "T13 data covers another area",       "data/bundle_mt_fixture.json", NULL, 1, 47.6100, -122.3300, DATA_FRESH, NULL, "UNKNOWN", "NO_HAZARD_DATA_FOR_POSITION", NULL },
    { "T11 no GPS fix",                     "data/bundle_mt_fixture.json", "../routes/montana-us93.csv", 0, 0, 0, DATA_FRESH, NULL, "UNKNOWN", "NO_GPS_FIX", NULL },
};

static void level_of(const char *json, char *lv, size_t n) {
    const char *p = strstr(json, "\"level\":\""); lv[0] = 0;
    if (p) { p += 9; size_t i = 0; while (p[i] && p[i] != '"' && i + 1 < n) { lv[i] = p[i]; i++; } lv[i] = 0; }
}

static int run(const scenario *s, const risk_route *opts, int nopt, int reverse, int live_mode, char *json, size_t jlen) {
    static kg_pt route[256];
    hz_set hz; int have_hz = 0;
    if (s->bundle) { if (load_bundle(&hz, s->bundle)) return -1; have_hz = 1; }
    if (have_hz && reverse) for (int i = 0, j = hz.n - 1; i < j; i++, j--) { hz_feature t = hz.f[i]; hz.f[i] = hz.f[j]; hz.f[j] = t; }
    if (have_hz && live_mode) snprintf(hz.mode, sizeof hz.mode, "live");
    int rn = s->route ? load_route(s->route, route, 256) : 0;
    risk_input in = {
        .have_pos = s->have_pos, .pos = { s->lon, s->lat }, .speed_kmh = 90,
        .route = rn > 0 ? route : NULL, .route_n = rn, .route_km_hint = -1, .route_id = "planned",
        .hz = have_hz ? &hz : NULL, .data = s->data, .data_age_s = s->data == DATA_STALE ? 1200 : 30,
        .now = hz_parse_iso(s->now_iso ? s->now_iso : "2026-12-01T18:00:00Z"),
        .options = opts, .noptions = nopt,
    };
    risk_output o; risk_eval(&in, &o);
    int r = risk_json(&o, NULL, json, jlen);
    if (have_hz) hz_free(&hz);
    return r;
}

/* Synthetic bundle: one fire perimeter square of side ~2 km centred at (lat,lon), plus optional second one. */
static int synth_bundle(char *buf, size_t len, const double (*c)[2], int n) {
    int w = snprintf(buf, len, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\",\"tiles\":[],\"sources\":{},\"features\":[");
    for (int i = 0; i < n; i++) {
        double lat = c[i][0], lon = c[i][1], d = 0.01;
        w += snprintf(buf + w, len - (size_t)w, "%s{\"type\":\"Feature\",\"id\":\"synthetic:%d\",\"bbox\":[%.4f,%.4f,%.4f,%.4f],"
            "\"geometry\":{\"type\":\"Polygon\",\"coordinates\":[[[%.4f,%.4f],[%.4f,%.4f],[%.4f,%.4f],[%.4f,%.4f],[%.4f,%.4f]]]},"
            "\"properties\":{\"kind\":\"fire_perimeter\",\"severity\":3,\"source\":\"cwfis\",\"country\":\"US\",\"issued\":null,\"expires\":\"2026-12-02T10:00:00Z\",\"text\":{\"en\":\"x\"}}}",
            i ? "," : "", i, lon - d, lat - d, lon + d, lat + d,
            lon - d, lat - d, lon - d, lat + d, lon + d, lat + d, lon + d, lat - d, lon - d, lat - d);
    }
    w += snprintf(buf + w, len - (size_t)w, "]}");
    return w;
}

/* Loads a bundle file and sets one source's status (string rewrite of the "sources" block). */
static int load_with_status(hz_set *hz, const char *path, const char *src, const char *status) {
    size_t len; char *js = slurp(path, &len); if (!js) return -1;
    char key[32]; snprintf(key, sizeof key, "\"%s\":{", src);
    char *k = strstr(strstr(js, "\"sources\":{"), key), *st = k ? strstr(k, "\"status\":\"") : NULL;
    if (!st) { free(js); return -1; }
    st += 10; char *end = strchr(st, '"');
    size_t nl = len - (size_t)(end - st) + strlen(status);
    char *out = malloc(nl + 1);
    size_t pre = (size_t)(st - js);
    memcpy(out, js, pre); memcpy(out + pre, status, strlen(status)); strcpy(out + pre + strlen(status), end);
    char err[64]; int r = hz_load(hz, out, strlen(out), err, sizeof err);
    if (r == 0) declare_cover(hz);
    free(js); free(out); return r;
}

static void degraded_case(const char *name, const char *path, const char *src, const char *status, kg_pt pos,
                          const char *route_file, const char *exp_level, const char *exp_reason, const char *exp_degraded) {
    static kg_pt route[256]; int rn = route_file ? load_route(route_file, route, 256) : 0;
    hz_set hz; RCHECK(load_with_status(&hz, path, src, status) == 0, "%s: load", name);
    risk_input in = { .have_pos = 1, .pos = pos, .speed_kmh = 90, .route = rn > 0 ? route : NULL, .route_n = rn, .route_km_hint = -1,
                      .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T18:00:00Z") };
    risk_output o; risk_eval(&in, &o); char json[4096]; risk_json(&o, NULL, json, sizeof json);
    char lv[24]; snprintf(lv, sizeof lv, "\"level\":\"%s\"", exp_level);
    char rs[64]; snprintf(rs, sizeof rs, "\"reason\":\"%s\"", exp_reason);
    char dg[64]; snprintf(dg, sizeof dg, "\"sources_degraded\":[%s]", exp_degraded);
    RCHECK(strstr(json, lv) && strstr(json, rs) && strstr(json, dg), "%s: expected %s/%s degraded [%s], got %s", name, exp_level, exp_reason, exp_degraded, json);
    printf("  %-44s -> %s\n", name, exp_level);
    hz_free(&hz);
}

void test_risk(void) {
    static char json[4096], json2[4096];
    risk_route opts[8]; int nopt = risk_load_options("../routes/montana-us93.options", opts, 8);
    RCHECK(nopt == 2, "options loaded: %d", nopt);

    /* Stage 3 (2026-12-02): real NIFC WFIGS perimeters as normalised by the Worker (MultiPolygons whose tiny parts used to
     * collapse to <4-point rings): all accepted, none rejected, kind fire_perimeter, source wfigs; the vehicle inside the
     * Snyder perimeter (UT, 100 % contained -> severity 1) gets the low-confidence fire rule. */
    { hz_set w; int r = load_bundle(&w, "data/bundle_wfigs_sample.json");
      RCHECK(r == 0 && w.n == 6 && w.rejected == 0, "WFIGS sample: loaded %d, rejected %d", w.n, w.rejected);
      int ok = 1; for (int i = 0; i < w.n; i++) ok &= w.f[i].kind == HZ_FIRE_PERIMETER && !strcmp(w.f[i].source, "wfigs") && w.f[i].npolys > 0;
      RCHECK(ok, "WFIGS sample: kind/source");
      const char *degr[HZ_MAX_DEGRADED]; RCHECK(hz_degraded_sources(&w, degr) == 0, "WFIGS sample: nothing degraded");
      if (!r) hz_free(&w); }

    /* kahuola-rules/4 on REAL Worker output (2026-12-04): Dec 2 Montana fixture + NIFC incident reports and BCWS points
     * recorded 2026-12-04 (14 fire_report: 2 wildfires, 1 BC fire, 11 prescribed burns). Expected first: all accepted,
     * nothing degraded; at Kalispell the real planned burn "KU Foys Lake Blowdown RX" 6.4 km away gives WATCH
     * PLANNED_BURN_NEAR (never more); at Stryker (route end) nothing within reach -> NONE. */
    {
        static kg_pt mr[256]; int mn = load_route("../routes/montana-us93.csv", mr, 256);
        hz_set mt; int r = load_bundle_raw(&mt, "data/bundle_mt_reports.json");
        int reps = 0; for (int i = 0; r == 0 && i < mt.n; i++) reps += mt.f[i].kind == HZ_FIRE_REPORT;
        const char *degr[HZ_MAX_DEGRADED];
        RCHECK(r == 0 && mt.rejected == 0 && reps == 14 && hz_degraded_sources(&mt, degr) == 0, "MT reports: %d reports, %d rejected", reps, r == 0 ? mt.rejected : -1);
        static const struct { double lat, lon; const char *want; } P[] = { { 48.1958, -114.3129, "\"level\":\"WATCH\",\"reason\":\"PLANNED_BURN_NEAR\"" },
                                                                            { 48.6866, -114.6600, "\"level\":\"NONE\"" } };
        for (int i = 0; r == 0 && i < 2; i++) {
            risk_input in = { .have_pos = 1, .pos = { P[i].lon, P[i].lat }, .speed_kmh = 90, .route = mr, .route_n = mn, .route_km_hint = -1,
                              .route_id = "us93-north", .hz = &mt, .data = DATA_FRESH, .data_age_s = 30, .now = mt.generated };
            risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
            RCHECK(strstr(json, P[i].want) != NULL, "MT reports point %d: want %s, got %s", i, P[i].want, json);
        }
        printf("  %-44s -> Kalispell WATCH (planned burn 6.4 km), Stryker NONE\n", "rules/4 on real NIFC/BCWS reports");
        if (r == 0) hz_free(&mt);
    }

    /* E (2026-12-04): GOES via FIRMS. One REAL GOES-18 detection (FIRMS GOES_NRT, class 30, 2026-12-04, Texas) normalised
     * by the Worker's own parser (worker/src/adapters/goes.js) into data/bundle_goes.json. riskd is unchanged; expected:
     * accepted (source "goes" unknown to riskd's list is fine, status ok = not degraded), kind fire severity 1 ->
     * 6 km WATCH POSSIBLE_FIRE_NEAR, 20 km ADVISORY POSSIBLE_FIRE_NEARBY, 40 km NONE; never more than WATCH. */
    {
        hz_set gs; int r = load_bundle(&gs, "data/bundle_goes.json");
        const char *degr[HZ_MAX_DEGRADED];
        RCHECK(r == 0 && gs.n == 1 && gs.rejected == 0 && hz_degraded_sources(&gs, degr) == 0, "GOES bundle: %d features, %d rejected", gs.n, gs.rejected);
        static const struct { double dlat; const char *want; } G[] = {
            { 0.0540, "\"level\":\"WATCH\",\"reason\":\"POSSIBLE_FIRE_NEAR\"" },
            { 0.1800, "\"level\":\"ADVISORY\",\"reason\":\"POSSIBLE_FIRE_NEARBY\"" },
            { 0.3600, "\"level\":\"NONE\"" },
            { 0.0000, "\"level\":\"WATCH\",\"reason\":\"POSSIBLE_FIRE_NEAR\"" } };   /* at the pixel itself: still only WATCH */
        for (int i = 0; r == 0 && i < 4; i++) {
            risk_input in = { .have_pos = 1, .pos = { -98.4764, 31.0432 + G[i].dlat }, .speed_kmh = 90, .route_km_hint = -1,
                              .hz = &gs, .data = DATA_FRESH, .data_age_s = 30, .now = gs.generated };
            risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
            RCHECK(strstr(json, G[i].want) != NULL, "GOES point %d: want %s, got %s", i, G[i].want, json);
        }
        printf("  %-44s -> 6 km WATCH, 20 km ADVISORY, 40 km NONE, at the pixel WATCH\n", "GOES via FIRMS (real detection, severity 1)");
        if (r == 0) hz_free(&gs);
    }

    /* Real past event (2026-12-03): Chelan Hills Fire, WA, data recorded for 4 July 2026 9:30 pm PDT (Worker event
     * us-wa-chelan-hills-2026-07-04: FIRMS standard product, WFIGS archive, HMS, AirNow; no NWS). Simulated drive
     * (routes/wa-us97-chelan.csv). Expected sequence written from the rules and an independent geometry model BEFORE riskd
     * was run on this data, with the bundle's REAL tile list (coverage must hold, nothing degraded).
     * 2026-12-04 (demo story A): the route now starts at Skykomish on US-2 (km 0-111.5), then US-97 as before (old km k =
     * new km k + 111.5); the recording has 15 tiles (3 added west of -122, earlier files byte-identical, 172 features);
     * the only option is turn-back (the way back: US-97 south, then US-2 west). Expected:
     *   km   5 -> NONE NO_THREAT_FOUND (every fire > 80 km away, route ahead 100 km does not reach it)
     *   km  25 -> NONE NO_THREAT_FOUND
     *   km  40 -> ADVISORY FIRE_IN_REGION  (Chelan fire < 80 km from the vehicle)
     *   km  55 -> WATCH FIRE_NEAR_ROUTE_AHEAD (route ahead within 100 km reaches 15 km of the fire)
     *   km  70 -> WARNING FIRE_ON_ROUTE_AHEAD, route ALTERNATIVE turn-back (west on US-2 is clear)
     *   km 116.5 / 151.5 -> WARNING FIRE_ON_ROUTE_AHEAD, ALTERNATIVE turn-back
     *   km 160.5 -> WARNING FIRE_ON_ROUTE_AHEAD, ALTERNATIVE turn-back (clearance of the way back >= 5 km)
     *           (first written as FIRE_NEAR_VEHICLE: the model's tie-break was wrong. Equal levels -> the smaller distance
     *           decides (risk.c, documented); the perimeter is 0.0 km from the route ahead vs ~3 km from the vehicle.)
     *   km 163.5 -> EVACUATE FIRE_AT_VEHICLE, BEST_AVAILABLE turn-back (no option >= 5 km clear) */
    {
        static kg_pt wr[512]; int wn = load_route("../routes/wa-us97-chelan.csv", wr, 512);
        risk_route wo[4]; int wno = risk_load_options("../routes/wa-us97-chelan.options", wo, 4);
        RCHECK(wn > 250 && wno == 1 && !strcmp(wo[0].id, "turn-back"), "Chelan route %d pts, %d options", wn, wno);
        hz_set ev; int r = load_bundle_raw(&ev, "data/bundle_event_chelan.json");   /* real tile list: coverage must hold */
        RCHECK(r == 0 && ev.rejected == 0 && ev.n == 172, "Chelan event bundle: %d features, %d rejected", ev.n, ev.rejected);
        const char *degr[HZ_MAX_DEGRADED]; RCHECK(r == 0 && hz_degraded_sources(&ev, degr) == 0, "Chelan event: nothing degraded (skipped = not in recording)");
        static const struct { double km, lat, lon; const char *level, *reason, *status; } E[] = {
            {   5.0, 47.71250, -121.29210, "NONE",     "NO_THREAT_FOUND",       NULL },
            {  25.0, 47.74760, -121.08590, "NONE",     "NO_THREAT_FOUND",       NULL },
            {  40.0, 47.78150, -120.93610, "ADVISORY", "FIRE_IN_REGION",        NULL },
            {  55.0, 47.76370, -120.74770, "WATCH",    "FIRE_NEAR_ROUTE_AHEAD", NULL },
            {  70.0, 47.64010, -120.72000, "WARNING",  "FIRE_ON_ROUTE_AHEAD",   "ALTERNATIVE" },
            { 116.5, 47.49543, -120.29737, "WARNING",  "FIRE_ON_ROUTE_AHEAD",   "ALTERNATIVE" },
            { 151.5, 47.76601, -120.13952, "WARNING",  "FIRE_ON_ROUTE_AHEAD",   "ALTERNATIVE" },
            { 160.5, 47.77510, -120.02546, "WARNING",  "FIRE_ON_ROUTE_AHEAD",   "ALTERNATIVE" },
            { 163.5, 47.78317, -119.98955, "EVACUATE", "FIRE_AT_VEHICLE",       "BEST_AVAILABLE" },
        };
        for (size_t i = 0; r == 0 && i < sizeof E / sizeof E[0]; i++) {
            risk_input in = { .have_pos = 1, .pos = { E[i].lon, E[i].lat }, .speed_kmh = 100, .route = wr, .route_n = wn, .route_km_hint = -1,
                              .route_id = "us97-chelan", .hz = &ev, .data = DATA_FRESH, .data_age_s = 30,
                              .now = hz_parse_iso("2026-07-05T04:30:00Z"), .options = wo, .noptions = wno };
            risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
            char want[200]; snprintf(want, sizeof want, "\"level\":\"%s\",\"reason\":\"%s\"", E[i].level, E[i].reason);
            char st[64]; snprintf(st, sizeof st, "\"status\":\"%s\"", E[i].status ? E[i].status : "");
            int route_ok = E[i].status ? strstr(json, st) && strstr(json, "\"id\":\"turn-back\"") : !strstr(json, "\"id\":\"turn-back\"");
            RCHECK(strstr(json, want) && route_ok && strstr(json, "\"uncovered_tiles\":0"),
                   "Chelan km %.1f: expected %s/%s route %s, got %s", E[i].km, E[i].level, E[i].reason, E[i].status ? E[i].status : "-", json);
            printf("  Chelan Hills (real, 2026-07-04) km %-5.1f -> %s %s %s\n", E[i].km, E[i].level, E[i].reason, E[i].status ? E[i].status : "");
        }
        /* rules/5 (P1): on the way back (driving back, hint from the previous tick) the fire the car leaves is on the PLANNED
         * route (where planned_route, still WARNING: never lower than /4); the road actually driven toward Wenatchee has no
         * fire within the route rows; the route advice stays turn-back. Expected before the run. */
        if (r == 0) {
            risk_input in = { .have_pos = 1, .pos = { -120.19347, 47.68456 }, .speed_kmh = 100, .route = wr, .route_n = wn, .route_km_hint = 141,
                              .route_id = "us97-chelan", .hz = &ev, .data = DATA_FRESH, .data_age_s = 30, .now = hz_parse_iso("2026-07-05T04:30:00Z"),
                              .options = wo, .noptions = wno, .direction = RISK_DIR_REVERSE };
            risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
            RCHECK(strstr(json, "\"level\":\"WARNING\",\"reason\":\"FIRE_ON_ROUTE_AHEAD\"") && strstr(json, "\"direction\":\"reverse\"")
                   && strstr(json, "\"where\":\"planned_route\"") && !strstr(json, "\"where\":\"route_ahead\"") && strstr(json, "\"id\":\"turn-back\""),
                   "Chelan km 140 driving back: %s", json);
            printf("  Chelan Hills (real) km 140 driving back      -> WARNING on the planned route (rules/5), turn-back\n");
        }
        if (r == 0) hz_free(&ev);
        risk_free_options(wo, wno > 0 ? wno : 0);
    }

    for (size_t i = 0; i < sizeof SC / sizeof SC[0]; i++) {
        const scenario *s = &SC[i];
        int r = run(s, opts, nopt, 0, 0, json, sizeof json);
        char lv[16]; level_of(json, lv, sizeof lv);
        char want_reason[64]; snprintf(want_reason, sizeof want_reason, "\"reason\":\"%s\"", s->exp_reason);
        int ok = r > 0 && !strcmp(lv, s->exp_level) && strstr(json, want_reason);
        if (ok && s->exp_route_status) { char rs[64]; snprintf(rs, sizeof rs, "\"status\":\"%s\"", s->exp_route_status); ok = strstr(json, rs) != NULL; }
        RCHECK(ok, "%s: expected %s/%s%s%s, got %s", s->name, s->exp_level, s->exp_reason,
               s->exp_route_status ? " route " : "", s->exp_route_status ? s->exp_route_status : "", json);
        printf("  %-44s -> %s\n", s->name, lv);
        if (i == 8) RCHECK(strstr(json, "\"data_state\":\"stale\"") != NULL, "T9 must flag stale data");
        if (i == 7) RCHECK(strstr(json, "absence of threats cannot be confirmed") != NULL, "T8 note");
    }

    /* T12: same data treated as live, 4 days later -> every feature expired. Expectation changed in the safety pass:
     * it was NONE, but old live data must never read as "no threat" (clock/data-age check) -> UNKNOWN, stale. */
    scenario t12 = SC[1]; t12.now_iso = "2026-12-05T12:00:00Z";
    run(&t12, opts, nopt, 0, 1, json, sizeof json);
    RCHECK(strstr(json, "\"level\":\"UNKNOWN\"") && strstr(json, "\"reason\":\"STALE_DATA_NO_KNOWN_THREAT\"") && strstr(json, "\"considered\":0"), "T12 expired data: %s", json);
    printf("  %-44s -> %s\n", "T12 expired (live mode, +4 days)", strstr(json, "\"level\":\"UNKNOWN\"") ? "UNKNOWN" : "?");

    /* D1: determinism — same inputs twice, and with features in reverse order, give identical bytes */
    int a = run(&SC[1], opts, nopt, 0, 0, json, sizeof json);
    int b = run(&SC[1], opts, nopt, 0, 0, json2, sizeof json2);
    RCHECK(a > 0 && a == b && !memcmp(json, json2, (size_t)a), "D1 repeat differs");
    b = run(&SC[1], opts, nopt, 1, 0, json2, sizeof json2);
    RCHECK(a == b && !memcmp(json, json2, (size_t)a), "D1 reversed feature order differs:\n%s\n%s", json, json2);
    printf("  %-44s -> %s\n", "D1 determinism (repeat + reversed order)", a == b && !memcmp(json, json2, (size_t)a) ? "identical" : "DIFFERENT");
    RCHECK(strlen(json) < 3000, "threat JSON must fit the 3 KiB section: %zu", strlen(json));
    /* worst-case threat size: 4 hits with max-length ids, max label, full polyline, all sources degraded -> must fit */
    {
        risk_output w; memset(&w, 0, sizeof w);
        w.level = LV_EVACUATE; w.reason = "FIRE_AT_VEHICLE"; w.data = DATA_STALE; w.data_age_s = 99999; w.route_km = 1658.5; w.off_route_km = 99.9; w.considered = 999;
        snprintf(w.planned_id, sizeof w.planned_id, "%s", "pppppppppppppppppppppppppppppp");
        w.nhits = RISK_TOP;
        for (int i = 0; i < RISK_TOP; i++) {
            memset(w.hits[i].id, '"', sizeof w.hits[i].id - 1); w.hits[i].id[sizeof w.hits[i].id - 1] = 0;   /* every char needs escaping */
            w.hits[i].kind = HZ_FIRE_PERIMETER; w.hits[i].severity = 4; w.hits[i].level = LV_EVACUATE; w.hits[i].reason = "EXTREME_WEATHER_AHEAD";
            w.hits[i].where = 'P'; w.hits[i].dist_km = 999.9;   /* /5: "planned_route" is the longest where */ w.hits[i].along_km = 999.9; w.hits[i].issued = 1796121665; w.hits[i].age_min = 99999;
        }
        w.speed_kmh = 120; w.direction = RISK_DIR_REVERSE;
        memset(w.route_id, '\\', sizeof w.route_id - 1); memset(w.route_label, '"', sizeof w.route_label - 1);
        w.route_status = "BEST_AVAILABLE"; w.route_min_hazard_km = 999.9; w.npoly = RISK_POLY_MAX;
        for (int i = 0; i < RISK_POLY_MAX; i++) w.poly[i] = (kg_pt){ -179.9999, -89.9999 };
        static const char *all[7] = { "nws", "firms", "hms", "airnow", "eccc", "cwfis", "aqhi" };
        w.ndegraded = 7; for (int i = 0; i < 7; i++) w.degraded[i] = all[i];
        char big[4096]; int n = risk_json(&w, "2026-12-01T10:41:05Z", big, sizeof big);
        RCHECK(n > 0 && n < 3000, "worst-case threat JSON %d bytes (limit 3000 incl. section prefix)", n);
        printf("  %-44s -> %d bytes\n", "worst-case threat JSON size", n);
        /* beyond the worst case: 24 long degraded names -> bounded output must still fit, keep the level, and be valid */
        static char names[24][16]; for (int i = 0; i < 24; i++) { memset(names[i], '"', 15); names[i][15] = 0; w.degraded[i] = names[i]; }
        w.ndegraded = 24;
        n = risk_json(&w, "2026-12-01T10:41:05Z", big, sizeof big);
        int m = risk_json_bounded(&w, "2026-12-01T10:41:05Z", big, sizeof big, 3000);
        RCHECK(n > 3000 || n < 0, "precondition: unbounded output exceeds 3000 (%d)", n);
        RCHECK(m > 0 && m <= 3000 && kj_is_object(big, (size_t)m) && strstr(big, "\"level\":\"EVACUATE\"") && strstr(big, "\"truncated\":true"),
               "bounded threat JSON: %d bytes: %.200s", m, big);
        printf("  %-44s -> %d bytes, level kept\n", "over-limit threat JSON bounded", m);
    }
    /* hazard age (expected before running: top hit = NOAA-20 detection acquired 10:19Z, bundle generated 10:41:05Z -> 22 min) */
    RCHECK(strstr(json, "\"id\":\"firms:N20:2026-12-01:1019:48.4051:-114.5146\"") && strstr(json, "\"issued\":\"2026-12-01T10:19:00Z\",\"age_min\":22"),
           "hazard issued/age: %s", json);

    /* R1: fire perimeter on US-93 ~10 km ahead of the vehicle -> WARNING, avoid via an alternative */
    {
        static char bundle[8192]; static kg_pt route[64];
        int rn = load_route("../routes/montana-us93.csv", route, 64);
        const double fire1[1][2] = { { 48.5100, -114.5300 } };          /* on the route vertex north of the vehicle */
        int bl = synth_bundle(bundle, sizeof bundle, fire1, 1);
        hz_set hz; char err[64]; RCHECK(hz_load(&hz, bundle, (size_t)bl, err, sizeof err) == 0, "synthetic bundle: %s", err);
        risk_input in = { .have_pos = 1, .pos = { -114.4000, 48.4400 }, .speed_kmh = 90, .route = route, .route_n = rn, .route_km_hint = -1,
                          .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T18:00:00Z"), .options = opts, .noptions = nopt };
        risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
        RCHECK(o.level == LV_WARNING && !strcmp(o.reason, "FIRE_ON_ROUTE_AHEAD"), "R1 level: %s", json);
        RCHECK(!strcmp(o.route_status, "ALTERNATIVE") && !strcmp(o.route_id, "return-kalispell"), "R1 route: %s", json);
        RCHECK(o.npoly >= 2 && o.npoly <= RISK_POLY_MAX, "R1 polyline points %d", o.npoly);
        printf("  %-44s -> %s / %s %s\n", "R1 fire on route ahead", RISK_LEVEL_NAMES[o.level], o.route_status, o.route_id);
        hz_free(&hz);

        /* R2: fires on the route ahead AND behind -> no clear option -> BEST_AVAILABLE */
        const double fire2[2][2] = { { 48.5100, -114.5300 }, { 48.3800, -114.3300 } };
        bl = synth_bundle(bundle, sizeof bundle, fire2, 2);
        RCHECK(hz_load(&hz, bundle, (size_t)bl, err, sizeof err) == 0, "synthetic bundle 2");
        in.hz = &hz; risk_eval(&in, &o); risk_json(&o, NULL, json, sizeof json);
        RCHECK(o.level == LV_WARNING && !strcmp(o.route_status, "BEST_AVAILABLE"), "R2: %s", json);
        printf("  %-44s -> %s / %s %s (min %.1f km)\n", "R2 all routes blocked", RISK_LEVEL_NAMES[o.level], o.route_status, o.route_id, o.route_min_hazard_km);
        hz_free(&hz);
    }
    /* T14-T17: per-source status from the Worker (expected results fixed before the first run) */
    degraded_case("T14 Sechelt, ECCC source error", "data/bundle_bc_corridor_fixture.json", "eccc", "error", (kg_pt){ -123.76, 49.47 }, NULL,
                  "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", "\"eccc\"");
    degraded_case("T15 Montana T2, NWS partial", "data/bundle_mt_fixture.json", "nws", "partial", (kg_pt){ -114.47, 48.47 }, "../routes/montana-us93.csv",
                  "WARNING", "FIRE_NEAR_VEHICLE", "\"nws\"");
    degraded_case("T16 Sechelt, ECCC served stale", "data/bundle_bc_corridor_fixture.json", "eccc", "stale", (kg_pt){ -123.76, 49.47 }, NULL,
                  "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", "\"eccc\"");
    degraded_case("T17 Sechelt, ECCC cached (not degraded)", "data/bundle_bc_corridor_fixture.json", "eccc", "cached", (kg_pt){ -123.76, 49.47 }, NULL,
                  "NONE", "NO_THREAT_FOUND", "");
    /* T18-T21: system clock plausibility vs the bundle's generated time (expected results fixed before the first run) */
    {
        static kg_pt route[256]; int rn = load_route("../routes/montana-us93.csv", route, 256);
        struct { const char *name, *now; int live; const char *lv, *reason, *data; } C[] = {
            { "T18 clock +2 days (live)",  "2026-12-03T10:41:05Z", 1, "UNKNOWN", "STALE_DATA_NO_KNOWN_THREAT", "stale" },
            { "T19 clock -2 days (live)",  "2026-11-29T10:41:05Z", 1, "UNKNOWN", "CLOCK_NOT_PLAUSIBLE", "missing" },
            { "T20 clock +5 min (live)",   "2026-12-01T10:46:05Z", 1, "WARNING", "FIRE_NEAR_VEHICLE", "fresh" },
            { "T21 clock +2 days (fixture)", "2026-12-03T10:41:05Z", 0, "WARNING", "FIRE_NEAR_VEHICLE", "fresh" },
        };
        for (size_t i = 0; i < sizeof C / sizeof *C; i++) {
            hz_set hz; RCHECK(load_bundle(&hz, "data/bundle_mt_fixture.json") == 0, "load");
            if (C[i].live) snprintf(hz.mode, sizeof hz.mode, "live");
            risk_input in = { .have_pos = 1, .pos = { -114.47, 48.47 }, .speed_kmh = 90, .route = route, .route_n = rn, .route_km_hint = -1,
                              .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso(C[i].now), .stale_after_s = 900 };
            risk_output o; risk_eval(&in, &o); char js[4096]; risk_json(&o, NULL, js, sizeof js);
            char a[40], b[64], d[40]; snprintf(a, sizeof a, "\"level\":\"%s\"", C[i].lv); snprintf(b, sizeof b, "\"reason\":\"%s\"", C[i].reason);
            snprintf(d, sizeof d, "\"data_state\":\"%s\"", C[i].data);
            RCHECK(strstr(js, a) && strstr(js, b) && strstr(js, d), "%s: expected %s/%s/%s, got %s", C[i].name, C[i].lv, C[i].reason, C[i].data, js);
            printf("  %-44s -> %s\n", C[i].name, C[i].lv);
            hz_free(&hz);
        }
    }
    /* Review #1: the bundle's bbox must not be able to hide a hazard (expected: EVACUATE in every variant) */
    {
        const char *bbs[] = { "\"bbox\":[-114.53,48.39,-114.51,48.41],", "", "\"bbox\":[48.39,-114.53,48.41,-114.51],", "\"bbox\":[0,0,0,0]," };
        const char *names[] = { "correct bbox", "bbox missing", "bbox lat/lon swapped", "bbox zero" };
        for (int i = 0; i < 4; i++) {
            char b[1024];
            int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
                "\"tiles\":[\"-115_48\"],\"sources\":{\"firms\":{\"status\":\"ok\"}},\"features\":[{\"type\":\"Feature\",\"id\":\"f\",%s"
                "\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":3,"
                "\"source\":\"firms\",\"expires\":null,\"text\":{\"en\":\"x\"}}}]}", bbs[i]);
            hz_set hz; char err[64]; RCHECK(hz_load(&hz, b, (size_t)bl, err, sizeof err) == 0, "bbox case load: %s", err);
            risk_input in = { .have_pos = 1, .pos = { -114.52, 48.40 }, .speed_kmh = 0, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
            risk_output o; risk_eval(&in, &o);
            RCHECK(!o.unknown && o.level == LV_EVACUATE, "review #1 %s: got %s/%s", names[i], o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level], o.reason);
            hz_free(&hz);
        }
        printf("  %-44s -> EVACUATE in all 4 variants\n", "R#1 bundle bbox cannot hide a hazard");
    }
    /* Review #3/#4: invalid features are never dropped silently (expected results fixed before running) */
    {
        struct { const char *name, *features; int pos_nan; const char *lv, *reason; int invalid; } C[] = {
            { "fire sev 5 at vehicle", "{\"type\":\"Feature\",\"id\":\"a\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":5}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "weather sev \"4\" (string)", "{\"type\":\"Feature\",\"id\":\"b\",\"geometry\":{\"type\":\"Polygon\",\"coordinates\":[[[-114.6,48.3],[-114.6,48.5],[-114.4,48.5],[-114.4,48.3],[-114.6,48.3]]]},\"properties\":{\"kind\":\"weather_alert\",\"severity\":\"4\"}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "perimeter as GeometryCollection", "{\"type\":\"Feature\",\"id\":\"c\",\"geometry\":{\"type\":\"GeometryCollection\",\"geometries\":[]},\"properties\":{\"kind\":\"fire_perimeter\",\"severity\":3}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "fire sev 1e999", "{\"type\":\"Feature\",\"id\":\"d\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":1e999}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "coordinate 1e400 (inf)", "{\"type\":\"Feature\",\"id\":\"e\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[1e400,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":3}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "unknown kind", "{\"type\":\"Feature\",\"id\":\"f\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"volcano\",\"severity\":4}}",
              0, "UNKNOWN", "INCOMPLETE_DATA_NO_KNOWN_THREAT", 1 },
            { "sev \"3\" next to a valid sev 2 fire", "{\"type\":\"Feature\",\"id\":\"g\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":\"3\"}},"
                                                   "{\"type\":\"Feature\",\"id\":\"h\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":2}}",
              0, "EVACUATE", "FIRE_AT_VEHICLE", 1 },
            { "valid fire, vehicle position NaN", "{\"type\":\"Feature\",\"id\":\"i\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.52,48.40]},\"properties\":{\"kind\":\"fire\",\"severity\":3}}",
              1, "UNKNOWN", "NO_GPS_FIX", 0 },
        };
        for (size_t i = 0; i < sizeof C / sizeof *C; i++) {
            char b[2048];
            int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
                              "\"tiles\":[\"-115_48\"],\"sources\":{\"firms\":{\"status\":\"ok\"}},\"features\":[%s]}", C[i].features);
            hz_set hz; char err[64]; int lr = hz_load(&hz, b, (size_t)bl, err, sizeof err);
            RCHECK(lr == 0, "%s: bundle should load (%s)", C[i].name, err);
            if (lr) continue;
            risk_input in = { .have_pos = 1, .pos = { C[i].pos_nan ? NAN : -114.52, 48.40 }, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
            risk_output o; risk_eval(&in, &o); char js[4096]; risk_json(&o, NULL, js, sizeof js);
            const char *lv = o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level];
            int inv = strstr(js, "\"invalid_features\"") != NULL;
            RCHECK(!strcmp(lv, C[i].lv) && !strcmp(o.reason, C[i].reason) && (C[i].pos_nan || inv == C[i].invalid),
                   "review #3/#4 %s: expected %s/%s invalid=%d, got %s", C[i].name, C[i].lv, C[i].reason, C[i].invalid, js);
            hz_free(&hz);
        }
        printf("  %-44s -> %zu cases as expected\n", "R#3/#4 invalid features / non-finite values", sizeof C / sizeof *C);
    }
    /* Review #2: source status allow-list and required metadata in live mode (expected results fixed before running) */
    {
        const char *all7 = "\"nws\":{\"status\":\"ok\"},\"firms\":{\"status\":\"ok\"},\"hms\":{\"status\":\"ok\"},\"airnow\":{\"status\":\"ok\"},"
                           "\"eccc\":{\"status\":\"ok\"},\"cwfis\":{\"status\":\"ok\"},\"aqhi\":{\"status\":\"skipped\"},"
                           "\"wfigs\":{\"status\":\"ok\"},\"nifc\":{\"status\":\"ok\"},\"bcws\":{\"status\":\"skipped\"}";   /* every live source (rules/4) */
        char srcs[6][1200];
        snprintf(srcs[0], sizeof srcs[0], "%s", "");                                                     /* (a) no sources, no tiles */
        snprintf(srcs[1], sizeof srcs[1], ",\"sources\":{%s,\"x\":{\"status\":\"timeout\"}},\"tiles\":[\"-115_48\"]", all7);   /* (b) */
        snprintf(srcs[2], sizeof srcs[2], ",\"sources\":{%s,\"y\":{\"label\":\"no status\"}},\"tiles\":[\"-115_48\"]", all7); /* (c) */
        snprintf(srcs[3], sizeof srcs[3], ",\"sources\":{%s,\"s8\":{\"status\":\"ok\"},\"s9\":{\"status\":\"error\"}},\"tiles\":[\"-115_48\"]", all7); /* (d) */
        snprintf(srcs[4], sizeof srcs[4], ",\"sources\":{%s},\"tiles\":[\"x\",\"-115_48zz\"]", all7); /* (e) unparsable tiles */
        { char tl[400] = ""; int k = 0;                                                                /* (f) control: complete */
          for (int lo = -117; lo <= -113; lo++) for (int la = 46; la <= 50; la++) k += snprintf(tl + k, sizeof tl - (size_t)k, "%s\"%d_%d\"", k ? "," : "", lo, la);
          snprintf(srcs[5], sizeof srcs[5], ",\"sources\":{%s},\"tiles\":[%s]", all7, tl); }
        const char *exp[6] = { "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "UNKNOWN", "NONE" };
        for (int i = 0; i < 6; i++) {
            char b[2048];
            int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"live\","
                              "\"generated\":\"2026-12-01T11:55:00Z\"%s,\"features\":[]}", srcs[i]);
            hz_set hz; char err[64]; RCHECK(hz_load(&hz, b, (size_t)bl, err, sizeof err) == 0, "review #2 case %d load", i);
            risk_input in = { .have_pos = 1, .pos = { -114.52, 48.40 }, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
            risk_output o; risk_eval(&in, &o);
            const char *lv = o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level];
            RCHECK(!strcmp(lv, exp[i]), "review #2 case %c: expected %s, got %s (%s)", 'a' + i, exp[i], lv, o.reason);
            hz_free(&hz);
        }
        printf("  %-44s -> 6 cases as expected\n", "R#2 source allow-list / live metadata");
        /* review #8: a live bundle without a generated time cannot be checked for freshness -> incomplete */
        char b[2048];
        int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"live\",\"sources\":{%s},\"tiles\":[\"-115_48\"],\"features\":[]}", all7);
        hz_set hz; char err[64]; hz_load(&hz, b, (size_t)bl, err, sizeof err);
        risk_input in = { .have_pos = 1, .pos = { -114.52, 48.40 }, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
        risk_output o; risk_eval(&in, &o);
        RCHECK(o.unknown && !strcmp(o.reason, "INCOMPLETE_DATA_NO_KNOWN_THREAT"), "review #8 no generated time: got %s", o.reason);
        hz_free(&hz);
    }
    /* Review #6: strings must be re-escaped; a truncated escape must never produce invalid JSON (expected: valid, EVACUATE) */
    {
        risk_output w; memset(&w, 0, sizeof w);
        w.level = LV_EVACUATE; w.reason = "FIRE_AT_VEHICLE"; w.data = DATA_FRESH; w.route_status = "ALTERNATIVE"; w.route_min_hazard_km = 6;
        w.nhits = 3;
        snprintf(w.hits[0].id, sizeof w.hits[0].id, "%s", "quote\"inside");
        snprintf(w.hits[1].id, sizeof w.hits[1].id, "%s", "back\\slash\\");
        memset(w.hits[2].id, 'x', sizeof w.hits[2].id - 2); w.hits[2].id[sizeof w.hits[2].id - 2] = '\\'; w.hits[2].id[sizeof w.hits[2].id - 1] = 0;  /* truncated raw escape */
        for (int i = 0; i < 3; i++) { w.hits[i].kind = HZ_FIRE; w.hits[i].severity = 3; w.hits[i].level = LV_EVACUATE; w.hits[i].reason = "FIRE_AT_VEHICLE"; w.hits[i].where = 'V'; }
        snprintf(w.route_id, sizeof w.route_id, "%s", "opt\"1");
        snprintf(w.route_label, sizeof w.route_label, "%s", "Label with \"quotes\" and \\ and \x01 ctrl");
        char js[4096]; int n = risk_json(&w, "2026-12-01T10:00:00Z", js, sizeof js);
        RCHECK(n > 0 && kj_is_object(js, (size_t)n) && strstr(js, "\"level\":\"EVACUATE\""), "review #6: threat JSON invalid: %s", js);
        printf("  %-44s -> %s\n", "R#6 escaping of ids / labels", n > 0 && kj_is_object(js, (size_t)n) ? "valid JSON" : "INVALID");
    }
    /* Review #9: coverage of every tile the rules can reach (expected results fixed before running) */
    {
        static kg_pt route[256]; int rn = load_route("../routes/montana-us93.csv", route, 256);
        hz_set hz; char js[4096];
        /* C1: Dec 1 Montana bundle with its real single tile; T2 position -> threat still shown, coverage flagged */
        RCHECK(load_bundle_raw(&hz, "data/bundle_mt_fixture.json") == 0, "C1 load");
        risk_input in = { .have_pos = 1, .pos = { -114.47, 48.47 }, .speed_kmh = 90, .route = route, .route_n = rn, .route_km_hint = -1,
                          .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T18:00:00Z") };
        risk_output o; risk_eval(&in, &o); risk_json(&o, NULL, js, sizeof js);
        RCHECK(!o.unknown && o.level == LV_WARNING && o.uncovered_tiles > 0 && strstr(js, "\"coverage\""), "C1: %s", js);
        printf("  %-44s -> %s, %d uncovered tiles\n", "C1 Montana 1-tile bundle at T2", o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level], o.uncovered_tiles);
        hz_free(&hz);
        /* C2/C3: BC corridor bundle (5 tiles), Sechelt -> UNKNOWN; with the neighbourhood declared covered -> NONE */
        RCHECK(load_bundle_raw(&hz, "data/bundle_bc_corridor_fixture.json") == 0, "C2 load");
        risk_input s2 = { .have_pos = 1, .pos = { -123.76, 49.47 }, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
        risk_eval(&s2, &o);
        RCHECK(o.unknown && !strcmp(o.reason, "INCOMPLETE_DATA_NO_KNOWN_THREAT") && o.uncovered_tiles > 0, "C2: got %s (%d uncovered)", o.reason, o.uncovered_tiles);
        printf("  %-44s -> %s (%d uncovered)\n", "C2 Sechelt, 5-tile corridor bundle", o.unknown ? "UNKNOWN" : "?", o.uncovered_tiles);
        declare_cover(&hz); risk_eval(&s2, &o);
        RCHECK(!o.unknown && o.level == LV_NONE && o.uncovered_tiles == 0, "C3: got %s", o.reason);
        hz_free(&hz);
        /* C4: synthetic 150 km route north; tiles cover only the vehicle radius -> route-ahead buffer missing -> UNKNOWN;
               adding the next tile row -> NONE */
        kg_pt r4[2] = { { -114.0, 48.0 }, { -114.0, 48.0 + 150.0 / 111.19508 } };
        for (int pass = 0; pass < 2; pass++) {
            char b[2048], tiles[1024] = ""; int tl = 0;
            for (int lo = -116; lo <= -113; lo++) for (int la = 47; la <= (pass ? 49 : 48); la++) tl += snprintf(tiles + tl, sizeof tiles - (size_t)tl, "%s\"%d_%d\"", tl ? "," : "", lo, la);
            int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
                              "\"tiles\":[%s],\"sources\":{},\"features\":[]}", tiles);
            char err[64]; RCHECK(hz_load(&hz, b, (size_t)bl, err, sizeof err) == 0, "C4 load");
            risk_input s4 = { .have_pos = 1, .pos = r4[0], .route = r4, .route_n = 2, .route_km_hint = -1, .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
            risk_eval(&s4, &o);
            if (pass == 0) RCHECK(o.unknown && o.uncovered_tiles > 0, "C4 route-ahead buffer missing: got %s (%d)", o.reason, o.uncovered_tiles);
            else RCHECK(!o.unknown && o.level == LV_NONE, "C4 with buffer covered: got %s (%d)", o.reason, o.uncovered_tiles);
            hz_free(&hz);
        }
        printf("  %-44s -> as expected\n", "C3/C4 declared coverage / route-ahead buffer");
    }
    /* Review #12: off-route handling and the evacuation access leg (expected results fixed before running) */
    {
        const double K = 6371.0088 * M_PI / 180.0;                       /* km per degree (great circle) */
        kg_pt route[2] = { { -114.0, 48.0 }, { -114.0, 48.0 + 150.0 / K } };
        kg_pt at60 = kg_line_at(route, 2, 60.0);
        double kmlon = 111.320 * cos(48.0 * M_PI / 180);
        char b[2048]; char err[64]; hz_set hz; risk_output o;
        int bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
            "\"tiles\":[],\"sources\":{},\"features\":[{\"type\":\"Feature\",\"id\":\"fire60\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[%.6f,%.6f]},"
            "\"properties\":{\"kind\":\"fire\",\"severity\":3}}]}", at60.lon + 4.0 / (111.320 * cos(at60.lat * M_PI / 180)), at60.lat);
        RCHECK(hz_load(&hz, b, (size_t)bl, err, sizeof err) == 0, "O1 load: %s", err);
        struct { const char *name; double west_km; const char *lv, *reason, *status; int off; } O[] = {
            { "O1a on route",           0, "WARNING",  "FIRE_ON_ROUTE_AHEAD", NULL,        0 },
            { "O1b 4 km off (< 5 km)",  4, "WARNING",  "FIRE_ON_ROUTE_AHEAD", NULL,        0 },
            { "O1c 6 km off (> 5 km)",  6, "ADVISORY", "FIRE_IN_REGION",      "OFF_ROUTE", 1 },
        };
        for (size_t i = 0; i < 3; i++) {
            risk_input in = { .have_pos = 1, .pos = { -114.0 - O[i].west_km / kmlon, 48.0 }, .speed_kmh = 90, .route = route, .route_n = 2, .route_km_hint = -1,
                              .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .off_route_max_km = 5 };
            risk_eval(&in, &o);
            const char *lv = o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level];
            RCHECK(!strcmp(lv, O[i].lv) && !strcmp(o.reason, O[i].reason) && o.off_route == O[i].off && (!O[i].status || !strcmp(o.route_status, O[i].status)),
                   "%s: expected %s/%s off=%d %s, got %s/%s off=%d status %s", O[i].name, O[i].lv, O[i].reason, O[i].off, O[i].status ? O[i].status : "",
                   lv, o.reason, o.off_route, o.route_status);
            printf("  %-44s -> %s%s\n", O[i].name, lv, o.off_route ? " (off route)" : "");
        }
        /* O2: stale progress hint (km 140) while the vehicle is at the route start -> located by the whole-route retry */
        risk_input in2 = { .have_pos = 1, .pos = route[0], .route = route, .route_n = 2, .route_km_hint = 140, .route_id = "planned", .hz = &hz,
                           .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .off_route_max_km = 5 };
        risk_eval(&in2, &o);
        RCHECK(o.route_km < 0.5 && !o.off_route, "O2 stale hint: route_km %.1f off %.1f", o.route_km, o.off_route_km);
        printf("  %-44s -> route_km %.1f, off_route %d\n", "O2 stale hint after a jump", o.route_km, o.off_route);
        hz_free(&hz);
        /* O3: fire on the route 10 km ahead (WARNING); option A starts 30 km east (its own path > 20 km from every fire) but
               its access leg crosses a fire area 7.6-8.4 km east of the vehicle; option B (south) stays >= 7.6 km from every
               fire -> expected: south-return, ALTERNATIVE (without the leg check A would be chosen) */
        bl = snprintf(b, sizeof b, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
            "\"tiles\":[],\"sources\":{},\"features\":["
            "{\"type\":\"Feature\",\"id\":\"onroute\",\"geometry\":{\"type\":\"Point\",\"coordinates\":[-114.0,%.6f]},\"properties\":{\"kind\":\"fire\",\"severity\":3}},"
            "{\"type\":\"Feature\",\"id\":\"legfire\",\"geometry\":{\"type\":\"Polygon\",\"coordinates\":[[[%.6f,47.995],[%.6f,48.005],[%.6f,48.005],[%.6f,47.995],[%.6f,47.995]]]},"
            "\"properties\":{\"kind\":\"fire_perimeter\",\"severity\":3}}]}",
            48.0 + 10.0 / K, -114.0 + 7.6 / kmlon, -114.0 + 7.6 / kmlon, -114.0 + 8.4 / kmlon, -114.0 + 8.4 / kmlon, -114.0 + 7.6 / kmlon);
        RCHECK(hz_load(&hz, b, (size_t)bl, err, sizeof err) == 0, "O3 load: %s", err);
        kg_pt a[2] = { { -114.0 + 30.0 / kmlon, 48.0 }, { -114.0 + 30.0 / kmlon, 49.5 } }, bs[2] = { { -114.0, 48.0 }, { -114.0, 46.6 } };
        risk_route op[2] = { { "east-detour", "East detour", 2, a }, { "south-return", "Return south", 2, bs } };
        risk_input in3 = { .have_pos = 1, .pos = route[0], .speed_kmh = 90, .route = route, .route_n = 2, .route_km_hint = -1, .route_id = "planned",
                           .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .options = op, .noptions = 2, .off_route_max_km = 5 };
        risk_eval(&in3, &o);
        RCHECK(o.level >= LV_WARNING && !strcmp(o.route_id, "south-return") && !strcmp(o.route_status, "ALTERNATIVE"),
               "O3 access leg: expected south-return/ALTERNATIVE, got %s/%s (level %s)", o.route_id, o.route_status, RISK_LEVEL_NAMES[o.level]);
        printf("  %-44s -> %s / %s\n", "O3 option behind a fire on its access leg", o.route_id, o.route_status);
        hz_free(&hz);
    }
    risk_free_options(opts, nopt);
}
