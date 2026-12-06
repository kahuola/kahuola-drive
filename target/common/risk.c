#include "risk.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const char *const RISK_LEVEL_NAMES[5] = { "NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE" };

/* ---- Rules table (kahuola-rules/5; /5 (P1, D5): driving back, the 'R' rows also run on the road the car really drives; /4 adds reported fires (D2); /1 + R1, R3 approved by the team 2026-12-02; /3 decided by the team 2026-12-02 under the team's
 * approved principles, for the team's review: docs/RULES_PROPOSAL.md). A feature gets the highest level of every rule it matches.
 * where: 'V' = distance from the vehicle, 'R' = closest approach of the route ahead (lookahead_km).
 * Polygons count as distance 0 when the point is inside. ---------------------------------------------- */
typedef struct { int kind_mask; int min_sev, max_sev; char where; double max_km; risk_level level; const char *reason; } rule;
#define K(k) (1 << (k))
static const rule RULES[] = {
    /* fire detections and perimeters, nominal/high confidence or recent */
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'V',  2.0, LV_EVACUATE, "FIRE_AT_VEHICLE" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'V', 10.0, LV_WARNING,  "FIRE_NEAR_VEHICLE" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'R',  5.0, LV_WARNING,  "FIRE_ON_ROUTE_AHEAD" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'V', 30.0, LV_WATCH,    "FIRE_NEARBY" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'R', 15.0, LV_WATCH,    "FIRE_NEAR_ROUTE_AHEAD" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 2, 4, 'V', 80.0, LV_ADVISORY, "FIRE_IN_REGION" },
    /* low-confidence detections / older perimeters */
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 0, 1, 'V', 10.0, LV_WATCH,    "POSSIBLE_FIRE_NEAR" },
    { K(HZ_FIRE) | K(HZ_FIRE_PERIMETER), 0, 1, 'V', 30.0, LV_ADVISORY, "POSSIBLE_FIRE_NEARBY" },
    /* kahuola-rules/4 (D2, the team 2026-12-04): fires REPORTED by fire agencies (point at the origin, not the edge).
     * Reported wildfire: like a detection but NEVER EVACUATE from a report alone. Planned (prescribed) burn: low rows. */
    { K(HZ_FIRE_REPORT), 2, 4, 'V', 10.0, LV_WARNING,  "FIRE_REPORTED_NEAR_VEHICLE" },
    { K(HZ_FIRE_REPORT), 2, 4, 'R',  5.0, LV_WARNING,  "FIRE_REPORTED_ON_ROUTE_AHEAD" },
    { K(HZ_FIRE_REPORT), 2, 4, 'V', 30.0, LV_WATCH,    "FIRE_REPORTED_NEARBY" },
    { K(HZ_FIRE_REPORT), 2, 4, 'R', 15.0, LV_WATCH,    "FIRE_REPORTED_NEAR_ROUTE_AHEAD" },
    { K(HZ_FIRE_REPORT), 2, 4, 'V', 80.0, LV_ADVISORY, "FIRE_REPORTED_IN_REGION" },
    { K(HZ_FIRE_REPORT), 0, 1, 'V', 10.0, LV_WATCH,    "PLANNED_BURN_NEAR" },
    { K(HZ_FIRE_REPORT), 0, 1, 'V', 30.0, LV_ADVISORY, "PLANNED_BURN_NEARBY" },
    /* smoke polygons (HMS density: 1 light, 2 medium, 3 heavy) */
    { K(HZ_SMOKE), 3, 4, 'V', 0.5, LV_WATCH,    "HEAVY_SMOKE" },
    { K(HZ_SMOKE), 1, 2, 'V', 0.5, LV_ADVISORY, "SMOKE" },
    { K(HZ_SMOKE), 3, 4, 'R', 0.5, LV_ADVISORY, "HEAVY_SMOKE_AHEAD" },
    /* official weather alerts (polygons) */
    { K(HZ_WEATHER), 4, 4, 'V', 0.5, LV_WARNING,  "EXTREME_WEATHER_ALERT" },
    { K(HZ_WEATHER), 3, 3, 'V', 0.5, LV_WATCH,    "SEVERE_WEATHER_ALERT" },
    { K(HZ_WEATHER), 2, 2, 'V', 0.5, LV_ADVISORY, "WEATHER_ALERT" },
    { K(HZ_WEATHER), 4, 4, 'R', 0.5, LV_WATCH,    "EXTREME_WEATHER_AHEAD" },
    { K(HZ_WEATHER), 3, 3, 'R', 0.5, LV_ADVISORY, "SEVERE_WEATHER_AHEAD" },
    /* air quality stations */
    { K(HZ_AQI), 4, 4, 'V', 50.0, LV_WATCH,    "AIR_QUALITY_HAZARDOUS" },
    { K(HZ_AQI), 2, 3, 'V', 50.0, LV_ADVISORY, "AIR_QUALITY_UNHEALTHY" },
};
#define NRULES (sizeof RULES / sizeof RULES[0])

/* R3 (approved by the team 2026-12-02): official orders by event name alone. "An official order is authoritative by itself and
 * needs no confirmation from a second source": the severity (and so R5) does not matter. NWS only; vehicle inside the
 * alert area (same 0.5 km tolerance as the 'V' area rules). /3 (d), decided by the team 2026-12-02: the route-ahead row
 * (Evacuation Immediate within 0.5 km of the route ahead -> WARNING), like every 'R' rule only when on the planned route. */
typedef struct { const char *source, *event; char where; double max_km; risk_level level; const char *reason; } event_rule;
static const event_rule EVENT_RULES[] = {
    { "nws", "Evacuation Immediate", 'V', 0.5, LV_EVACUATE, "EVACUATION_ORDER" },
    { "nws", "Tsunami Warning",      'V', 0.5, LV_EVACUATE, "TSUNAMI_WARNING" },
    { "nws", "Evacuation Immediate", 'R', 0.5, LV_WARNING,  "EVACUATION_AREA_AHEAD" },   /* /3 (d): route-ahead row */
};
#define NEVENT_RULES (sizeof EVENT_RULES / sizeof EVENT_RULES[0])
#define VEH_SCAN_KM 80.0      /* largest 'V' threshold (checked against RULES in rule_reach) */
#define ROUTE_SCAN_KM 15.0    /* largest 'R' threshold */

/* Largest distance used by any rule of the given kind ('V' or 'R'), straight from the table. */
static double rule_reach(char where) {
    double m = 0;
    for (size_t r = 0; r < sizeof RULES / sizeof RULES[0]; r++) if (RULES[r].where == where && RULES[r].max_km > m) m = RULES[r].max_km;
    return m;
}

/* Does 1° tile (lon,lat) come within r_km of p? (nearest point of the tile rectangle, great-circle distance) */
static int tile_within(int lon, int lat, kg_pt p, double r_km) {
    kg_pt q = { fmin(fmax(p.lon, lon), lon + 1.0), fmin(fmax(p.lat, lat), lat + 1.0) };
    return kg_dist_km(p, q) <= r_km;
}

/* Counts tiles within r_km of p that the data does not cover; marks visited tiles in seen[] (360x180 bit set). */
static int uncovered_near(const hz_set *hz, kg_pt p, double r_km, unsigned char *seen) {
    int n = 0;
    double dlat = r_km / 110.574 + 0.01, dlon = r_km / (111.320 * fmax(0.05, cos(p.lat * M_PI / 180))) + 0.01;
    for (int lon = (int)floor(p.lon - dlon); lon <= (int)floor(p.lon + dlon); lon++)
        for (int lat = (int)floor(p.lat - dlat); lat <= (int)floor(p.lat + dlat); lat++) {
            if (lat < -90 || lat > 89) continue;
            int L = ((lon % 360) + 360 + 180) % 360 - 180, idx = (L + 180) * 180 + (lat + 90);
            if (seen[idx >> 3] & (1 << (idx & 7))) continue;
            if (!tile_within(lon, lat, p, r_km)) continue;
            seen[idx >> 3] |= (unsigned char)(1 << (idx & 7));
            if (!hz_has_tile(hz, L, lat)) n++;
        }
    return n;
}

/* R1 route guidance by hazard category (/2: tornado, shelter, hazmat, winter approved by the team 2026-12-02; /3 (b): the full list,
 * decided by the team 2026-12-02). The categories of the hazards at the deciding level (WARNING or above) decide:
 *   RG_ROUTE      wildfire, or no category (fire detections, data without hazard_category): evacuation route as before;
 *   RG_UNOFFICIAL evacuation, civil, tropical, volcano, flood, landslide: route, labelled "not the official route" ((c));
 *   RG_NONE       every other category (an unrecognised one counts as "other"): no route (NOT_APPLICABLE), the HMI shows
 *                 the safety line instead. Several hazards at the deciding level: the most route-friendly one wins. */
typedef enum { RG_NONE = 0, RG_UNOFFICIAL = 1, RG_ROUTE = 2 } route_guidance;
static route_guidance guidance(const hz_feature *f) {
    static const char *const UNOFFICIAL[] = { "evacuation", "civil", "tropical", "volcano", "flood", "landslide" };
    if (!f->category[0] || !strcmp(f->category, "wildfire")) return RG_ROUTE;
    for (size_t i = 0; i < sizeof UNOFFICIAL / sizeof UNOFFICIAL[0]; i++) if (!strcmp(f->category, UNOFFICIAL[i])) return RG_UNOFFICIAL;
    return RG_NONE;
}

/* An official order area: a weather alert matching an R3 event rule (source + exact event name). */
static int order_area(const hz_feature *f) {
    if (f->kind != HZ_WEATHER) return 0;
    for (size_t r = 0; r < NEVENT_RULES; r++) if (!strcmp(f->source, EVENT_RULES[r].source) && !strcmp(f->event, EVENT_RULES[r].event)) return 1;
    return 0;
}

/* Features that make an evacuation route unsafe. /3 (a): order areas always block, whatever their severity (closes G13). */
static int blocking(const hz_feature *f) {
    return ((f->kind == HZ_FIRE || f->kind == HZ_FIRE_PERIMETER || f->kind == HZ_FIRE_REPORT) && f->severity >= 2) || (f->kind == HZ_WEATHER && f->severity >= 3) || order_area(f);
}

/* Exact closest approach between the route section [a_km, b_km] and feature f (km). *along = km from a_km to that point.
 * Points: point-to-segment; polygons: 0 if the route enters or crosses it, else segment-to-edge distance. */
static double line_feature_dist(const kg_pt *pts, int n, double a_km, double b_km, const hz_feature *f, double prefilter_km, double *along) {
    static kg_pt sec[1024];
    double best = INFINITY; if (along) *along = 0;
    if (b_km < a_km) return best;
    int k = kg_line_slice(pts, n, a_km, b_km, sec, 1024);
    double acc = 0;
    for (int i = 0; i + 1 < k; i++) {
        kg_pt A = sec[i], B = sec[i + 1];
        double seg = kg_dist_km(A, B);
        /* prefilter: segment bbox expanded by prefilter_km vs feature bbox */
        double sb[4] = { fmin(A.lon, B.lon), fmin(A.lat, B.lat), fmax(A.lon, B.lon), fmax(A.lat, B.lat) };
        double dl = prefilter_km / 110.574, dn = prefilter_km / (111.320 * fmax(0.05, cos(A.lat * M_PI / 180)));
        if (f->bbox[0] > sb[2] + dn || f->bbox[2] < sb[0] - dn || f->bbox[1] > sb[3] + dl || f->bbox[3] < sb[1] - dl) { acc += seg; continue; }
        double t;
        for (int q = 0; q < f->npts; q++) {
            double d = kg_seg_dist_km(f->pts[q], A, B, &t);
            if (d < best) { best = d; if (along) *along = acc + t * seg; }
        }
        for (int q = 0; q < f->npolys; q++) {
            const hz_poly *P = &f->polys[q];
            if (kg_poly_dist_km(A, P->rings, P->nrings) == 0) { if (0 < best || (best == 0 && along && acc < *along)) { best = 0; if (along) *along = acc; } }
            for (int r = 0; r < P->nrings; r++)
                for (int v = 0; v + 1 < P->rings[r].n; v++) {
                    double d = kg_segseg_dist_km(A, B, P->rings[r].p[v], P->rings[r].p[v + 1], &t);
                    if (d < best) { best = d; if (along) *along = acc + t * seg; }
                }
        }
        acc += seg;
    }
    return best;
}

static int hit_cmp(const risk_hit *a, const risk_hit *b) {        /* level desc, distance asc, id asc */
    if (a->level != b->level) return a->level > b->level ? -1 : 1;
    if (a->dist_km != b->dist_km) return a->dist_km < b->dist_km ? -1 : 1;
    return strcmp(a->id, b->id);
}

/* Candidate path = straight access leg from the vehicle to the candidate's nearest point, then the candidate ahead (review #12:
 * the leg is checked too). Returns the point count written to out. */
static int candidate_path(const risk_input *in, const kg_pt *pts, int n, double start, double look, kg_pt *out, int max, double *leg_km) {
    out[0] = in->pos;
    int k = kg_line_slice(pts, n, start, start + look, out + 1, max - 1);
    *leg_km = k > 0 ? kg_dist_km(in->pos, out[1]) : 0;
    return k + 1;
}

static void choose_route(const risk_input *in, risk_output *o, time_t ref) {
    double look = in->lookahead_km > 0 ? in->lookahead_km : 100, esc = in->escape_km > 0 ? in->escape_km : 3, safe = in->safe_km > 0 ? in->safe_km : 5;
    static kg_pt path[1100], best_path[1100];
    int best_i = -2, best_n = 0; double best_min = -1, best_leg = 0;
    const char *status = NULL;
    for (int i = -1; i < in->noptions; i++) {
        const kg_pt *pts = i < 0 ? in->route : in->options[i].pts;
        int n = i < 0 ? in->route_n : in->options[i].n;
        if (n < 2) continue;
        double start = i < 0 ? o->route_km : kg_line_locate(pts, n, in->pos, 0, -1, NULL), leg;
        int pn = candidate_path(in, pts, n, start, look, path, 1100, &leg);
        double plen = kg_line_len_km(path, pn), minkm = INFINITY;
        for (int k = 0; k < in->hz->n; k++) {
            const hz_feature *f = &in->hz->f[k];
            if (!blocking(f) || (f->expires && f->expires < ref)) continue;
            double d = line_feature_dist(path, pn, fmin(esc, plen), plen, f, safe + 1, NULL);   /* exact, leg included */
            if (d < minkm) minkm = d;
        }
        int clear = minkm >= safe;
        if (clear || minkm > best_min) {
            best_i = i; best_min = minkm; best_leg = leg; best_n = pn; memcpy(best_path, path, sizeof(kg_pt) * (size_t)pn);
            status = clear ? (i < 0 && !o->off_route ? "CURRENT_ROUTE_CLEAR" : "ALTERNATIVE") : "BEST_AVAILABLE";
        }
        if (clear) break;
    }
    if (best_i == -2) { o->route_status = "NO_ROUTE"; return; }
    snprintf(o->route_id, sizeof o->route_id, "%s", best_i < 0 ? (in->route_id ? in->route_id : "current") : in->options[best_i].id);
    snprintf(o->route_label, sizeof o->route_label, "%s", best_i < 0 ? (o->off_route ? "Return to the planned route" : "Continue on current route") : in->options[best_i].label);
    o->route_status = status;
    o->route_min_hazard_km = best_min;
    o->route_leg_km = best_leg;
    int step = (best_n + RISK_POLY_MAX - 2) / (RISK_POLY_MAX - 1); if (step < 1) step = 1;
    o->npoly = 0;
    for (int i = 0; i < best_n && o->npoly < RISK_POLY_MAX - 1; i += step) o->poly[o->npoly++] = best_path[i];
    if (best_n > 0) o->poly[o->npoly++] = best_path[best_n - 1];
}

int risk_direction(risk_dir *d, double route_km, int off_route) {
    if (!(route_km >= 0) || off_route) { d->have = 0; d->dir = RISK_DIR_UNKNOWN; return d->dir; }
    if (!d->have || fabs(route_km - d->ref) > 20.0) { d->have = 1; d->ref = route_km; d->dir = RISK_DIR_UNKNOWN; return d->dir; }
    if (route_km <= d->ref - 1.0) { d->ref = route_km; d->dir = RISK_DIR_REVERSE; }
    else if (route_km >= d->ref + 1.0) { d->ref = route_km; d->dir = RISK_DIR_FORWARD; }
    return d->dir;
}

void risk_eval(const risk_input *in, risk_output *o) {
    memset(o, 0, sizeof *o);
    o->data = in->data; o->data_age_s = in->data_age_s; o->speed_kmh = in->speed_kmh;
    o->route_km = -1; o->route_min_hazard_km = -1; o->route_status = "NOT_EVALUATED";
    o->level = LV_NONE; o->reason = "NO_THREAT_FOUND";
    snprintf(o->planned_id, sizeof o->planned_id, "%s", in->route_id ? in->route_id : "");

    if (!in->have_pos || !isfinite(in->pos.lon) || !isfinite(in->pos.lat) || fabs(in->pos.lon) > 180 || fabs(in->pos.lat) > 90) {
        o->unknown = 1; o->reason = "NO_GPS_FIX"; return;
    }
    double off_max = in->off_route_max_km > 0 ? in->off_route_max_km : 5.0;
    if (in->route && in->route_n >= 2) {
        int back = in->direction == RISK_DIR_REVERSE;                    /* /5: the window follows the direction of travel */
        double from = in->route_km_hint >= 0 ? fmax(0, in->route_km_hint - (back ? 50 : 5)) : 0, to = in->route_km_hint >= 0 ? in->route_km_hint + (back ? 5 : 50) : -1;
        o->route_km = kg_line_locate(in->route, in->route_n, in->pos, from, to, &o->off_route_km);
        if (o->off_route_km > off_max && in->route_km_hint >= 0) {        /* stale hint (jump, replay loop): search the whole route */
            double off2, km2 = kg_line_locate(in->route, in->route_n, in->pos, 0, -1, &off2);
            if (off2 < o->off_route_km) { o->route_km = km2; o->off_route_km = off2; }
        }
        o->off_route = o->off_route_km > off_max;                         /* review #12 */
    }
    o->direction = o->route_km >= 0 && !o->off_route ? in->direction : RISK_DIR_UNKNOWN;
    if (!in->hz || in->data == DATA_MISSING) { o->unknown = 1; o->data = DATA_MISSING; o->reason = "NO_HAZARD_DATA"; return; }
    /* Data must cover where the vehicle is: a fresh bundle for another area is not "no threat". */
    if (!hz_covers(in->hz, in->pos)) { o->unknown = 1; o->data = DATA_MISSING; o->reason = "NO_HAZARD_DATA_FOR_POSITION"; return; }

    /* Clock plausibility (live data only; fixture data is old by design). The Worker stamps each bundle with its own
     * time (generated): a vehicle clock far behind it cannot be trusted, and one far ahead makes the data stale. */
    data_state data = in->data;
    if (strcmp(in->hz->mode, "fixture") && in->hz->generated) {
        long stale_after = in->stale_after_s > 0 ? in->stale_after_s : 900;
        double skew = difftime(in->now, in->hz->generated);
        if (skew < -600) { o->unknown = 1; o->data = DATA_MISSING; o->reason = "CLOCK_NOT_PLAUSIBLE"; return; }
        if (skew > stale_after && data == DATA_FRESH) { data = DATA_STALE; o->data = DATA_STALE; }
    }

    double look = in->lookahead_km > 0 ? in->lookahead_km : 100;
    time_t ref = hz_reference_time(in->hz, in->now);

    /* Coverage (review #9): every tile a rule could reach must be in the data, i.e. the vehicle radius of the
     * longest 'V' rule and a buffer of the longest 'R' rule along the route ahead. Missing tiles = incomplete data. */
    {
        static unsigned char seen[(360 * 180 + 7) / 8];
        memset(seen, 0, sizeof seen);
        o->uncovered_tiles = uncovered_near(in->hz, in->pos, rule_reach('V'), seen);
        if (o->route_km >= 0 && !o->off_route) {
            double end = fmin(kg_line_len_km(in->route, in->route_n), o->route_km + look);
            for (double k = o->route_km; ; k += 2.0) {                  /* 2 km steps + 1 km margin on the buffer */
                if (k > end) k = end;
                o->uncovered_tiles += uncovered_near(in->hz, kg_line_at(in->route, in->route_n, k), rule_reach('R') + 1.0, seen);
                if (k >= end) break;
            }
            if (in->direction == RISK_DIR_REVERSE)                      /* /5: the road the car is really driving */
                for (double k = o->route_km; ; k -= 2.0) {
                    double b0 = fmax(0, o->route_km - look); if (k < b0) k = b0;
                    o->uncovered_tiles += uncovered_near(in->hz, kg_line_at(in->route, in->route_n, k), rule_reach('R') + 1.0, seen);
                    if (k <= b0) break;
                }
        }
    }
    int guide_at[LV_EVACUATE + 1] = { -1, -1, -1, -1, -1 };                             /* R1: best guidance per level (-1 none) */
    for (int k = 0; k < in->hz->n; k++) {
        const hz_feature *f = &in->hz->f[k];
        if (f->expires && f->expires < ref) continue;
        o->considered++;
        double vd = kg_bbox_near(f->bbox, in->pos, VEH_SCAN_KM + 1) ? hz_dist_km(f, in->pos) : INFINITY;
        double rd = INFINITY, ralong = 0, bd = INFINITY, balong = 0;
        const int rev = o->direction == RISK_DIR_REVERSE;
        if (o->route_km >= 0 && !o->off_route) {                           /* off route: the planned route ahead is not the car's path */
            double end = fmin(kg_line_len_km(in->route, in->route_n), o->route_km + look);
            rd = line_feature_dist(in->route, in->route_n, o->route_km, end, f, ROUTE_SCAN_KM + 1, &ralong);   /* exact closest approach ahead */
            if (rev) {                                                     /* /5 (P1): driving back, the road behind in planned terms */
                double b0 = fmax(0, o->route_km - look), a;
                bd = line_feature_dist(in->route, in->route_n, b0, o->route_km, f, ROUTE_SCAN_KM + 1, &a);
                balong = o->route_km - (b0 + a);
            }
        }
        /* 'R' rules: planned slice (where 'R', or 'P' = planned route when driving back) and, driving back, the reversed slice
         * (where 'R': truly ahead). The highest level wins; equal levels: the smaller distance (as for every rule). */
        const double rdist[2] = { rd, bd }, ralg[2] = { ralong, balong };
        const char rwhere[2] = { rev ? 'P' : 'R', 'R' };
        risk_hit h = { .kind = f->kind, .severity = f->severity, .level = LV_NONE };
        for (size_t r = 0; r < NRULES; r++) {
            const rule *R = &RULES[r];
            if (!(R->kind_mask & K(f->kind)) || f->severity < R->min_sev || f->severity > R->max_sev) continue;
            for (int c = 0; c < (R->where == 'V' ? 1 : 2); c++) {
                double d = R->where == 'V' ? vd : rdist[c];
                if (d > R->max_km) continue;
                if (R->level > h.level || (R->level == h.level && h.reason && d < h.dist_km)) {
                    h.level = R->level; h.reason = R->reason; h.where = R->where == 'V' ? 'V' : rwhere[c]; h.dist_km = d; h.along_km = R->where == 'V' ? 0 : ralg[c];
                }
            }
        }
        if (f->kind == HZ_WEATHER)
            for (size_t r = 0; r < NEVENT_RULES; r++) {
                const event_rule *E = &EVENT_RULES[r];
                if (strcmp(f->source, E->source) || strcmp(f->event, E->event)) continue;
                for (int c = 0; c < (E->where == 'V' ? 1 : 2); c++) {
                    double d = E->where == 'V' ? vd : rdist[c];
                    if (d > E->max_km) continue;
                    if (E->level > h.level) { h.level = E->level; h.reason = E->reason; h.where = E->where == 'V' ? 'V' : rwhere[c]; h.dist_km = d; h.along_km = E->where == 'V' ? 0 : ralg[c]; }
                }
            }
        if (h.level == LV_NONE) continue;
        { int g = (int)guidance(f); if (g > guide_at[h.level]) guide_at[h.level] = g; }
        snprintf(h.id, sizeof h.id, "%s", f->id);
        h.issued = f->issued;
        h.age_min = f->issued && ref >= f->issued ? (long)((ref - f->issued) / 60) : -1;
        /* insert into the top list (sorted, deterministic) */
        int pos = o->nhits;
        while (pos > 0 && hit_cmp(&h, &o->hits[pos - 1]) < 0) pos--;
        if (pos < RISK_TOP) {
            int last = o->nhits < RISK_TOP ? o->nhits : RISK_TOP - 1;
            for (int q = last; q > pos; q--) o->hits[q] = o->hits[q - 1];
            o->hits[pos] = h;
            if (o->nhits < RISK_TOP) o->nhits++;
        }
    }
    if (o->nhits) { o->level = o->hits[0].level; o->reason = o->hits[0].reason; }

    /* Stale data never reads as "no threat". */
    if (data == DATA_STALE && o->level == LV_NONE) { o->unknown = 1; o->reason = "STALE_DATA_NO_KNOWN_THREAT"; }
    /* Incomplete data (a source failed, is partial, or is served stale by the Worker) never reads as "no threat" either. */
    o->ndegraded = hz_degraded_sources(in->hz, o->degraded);
    if (o->uncovered_tiles > 0) o->degraded[o->ndegraded++] = "coverage";
    if (!o->unknown && o->ndegraded && o->level == LV_NONE) { o->unknown = 1; o->reason = "INCOMPLETE_DATA_NO_KNOWN_THREAT"; }

    if (!o->unknown && o->level >= LV_WARNING && guide_at[o->level] == RG_NONE) {
        o->route_status = "NOT_APPLICABLE";                               /* R1: driving an evacuation route is the wrong action */
        snprintf(o->route_id, sizeof o->route_id, "%s", "");
        snprintf(o->route_label, sizeof o->route_label, "%s", "No evacuation route for this hazard");
    }
    else if (!o->unknown && o->level >= LV_WARNING && in->route && in->route_n >= 2) {
        choose_route(in, o, ref);
        o->route_not_official = guide_at[o->level] == RG_UNOFFICIAL && strcmp(o->route_status, "NO_ROUTE");   /* /3 (c) */
    }
    else if (!o->unknown && in->route && in->route_n >= 2) {
        snprintf(o->route_id, sizeof o->route_id, "%s", in->route_id ? in->route_id : "current");
        snprintf(o->route_label, sizeof o->route_label, "%s", o->off_route ? "Off the planned route" : "Continue on current route");
        o->route_status = o->off_route ? "OFF_ROUTE" : "NOT_NEEDED";
    }
}

static const char *DATA_NAMES[] = { "fresh", "stale", "missing" };

/* Writes s as JSON string content (no quotes): escapes " and \, drops control characters. Never splits an escape. */
static int esc(char *out, size_t len, const char *s) {
    size_t o = 0;
    for (; s && *s; s++) {
        unsigned char c = (unsigned char)*s;
        if (c < 0x20) continue;
        if (c == '"' || c == '\\') { if (o + 2 >= len) break; out[o++] = '\\'; out[o++] = (char)c; }
        else { if (o + 1 >= len) break; out[o++] = (char)c; }
    }
    if (len) out[o] = 0;
    return (int)o;
}

int risk_json(const risk_output *o, const char *ts_iso, char *buf, size_t len) {
    size_t w = 0; int r;
#define PUT(...) do { r = snprintf(buf + w, len - w, __VA_ARGS__); if (r < 0 || (size_t)r >= len - w) return -1; w += (size_t)r; } while (0)
#define NUM(x) (isfinite(x) ? (x) : -1.0)
    char e1[200], e2[200];
    esc(e1, sizeof e1, o->reason);
    PUT("{\"level\":\"%s\",\"reason\":\"%s\",\"data_state\":\"%s\",\"data_age_s\":%ld,\"rules\":\"%s\",",
        o->unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o->level], e1, DATA_NAMES[o->data], o->data_age_s, RISK_RULES_VERSION);
    if (o->unknown && o->data != DATA_MISSING && o->reason && !strcmp(o->reason, "STALE_DATA_NO_KNOWN_THREAT"))
        PUT("\"note\":\"hazard data is stale; absence of threats cannot be confirmed\",");
    if (o->unknown && o->reason && !strcmp(o->reason, "INCOMPLETE_DATA_NO_KNOWN_THREAT"))
        PUT("\"note\":\"some hazard sources are unavailable; absence of threats cannot be confirmed\",");
    PUT("\"direction\":\"%s\",", o->direction == RISK_DIR_REVERSE ? "reverse" : o->direction == RISK_DIR_FORWARD ? "forward" : "unknown");
    PUT("\"uncovered_tiles\":%d,", o->uncovered_tiles);
    PUT("\"sources_degraded\":[");
    for (int i = 0; i < o->ndegraded; i++) { esc(e1, sizeof e1, o->degraded[i]); PUT("%s\"%s\"", i ? "," : "", e1); }
    PUT("],");
    esc(e1, sizeof e1, o->planned_id);
    PUT("\"route_planned\":\"%s\",\"route_km\":%.1f,\"off_route_km\":%.1f,\"off_route\":%s,\"considered\":%d,\"hazards\":[", e1, NUM(o->route_km), NUM(o->off_route_km), o->off_route ? "true" : "false", o->considered);
    for (int i = 0; i < o->nhits; i++) {
        const risk_hit *h = &o->hits[i];
        esc(e1, sizeof e1, h->id); esc(e2, sizeof e2, h->reason);
        PUT("%s{\"id\":\"%s\",\"kind\":\"%s\",\"severity\":%d,\"level\":\"%s\",\"reason\":\"%s\",\"where\":\"%s\",\"distance_km\":%.1f",
            i ? "," : "", e1, h->kind >= 0 ? HZ_KIND_NAMES[h->kind] : "?", h->severity, RISK_LEVEL_NAMES[h->level], e2,
            h->where == 'R' ? "route_ahead" : h->where == 'P' ? "planned_route" : "vehicle", NUM(h->dist_km));
        if (h->issued) {
            struct tm tm; char iso[24]; time_t is = h->issued; gmtime_r(&is, &tm); strftime(iso, sizeof iso, "%Y-%m-%dT%H:%M:%SZ", &tm);
            PUT(",\"issued\":\"%s\",\"age_min\":%ld", iso, h->age_min);
        }
        if (h->where == 'R' || h->where == 'P') {
            PUT(",\"along_km\":%.1f", h->along_km);
            if (h->where == 'R' && o->speed_kmh >= 5) PUT(",\"eta_min\":%.0f", h->along_km / o->speed_kmh * 60.0);
        }
        PUT("}");
    }
    { char e3[220]; esc(e1, sizeof e1, o->route_id); esc(e3, sizeof e3, o->route_label);
      PUT("],\"route\":{\"id\":\"%s\",\"label\":\"%s\",\"status\":\"%s\"", e1, e3, o->route_status ? o->route_status : "NOT_EVALUATED"); }
    if (o->route_not_official) PUT(",\"not_official\":true");
    if (o->route_min_hazard_km >= 0) PUT(",\"min_hazard_km\":%.1f,\"leg_km\":%.1f", isfinite(o->route_min_hazard_km) ? o->route_min_hazard_km : 999.0, o->route_leg_km);
    if (o->npoly) {
        PUT(",\"polyline\":[");
        for (int i = 0; i < o->npoly; i++) PUT("%s[%.4f,%.4f]", i ? "," : "", o->poly[i].lon, o->poly[i].lat);
        PUT("]");
    }
    PUT("}");
    if (ts_iso) { esc(e1, sizeof e1, ts_iso); PUT(",\"ts\":\"%s\"", e1); }
    PUT("}");
#undef PUT
#undef NUM
    return (int)w;
}

int risk_json_bounded(const risk_output *o, const char *ts_iso, char *buf, size_t len, size_t max) {
    if (len > max + 1) len = max + 1;
    int n = risk_json(o, ts_iso, buf, len);
    if (n > 0 && (size_t)n <= max) return n;
    static risk_output c; c = *o;
    static char more[24];
    for (int step = 0; step < 4; step++) {
        if (step == 0) c.npoly = 0;
        else if (step == 1) c.nhits = c.nhits > 1 ? 1 : c.nhits;
        else if (step == 2 && c.ndegraded > 4) { snprintf(more, sizeof more, "+%d", c.ndegraded - 4); c.degraded[4] = more; c.ndegraded = 5; }
        else if (step == 3) { c.nhits = 0; c.ndegraded = c.ndegraded ? 1 : 0; snprintf(c.route_label, sizeof c.route_label, "%s", ""); }
        n = risk_json(&c, ts_iso, buf, len);
        if (n > 0 && (size_t)n + 18 <= max) {                         /* append "truncated":true before the final brace */
            buf[n - 1] = 0;
            n = snprintf(buf + n - 1, len - (size_t)(n - 1), ",\"truncated\":true}") + n - 1;
            return n;
        }
    }
    return -1;
}

int risk_load_options(const char *path, risk_route *out, int max) {
    FILE *f = fopen(path, "r");
    if (!f) return -1;
    char line[256]; int n = -1; int cap = 0;
    while (fgets(line, sizeof line, f)) {
        char *h = strchr(line, '#'); if (h) *h = 0;
        if (!strncmp(line, "option ", 7)) {
            if (n + 1 >= max) break;
            n++;
            memset(&out[n], 0, sizeof out[n]);
            char id[32] = "", label[96] = "";
            sscanf(line + 7, "%31s %95[^\r\n]", id, label);
            snprintf(out[n].id, sizeof out[n].id, "%s", id);
            snprintf(out[n].label, sizeof out[n].label, "%s", label);
            cap = 0;
            continue;
        }
        double lat, lon;
        if (n >= 0 && sscanf(line, " %lf , %lf", &lat, &lon) == 2) {
            if (out[n].n >= cap) {
                cap = cap ? cap * 2 : 32;
                kg_pt *p = realloc(out[n].pts, (size_t)cap * sizeof *p);
                if (!p) break;
                out[n].pts = p;
            }
            out[n].pts[out[n].n++] = (kg_pt){ lon, lat };
        }
    }
    fclose(f);
    return n + 1;
}

void risk_free_options(risk_route *r, int n) {
    for (int i = 0; i < n; i++) { free(r[i].pts); r[i].pts = NULL; r[i].n = 0; }
}
