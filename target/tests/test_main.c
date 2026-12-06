/* Host unit tests (gcc) for the portable modules shared with the QNX daemons. */
#include "../common/corridor.h"
#include "../common/kconf.h"
#include "../common/kjson.h"
#include "../common/summary.h"
#include "../common/kgeo.h"
#include "../common/hz.h"
#include "../common/httpcheck.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

int t_fails = 0, t_checks = 0;
#define CHECK(c) do { t_checks++; if (!(c)) { t_fails++; fprintf(stderr, "FAIL %s:%d: %s\n", __FILE__, __LINE__, #c); } } while (0)

static char *slurp(const char *p, size_t *len) {
    FILE *f = fopen(p, "rb"); if (!f) return NULL;
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    char *b = malloc((size_t)n + 1); if (fread(b, 1, (size_t)n, f) != (size_t)n) { fclose(f); free(b); return NULL; }
    fclose(f); b[n] = 0; *len = (size_t)n; return b;
}

static void test_kjson(void) {
    const char *js = "{\"a\":1,\"b\":[true,{\"c\":\"x\\\"y\"},[]],\"d\":{\"e\":null},\"f\":-2.5e1}";
    kj_tok *t; int n = kj_parse_alloc(js, strlen(js), &t);
    CHECK(n > 0);
    CHECK(t[0].type == KJ_OBJECT && t[0].size == 4);
    CHECK(kj_num(js, t, kj_get(js, t, 0, "a"), 0) == 1);
    int b = kj_get(js, t, 0, "b"); CHECK(b > 0 && t[b].type == KJ_ARRAY && t[b].size == 3);
    int o = kj_at(t, b, 1); CHECK(t[o].type == KJ_OBJECT);
    char s[16]; kj_str(js, t, kj_get(js, t, o, "c"), s, sizeof s); CHECK(!strcmp(s, "x\\\"y"));
    CHECK(t[kj_at(t, b, 2)].type == KJ_ARRAY && t[kj_at(t, b, 2)].size == 0);
    CHECK(kj_eq(js, t, kj_get(js, t, kj_get(js, t, 0, "d"), "e"), "null"));
    CHECK(kj_num(js, t, kj_get(js, t, 0, "f"), 0) == -25);
    CHECK(kj_get(js, t, 0, "zz") == -1);
    free(t);
    const char *bad[] = { "{", "{\"a\":1", "[1,2", "{\"a\":1}}", "{\"a\" 1 :}", "\"x", "{}{}", "{a:1}", "" };
    for (size_t i = 0; i < sizeof bad / sizeof *bad; i++) CHECK(kj_parse(bad[i], strlen(bad[i]), NULL, 0) < 0 || !kj_is_object(bad[i], strlen(bad[i])));
    CHECK(kj_is_object("{\"level\":\"NONE\"}\n", 17));
    CHECK(!kj_is_object("[1]", 3));
    CHECK(!kj_is_object("{\"a\":1} x", 9));
    kj_tok few[2]; CHECK(kj_parse("[1,2,3]", 7, few, 2) == KJ_ERR_NOMEM);
    /* strict primitives (review finding 4): no NaN/Infinity or malformed numbers */
    const char *badp[] = { "[nan]", "[-inf]", "[NaN]", "[Infinity]", "[tru]", "[nul]", "[01]", "[1.]", "[.5]", "[1e]", "[-]", "[+1]", "[0x10]", "[truex]" };
    for (size_t i = 0; i < sizeof badp / sizeof *badp; i++) { t_checks++; if (kj_parse(badp[i], strlen(badp[i]), NULL, 0) >= 0) { t_fails++; fprintf(stderr, "FAIL accepted %s\n", badp[i]); } }
    const char *goodp[] = { "[-0.5e+3]", "[0]", "[null]", "[true,false]", "[1E-7]", "[-0]", "[123456789012]" };
    for (size_t i = 0; i < sizeof goodp / sizeof *goodp; i++) { t_checks++; if (kj_parse(goodp[i], strlen(goodp[i]), NULL, 0) < 0) { t_fails++; fprintf(stderr, "FAIL rejected %s\n", goodp[i]); } }
}

static unsigned fixed_rnd_state = 12345;
static unsigned test_rnd(unsigned n) { fixed_rnd_state = fixed_rnd_state * 1103515245u + 12345u; return (fixed_rnd_state >> 8) % n; }

static void test_corridor(void) {
    corr_pt route[] = { { 49.2827, -123.1207 }, { 49.0504, -122.3045 }, { 49.3830, -121.4420 }, { 50.1113, -120.7862 }, { 50.6745, -120.3273 } };
    corr_tiles ts;
    corr_tiles_for_route(route, 5, 0, &ts);
    char buf[2048]; corr_format(&ts, buf, sizeof buf);
    CHECK(ts.n == 5);                      /* route-only: the 5 recorded fixture tiles */
    CHECK(strstr(buf, "-124_49") && strstr(buf, "-123_49") && strstr(buf, "-122_49") && strstr(buf, "-121_49") && strstr(buf, "-121_50"));
    corr_tiles_for_route(route, 5, 80, &ts);
    CHECK(ts.n > 5 && ts.n <= CORR_MAX_TILES && !ts.truncated);
    int before = ts.n; corr_add_padding(&ts, 4, test_rnd); CHECK(ts.n == before + 4);
    for (int i = 0; i < ts.n; i++) for (int j = i + 1; j < ts.n; j++) CHECK(!(ts.t[i].lon == ts.t[j].lon && ts.t[i].lat == ts.t[j].lat));
    corr_shuffle(&ts, test_rnd); CHECK(ts.n == before + 4);
    CHECK(fabs(corr_dist_km(route[0], route[4]) - 255) < 10);  /* Vancouver - Kamloops straight line ~255 km */
    corr_pt far[] = { { 25, -125 }, { 60, -60 } };   /* huge corridor -> truncated at the Worker limit */
    corr_tiles_for_route(far, 2, 80, &ts); CHECK(ts.n == CORR_MAX_TILES && ts.truncated);
    char small[8]; CHECK(corr_format(&ts, small, sizeof small) == -1);
}

static void test_kconf(void) {
    char path[200]; const char *td = getenv("TMPDIR");   /* per-process name: parallel runs never collide */
    snprintf(path, sizeof path, "%s/kconf_test-%ld.conf", td && *td ? td : "/tmp", (long)getpid());
    FILE *f = fopen(path, "w"); CHECK(f != NULL); if (!f) return;
    fputs("# comment\nworker_url = https://example.invalid  # trailing\nradius_km=80\n\nbad line\nmode = fixture\nmode = live\n", f); fclose(f);
    kconf c; CHECK(kconf_load(&c, path) == 0);
    CHECK(!strcmp(kconf_str(&c, "worker_url", ""), "https://example.invalid"));
    CHECK(kconf_int(&c, "radius_km", 0) == 80);
    CHECK(!strcmp(kconf_str(&c, "mode", ""), "live"));   /* last one wins */
    CHECK(kconf_int(&c, "missing", 7) == 7);
    remove(path);
}

/* U4: hostile Worker strings (quote, backslash at the truncation point) never make the hazards status JSON invalid */
static void test_summary_hostile(void) {
    const char *js = "{\"schema\":\"kahuola.hazards/1\",\"mode\":\"live\",\"generated\":\"2026-12-04T10:00:00.000Z\\\\\\\\x\","
                     "\"sources\":{\"nw\\\"s\":{\"status\":\"o\\\\k\"},\"abcdefghi\\\\\":{\"status\":\"ok\"}},\"features\":[]}";
    bundle_summary s; char err[200];
    CHECK(summarize_bundle(js, strlen(js), &s, err, sizeof err) == 0);
    char out[1100] = "{"; int n = summary_json(&s, out + 1, sizeof out - 2);
    CHECK(n > 0); if (n <= 0) return;
    strcat(out, "}");
    kj_tok *t = NULL; int nt = kj_parse_alloc(out, strlen(out), &t);
    CHECK(nt > 0 && t[0].type == KJ_OBJECT); free(t);
    CHECK(!strchr(s.generated, '\\') && !strchr(s.src_name[0], '"') && !strchr(s.src_status[0], '\\'));
}

/* T3: hmi-bridge WebSocket Origin check (cross-site WebSocket hijacking) */
static void test_origin(void) {
    CHECK(http_origin_ok(NULL, "localhost:8080\r\n") == 1);                          /* scripts: no Origin */
    CHECK(http_origin_ok(NULL, NULL) == 1);
    CHECK(http_origin_ok("http://localhost:8080\r\n", "localhost:8080\r\n") == 1);   /* the HMI page itself */
    CHECK(http_origin_ok("HTTP://LocalHost:8080\r\n", "localhost:8080\r\n") == 1);
    CHECK(http_origin_ok("https://10.0.2.15:8080 \r\n", "10.0.2.15:8080\r\n") == 1);
    CHECK(http_origin_ok("http://evil.example\r\n", "localhost:8080\r\n") == 0);   /* another page in the browser */
    CHECK(http_origin_ok("http://localhost:8080.evil.example\r\n", "localhost:8080\r\n") == 0);
    CHECK(http_origin_ok("http://localhost:808\r\n", "localhost:8080\r\n") == 0);
    CHECK(http_origin_ok("null\r\n", "localhost:8080\r\n") == 0);
    CHECK(http_origin_ok("file://\r\n", "localhost:8080\r\n") == 0);
    CHECK(http_origin_ok("http://localhost:8080\r\n", NULL) == 0);
    CHECK(http_origin_ok("http://localhost:8080\r\n", "\r\n") == 0);
}

static void test_summary(void) {
    size_t len; char *js = slurp("data/bundle_ca_fixture.json", &len);
    CHECK(js != NULL); if (!js) return;
    bundle_summary s; char err[128];
    CHECK(summarize_bundle(js, len, &s, err, sizeof err) == 0);
    CHECK(!strcmp(s.mode, "fixture") && s.ntiles == 1 && s.features == 8);
    CHECK(s.by_kind[3] == 5 && s.by_kind[4] == 3);       /* weather_alert, aqi */
    CHECK(s.nsources == 7 && s.max_severity >= 1);
    char out[1024]; CHECK(summary_json(&s, out, sizeof out) > 0);
    CHECK(strstr(out, "\"weather_alert\":5") && strstr(out, "\"eccc\":\"ok\""));
    js[len / 2] = 0;                                     /* truncated download */
    CHECK(summarize_bundle(js, len / 2, &s, err, sizeof err) < 0);
    free(js);
    const char *wrong = "{\"schema\":\"other/1\",\"features\":[]}";
    CHECK(summarize_bundle(wrong, strlen(wrong), &s, err, sizeof err) == -3);
    js = slurp("data/bundle_bc_corridor_fixture.json", &len);
    CHECK(js && summarize_bundle(js, len, &s, err, sizeof err) == 0 && s.ntiles == 5 && s.features == 15);
    CHECK(s.event[0] == 0 && summary_matches(&s, "fixture", "", err, sizeof err) == 0);
    CHECK(summary_matches(&s, "fixture", "us-wa-chelan-hills-2026-07-04", err, sizeof err) != 0);   /* Dec 2 data for an event config */
    CHECK(summary_matches(&s, "live", "", err, sizeof err) != 0);
    free(js);
    /* real past event (2026-12-03): the bundle's event id is read, published, and must match the configuration */   /* 15 tiles since 2026-12-04 (US-2 start) */
    js = slurp("data/bundle_event_chelan.json", &len);
    CHECK(js && summarize_bundle(js, len, &s, err, sizeof err) == 0 && s.features == 172 && s.ntiles == 15);
    CHECK(!strcmp(s.event, "us-wa-chelan-hills-2026-07-04") && !strcmp(s.generated, "2026-07-05T04:30:00.000Z"));
    CHECK(summary_matches(&s, "fixture", "us-wa-chelan-hills-2026-07-04", err, sizeof err) == 0);
    CHECK(summary_matches(&s, "fixture", "", err, sizeof err) != 0 && strstr(err, "event"));   /* event data for a normal config */
    char sj[1024]; CHECK(summary_json(&s, sj, sizeof sj) > 0 && strstr(sj, "\"event\":\"us-wa-chelan-hills-2026-07-04\""));
    free(js);
    const char *badev = "{\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"event\":{\"id\":\"x\\\"y\"},\"features\":[]}";
    CHECK(summarize_bundle(badev, strlen(badev), &s, err, sizeof err) == -5);
    const char *noid = "{\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"event\":{},\"features\":[]}";
    CHECK(summarize_bundle(noid, strlen(noid), &s, err, sizeof err) == -5);
    CHECK(summary_event_id_ok("us-wa-chelan-hills-2026-07-04") && !summary_event_id_ok("") && !summary_event_id_ok("A")
          && !summary_event_id_ok("a b") && !summary_event_id_ok("../x") && !summary_event_id_ok("a&mode=live"));
    char longid[80]; memset(longid, 'a', 65); longid[65] = 0; CHECK(!summary_event_id_ok(longid));
}

void test_risk(void);
void test_alert(void);
void test_boundary(void);
void test_winpolicy(void);
void test_rules2(void);
void test_rules3(void);
void test_rules4(void);
void test_rules5(void);
void test_supervisor(void);

static void test_window(void) {
    /* I-5 Los Angeles -> Seattle (approximate waypoints, ~1 800 km): far more than 64 tiles at 80 km radius */
    corr_pt i5[] = { {34.05,-118.24},{34.95,-118.93},{35.37,-119.02},{36.33,-119.29},{36.74,-119.79},{37.65,-121.00},{38.58,-121.49},
                     {39.73,-122.19},{40.59,-122.39},{41.31,-122.31},{42.33,-122.87},{43.22,-123.34},{44.05,-123.09},{44.94,-123.04},
                     {45.52,-122.68},{46.15,-122.91},{46.73,-122.98},{47.04,-122.90},{47.61,-122.33} };
    int n = (int)(sizeof i5 / sizeof i5[0]);
    corr_tiles all; corr_tiles_for_route(i5, n, 80, &all);
    CHECK(all.n + 4 > CORR_MAX_TILES);                        /* whole route + 4 padding tiles does not fit */
    corr_tiles w; double ws, we;
    double used = corr_window(i5, n, 0, 20, 2000, 80, CORR_MAX_TILES - 4, &w, &ws, &we);   /* asks for more than fits */
    CHECK(w.n <= CORR_MAX_TILES - 4 && !w.truncated && used > 100 && used < 1600 && ws == 0);
    double used2 = corr_window(i5, n, 900, 20, 400, 80, CORR_MAX_TILES - 4, &w, &ws, &we);
    CHECK(w.n <= CORR_MAX_TILES - 4 && ws > 870 && ws < 890 && we > 1000 && used2 > 100);
    char buf[2048]; corr_format(&w, buf, sizeof buf);
    CHECK(strstr(buf, "-124_44") || strstr(buf, "-123_44") || strstr(buf, "-124_43") || strstr(buf, "-123_43"));  /* Oregon section */
    double len = corr_route_len_km(i5, n);
    CHECK(len > 1500 && len < 1900);
    double used3 = corr_window(i5, n, len - 30, 20, 400, 80, CORR_MAX_TILES - 4, &w, &ws, &we);
    CHECK(fabs(we - len) < 1e-6 && used3 <= 30.0001);         /* window clipped at the destination */
    printf("  window: route %.0f km, ahead used %.0f km at start, %.0f km at km 900\n", len, used, used2);
}

static void test_geo(void) {
    kg_pt sq[] = { {0,0},{0,1},{1,1},{1,0},{0,0} }, hole[] = { {0.4,0.4},{0.6,0.4},{0.6,0.6},{0.4,0.6},{0.4,0.4} };
    kg_ring rings[2] = { {5, sq}, {5, hole} };
    CHECK(kg_poly_dist_km((kg_pt){0.2,0.2}, rings, 2) == 0);
    CHECK(kg_poly_dist_km((kg_pt){0.5,0.5}, rings, 2) > 10);          /* inside the hole: ~11 km to its edge */
    CHECK(fabs(kg_poly_dist_km((kg_pt){1.1,0.5}, rings, 1) - 11.13) < 0.2);
    kg_pt line[] = { {-123.0,49.0},{-122.0,49.0},{-122.0,50.0} };
    double len = kg_line_len_km(line, 3), off;
    CHECK(fabs(len - (73.0 + 111.2)) < 1.5);
    double at = kg_line_locate(line, 3, (kg_pt){-122.5,49.05}, 0, -1, &off);
    CHECK(fabs(at - 36.5) < 1.0 && fabs(off - 5.53) < 0.2);
    kg_pt mid = kg_line_at(line, 3, 73.0 + 55.6);
    CHECK(fabs(mid.lat - 49.5) < 0.01 && fabs(mid.lon + 122.0) < 1e-9);
    kg_pt out[8]; int k = kg_line_slice(line, 3, 30, 100, out, 8);
    CHECK(k == 3 && out[1].lon == -122.0 && out[1].lat == 49.0);
    CHECK(kg_bbox_near((double[4]){-122,49,-121,50}, (kg_pt){-122.05,49.5}, 5) && !kg_bbox_near((double[4]){-122,49,-121,50}, (kg_pt){-122.2,49.5}, 5));
    CHECK(hz_parse_iso("2026-12-01T10:41:05.575Z") == 1796121665);   /* value from `date -u -d ... +%s` */
}

int main(void) {
    test_kjson(); test_corridor(); test_kconf(); test_summary(); test_summary_hostile(); test_origin();
    test_window(); test_winpolicy(); test_geo(); test_risk(); test_alert(); test_boundary(); test_rules2(); test_rules3(); test_rules4(); test_rules5(); test_supervisor();
    printf("%d checks, %d failures\n", t_checks, t_fails);
    return t_fails ? 1 : 0;
}
