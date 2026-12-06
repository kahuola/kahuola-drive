/* riskd — deterministic threat evaluation (Kahu Ola Drive, M3).
 *
 * Inputs (all local to the target):
 *   - simulated GPS: replay file "t_s,lat,lon,speed_kmh" (interpolated; replay_speed = time multiplier)
 *   - hazard bundle: hazardd's cache file (reloaded when it changes)
 *   - hazard freshness: "hazards" section of /dev/kahuola (fresh / stale / empty)
 *   - planned route + pre-computed evacuation options
 * Output: "threat" section of /dev/kahuola (common/risk.c decides; no network, no AI in the decision path).
 * Privacy: the vehicle coordinates never leave this process. They are not written to /dev/kahuola or logs; route progress
 * (km along the planned route, which hazardd uses for its look-ahead window), distances and the route line are published.
 *
 * Usage: riskd [-c /data/kahuola/etc/riskd.conf] [-v]
 *        riskd -c conf -a lat,lon [-s fresh|stale|missing]   evaluate once at a position, print JSON, publish nothing (tests)
 */
#include <errno.h>
#include <fcntl.h>
#include <math.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>

#include "../common/supervisor.h"
#include "../common/hz.h"
#include "../common/kconf.h"
#include "../common/kjson.h"
#include "../common/risk.h"

#define MAX_ROUTE 4096
#define MAX_OPTS 8

typedef struct {
    char route[256], route_id[32], options[256], gps[256], bundle[256], dev[64];
    double replay_speed, lookahead_km, escape_km, safe_km, off_route_km;
    int tick_ms, heartbeat_s, loop, stale_after_s;
} config;

typedef struct { double t, lat, lon, speed; } gps_row;

static int verbose;
static volatile sig_atomic_t stop;
static void on_term(int s) { (void)s; stop = 1; }
static void logm(const char *fmt, ...) { va_list ap; va_start(ap, fmt); fprintf(stderr, "riskd: "); vfprintf(stderr, fmt, ap); fputc('\n', stderr); va_end(ap); }

static int load_config(const char *path, config *c) {
    kconf k;
    if (kconf_load(&k, path)) { logm("cannot read %s: %s", path, strerror(errno)); return -1; }
    snprintf(c->route, sizeof c->route, "%s", kconf_str(&k, "route", ""));
    snprintf(c->route_id, sizeof c->route_id, "%s", kconf_str(&k, "route_id", "planned"));
    snprintf(c->options, sizeof c->options, "%s", kconf_str(&k, "options", ""));
    snprintf(c->gps, sizeof c->gps, "%s", kconf_str(&k, "gps_replay", ""));
    snprintf(c->bundle, sizeof c->bundle, "%s", kconf_str(&k, "bundle", "/data/kahuola/cache/bundle.json"));
    snprintf(c->dev, sizeof c->dev, "%s", kconf_str(&k, "dev", "/dev/kahuola"));
    c->replay_speed = kconf_dbl(&k, "replay_speed", 1);
    c->lookahead_km = kconf_dbl(&k, "lookahead_km", 100);
    c->escape_km = kconf_dbl(&k, "escape_km", 3);
    c->safe_km = kconf_dbl(&k, "safe_km", 5);
    c->off_route_km = kconf_dbl(&k, "off_route_km", 5);
    c->tick_ms = (int)kconf_int(&k, "tick_ms", 1000);
    c->heartbeat_s = (int)kconf_int(&k, "heartbeat_s", 5);
    c->loop = (int)kconf_int(&k, "replay_loop", 0);
    c->stale_after_s = (int)kconf_int(&k, "stale_after_s", 900);
    if (c->tick_ms < 100) c->tick_ms = 100;
    if (c->replay_speed <= 0) c->replay_speed = 1;
    return 0;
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

static gps_row *load_gps(const char *path, int *n) {
    FILE *f = fopen(path, "r"); if (!f) return NULL;
    int cap = 1024; gps_row *r = malloc(sizeof *r * (size_t)cap); *n = 0;
    char line[256];
    while (r && fgets(line, sizeof line, f)) {
        char *h = strchr(line, '#'); if (h) *h = 0;
        gps_row g;
        if (sscanf(line, " %lf , %lf , %lf , %lf", &g.t, &g.lat, &g.lon, &g.speed) != 4) continue;
        if (*n == cap) { cap *= 2; gps_row *x = realloc(r, sizeof *r * (size_t)cap); if (!x) break; r = x; }
        r[(*n)++] = g;
    }
    fclose(f);
    return r;
}

/* Position at replay time t (seconds since the start of the track), interpolated. */
static int gps_at(const gps_row *g, int n, double t, kg_pt *p, double *speed) {
    if (n <= 0) return 0;
    if (t <= g[0].t) { *p = (kg_pt){ g[0].lon, g[0].lat }; *speed = g[0].speed; return 1; }
    for (int i = 0; i + 1 < n; i++)
        if (t <= g[i + 1].t) {
            double f = (t - g[i].t) / (g[i + 1].t - g[i].t > 0 ? g[i + 1].t - g[i].t : 1);
            *p = (kg_pt){ g[i].lon + f * (g[i + 1].lon - g[i].lon), g[i].lat + f * (g[i + 1].lat - g[i].lat) };
            *speed = g[i].speed + f * (g[i + 1].speed - g[i].speed);
            return 1;
        }
    *p = (kg_pt){ g[n - 1].lon, g[n - 1].lat }; *speed = 0;           /* end of track: parked */
    return 1;
}

/* ---- hazard data ---- */
static struct { hz_set hz; int loaded; time_t mtime; off_t size; ino_t ino; } H;

/* Keeps H in sync with the cache file. A changed file that cannot be read or parsed drops the old bundle: riskd must not
 * keep presenting data that no longer matches what hazardd says is current (review #8). */
static void drop_bundle(const char *why) { if (H.loaded) { hz_free(&H.hz); H.loaded = 0; logm("hazard data dropped: %s", why); } }

static void reload_bundle(const char *path) {
    struct stat sb;
    if (stat(path, &sb) != 0) { drop_bundle("cache file gone"); H.mtime = 0; H.size = 0; H.ino = 0; return; }
    if (sb.st_mtime == H.mtime && sb.st_size == H.size && sb.st_ino == H.ino) return;      /* unchanged (rename = new inode) */
    H.mtime = sb.st_mtime; H.size = sb.st_size; H.ino = sb.st_ino;
    FILE *f = fopen(path, "rb"); if (!f) { drop_bundle("cannot open cache"); return; }
    char *js = malloc((size_t)sb.st_size + 1);
    size_t got = js ? fread(js, 1, (size_t)sb.st_size, f) : 0;
    fclose(f);
    if (!js || got != (size_t)sb.st_size) { free(js); drop_bundle("cannot read cache"); return; }
    hz_set s; char err[128];
    if (hz_load(&s, js, got, err, sizeof err) == 0) {
        if (H.loaded) hz_free(&H.hz);
        H.hz = s; H.loaded = 1;
        if (verbose) logm("hazard bundle loaded: %d features (mode %s)", s.n, s.mode);
    } else { logm("invalid hazard cache: %s", err); drop_bundle("invalid cache"); }
    free(js);
}

/* Hazard data freshness. riskd does not trust the "state" field alone: if hazardd dies, its last status would say "fresh"
 * forever. The age is computed here from last_success and riskd's own clock and limit (stale_after_s).
 * No hazardd status / empty cache => missing. */
static data_state read_status(const char *dev, int stale_after_s, long *age) {
    *age = -1;
    int fd = open(dev, O_RDONLY); if (fd < 0) return DATA_MISSING;
    char buf[16384]; ssize_t n, tot = 0;
    while ((n = read(fd, buf + tot, sizeof buf - 1 - (size_t)tot)) > 0) tot += n;
    close(fd);
    if (tot <= 0) return DATA_MISSING;
    kj_tok *t; int nt = kj_parse_alloc(buf, (size_t)tot, &t);
    if (nt <= 0) return DATA_MISSING;
    int h = kj_get(buf, t, 0, "hazards");
    int st = kj_get(buf, t, h, "state");
    char ls[40] = ""; int li = kj_get(buf, t, h, "last_success");
    if (li >= 0 && t[li].type == KJ_STRING) kj_str(buf, t, li, ls, sizeof ls);
    time_t last = hz_parse_iso(ls);
    data_state d;
    if (!(kj_eq(buf, t, st, "fresh") || kj_eq(buf, t, st, "stale")) || !last) d = DATA_MISSING;
    else {
        *age = (long)(time(NULL) - last);
        /* a negative age means the wall clock stepped backwards: the data's age is unknown -> not fresh */
        d = (kj_eq(buf, t, st, "stale") || *age > stale_after_s || *age < 0) ? DATA_STALE : DATA_FRESH;
    }
    free(t);
    return d;
}

static void now_iso(char *out, size_t len) {
    time_t t = time(NULL); struct tm tm; gmtime_r(&t, &tm); strftime(out, len, "%Y-%m-%dT%H:%M:%SZ", &tm);
}

static int publish(const char *dev, const char *json) {
    char msg[3200];
    int n = snprintf(msg, sizeof msg, "threat %s\n", json);
    if (n <= 0 || (size_t)n >= sizeof msg) { logm("threat too large (%d bytes)", n); return -1; }
    int fd = open(dev, O_WRONLY); if (fd < 0) return -1;
    int ok = write(fd, msg, (size_t)n) == n;
    close(fd);
    return ok ? 0 : -1;
}

/* Part of the JSON that defines "a change" (everything except data_age_s and ts). */
static void change_key(const risk_output *o, char *key, size_t len) {
    snprintf(key, len, "%d|%s|%d|%s|%s|%d|%s|%s", o->unknown, o->reason, o->level, o->route_id, o->route_status ? o->route_status : "",
             o->nhits, o->nhits ? o->hits[0].id : "", o->data == DATA_FRESH ? "f" : o->data == DATA_STALE ? "s" : "m");
}

int main(int argc, char **argv) {
    const char *cfg = "/data/kahuola/etc/riskd.conf", *at = NULL, *force_state = NULL;
    int opt;
    while ((opt = getopt(argc, argv, "c:a:s:v")) != -1) {
        if (opt == 'c') cfg = optarg; else if (opt == 'a') at = optarg; else if (opt == 's') force_state = optarg; else if (opt == 'v') verbose = 1;
        else { fprintf(stderr, "usage: %s [-c conf] [-a lat,lon [-s fresh|stale|missing]] [-v]\n", argv[0]); return 2; }
    }
    config c;
    if (load_config(cfg, &c)) return 1;
    static kg_pt route[MAX_ROUTE];
    int rn = load_route(c.route, route, MAX_ROUTE);
    if (rn < 2) { logm("cannot read route %s", c.route); return 1; }
    risk_route opts[MAX_OPTS]; int nopt = c.options[0] ? risk_load_options(c.options, opts, MAX_OPTS) : 0;
    if (nopt < 0) { logm("cannot read options %s", c.options); nopt = 0; }

    risk_input in = { .route = route, .route_n = rn, .route_km_hint = -1, .route_id = c.route_id, .options = opts, .noptions = nopt,
                      .lookahead_km = c.lookahead_km, .escape_km = c.escape_km, .safe_km = c.safe_km, .stale_after_s = c.stale_after_s, .off_route_max_km = c.off_route_km };
    risk_output o; static char json[4096];

    if (at) {                                                            /* one-shot evaluation for tests */
        double lat, lon;
        if (sscanf(at, "%lf,%lf", &lat, &lon) != 2) { logm("-a expects lat,lon"); return 2; }
        reload_bundle(c.bundle);
        long age; data_state d = read_status(c.dev, c.stale_after_s, &age);
        if (force_state) d = !strcmp(force_state, "fresh") ? DATA_FRESH : !strcmp(force_state, "stale") ? DATA_STALE : DATA_MISSING;
        in.have_pos = 1; in.pos = (kg_pt){ lon, lat }; in.speed_kmh = 90;
        in.hz = H.loaded ? &H.hz : NULL; in.data = H.loaded ? d : DATA_MISSING; in.data_age_s = age; in.now = time(NULL);
        risk_eval(&in, &o);
        risk_json_bounded(&o, NULL, json, sizeof json, 3000);
        printf("%s\n", json);
        return 0;
    }

    int gn = 0; gps_row *gps = load_gps(c.gps, &gn);
    if (!gps || gn < 1) { logm("cannot read GPS replay %s (running without a fix)", c.gps); gn = 0; }

    struct sigaction sa = { .sa_handler = on_term }; sigemptyset(&sa.sa_mask);
    sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);
    logm("start: route %s (%d pts, %d options), replay x%.0f", c.route_id, rn, nopt, c.replay_speed);

    struct timespec t0; clock_gettime(CLOCK_MONOTONIC, &t0);
    char last_key[256] = "", key[256], ts[32];
    double last_pub = -1e9;                                  /* monotonic seconds (wall-clock steps must not stop heartbeats) */
    double track_end = gn ? gps[gn - 1].t : 0;
    risk_dir dir = { 0 };
    while (!stop) {
        sup_heartbeat();                                     /* M6: liveness pulse to the supervisor (no-op without one) */
        struct timespec now; clock_gettime(CLOCK_MONOTONIC, &now);
        double el = (now.tv_sec - t0.tv_sec) + (now.tv_nsec - t0.tv_nsec) / 1e9;
        double t = el * c.replay_speed;
        if (c.loop && track_end > 0) t = fmod(t, track_end);

        reload_bundle(c.bundle);
        long age; data_state d = read_status(c.dev, c.stale_after_s, &age);
        in.have_pos = gps_at(gps, gn, t, &in.pos, &in.speed_kmh);
        in.hz = H.loaded ? &H.hz : NULL; in.data = H.loaded ? d : DATA_MISSING; in.data_age_s = age; in.now = time(NULL);
        risk_eval(&in, &o);
        if (o.route_km >= 0) in.route_km_hint = o.route_km;
        in.direction = risk_direction(&dir, o.route_km, o.off_route);      /* /5 (P1): used from the next tick on */

        change_key(&o, key, sizeof key);
        time_t wall = time(NULL);
        if (strcmp(key, last_key) || el - last_pub >= c.heartbeat_s) {
            now_iso(ts, sizeof ts);
            static time_t last_fail_log;
            int pr = risk_json_bounded(&o, ts, json, sizeof json, 3000) > 0 ? publish(c.dev, json) : -2;   /* section limit 3 KiB */
            if (pr != 0 && wall != last_fail_log) { logm("PUBLISH FAILED (%s): %s", pr == -2 ? "threat JSON too large" : "write to /dev/kahuola rejected", strerror(errno)); last_fail_log = wall; }
            if (pr == 0) {
                if (strcmp(key, last_key))
                    logm("threat %s (%s), data %s, route %s/%s", o.unknown ? "UNKNOWN" : RISK_LEVEL_NAMES[o.level], o.reason,
                         o.data == DATA_FRESH ? "fresh" : o.data == DATA_STALE ? "stale" : "missing", o.route_id, o.route_status);
                snprintf(last_key, sizeof last_key, "%s", key);
                last_pub = el;
            }
        }
        struct timespec sl = { c.tick_ms / 1000, (c.tick_ms % 1000) * 1000000L };
        nanosleep(&sl, NULL);
    }
    if (H.loaded) hz_free(&H.hz);
    risk_free_options(opts, nopt);
    free(gps);
    logm("exit");
    return 0;
}
