/* Rules tests: kahuola-rules/2 (approved by the team 2026-12-02) and /3 (decided by the team 2026-12-02). Expected results written BEFORE the implementation.
 * Synthetic set-up: straight route 150 km north from (48.0 N, 114.0 W), vehicle at its start, one evacuation option
 * (south). Weather alerts are squares of half-side h_km centred at a given offset from the vehicle. */
#include "../common/hz.h"
#include "../common/risk.h"
#include <math.h>
#include <stdio.h>
#include <string.h>

extern int t_fails, t_checks;
#define RCHECK(c, ...) do { t_checks++; if (!(c)) { t_fails++; fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__); fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } } while (0)

#define KLAT (6371.0088 * M_PI / 180.0)
static double kmlon(void) { return 111.320 * cos(48.0 * M_PI / 180); }

typedef struct { const char *kind, *source, *category, *event; int sev; double north_km, east_km, half_km; const char *expires; } spec;

static int build(char *b, size_t len, const spec *s, int n) {
    int w = snprintf(b, len, "{\"type\":\"FeatureCollection\",\"schema\":\"kahuola.hazards/1\",\"mode\":\"fixture\",\"generated\":\"2026-12-01T10:00:00Z\","
                             "\"tiles\":[],\"sources\":{},\"features\":[");
    for (int i = 0; i < n; i++) {
        double lat = 48.0 + s[i].north_km / KLAT, lon = -114.0 + s[i].east_km / kmlon(), dl = s[i].half_km / KLAT, dn = s[i].half_km / kmlon();
        w += snprintf(b + w, len - (size_t)w, "%s{\"type\":\"Feature\",\"id\":\"f%d\",\"geometry\":", i ? "," : "", i);
        if (!strcmp(s[i].kind, "fire") || !strcmp(s[i].kind, "fire_report"))
            w += snprintf(b + w, len - (size_t)w, "{\"type\":\"Point\",\"coordinates\":[%.6f,%.6f]}", lon, lat);
        else
            w += snprintf(b + w, len - (size_t)w, "{\"type\":\"Polygon\",\"coordinates\":[[[%.6f,%.6f],[%.6f,%.6f],[%.6f,%.6f],[%.6f,%.6f],[%.6f,%.6f]]]}",
                          lon - dn, lat - dl, lon - dn, lat + dl, lon + dn, lat + dl, lon + dn, lat - dl, lon - dn, lat - dl);
        w += snprintf(b + w, len - (size_t)w, ",\"properties\":{\"kind\":\"%s\",\"severity\":%d,\"source\":\"%s\",\"expires\":\"%s\"",
                      s[i].kind, s[i].sev, s[i].source ? s[i].source : "nws", s[i].expires ? s[i].expires : "2026-12-02T10:00:00Z");
        if (s[i].category) w += snprintf(b + w, len - (size_t)w, ",\"hazard_category\":\"%s\"", s[i].category);
        if (s[i].event) w += snprintf(b + w, len - (size_t)w, ",\"event\":\"%s\"", s[i].event);
        w += snprintf(b + w, len - (size_t)w, "}}");
    }
    w += snprintf(b + w, len - (size_t)w, "]}");
    return w;
}

static void eval(const spec *s, int n, risk_output *o, char *json, size_t jlen) {
    static char b[16384]; char err[96]; hz_set hz;
    int bl = build(b, sizeof b, s, n);
    if (hz_load(&hz, b, (size_t)bl, err, sizeof err)) { RCHECK(0, "load: %s", err); memset(o, 0, sizeof *o); return; }
    hz.ntiles = 0;                                                   /* declare the neighbourhood covered (rules only) */
    for (int lo = -117; lo <= -111; lo++) for (int la = 46; la <= 50; la++) { hz.tile_lon[hz.ntiles] = lo; hz.tile_lat[hz.ntiles] = la; hz.ntiles++; }
    static kg_pt route[2]; route[0] = (kg_pt){ -114.0, 48.0 }; route[1] = (kg_pt){ -114.0, 48.0 + 150.0 / KLAT };
    static kg_pt south[2]; south[0] = (kg_pt){ -114.0, 48.0 }; south[1] = (kg_pt){ -114.0, 46.6 };
    static risk_route op[1]; op[0] = (risk_route){ "south-return", "Return south", 2, south };
    risk_input in = { .have_pos = 1, .pos = route[0], .speed_kmh = 90, .route = route, .route_n = 2, .route_km_hint = -1, .route_id = "planned",
                      .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .options = op, .noptions = 1, .off_route_max_km = 5 };
    risk_eval(&in, o);
    if (json) risk_json(o, NULL, json, jlen);
    hz_free(&hz);
}

static const char *lv(const risk_output *o) { return o->unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o->level]; }

void test_rules2(void) {
    risk_output o; static char json[8192];

    /* ---- R1 (approved): no route action for shelter-type hazards: tornado, shelter in place, hazmat, winter storm ---- */
    struct { const char *name; spec s[2]; int n; const char *level, *status; int route_evaluated; } R1[] = {
        { "R1a tornado inside",          { { "weather_alert", "nws", "tornado", "Tornado Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", "NOT_APPLICABLE", 0 },
        { "R1b shelter in place inside", { { "weather_alert", "nws", "shelter", "Shelter In Place Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", "NOT_APPLICABLE", 0 },
        { "R1c hazmat inside",           { { "weather_alert", "nws", "hazmat", "Hazardous Materials Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", "NOT_APPLICABLE", 0 },
        { "R1d winter storm inside",     { { "weather_alert", "nws", "winter", "Blizzard Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", "NOT_APPLICABLE", 0 },
        { "R1e flood inside (not R1)",   { { "weather_alert", "nws", "flood", "Flood Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", NULL, 1 },
        { "R1f no category (old data)",  { { "weather_alert", "nws", NULL, "Tornado Warning", 4, 0, 0, 5, NULL } }, 1, "WARNING", NULL, 1 },
        { "R1g tornado + fire WARNING",  { { "weather_alert", "nws", "tornado", "Tornado Warning", 4, 0, 0, 5, NULL }, { "fire", "firms", "wildfire", NULL, 3, 0, 8, 0, NULL } }, 2, "WARNING", NULL, 1 },
        { "R1h tornado + fire WATCH",    { { "weather_alert", "nws", "tornado", "Tornado Warning", 4, 0, 0, 5, NULL }, { "fire", "firms", "wildfire", NULL, 3, 0, 25, 0, NULL } }, 2, "WARNING", "NOT_APPLICABLE", 0 },
        { "R1i tornado WATCH level",     { { "weather_alert", "nws", "tornado", "Tornado Watch", 3, 0, 0, 5, NULL } }, 1, "WATCH", "NOT_NEEDED", 0 },
    };
    for (size_t i = 0; i < sizeof R1 / sizeof R1[0]; i++) {
        eval(R1[i].s, R1[i].n, &o, json, sizeof json);
        int evaluated = o.route_status && (!strcmp(o.route_status, "CURRENT_ROUTE_CLEAR") || !strcmp(o.route_status, "ALTERNATIVE") ||
                                           !strcmp(o.route_status, "BEST_AVAILABLE") || !strcmp(o.route_status, "NO_ROUTE"));
        RCHECK(!strcmp(lv(&o), R1[i].level) && (!R1[i].status || !strcmp(o.route_status, R1[i].status)) && evaluated == R1[i].route_evaluated,
               "%s: expected %s/%s evaluated=%d, got %s/%s", R1[i].name, R1[i].level, R1[i].status ? R1[i].status : "(route)", R1[i].route_evaluated, lv(&o), o.route_status);
        printf("  %-44s -> %s / %s\n", R1[i].name, lv(&o), o.route_status);
    }

    /* ---- R3 (approved): NWS Evacuation Immediate and Tsunami Warning with the vehicle inside the alert area -> EVACUATE,
     *      decided by the event name alone (severity, and so R5, does not matter). Route-ahead row NOT implemented. ---- */
    struct { const char *name; spec s[2]; int n; const char *level, *reason; } R3[] = {
        { "R3a Evacuation Immediate inside, sev 4",  { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, NULL } }, 1, "EVACUATE", "EVACUATION_ORDER" },
        { "R3b Evacuation Immediate, sev 2 (Unknown)", { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 2, 0, 0, 5, NULL } }, 1, "EVACUATE", "EVACUATION_ORDER" },
        { "R3c Evacuation Immediate, sev 0",         { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 0, 0, 0, 5, NULL } }, 1, "EVACUATE", "EVACUATION_ORDER" },
        { "R3d Tsunami Warning inside",              { { "weather_alert", "nws", "tsunami", "Tsunami Warning", 3, 0, 0, 5, NULL } }, 1, "EVACUATE", "TSUNAMI_WARNING" },
        { "R3e order 3 km away (outside)",           { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 6, 2.9, NULL } }, 1, "NONE", "NO_THREAT_FOUND" },
        { "R3f order area on the route ahead (/3 d)",{ { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 20, 0, 2, NULL } }, 1, "WARNING", "EVACUATION_AREA_AHEAD" },
        { "R3g Tsunami Watch inside (not R3)",       { { "weather_alert", "nws", "tsunami", "Tsunami Watch", 3, 0, 0, 5, NULL } }, 1, "WATCH", "SEVERE_WEATHER_ALERT" },
        { "R3h same name from ECCC (not R3)",        { { "weather_alert", "eccc", "tsunami", "Tsunami Warning", 3, 0, 0, 5, NULL } }, 1, "WATCH", "SEVERE_WEATHER_ALERT" },
        { "R3i expired order",                       { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, "2026-12-01T09:00:00Z" } }, 1, "NONE", "NO_THREAT_FOUND" },   /* before the bundle time (fixture reference) */
        { "R3j order + tornado inside",              { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, NULL },
                                                       { "weather_alert", "nws", "tornado", "Tornado Warning", 4, 0, 0, 5, NULL } }, 2, "EVACUATE", "EVACUATION_ORDER" },
    };
    for (size_t i = 0; i < sizeof R3 / sizeof R3[0]; i++) {
        eval(R3[i].s, R3[i].n, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), R3[i].level) && !strcmp(o.reason, R3[i].reason), "%s: expected %s/%s, got %s/%s", R3[i].name, R3[i].level, R3[i].reason, lv(&o), o.reason);
        printf("  %-44s -> %s %s / %s\n", R3[i].name, lv(&o), o.reason, o.route_status);
    }
    /* R3 evacuation orders keep the route choice; a tsunami warning has no route since /3 (b) (R1 full list) */
    eval(R3[0].s, 1, &o, NULL, 0); RCHECK(strcmp(o.route_status, "NOT_APPLICABLE") && strcmp(o.route_status, "NOT_EVALUATED"), "R3a route evaluated: %s", o.route_status);
    eval(R3[3].s, 1, &o, NULL, 0); RCHECK(!strcmp(o.route_status, "NOT_APPLICABLE"), "R3d tsunami: no route since /3 (b): %s", o.route_status);
    eval(R3[9].s, 2, &o, NULL, 0); RCHECK(strcmp(o.route_status, "NOT_APPLICABLE"), "R3j: the order decides the level, route evaluated: %s", o.route_status);
}

/* ---- kahuola-rules/3: decided by the team 2026-12-02 under the team's approved principles (for the team's review afterwards).
 *      Expected results written BEFORE each implementation. ---- */
static int route_eval(const risk_output *o) {
    return o->route_status && (!strcmp(o->route_status, "CURRENT_ROUTE_CLEAR") || !strcmp(o->route_status, "ALTERNATIVE") ||
                               !strcmp(o->route_status, "BEST_AVAILABLE") || !strcmp(o->route_status, "NO_ROUTE"));
}

void test_rules3(void) {
    risk_output o; static char json[8192];
    RCHECK(!strcmp(RISK_RULES_VERSION, "kahuola-rules/5"), "rules version %s", RISK_RULES_VERSION);   /* /4 and /5 keep every /3 rule */

    /* (a) Areas of an official evacuation order or tsunami warning (the R3 events) always block in the route choice,
     *     whatever their severity (closes G13). Set-up: a fire 8 km east gives WARNING (route choice runs); the area sits
     *     on the current route 20 km ahead; the south option is clear -> ALTERNATIVE. Non-order areas of the same
     *     severity do not block -> CURRENT_ROUTE_CLEAR. */
    #define FIRE8 { "fire", "firms", "wildfire", NULL, 3, 0, 8, 0, NULL }
    struct { const char *name; spec s[2]; const char *status; } A[] = {
        { "a1 Evacuation Immediate sev 2 ahead blocks", { FIRE8, { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 2, 20, 0, 2, NULL } }, "ALTERNATIVE" },
        { "a2 Evacuation Immediate sev 0 ahead blocks", { FIRE8, { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 0, 20, 0, 2, NULL } }, "ALTERNATIVE" },
        { "a3 Tsunami Warning sev 1 ahead blocks",      { FIRE8, { "weather_alert", "nws", "tsunami", "Tsunami Warning", 1, 20, 0, 2, NULL } }, "ALTERNATIVE" },
        { "a4 Flood Advisory sev 2 does not block",     { FIRE8, { "weather_alert", "nws", "flood", "Flood Advisory", 2, 20, 0, 2, NULL } }, "CURRENT_ROUTE_CLEAR" },
        { "a5 ECCC 'Tsunami Warning' sev 2: not R3",    { FIRE8, { "weather_alert", "eccc", "tsunami", "Tsunami Warning", 2, 20, 0, 2, NULL } }, "CURRENT_ROUTE_CLEAR" },
        { "a6 expired order does not block",            { FIRE8, { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 2, 20, 0, 2, "2026-12-01T09:00:00Z" } }, "CURRENT_ROUTE_CLEAR" },
    };
    for (size_t i = 0; i < sizeof A / sizeof A[0]; i++) {
        eval(A[i].s, 2, &o, NULL, 0);
        RCHECK(!strcmp(o.route_status, A[i].status), "%s: expected %s, got %s/%s", A[i].name, A[i].status, lv(&o), o.route_status);
        printf("  %-44s -> %s / %s\n", A[i].name, lv(&o), o.route_status);
    }
    /* the vehicle inside a low-severity order area: no route may read "clear" (was CURRENT_ROUTE_CLEAR in /2, R3b) */
    { spec s[1] = { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 2, 0, 0, 5, NULL } };
      eval(s, 1, &o, NULL, 0);
      RCHECK(!strcmp(lv(&o), "EVACUATE") && strcmp(o.route_status, "CURRENT_ROUTE_CLEAR") && strcmp(o.route_status, "ALTERNATIVE"),
             "a7 inside a sev-2 order: got %s/%s", lv(&o), o.route_status);
      printf("  %-44s -> %s / %s\n", "a7 inside a sev-2 order area", lv(&o), o.route_status); }
    eval(A[0].s, 2, &o, json, sizeof json);
    RCHECK(strstr(json, "\"rules\":\"kahuola-rules/5\"") != NULL, "rules version in the threat JSON");

    /* (b) R1 with the full category list. Route guidance from the categories of the hazards at the deciding level:
     *     route: wildfire, or no category (fire detections, old data); route (labelled in (c)): evacuation, civil, tropical,
     *     volcano, flood, landslide; no route (NOT_APPLICABLE): every other category, an unrecognised one included ("other").
     *     With several hazards at the deciding level the most route-friendly one wins (wildfire keeps the route, as in /2). */
    static const char *const NOROUTE[] = { "tornado", "shelter", "hazmat", "winter", "earthquake", "flash_flood", "tsunami", "wind", "heat",
                                           "thunderstorm", "visibility", "smoke", "air_quality", "marine", "info", "other", "zzz-unrecognised" };
    static const char *const ROUTE[] = { "wildfire", "evacuation", "civil", "tropical", "volcano", "flood", "landslide" };
    for (size_t i = 0; i < sizeof NOROUTE / sizeof NOROUTE[0]; i++) {
        spec s[1] = { { "weather_alert", "nws", NOROUTE[i], "Some Warning", 4, 0, 0, 5, NULL } };
        eval(s, 1, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), "WARNING") && !strcmp(o.route_status, "NOT_APPLICABLE"), "b %s: expected WARNING/NOT_APPLICABLE, got %s/%s", NOROUTE[i], lv(&o), o.route_status);
    }
    for (size_t i = 0; i < sizeof ROUTE / sizeof ROUTE[0]; i++) {
        spec s[1] = { { "weather_alert", "nws", ROUTE[i], "Some Warning", 4, 0, 0, 5, NULL } };
        eval(s, 1, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), "WARNING") && route_eval(&o), "b %s: expected WARNING with a route, got %s/%s", ROUTE[i], lv(&o), o.route_status);
    }
    printf("  b R1 full list: %zu categories without route, %zu with route\n", sizeof NOROUTE / sizeof NOROUTE[0], sizeof ROUTE / sizeof ROUTE[0]);
    struct { const char *name; spec s[2]; int n; const char *level; int routed; } B[] = {
        { "b1 Tsunami Warning inside: no route",   { { "weather_alert", "nws", "tsunami", "Tsunami Warning", 4, 0, 0, 5, NULL } }, 1, "EVACUATE", 0 },
        { "b2 tsunami + fire at vehicle: route",   { { "weather_alert", "nws", "tsunami", "Tsunami Warning", 4, 0, 0, 5, NULL }, { "fire", "firms", "wildfire", NULL, 3, 0, 1, 0, NULL } }, 2, "EVACUATE", 1 },
        { "b3 earthquake + flood WARNING: route",  { { "weather_alert", "nws", "earthquake", "Earthquake Warning", 4, 0, 0, 5, NULL }, { "weather_alert", "nws", "flood", "Flood Warning", 4, 0, 0, 5, NULL } }, 2, "WARNING", 1 },
        { "b4 heat WARNING + fire WATCH: no route",{ { "weather_alert", "nws", "heat", "Extreme Heat Warning", 4, 0, 0, 5, NULL }, { "fire", "firms", "wildfire", NULL, 3, 0, 25, 0, NULL } }, 2, "WARNING", 0 },
        { "b5 fire, no category (old data): route",{ { "fire", "firms", NULL, NULL, 3, 0, 8, 0, NULL } }, 1, "WARNING", 1 },
        { "b6 Evacuation Immediate: route",        { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, NULL } }, 1, "EVACUATE", 1 },
        { "b7 Tsunami WATCH level: no change",     { { "weather_alert", "nws", "tsunami", "Tsunami Watch", 3, 0, 0, 5, NULL } }, 1, "WATCH", 0 },
    };
    for (size_t i = 0; i < sizeof B / sizeof B[0]; i++) {
        eval(B[i].s, B[i].n, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), B[i].level) && route_eval(&o) == B[i].routed, "%s: expected %s routed=%d, got %s/%s", B[i].name, B[i].level, B[i].routed, lv(&o), o.route_status);
        printf("  %-44s -> %s / %s\n", B[i].name, lv(&o), o.route_status);
    }

    /* (c) the "not the official route" label: a route recommended because of an evacuation, civil, tropical, volcano, flood or
     *     landslide hazard (and no wildfire / uncategorised hazard at the deciding level) is flagged; JSON route.not_official. */
    for (size_t i = 1; i < sizeof ROUTE / sizeof ROUTE[0]; i++) {
        spec s[1] = { { "weather_alert", "nws", ROUTE[i], "Some Warning", 4, 0, 0, 5, NULL } };
        eval(s, 1, &o, json, sizeof json);
        RCHECK(o.route_not_official == 1 && strstr(json, "\"not_official\":true"), "c %s: route flagged not official (%s)", ROUTE[i], o.route_status);
    }
    struct { const char *name; spec s[2]; int n; int flag; } C[] = {
        { "c1 wildfire: official question n/a",    { { "weather_alert", "nws", "wildfire", "Fire Warning", 4, 0, 0, 5, NULL } }, 1, 0 },
        { "c2 fire, no category",                  { FIRE8 }, 1, 0 },
        { "c3 flood + fire at the same level",     { { "weather_alert", "nws", "flood", "Flood Warning", 4, 0, 0, 5, NULL }, FIRE8 }, 2, 0 },
        { "c4 flood WARNING + fire WATCH",         { { "weather_alert", "nws", "flood", "Flood Warning", 4, 0, 0, 5, NULL }, { "fire", "firms", "wildfire", NULL, 3, 0, 25, 0, NULL } }, 2, 1 },
        { "c5 tornado (no route)",                 { { "weather_alert", "nws", "tornado", "Tornado Warning", 4, 0, 0, 5, NULL } }, 1, 0 },
        { "c6 Evacuation Immediate (EVACUATE)",    { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, NULL } }, 1, 1 },
        { "c7 flood WATCH level (no route choice)",{ { "weather_alert", "nws", "flood", "Flood Watch", 3, 0, 0, 5, NULL } }, 1, 0 },
    };
    for (size_t i = 0; i < sizeof C / sizeof C[0]; i++) {
        eval(C[i].s, C[i].n, &o, json, sizeof json);
        RCHECK(o.route_not_official == C[i].flag && (strstr(json, "not_official") != NULL) == C[i].flag, "%s: expected flag %d, got %d (%s)", C[i].name, C[i].flag, o.route_not_official, o.route_status);
        printf("  %-44s -> %s / %s%s\n", C[i].name, lv(&o), o.route_status, o.route_not_official ? " (not the official route)" : "");
    }
    /* (d) R3 route-ahead row: an NWS Evacuation Immediate area within 0.5 km of the route ahead -> WARNING
     *     EVACUATION_AREA_AHEAD, whatever its severity. Not for Tsunami Warning, not for ECCC, not when off route. */
    struct { const char *name; spec s[1]; const char *level, *reason; } D[] = {
        { "d1 order area crossing the route ahead", { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 20, 0, 2, NULL } }, "WARNING", "EVACUATION_AREA_AHEAD" },
        { "d2 order sev 0, crossing the route",     { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 0, 20, 0, 2, NULL } }, "WARNING", "EVACUATION_AREA_AHEAD" },
        { "d3 edge 0.4 km from the route",          { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 1, 20, 2.4, 2, NULL } }, "WARNING", "EVACUATION_AREA_AHEAD" },
        { "d4 edge 0.6 km from the route",          { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 1, 20, 2.6, 2, NULL } }, "NONE", "NO_THREAT_FOUND" },
        { "d5 Tsunami Warning ahead (not d)",       { { "weather_alert", "nws", "tsunami", "Tsunami Warning", 4, 20, 0, 2, NULL } }, "WATCH", "EXTREME_WEATHER_AHEAD" },
        { "d6 ECCC name ahead (not d)",             { { "weather_alert", "eccc", "evacuation", "Evacuation Immediate", 2, 20, 0, 2, NULL } }, "NONE", "NO_THREAT_FOUND" },
        { "d7 order area behind the vehicle",       { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, -20, 0, 2, NULL } }, "NONE", "NO_THREAT_FOUND" },
        { "d8 inside the area: still EVACUATE",     { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 0, 0, 5, NULL } }, "EVACUATE", "EVACUATION_ORDER" },
    };
    for (size_t i = 0; i < sizeof D / sizeof D[0]; i++) {
        eval(D[i].s, 1, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), D[i].level) && !strcmp(o.reason, D[i].reason), "%s: expected %s/%s, got %s/%s", D[i].name, D[i].level, D[i].reason, lv(&o), o.reason);
        printf("  %-44s -> %s %s / %s\n", D[i].name, lv(&o), o.reason, o.route_status);
    }
    eval(D[0].s, 1, &o, json, sizeof json);      /* the area blocks the current route ((a)); evacuation category: labelled ((c)) */
    RCHECK(!strcmp(o.route_status, "ALTERNATIVE") && o.route_not_official && o.nhits && o.hits[0].where == 'R', "d1 route: %s not_official=%d", o.route_status, o.route_not_official);
    RCHECK(strstr(json, "\"where\":\"route_ahead\"") != NULL, "d1 JSON route_ahead");
}

/* kahuola-rules/4 (2026-12-04, decided by the team under its approved principles "wildfire first", for the team's review):
 * new kind fire_report = a fire REPORTED by fire agencies (NIFC/IRWIN incident locations, BC Wildfire Service fire points):
 * a point at the fire's origin, not its edge. Severity 2 = wildfire (or incident complex), 1 = prescribed (planned) burn.
 * Expected results written BEFORE the code:
 *   reported wildfire (sev >= 2): vehicle <= 10 km WARNING FIRE_REPORTED_NEAR_VEHICLE; route ahead <= 5 km WARNING
 *     FIRE_REPORTED_ON_ROUTE_AHEAD; <= 30 km WATCH FIRE_REPORTED_NEARBY; route ahead <= 15 km WATCH
 *     FIRE_REPORTED_NEAR_ROUTE_AHEAD; <= 80 km ADVISORY FIRE_REPORTED_IN_REGION. NEVER EVACUATE from a report alone (not
 *     even at 0 km). It blocks in the route choice like a fire detection of severity >= 2; wildfire category keeps the route.
 *   planned burn (sev 0-1): vehicle <= 10 km WATCH PLANNED_BURN_NEAR; <= 30 km ADVISORY PLANNED_BURN_NEARBY; no route-ahead
 *     rule; does not block a route.
 *   a satellite detection within 2 km still gives EVACUATE (the report never lowers another hazard). */
void test_rules4(void) {
    risk_output o; static char json[8192];
    RCHECK(!strcmp(RISK_RULES_VERSION, "kahuola-rules/5"), "rules version %s", RISK_RULES_VERSION);   /* /5 keeps every /4 rule */
    #define REP(sev, n, e) { "fire_report", "nifc", "wildfire", NULL, sev, n, e, 0, NULL }
    struct { const char *name; spec s[2]; int n; const char *level, *reason; } C[] = {
        { "r1 reported wildfire at the vehicle",      { REP(2, 0, 0.0) }, 1, "WARNING", "FIRE_REPORTED_NEAR_VEHICLE" },
        { "r2 reported wildfire 1.5 km (no EVACUATE)",{ REP(2, 0, 1.5) }, 1, "WARNING", "FIRE_REPORTED_NEAR_VEHICLE" },
        { "r3 reported wildfire 9.9 km",              { REP(2, 0, 9.9) }, 1, "WARNING", "FIRE_REPORTED_NEAR_VEHICLE" },
        { "r4 reported wildfire 25 km east",          { REP(2, 0, 25) }, 1, "WATCH", "FIRE_REPORTED_NEARBY" },
        { "r5 reported wildfire 60 km east",          { REP(2, 0, 60) }, 1, "ADVISORY", "FIRE_REPORTED_IN_REGION" },
        { "r6 reported wildfire 85 km east",          { REP(2, 0, 85) }, 1, "NONE", NULL },
        { "r7 route ahead: 40 km north, 4 km east",   { REP(2, 40, 4) }, 1, "WARNING", "FIRE_REPORTED_ON_ROUTE_AHEAD" },
        { "r8 route ahead: 70 km north, 12 km east",  { REP(2, 70, 12) }, 1, "WATCH", "FIRE_REPORTED_NEAR_ROUTE_AHEAD" },
        { "r9 incident severity 3 (complex) 1 km",    { REP(3, 0, 1) }, 1, "WARNING", "FIRE_REPORTED_NEAR_VEHICLE" },
        { "r10 planned burn 1 km",                    { REP(1, 0, 1) }, 1, "WATCH", "PLANNED_BURN_NEAR" },
        { "r11 planned burn 20 km",                   { REP(1, 0, 20) }, 1, "ADVISORY", "PLANNED_BURN_NEARBY" },
        { "r12 planned burn 40 km",                   { REP(1, 0, 40) }, 1, "NONE", NULL },
        { "r13 planned burn on the route 40 km ahead",{ REP(1, 40, 0.5) }, 1, "NONE", NULL },
        { "r14 report + satellite fire 1 km",         { REP(2, 0, 3), { "fire", "firms", "wildfire", NULL, 2, 0, 1, 0, NULL } }, 2, "EVACUATE", "FIRE_AT_VEHICLE" },
    };
    for (size_t i = 0; i < sizeof C / sizeof C[0]; i++) {
        eval(C[i].s, C[i].n, &o, NULL, 0);
        RCHECK(!strcmp(lv(&o), C[i].level) && (!C[i].reason || !strcmp(o.reason, C[i].reason)),
               "%s: expected %s/%s, got %s/%s", C[i].name, C[i].level, C[i].reason ? C[i].reason : "-", lv(&o), o.reason);
        printf("  %-44s -> %s %s\n", C[i].name, lv(&o), o.reason);
    }
    /* never EVACUATE: every severity 0-4 at 0 km */
    for (int sev = 0; sev <= 4; sev++) { spec s[1] = { REP(sev, 0, 0) }; eval(s, 1, &o, NULL, 0);
        RCHECK(o.unknown || o.level < LV_EVACUATE, "r15 report sev %d at the vehicle must not EVACUATE: %s", sev, lv(&o)); }
    /* route choice: a reported wildfire on the current route 20 km ahead blocks it (south option clear -> ALTERNATIVE);
     * a planned burn there does not (CURRENT_ROUTE_CLEAR). A satellite fire 8 km east makes the level WARNING. */
    struct { const char *name; spec s[2]; const char *status; } D[] = {
        { "r16 reported wildfire ahead blocks", { FIRE8, REP(2, 20, 0) }, "ALTERNATIVE" },
        { "r17 planned burn ahead does not",    { FIRE8, REP(1, 20, 0) }, "CURRENT_ROUTE_CLEAR" },
    };
    for (size_t i = 0; i < sizeof D / sizeof D[0]; i++) {
        eval(D[i].s, 2, &o, NULL, 0);
        RCHECK(!strcmp(o.route_status, D[i].status), "%s: expected %s, got %s/%s", D[i].name, D[i].status, lv(&o), o.route_status);
        printf("  %-44s -> %s / %s\n", D[i].name, lv(&o), o.route_status);
    }
    /* wildfire category keeps the route; the JSON names the kind */
    { spec s[1] = { REP(2, 0, 5) }; eval(s, 1, &o, json, sizeof json);
      RCHECK(route_eval(&o) && strstr(json, "\"kind\":\"fire_report\"") && strstr(json, "\"rules\":\"kahuola-rules/5\""),
             "r18 report: route kept and kind in JSON: %s", json); }
    #undef REP
}

/* kahuola-rules/5 (P1, decided by the team 2026-12-04 under the team's principles; closes G17). Expected results written
 * BEFORE the implementation. Same straight route 150 km north; the vehicle at km 50 (north_km 50).
 * Direction (risk_direction, from riskd's own route_km): >= 1 km up the route = forward, >= 1 km down = reverse,
 * jitter below 1 km keeps the state, a jump > 20 km, no route_km or off route = unknown (= forward behaviour, as /4).
 * In reverse the route rules run on BOTH slices and the highest level wins (never lower than /4):
 *   the planned slice [route_km, route_km + lookahead] (as /4), reported as where "planned_route";
 *   the reversed slice [route_km - lookahead, route_km], the road the car is really driving, as where "route_ahead".
 *   p1 forward, fire 4 km east at km 20 (30 km behind)     -> ADVISORY FIRE_IN_REGION (V 30.3 km; /4 unchanged)
 *   p2 reverse, same fire                                  -> WARNING FIRE_ON_ROUTE_AHEAD, where route_ahead, along ~30
 *   p3 reverse, fire 12 km east at km 20                   -> WATCH FIRE_NEAR_ROUTE_AHEAD (forward: ADVISORY)
 *   p4 reverse, fire 4 km east at km 80 (planned ahead)    -> WARNING FIRE_ON_ROUTE_AHEAD, where planned_route (as /4)
 *   p5 reverse, reported wildfire 4 km east at km 20       -> WARNING FIRE_REPORTED_ON_ROUTE_AHEAD, route_ahead
 *   p6 reverse, NWS Evacuation Immediate on the road behind (km 20) -> WARNING EVACUATION_AREA_AHEAD, route_ahead
 *   p7 reverse but 10 km off route, fire on the road at km 20 -> no route rule (off route), ADVISORY
 *   p8 never lower: for fires at km 0..150, 0..20 km east, level(reverse) >= level(forward) and level(unknown) == /4
 *   p9 JSON: "direction":"reverse", "where":"planned_route" (no eta), rules "kahuola-rules/5"
 *   p10 reverse locate window: hint 46, vehicle at km 40 -> route_km 40 (window [hint-50, hint+5]) */
static void eval5(const spec *s, int n, double veh_north, double veh_east, int dir, risk_output *o, char *json, size_t jlen) {
    static char b[16384]; char err[96]; hz_set hz;
    int bl = build(b, sizeof b, s, n);
    if (hz_load(&hz, b, (size_t)bl, err, sizeof err)) { RCHECK(0, "load: %s", err); memset(o, 0, sizeof *o); return; }
    hz.ntiles = 0;
    for (int lo = -117; lo <= -111; lo++) for (int la = 46; la <= 50; la++) { hz.tile_lon[hz.ntiles] = lo; hz.tile_lat[hz.ntiles] = la; hz.ntiles++; }
    static kg_pt route[2]; route[0] = (kg_pt){ -114.0, 48.0 }; route[1] = (kg_pt){ -114.0, 48.0 + 150.0 / KLAT };
    risk_input in = { .have_pos = 1, .pos = { -114.0 + veh_east / kmlon(), 48.0 + veh_north / KLAT }, .speed_kmh = 90, .route = route, .route_n = 2,
                      .route_km_hint = -1, .route_id = "planned", .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"),
                      .off_route_max_km = 5, .direction = dir };
    risk_eval(&in, o);
    if (json) risk_json(o, NULL, json, jlen);
    hz_free(&hz);
}

void test_rules5(void) {
    risk_output o; static char json[8192];
    RCHECK(!strcmp(RISK_RULES_VERSION, "kahuola-rules/5"), "rules version %s", RISK_RULES_VERSION);
    /* direction state */
    risk_dir d = { 0 };
    RCHECK(risk_direction(&d, 100, 0) == RISK_DIR_UNKNOWN, "p0 start unknown");
    RCHECK(risk_direction(&d, 100.6, 0) == RISK_DIR_UNKNOWN, "p0 jitter");
    RCHECK(risk_direction(&d, 101.2, 0) == RISK_DIR_FORWARD, "p0 forward");
    RCHECK(risk_direction(&d, 101.0, 0) == RISK_DIR_FORWARD, "p0 small step back keeps");
    RCHECK(risk_direction(&d, 100.1, 0) == RISK_DIR_REVERSE, "p0 reverse");
    RCHECK(risk_direction(&d, 100.5, 0) == RISK_DIR_REVERSE, "p0 jitter in reverse");
    RCHECK(risk_direction(&d, 70, 0) == RISK_DIR_UNKNOWN, "p0 jump > 20 km resets");
    RCHECK(risk_direction(&d, 68.9, 0) == RISK_DIR_REVERSE, "p0 reverse again");
    RCHECK(risk_direction(&d, 68, 1) == RISK_DIR_UNKNOWN, "p0 off route resets");
    RCHECK(risk_direction(&d, -1, 0) == RISK_DIR_UNKNOWN, "p0 no route_km resets");

    #define FIRE(nk, ek) { "fire", "firms", "wildfire", NULL, 2, nk, ek, 0, NULL }
    struct { const char *name; spec s[1]; double ve; int dir; const char *level, *reason, *where; } C[] = {
        { "p1 forward, fire 30 km behind, 4 km east",  { FIRE(20, 4) },  0, RISK_DIR_FORWARD, "ADVISORY", "FIRE_IN_REGION", "vehicle" },
        { "p1b unknown direction, same (as /4)",       { FIRE(20, 4) },  0, RISK_DIR_UNKNOWN, "ADVISORY", "FIRE_IN_REGION", "vehicle" },
        { "p2 reverse, same fire: truly ahead",        { FIRE(20, 4) },  0, RISK_DIR_REVERSE, "WARNING", "FIRE_ON_ROUTE_AHEAD", "route_ahead" },
        { "p3 reverse, fire 12 km east behind",        { FIRE(20, 12) }, 0, RISK_DIR_REVERSE, "WATCH", "FIRE_NEAR_ROUTE_AHEAD", "route_ahead" },
        { "p4 reverse, fire on the planned slice",     { FIRE(80, 4) },  0, RISK_DIR_REVERSE, "WARNING", "FIRE_ON_ROUTE_AHEAD", "planned_route" },
        { "p5 reverse, reported wildfire behind",      { { "fire_report", "nifc", "wildfire", NULL, 2, 20, 4, 0, NULL } }, 0, RISK_DIR_REVERSE, "WARNING", "FIRE_REPORTED_ON_ROUTE_AHEAD", "route_ahead" },
        { "p6 reverse, Evacuation Immediate behind",   { { "weather_alert", "nws", "evacuation", "Evacuation Immediate", 4, 20, 0, 1, NULL } }, 0, RISK_DIR_REVERSE, "WARNING", "EVACUATION_AREA_AHEAD", "route_ahead" },
        { "p7 reverse but 10 km off route",            { FIRE(20, 0) }, 10, RISK_DIR_REVERSE, "ADVISORY", "FIRE_IN_REGION", "vehicle" },
    };
    for (size_t i = 0; i < sizeof C / sizeof C[0]; i++) {
        eval5(C[i].s, 1, 50, C[i].ve, C[i].dir, &o, json, sizeof json);
        char w[48]; snprintf(w, sizeof w, "\"where\":\"%s\"", C[i].where);
        RCHECK(!strcmp(lv(&o), C[i].level) && !strcmp(o.reason, C[i].reason) && strstr(json, w),
               "%s: expected %s/%s/%s, got %s", C[i].name, C[i].level, C[i].reason, C[i].where, json);
        printf("  %-44s -> %s %s %s\n", C[i].name, lv(&o), o.reason, C[i].where);
    }
    /* p8 never lower than /4 (forward/unknown = /4) */
    int lower = 0, raised = 0, same_unknown = 1;
    for (int nk = 0; nk <= 150; nk += 5) for (int ek = 0; ek <= 20; ek += 2) {
        spec s[1] = { FIRE(nk, ek) }; risk_output f, r, u;
        eval5(s, 1, 50, 0, RISK_DIR_FORWARD, &f, NULL, 0); eval5(s, 1, 50, 0, RISK_DIR_REVERSE, &r, NULL, 0); eval5(s, 1, 50, 0, RISK_DIR_UNKNOWN, &u, NULL, 0);
        if (r.level < f.level) lower++;
        if (r.level > f.level) raised++;
        if (u.level != f.level || strcmp(u.reason, f.reason)) same_unknown = 0;
    }
    RCHECK(lower == 0 && raised > 0 && same_unknown, "p8 reverse never lower (lower %d, raised %d, unknown==forward %d)", lower, raised, same_unknown);
    printf("  %-44s -> never lower; %d fire positions raised\n", "p8 reverse vs forward, 341 fire positions", raised);
    /* p9 JSON */
    { spec s[1] = { FIRE(80, 4) }; eval5(s, 1, 50, 0, RISK_DIR_REVERSE, &o, json, sizeof json);
      RCHECK(strstr(json, "\"direction\":\"reverse\"") && strstr(json, "\"where\":\"planned_route\"") && !strstr(json, "eta_min")
             && strstr(json, "\"rules\":\"kahuola-rules/5\""), "p9 JSON: %s", json);
      eval5(s, 1, 50, 0, RISK_DIR_FORWARD, &o, json, sizeof json);
      RCHECK(strstr(json, "\"direction\":\"forward\"") && strstr(json, "\"where\":\"route_ahead\"") && strstr(json, "eta_min"), "p9 forward JSON: %s", json); }
    /* p10 reverse locate window */
    { spec s[1] = { FIRE(140, 60) }; static char b[4096]; char err[96]; hz_set hz; int bl = build(b, sizeof b, s, 1);
      hz_load(&hz, b, (size_t)bl, err, sizeof err);
      static kg_pt route[2]; route[0] = (kg_pt){ -114.0, 48.0 }; route[1] = (kg_pt){ -114.0, 48.0 + 150.0 / KLAT };
      risk_input in = { .have_pos = 1, .pos = { -114.0, 48.0 + 40.0 / KLAT }, .route = route, .route_n = 2, .route_km_hint = 46, .route_id = "planned",
                        .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z"), .off_route_max_km = 5, .direction = RISK_DIR_REVERSE };
      risk_eval(&in, &o);
      RCHECK(fabs(o.route_km - 40) < 0.2 && !o.off_route, "p10 reverse window: route_km %.1f", o.route_km);
      hz_free(&hz); }
    #undef FIRE
}
