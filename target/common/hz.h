/* hz — hazard features loaded from a kahuola.hazards/1 bundle into geometry riskd can evaluate. */
#ifndef HZ_H
#define HZ_H
#include "kgeo.h"
#include <stddef.h>
#include <time.h>

/* HZ_FIRE_REPORT (kahuola-rules/4): a fire reported by fire agencies (NIFC/IRWIN, BC Wildfire Service), point at its origin;
 * severity 2-4 wildfire / complex, 0-1 prescribed (planned) burn. */
typedef enum { HZ_FIRE = 0, HZ_FIRE_PERIMETER, HZ_SMOKE, HZ_WEATHER, HZ_AQI, HZ_FIRE_REPORT, HZ_KIND_N, HZ_UNKNOWN = -1 } hz_kind;
extern const char *const HZ_KIND_NAMES[HZ_KIND_N];

typedef struct { int nrings; kg_ring *rings; } hz_poly;     /* rings[0] outer, others holes */

typedef struct {
    char id[96];
    char source[8];
    char category[16];            /* hazard_category (presentation grouping from the Worker), "" if absent */
    char event[48];               /* official event name (weather alerts), "" if absent */
    hz_kind kind;
    int severity;                 /* 0..4 */
    time_t expires;               /* 0 = none */
    time_t issued;                /* observed / issued time, 0 = unknown */
    double bbox[4];
    int npts; kg_pt *pts;         /* Point / MultiPoint */
    int npolys; hz_poly *polys;   /* Polygon / MultiPolygon */
} hz_feature;

typedef struct {
    int n; hz_feature *f;
    char mode[16];                /* bundle mode: live | fixture */
    int ntiles; int tile_lon[128], tile_lat[128];   /* tiles the bundle covers (1° grid) */
    int nsources, sources_overflow; char src_name[16][16], src_status[16][16];   /* per-source status reported by the Worker */
    int have_sources, bad_tiles;  /* "sources" object present; tile ids that could not be parsed */
    int rejected;                 /* features that could not be used (unknown kind, bad severity/geometry/coordinates) */
    time_t generated;
    kg_pt *pool; size_t pool_n, pool_cap;    /* all coordinates */
    kg_ring *rpool; size_t rpool_n, rpool_cap;
} hz_set;

/* Parses the bundle. 0 ok, < 0 error (err filled). Features of unknown kind are skipped. */
int  hz_load(hz_set *s, const char *js, size_t len, char *err, size_t errlen);
void hz_free(hz_set *s);
/* Reference time for expiry decisions: bundle time in fixture mode (frozen data stays valid), wall clock otherwise. */
time_t hz_reference_time(const hz_set *s, time_t wall_now);
/* Sources whose data is missing or incomplete (status error | partial | stale). Returns count; names into out[]. */
#define HZ_MAX_DEGRADED 24
/* Everything that makes the data incomplete: rejected features, sources not ok/cached/skipped, and in live mode missing
 * source entries or a missing/unparsable tile list. Returns count; names into out[]. */
int hz_degraded_sources(const hz_set *s, const char *out[HZ_MAX_DEGRADED]);
/* 1 if the bundle covers 1° tile (lon,lat): listed, or a fixture bundle without a tile list. */
int hz_has_tile(const hz_set *s, int lon, int lat);
/* 1 if the bundle's tile list covers the 1° tile containing p (or lists no tiles). */
int hz_covers(const hz_set *s, kg_pt p);
/* Minimum distance (km) from p to the feature (0 inside a polygon). */
double hz_dist_km(const hz_feature *f, kg_pt p);
/* Parses "YYYY-MM-DDTHH:MM:SS(.sss)Z" -> epoch, 0 on failure. */
time_t hz_parse_iso(const char *s);
#endif
