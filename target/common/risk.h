/* risk — deterministic threat evaluation for riskd (Kahu Ola Drive, M3).
 * Pure function of its inputs: no I/O, no clock, no network, no randomness, no AI. Same input -> same output bytes. */
#ifndef RISK_H
#define RISK_H
#include "hz.h"
#include "kgeo.h"
#include <time.h>

#define RISK_RULES_VERSION "kahuola-rules/5"   /* /2: R1 + R3 approved by the team 2026-12-02; /3: decided by the team 2026-12-02; /4: reported fires, decided by the team 2026-12-04 (docs/RULES_PROPOSAL.md D2); /5: route rules in both directions when driving back (P1, D5) */

typedef enum { LV_NONE = 0, LV_ADVISORY, LV_WATCH, LV_WARNING, LV_EVACUATE } risk_level;
extern const char *const RISK_LEVEL_NAMES[5];       /* NONE ADVISORY WATCH WARNING EVACUATE */

typedef enum { DATA_FRESH = 0, DATA_STALE, DATA_MISSING } data_state;

typedef struct {                       /* pre-computed evacuation option (route file) */
    char id[32], label[96];
    int n; kg_pt *pts;
} risk_route;

/* /5 (P1): direction of travel along the planned route, inferred by riskd from its own route_km (risk_direction). */
#define RISK_DIR_UNKNOWN 0
#define RISK_DIR_FORWARD 1
#define RISK_DIR_REVERSE (-1)
typedef struct { int dir, have; double ref; } risk_dir;
/* Updates the state with this tick's route_km: >= 1 km up the route = forward, >= 1 km down = reverse, jitter below 1 km keeps
 * the state; a jump of more than 20 km, no route_km (< 0) or off route = unknown (the /4 behaviour). Returns the direction. */
int risk_direction(risk_dir *d, double route_km, int off_route);

typedef struct {
    /* vehicle (from the simulated GPS; never leaves the target) */
    int have_pos; kg_pt pos; double speed_kmh;
    /* planned route + progress hint (km along route from the previous fix, < 0 = unknown) */
    const kg_pt *route; int route_n; double route_km_hint;
    const char *route_id;
    /* hazards */
    const hz_set *hz;                  /* NULL = no data */
    data_state data; long data_age_s;  /* from hazardd status */
    time_t now;                        /* wall clock; expiry uses hz_reference_time(hz, now) */
    /* evacuation options (tried in order after the current route) */
    const risk_route *options; int noptions;
    /* parameters (0 = default) */
    double lookahead_km, escape_km, safe_km;
    long stale_after_s;                /* live data older than this (vs. the bundle's generated time) is stale; 0 = 900 */
    double off_route_max_km;           /* farther than this from the planned route = off route (route-ahead rules skipped); 0 = 5 */
    int direction;                     /* /5: RISK_DIR_* from risk_direction (0 = unknown = forward behaviour) */
} risk_input;

#define RISK_TOP 4
#define RISK_POLY_MAX 28          /* 30 -> 28 with /5 (the "direction" field), so the worst-case threat still fits 3 KiB */

typedef struct {
    const char *id_ref; char id[96]; hz_kind kind; int severity;
    risk_level level; const char *reason; char where;     /* 'V' vehicle, 'R' route ahead (the road the car drives), 'P' planned route (/5, driving back) */
    double dist_km, along_km;                               /* along_km: route ahead only */
    time_t issued; long age_min;                            /* when observed/issued; age vs reference time (-1 unknown) */
} risk_hit;

typedef struct {
    int unknown;                       /* 1 => level reported as "UNKNOWN" */
    char planned_id[32];               /* id of the planned route (for the HMI map) */
    risk_level level; const char *reason;
    data_state data; long data_age_s;
    double route_km, off_route_km;
    int direction;                     /* /5: direction used (unknown when off route or without route_km) */
    int off_route;                     /* vehicle farther than off_route_max_km from the planned route */
    double route_leg_km;               /* straight access leg from the vehicle to the recommended route */
    int considered, nhits; risk_hit hits[RISK_TOP];
    double speed_kmh;
    /* route recommendation */
    char route_id[32], route_label[96]; const char *route_status; double route_min_hazard_km;
    int route_not_official;            /* /3 (c): route given for an evacuation/civil/tropical/volcano/flood/landslide hazard */
    int npoly; kg_pt poly[RISK_POLY_MAX];
    int ndegraded; const char *degraded[HZ_MAX_DEGRADED + 1];
    int uncovered_tiles;               /* 1° tiles needed by the rules (vehicle radius, route-ahead buffer) missing from the data */   /* hazard sources with missing/incomplete data */
} risk_output;

void risk_eval(const risk_input *in, risk_output *out);
/* Threat JSON for /dev/kahuola (no trailing newline). ts_iso may be NULL (omitted, for determinism tests). */
int  risk_json(const risk_output *o, const char *ts_iso, char *buf, size_t len);

/* As risk_json, but guaranteed to fit max bytes: if needed drops the polyline, then lower-ranked hazards, then lists only
 * the first 4 degraded sources (+N). Level, reason and data state are always kept; "truncated":true marks a trimmed result. */
int  risk_json_bounded(const risk_output *o, const char *ts_iso, char *buf, size_t len, size_t max);

/* Route options file: "option <id> <label...>" lines, each followed by "lat,lon" lines. Returns count or -1. */
int  risk_load_options(const char *path, risk_route *out, int max);
void risk_free_options(risk_route *r, int n);
#endif
