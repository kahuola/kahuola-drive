/* hazardd — hazard data daemon (Kahu Ola Drive, M2).
 *
 * 1. Route file -> corridor tiles (radius_km) + random padding tiles, shuffled. No position is ever sent.
 * 2. GET <worker_url>/v1/hazards?tile=...&mode=...[&event=<id>] over HTTPS (libcurl, certificate verified).
 *    event (optional, fixture mode only): a recorded real past event (Worker src/events.js). A bundle or cache whose
 *    mode or event differs from the configuration is rejected (never another scenario's data).
 * 3. Valid bundle -> atomic write to <cache_dir>/bundle.json (+ meta.json). Invalid/failed -> keep the old cache.
 * 4. Publishes a status object to /dev/kahuola ("hazards" section): fresh/stale/empty, online flag, data age,
 *    counts by kind, per-source status. On start it publishes the on-disk cache first, so it works offline.
 *
 * Signals: SIGHUP = refresh now, SIGTERM/SIGINT = exit.   Usage: hazardd [-c /data/kahuola/etc/hazardd.conf] [-1] [-v]
 *   -1  one refresh + publish, then exit (tests)
 */
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/stat.h>
#include <time.h>
#include <unistd.h>
#include <curl/curl.h>
#include <netinet/in.h>
#include <arpa/nameser.h>
#include <resolv.h>

#include "../common/supervisor.h"
#include "../common/corridor.h"
#include "../common/kconf.h"
#include "../common/kjson.h"
#include "../common/summary.h"
#include "../common/winpolicy.h"

typedef struct {
    char worker_url[256], mode[16], route[256], cache_dir[200], dev[64], event[65];
    double radius_km, window_back_km, window_ahead_km;
    int padding, shuffle, refresh_s, retry_s, stale_after_s, status_s, timeout_s;
    long max_bytes;
    win_policy win;                      /* when to fetch a new look-ahead window (common/winpolicy.h) */
} config;

static struct {
    int have_cache;
    time_t last_success, last_attempt;   /* wall clock (epoch) */
    int online;                          /* last attempt succeeded */
    char last_error[320];
    bundle_summary sum;
    char tiles_desc[32];
    double progress_km, win_start, win_end, route_len;   /* look-ahead window (km along the route) */
    int have_window;
} S;

static int verbose;
static volatile sig_atomic_t want_refresh, stop;
static win_track W;                     /* window refresh policy state (confirmed position, rate limit) */
static void on_hup(int s) { (void)s; want_refresh = 1; }
static void on_term(int s) { (void)s; stop = 1; }

static void logm(const char *fmt, ...) {
    va_list ap; va_start(ap, fmt);
    fprintf(stderr, "hazardd: "); vfprintf(stderr, fmt, ap); fputc('\n', stderr);
    va_end(ap);
}
#define VLOG(...) do { if (verbose) logm(__VA_ARGS__); } while (0)

static void iso(time_t t, char *out, size_t len) {
    if (!t) { snprintf(out, len, "null"); return; }
    struct tm tm; gmtime_r(&t, &tm);
    strftime(out, len, "\"%Y-%m-%dT%H:%M:%SZ\"", &tm);
}

static int load_config(const char *path, config *c) {
    kconf k;
    if (kconf_load(&k, path) != 0) { logm("cannot read config %s: %s", path, strerror(errno)); return -1; }
    snprintf(c->worker_url, sizeof c->worker_url, "%s", kconf_str(&k, "worker_url", ""));
    snprintf(c->mode, sizeof c->mode, "%s", kconf_str(&k, "mode", "live"));
    snprintf(c->route, sizeof c->route, "%s", kconf_str(&k, "route", ""));
    snprintf(c->event, sizeof c->event, "%s", kconf_str(&k, "event", ""));
    snprintf(c->cache_dir, sizeof c->cache_dir, "%s", kconf_str(&k, "cache_dir", "/data/kahuola/cache"));
    snprintf(c->dev, sizeof c->dev, "%s", kconf_str(&k, "dev", "/dev/kahuola"));
    c->radius_km = kconf_dbl(&k, "radius_km", 80);
    c->window_back_km = kconf_dbl(&k, "window_back_km", 20);
    c->window_ahead_km = kconf_dbl(&k, "window_ahead_km", 250);
    c->padding = (int)kconf_int(&k, "padding_tiles", 4);
    c->shuffle = (int)kconf_int(&k, "shuffle_tiles", 1);
    c->refresh_s = (int)kconf_int(&k, "refresh_s", 300);
    c->retry_s = (int)kconf_int(&k, "retry_s", 30);
    c->stale_after_s = (int)kconf_int(&k, "stale_after_s", 900);
    c->status_s = (int)kconf_int(&k, "status_s", 30);
    c->timeout_s = (int)kconf_int(&k, "timeout_s", 30);
    c->max_bytes = kconf_int(&k, "max_bytes", 8L << 20);
    c->win.margin_km = kconf_dbl(&k, "window_margin_km", 10);          /* refresh this close to either window edge */
    c->win.jump_km = kconf_dbl(&k, "window_jump_km", 20);              /* a larger move between two reads is a jump */
    c->win.back_km = c->window_back_km;
    c->win.confirm_reads = (int)kconf_int(&k, "window_confirm_reads", 2);   /* a jump must be seen this many times */
    c->win.min_interval_s = (int)kconf_int(&k, "window_min_interval_s", 10);
    c->win.max_refreshes = (int)kconf_int(&k, "window_max_refreshes", 12);   /* window refreshes per window_s */
    c->win.window_s = (int)kconf_int(&k, "window_rate_period_s", 600);
    if (strncmp(c->worker_url, "https://", 8)) { logm("worker_url must start with https://"); return -1; }
    if (strcmp(c->mode, "live") && strcmp(c->mode, "fixture")) { logm("mode must be live or fixture"); return -1; }
    if (c->event[0] && (!summary_event_id_ok(c->event) || strcmp(c->mode, "fixture"))) { logm("event must be [a-z0-9-] (1-64) and needs mode = fixture"); return -1; }
    if (c->refresh_s < 30) c->refresh_s = 30;
    if (c->retry_s < 5) c->retry_s = 5;
    return 0;
}

/* ---- randomness for padding/shuffle ---- */
static int rnd_fd = -1;
static unsigned rnd(unsigned n) {
    unsigned v = 0;
    if (rnd_fd < 0 || read(rnd_fd, &v, sizeof v) != sizeof v) v = (unsigned)rand();
    return n ? v % n : 0;
}

/* ---- HTTP ---- */
typedef struct { char *buf; size_t len, cap, max; int too_big; } membuf;
static size_t on_data(char *p, size_t sz, size_t nm, void *ud) {
    membuf *m = ud; size_t n = sz * nm;
    if (m->len + n + 1 > m->max) { m->too_big = 1; return 0; }
    if (m->len + n + 1 > m->cap) {
        size_t nc = m->cap ? m->cap : 65536; while (nc < m->len + n + 1) nc *= 2;
        char *b = realloc(m->buf, nc); if (!b) return 0;
        m->buf = b; m->cap = nc;
    }
    memcpy(m->buf + m->len, p, n); m->len += n; m->buf[m->len] = 0;
    return n;
}

static int http_get(const config *c, const char *url, membuf *m, char *err, size_t errlen) {
    CURL *h = curl_easy_init();
    if (!h) { snprintf(err, errlen, "curl init failed"); return -1; }
    char ebuf[CURL_ERROR_SIZE] = "";
    curl_easy_setopt(h, CURLOPT_URL, url);
    curl_easy_setopt(h, CURLOPT_USERAGENT, "kahuola-hazardd/0.1");
    curl_easy_setopt(h, CURLOPT_WRITEFUNCTION, on_data);
    curl_easy_setopt(h, CURLOPT_WRITEDATA, m);
    curl_easy_setopt(h, CURLOPT_TIMEOUT, (long)c->timeout_s);
    curl_easy_setopt(h, CURLOPT_CONNECTTIMEOUT, 10L);
    curl_easy_setopt(h, CURLOPT_ACCEPT_ENCODING, "");          /* gzip/br if offered */
    /* security options must take effect: if libcurl refuses one (e.g. an older library without PROTOCOLS_STR), no fetch */
    if (curl_easy_setopt(h, CURLOPT_SSL_VERIFYPEER, 1L) != CURLE_OK || curl_easy_setopt(h, CURLOPT_SSL_VERIFYHOST, 2L) != CURLE_OK ||
        curl_easy_setopt(h, CURLOPT_PROTOCOLS_STR, "https") != CURLE_OK || curl_easy_setopt(h, CURLOPT_FOLLOWLOCATION, 0L) != CURLE_OK) {
        curl_easy_cleanup(h); snprintf(err, errlen, "libcurl refused a TLS/protocol option"); return -1;
    }
    curl_easy_setopt(h, CURLOPT_NOSIGNAL, 1L);
    curl_easy_setopt(h, CURLOPT_ERRORBUFFER, ebuf);
    CURLcode rc = curl_easy_perform(h);
    long code = 0; curl_easy_getinfo(h, CURLINFO_RESPONSE_CODE, &code);
    curl_easy_cleanup(h);
    if (m->too_big) { snprintf(err, errlen, "response larger than max_bytes"); return -1; }
    if (rc != CURLE_OK) { snprintf(err, errlen, "%s", ebuf[0] ? ebuf : curl_easy_strerror(rc)); return -1; }
    if (code != 200) { snprintf(err, errlen, "HTTP %ld", code); return -1; }
    return 0;
}

/* ---- cache ---- */
static int write_atomic(const char *dir, const char *name, const char *data, size_t len) {
    char tmp[300], dst[300];
    snprintf(tmp, sizeof tmp, "%s/.%s.tmp", dir, name);
    snprintf(dst, sizeof dst, "%s/%s", dir, name);
    int fd = open(tmp, O_WRONLY | O_CREAT | O_TRUNC, 0644);
    if (fd < 0) return -1;
    size_t o = 0;
    while (o < len) { ssize_t w = write(fd, data + o, len - o); if (w <= 0) { close(fd); unlink(tmp); return -1; } o += (size_t)w; }
    if (fsync(fd) != 0 || close(fd) != 0) { unlink(tmp); return -1; }
    return rename(tmp, dst);
}

static char *slurp(const char *path, size_t *len, long max) {
    FILE *f = fopen(path, "rb"); if (!f) return NULL;
    if (fseek(f, 0, SEEK_END) != 0) { fclose(f); return NULL; }
    long n = ftell(f); rewind(f);
    if (n < 0 || n > max) { fclose(f); return NULL; }
    char *b = malloc((size_t)n + 1);
    if (!b || fread(b, 1, (size_t)n, f) != (size_t)n) { fclose(f); free(b); return NULL; }
    fclose(f); b[n] = 0; *len = (size_t)n; return b;
}

static void mkdirs(const char *dir) {
    char p[256]; snprintf(p, sizeof p, "%s", dir);
    for (char *s = p + 1; *s; s++) if (*s == '/') { *s = 0; mkdir(p, 0755); *s = '/'; }
    mkdir(p, 0755);
}

static void load_cache(const config *c) {
    char path[300]; size_t len; char err[128];
    snprintf(path, sizeof path, "%s/bundle.json", c->cache_dir);
    char *js = slurp(path, &len, c->max_bytes);
    if (!js) { logm("no cache yet (%s)", path); return; }
    bundle_summary s;
    if (summarize_bundle(js, len, &s, err, sizeof err) == 0 && summary_matches(&s, c->mode, c->event, err, sizeof err) == 0) {
        S.sum = s; S.have_cache = 1;
        snprintf(path, sizeof path, "%s/meta.json", c->cache_dir);
        char *meta = slurp(path, &len, 4096);
        long long t = 0;
        if (meta) { char *p = strstr(meta, "\"last_success_epoch\":"); if (p) t = atoll(p + 21); free(meta); }
        if (t <= 0) { struct stat sb; if (stat(path, &sb) == 0) t = sb.st_mtime; }
        S.last_success = (time_t)t;
        logm("loaded cache: %d features, mode %s", s.features, s.mode);
    } else logm("ignoring invalid cache: %s", err);
    free(js);
}

/* ---- refresh ---- */
static int refresh(const config *c) {
    corr_pt *pts = malloc(sizeof(corr_pt) * CORR_MAX_POINTS);
    int n = pts ? corr_load_route(c->route, pts, CORR_MAX_POINTS) : -1;
    if (n <= 0) { snprintf(S.last_error, sizeof S.last_error, "cannot read route %s", c->route); free(pts); return -1; }
    /* Look-ahead window: only the route section around the vehicle's progress (published by riskd as route_km). */
    corr_tiles ts;
    S.route_len = corr_route_len_km(pts, n);
    double progress = S.progress_km >= 0 ? S.progress_km : 0;
    corr_window(pts, n, progress, c->window_back_km, c->window_ahead_km, c->radius_km, CORR_MAX_TILES - c->padding,
                &ts, &S.win_start, &S.win_end);
    S.have_window = 1;
    free(pts);
    int corridor = ts.n;
    corr_add_padding(&ts, c->padding, rnd);
    if (c->shuffle) corr_shuffle(&ts, rnd);
    if (ts.truncated) logm("warning: corridor exceeds %d tiles, truncated", CORR_MAX_TILES);
    snprintf(S.tiles_desc, sizeof S.tiles_desc, "%d+%d", corridor, ts.n - corridor);

    char tiles[CORR_MAX_TILES * 10], url[1024];
    corr_format(&ts, tiles, sizeof tiles);
    snprintf(url, sizeof url, "%s/v1/hazards?tile=%s&mode=%s%s%s", c->worker_url, tiles, c->mode, c->event[0] ? "&event=" : "", c->event);

    membuf m = { .max = (size_t)c->max_bytes };
    char err[160] = "";
    S.last_attempt = time(NULL);
    /* After a failure, reload resolver config: if the link was down when this process last read /etc/resolv.conf
     * (dhcpcd removes the nameserver while the link is down), the cached resolver state never recovers otherwise. */
    if (!S.online) res_init();
    int rc = http_get(c, url, &m, err, sizeof err);
    bundle_summary s;
    if (rc == 0 && summarize_bundle(m.buf, m.len, &s, err, sizeof err) != 0) rc = -1;
    if (rc == 0 && summary_matches(&s, c->mode, c->event, err, sizeof err) != 0) rc = -1;
    if (rc == 0) {
        mkdirs(c->cache_dir);
        if (write_atomic(c->cache_dir, "bundle.json", m.buf, m.len) != 0) { snprintf(err, sizeof err, "cache write failed: %s", strerror(errno)); rc = -1; }
    }
    if (rc == 0) {
        S.sum = s; S.have_cache = 1; S.last_success = S.last_attempt; S.online = 1; S.last_error[0] = 0;
        char meta[256];
        int ml = snprintf(meta, sizeof meta, "{\"last_success_epoch\":%lld,\"mode\":\"%s\",\"tiles\":\"%s\",\"bytes\":%zu}\n",
                          (long long)S.last_success, c->mode, S.tiles_desc, m.len);
        write_atomic(c->cache_dir, "meta.json", meta, (size_t)ml);
        VLOG("refreshed: %zu bytes, %d features, tiles %s", m.len, s.features, S.tiles_desc);
    } else {
        S.online = 0;
        snprintf(S.last_error, sizeof S.last_error, "%s", err);
        logm("refresh failed: %s (serving cache: %s)", err, S.have_cache ? "yes" : "no");
    }
    free(m.buf);
    return rc;
}

/* Route progress from riskd's threat section (km along the route; no coordinates). -1 if unknown. */
static double read_progress(const char *dev) {
    int fd = open(dev, O_RDONLY); if (fd < 0) return -1;
    char buf[16384]; ssize_t n, tot = 0;
    while ((n = read(fd, buf + tot, sizeof buf - 1 - (size_t)tot)) > 0) tot += n;
    close(fd);
    if (tot <= 0) return -1;
    kj_tok *t; if (kj_parse_alloc(buf, (size_t)tot, &t) <= 0) return -1;
    double km = kj_num(buf, t, kj_get(buf, t, kj_get(buf, t, 0, "threat"), "route_km"), -1);
    free(t);
    return km;
}

/* ---- publish to /dev/kahuola ---- */
static void json_escape(const char *in, char *out, size_t len) {
    size_t o = 0;
    for (; *in && o + 7 < len; in++) {
        unsigned char ch = (unsigned char)*in;
        if (ch == '"' || ch == '\\') { out[o++] = '\\'; out[o++] = (char)ch; }
        else if (ch < 0x20) o += (size_t)snprintf(out + o, len - o, "\\u%04x", ch);
        else out[o++] = (char)ch;
    }
    out[o] = 0;
}

static void publish(const config *c) {
    time_t now = time(NULL);
    long age = S.have_cache && S.last_success ? (long)(now - S.last_success) : -1;
    int stale = !S.have_cache || age < 0 || age > c->stale_after_s;
    const char *state = !S.have_cache ? "empty" : stale ? "stale" : "fresh";
    char ls[32], la[32], er[400], sum[1024] = "";
    iso(S.last_success, ls, sizeof ls); iso(S.last_attempt, la, sizeof la);
    json_escape(S.last_error, er, sizeof er);
    if (S.have_cache && summary_json(&S.sum, sum, sizeof sum) < 0) { sum[0] = 0; logm("bundle summary too long for the status; omitted"); }

    char msg[3072];
    int n = snprintf(msg, sizeof msg,
        "hazards {\"state\":\"%s\",\"stale\":%s,\"online\":%s,\"source\":\"%s\",\"mode\":\"%s\",\"age_s\":%ld,"
        "\"last_success\":%s,\"last_attempt\":%s,\"request_tiles\":\"%s\",\"window_km\":[%.0f,%.0f],\"route_len_km\":%.0f,\"error\":%s%s%s%s}\n",
        state, stale ? "true" : "false", S.online ? "true" : "false",
        !S.have_cache ? "none" : S.online ? "network" : "cache", c->mode, age, ls, la, S.tiles_desc,
        S.have_window ? S.win_start : -1.0, S.have_window ? S.win_end : -1.0, S.route_len,
        er[0] ? "\"" : "null", er, er[0] ? "\"" : "", sum[0] ? "," : "");
    if (n > 0 && sum[0] && (size_t)n < sizeof msg) {
        /* append the summary fragment before the closing brace */
        msg[n - 2] = 0;
        n = snprintf(msg + n - 2, sizeof msg - (size_t)(n - 2), "%s}\n", sum) + n - 2;
    }
    if (n <= 0 || (size_t)n >= sizeof msg) { logm("status too large"); return; }
    int fd = open(c->dev, O_WRONLY);
    if (fd < 0) { VLOG("cannot open %s: %s", c->dev, strerror(errno)); return; }
    if (write(fd, msg, (size_t)n) != n) logm("write %s failed: %s", c->dev, strerror(errno));
    close(fd);
}

static void sleep_until(time_t deadline) {
    while (!stop && !want_refresh && time(NULL) < deadline) {
        sup_heartbeat();                                   /* M6 (a fetch can block up to timeout_s: heartbeat_ms is larger) */
        struct timespec ts = { 0, 250 * 1000 * 1000 };
        nanosleep(&ts, NULL);
    }
}

int main(int argc, char **argv) {
    const char *cfg = "/data/kahuola/etc/hazardd.conf";
    int once = 0, opt;
    while ((opt = getopt(argc, argv, "c:1v")) != -1) {
        if (opt == 'c') cfg = optarg; else if (opt == '1') once = 1; else if (opt == 'v') verbose = 1;
        else { fprintf(stderr, "usage: %s [-c config] [-1] [-v]\n", argv[0]); return 2; }
    }
    config c;
    if (load_config(cfg, &c) != 0) return 1;
    S.progress_km = -1;
    win_init(&W);
    rnd_fd = open("/dev/random", O_RDONLY);
    srand((unsigned)time(NULL) ^ (unsigned)getpid());
    if (curl_global_init(CURL_GLOBAL_DEFAULT) != CURLE_OK) { logm("curl_global_init failed"); return 1; }

    struct sigaction sa = { 0 }; sigemptyset(&sa.sa_mask);
    sa.sa_handler = on_hup; sigaction(SIGHUP, &sa, NULL);
    sa.sa_handler = on_term; sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);

    if (c.event[0]) logm("event: %s (recorded real past event; the drive is simulated)", c.event);
    logm("start: mode=%s radius=%.0fkm padding=%d refresh=%ds", c.mode, c.radius_km, c.padding, c.refresh_s);
    load_cache(&c);
    publish(&c);                                   /* offline-first: cached state is visible immediately */

    time_t next_fetch = 0, next_status = 0;
    int fail_streak = 0;
    while (!stop) {
        time_t now = time(NULL);
        double p = read_progress(c.dev);
        const char *why = NULL;
        int win_refresh = win_check(&W, &c.win, p, S.have_window, S.win_start, S.win_end, S.route_len, now, S.last_attempt, &why);
        if (win_trusted(&W) >= 0) S.progress_km = win_trusted(&W);   /* the window goes around the confirmed position */
        if (win_refresh) {
            VLOG("window refresh: %s", why);   /* no km values in the log (SR-4) */
            want_refresh = 1;
        }
        if (want_refresh || now >= next_fetch) {
            want_refresh = 0;
            int rc = refresh(&c);
            win_done(&W, time(NULL), win_refresh);
            fail_streak = rc == 0 ? 0 : fail_streak + 1;
            int wait = rc == 0 ? c.refresh_s : c.retry_s * (fail_streak > 4 ? 4 : fail_streak);
            if (wait > c.refresh_s) wait = c.refresh_s;
            next_fetch = time(NULL) + wait;
            publish(&c);
            next_status = time(NULL) + c.status_s;
            if (once) break;
        } else if (now >= next_status) {
            publish(&c);                           /* keeps age_s / stale current */
            next_status = now + c.status_s;
        }
        time_t d = next_fetch < next_status ? next_fetch : next_status;
        if (d > time(NULL) + 1) d = time(NULL) + 1;   /* read the vehicle progress every second (window policy) */
        sleep_until(d);
    }
    curl_global_cleanup();
    if (rnd_fd >= 0) close(rnd_fd);
    logm("exit");
    return once ? (S.online ? 0 : 3) : 0;
}
