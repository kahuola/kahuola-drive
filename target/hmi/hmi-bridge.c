/* hmi-bridge — WebSocket bridge from /dev/kahuola to the car screen (Kahu Ola Drive, M4).
 *
 *   GET /        -> HMI page (index_html file from the config; built by scripts/build_hmi.py)
 *   GET /hazards.json -> hazardd's cached bundle (hazards_json), read fresh on every request (local data only)
 *   GET /ws      -> WebSocket (RFC 6455). Server -> client JSON text frames:
 *                     {"type":"state","data":<full /dev/kahuola snapshot>}   on connect and on every change
 *                     {"type":"heartbeat","seq":N,"clients":K,"uptime_s":S}  every heartbeat_ms
 *                   Client frames: close / ping handled, everything else ignored (the HMI is display-only in M4).
 * Multi-client (up to MAX_CLIENTS), single-threaded select() loop. /dev/kahuola is watched with select(), which uses the
 * resource manager's notify handler. A client that cannot keep up (send would block) is dropped and reconnects itself.
 * Runs below alertd's priority. Usage: hmi-bridge [-c /data/kahuola/etc/hmi-bridge.conf]
 */
#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <netinet/in.h>
#include <netinet/tcp.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/select.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include <openssl/evp.h>
#include <openssl/sha.h>

#include "../common/supervisor.h"
#include "../common/kconf.h"
#include "../common/httpcheck.h"

#define MAX_CLIENTS 16
#define HTTP_IDLE_MS 10000        /* non-WebSocket connections are closed after this (review T3) */
#define SNAP_MAX 16384

typedef struct { int fd; int ws; char in[4096]; size_t inlen; uint64_t since; } client;   /* since: accept time (mono ms) */
static client C[MAX_CLIENTS];
static char snap[SNAP_MAX]; static size_t snaplen;
static int ages_json(char *b, size_t n);
static uint64_t mono_sec[3];           /* CLOCK_MONOTONIC ns of the last write to threat / hazards / alert (from the snapshot) */
static char *page; static size_t pagelen;
static const char *hazards_path;
static char *slurp(const char *path, size_t *n);
static unsigned long long sent_msgs, dropped;

static void logm(const char *fmt, ...) {
    char ts[24]; time_t t = time(NULL); struct tm tm; gmtime_r(&t, &tm); strftime(ts, sizeof ts, "%H:%M:%SZ", &tm);
    va_list ap; va_start(ap, fmt); fprintf(stderr, "%s hmi-bridge: ", ts); vfprintf(stderr, fmt, ap); fputc('\n', stderr); va_end(ap);
}
static uint64_t mono_ms(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (uint64_t)ts.tv_sec * 1000 + (uint64_t)ts.tv_nsec / 1000000; }

static void drop(client *c, const char *why) {
    if (c->fd >= 0) { close(c->fd); if (c->ws) logm("client dropped (%s)", why); }
    c->fd = -1; c->ws = 0; c->inlen = 0; dropped++;
}

/* Full write or drop (non-blocking socket; a stalled client is dropped instead of blocking everyone). */
static int send_all(client *c, const void *b, size_t n) {
    const char *p = b;
    while (n) {
        ssize_t w = send(c->fd, p, n, MSG_NOSIGNAL);
        if (w < 0 && errno == EINTR) continue;
        if (w <= 0) { drop(c, w < 0 && errno == EAGAIN ? "too slow" : "send failed"); return -1; }
        p += w; n -= (size_t)w;
    }
    return 0;
}

static int ws_send(client *c, int opcode, const char *s, size_t n) {
    unsigned char h[10]; size_t hl;
    h[0] = (unsigned char)(0x80 | opcode);
    if (n < 126) { h[1] = (unsigned char)n; hl = 2; }
    else if (n < 65536) { h[1] = 126; h[2] = (unsigned char)(n >> 8); h[3] = (unsigned char)n; hl = 4; }
    else { h[1] = 127; for (int i = 0; i < 8; i++) h[2 + i] = (unsigned char)((uint64_t)n >> (56 - 8 * i)); hl = 10; }
    if (send_all(c, h, hl) || send_all(c, s, n)) return -1;
    sent_msgs++;
    return 0;
}

static char *msgbuf; static size_t msgcap;
static int send_state(client *c) {
    size_t need = snaplen + 200;
    if (need > msgcap) { char *b = realloc(msgbuf, need); if (!b) return -1; msgbuf = b; msgcap = need; }
    size_t sl = snaplen; while (sl && (snap[sl - 1] == '\n')) sl--;
    char ages[120]; ages_json(ages, sizeof ages);
    int n = snprintf(msgbuf, msgcap, "{\"type\":\"state\",%s,\"data\":%.*s}", ages, (int)sl, snap);
    return ws_send(c, 1, msgbuf, (size_t)n);
}

static uint64_t mono_ns_now(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec; }
static void parse_monos(void) {
    static const char *keys[3] = { "\"threat\":", "\"hazards\":", "\"alert\":" };
    char *m = strstr(snap, "\"mono_ns\":{"); if (!m) return;
    char *end = strchr(m, '}');
    for (int i = 0; i < 3; i++) { char *k = strstr(m, keys[i]); mono_sec[i] = (k && end && k < end) ? strtoull(k + strlen(keys[i]), NULL, 10) : 0; }
}
/* Section ages in ms, computed on the target (the screen's clock never needs to agree). -1 = never written. */
static int ages_json(char *b, size_t n) {
    uint64_t now = mono_ns_now(); long long a[3];
    for (int i = 0; i < 3; i++) a[i] = mono_sec[i] ? (long long)((now - mono_sec[i]) / 1000000ULL) : -1;
    return snprintf(b, n, "\"ages_ms\":{\"threat\":%lld,\"hazards\":%lld,\"alert\":%lld}", a[0], a[1], a[2]);
}

static int read_snapshot(int fd) {
    if (lseek(fd, 0, SEEK_SET) < 0) return -1;
    ssize_t r; size_t tot = 0;
    while ((r = read(fd, snap + tot, sizeof snap - 1 - tot)) > 0) tot += (size_t)r;
    if (r < 0) return -1;
    snap[tot] = 0; snaplen = tot;
    parse_monos();
    return 0;
}

static void http_reply(client *c, const char *status, const char *type, const char *body, size_t n) {
    /* Pages and the hazard bundle are larger than a socket buffer: send them blocking, bounded by a send timeout
     * (WebSocket pushes stay non-blocking and drop clients that cannot keep up). */
    fcntl(c->fd, F_SETFL, fcntl(c->fd, F_GETFL) & ~O_NONBLOCK);
    struct timeval to = { 3, 0 }; setsockopt(c->fd, SOL_SOCKET, SO_SNDTIMEO, &to, sizeof to);
    char h[256];
    int hl = snprintf(h, sizeof h, "HTTP/1.1 %s\r\nContent-Type: %s\r\nContent-Length: %zu\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", status, type, n);
    if (send_all(c, h, (size_t)hl) == 0) send_all(c, body, n);
    if (c->fd >= 0) { close(c->fd); c->fd = -1; }
}

/* HTTP header names are case-insensitive (RFC 9110): find "name:" in any case. Returns a pointer to the value or NULL. */
static char *header_value(char *req, const char *name) {
    size_t nl = strlen(name);
    for (char *line = strstr(req, "\r\n"); line && line[2]; line = strstr(line + 2, "\r\n")) {
        char *h = line + 2;
        if (!strncasecmp(h, name, nl) && h[nl] == ':') { h += nl + 1; while (*h == ' ') h++; return h; }
    }
    return NULL;
}

static void handle_http(client *c) {
    char *end = strstr(c->in, "\r\n\r\n");
    if (!end) { if (c->inlen >= sizeof c->in - 1) drop(c, "header too large"); return; }
    char *key = header_value(c->in, "Sec-WebSocket-Key");
    if (!strncmp(c->in, "GET /ws", 7) && key) {
        if (!http_origin_ok(header_value(c->in, "Origin"), header_value(c->in, "Host"))) {   /* review T3: no cross-site WebSocket */
            logm("websocket refused: foreign Origin");
            http_reply(c, "403 Forbidden", "text/plain", "forbidden\n", 10);
            return;
        }
        size_t kl = strcspn(key, "\r\n"); if (kl > 60) { drop(c, "bad key"); return; }
        char k[128]; snprintf(k, sizeof k, "%.*s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", (int)kl, key);
        unsigned char sha[SHA_DIGEST_LENGTH], acc[64];
        SHA1((unsigned char *)k, strlen(k), sha); EVP_EncodeBlock(acc, sha, SHA_DIGEST_LENGTH);
        char resp[256];
        int rl = snprintf(resp, sizeof resp, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", acc);
        c->inlen = 0;
        if (send_all(c, resp, (size_t)rl)) return;
        c->ws = 1;
        logm("client connected");
        send_state(c);                                    /* full state immediately on (re)connect */
        return;
    }
    if (!strncmp(c->in, "GET / ", 6) || !strncmp(c->in, "GET /index.html", 15)) http_reply(c, "200 OK", "text/html; charset=utf-8", page, pagelen);
    else if (!strncmp(c->in, "GET /hazards.json", 17)) {
        size_t n = 0; char *b = hazards_path ? slurp(hazards_path, &n) : NULL;
        if (b) { http_reply(c, "200 OK", "application/geo+json", b, n); free(b); }
        else http_reply(c, "404 Not Found", "application/json", "{\"error\":\"no hazard data cached\"}", 33);
    }
    else http_reply(c, "404 Not Found", "text/plain", "not found\n", 10);
}

/* Parses client frames (masked). Handles close and ping; ignores the rest. */
static void handle_ws(client *c) {
    for (;;) {
        unsigned char *b = (unsigned char *)c->in;
        if (c->inlen < 2) return;
        int op = b[0] & 0x0f; int masked = b[1] & 0x80; uint64_t len = b[1] & 0x7f; size_t hl = 2;
        if (len == 126) { if (c->inlen < 4) return; len = (uint64_t)b[2] << 8 | b[3]; hl = 4; }
        else if (len == 127) { drop(c, "frame too large"); return; }
        if (!masked) { drop(c, "unmasked client frame"); return; }
        if (len > sizeof c->in - 16) { drop(c, "frame too large"); return; }
        if (c->inlen < hl + 4 + len) return;
        unsigned char *m = b + hl, *p = b + hl + 4;
        for (uint64_t i = 0; i < len; i++) p[i] ^= m[i % 4];
        if (op == 8) { ws_send(c, 8, (char *)p, len > 125 ? 0 : (size_t)len); drop(c, "closed by client"); return; }
        if (op == 9) ws_send(c, 10, (char *)p, (size_t)len);
        size_t used = hl + 4 + (size_t)len;
        memmove(c->in, c->in + used, c->inlen - used); c->inlen -= used;
    }
}

static char *slurp(const char *path, size_t *n) {
    FILE *f = fopen(path, "rb"); if (!f) return NULL;
    fseek(f, 0, SEEK_END); long l = ftell(f); fseek(f, 0, SEEK_SET);
    char *b = l > 0 ? malloc((size_t)l) : NULL;
    if (!b || fread(b, 1, (size_t)l, f) != (size_t)l) { fclose(f); free(b); return NULL; }
    fclose(f); *n = (size_t)l; return b;
}

static volatile sig_atomic_t stop;
static void on_term(int s) { (void)s; stop = 1; }

int main(int argc, char **argv) {
    const char *cfg = "/data/kahuola/etc/hmi-bridge.conf"; int opt;
    while ((opt = getopt(argc, argv, "c:")) != -1) { if (opt == 'c') cfg = optarg; else { fprintf(stderr, "usage: %s [-c conf]\n", argv[0]); return 2; } }
    kconf k; if (kconf_load(&k, cfg)) { logm("cannot read %s", cfg); return 1; }
    const char *dev = kconf_str(&k, "dev", "/dev/kahuola");
    int port = (int)kconf_int(&k, "port", 8080), hb_ms = (int)kconf_int(&k, "heartbeat_ms", 1000), prio = (int)kconf_int(&k, "priority", 20);
    page = slurp(kconf_str(&k, "index_html", "/data/kahuola/www/index.html"), &pagelen);
    hazards_path = strdup(kconf_str(&k, "hazards_json", "/data/kahuola/cache/bundle.json"));
    if (!page) { static char fallback[] = "<!doctype html><title>Kahu Ola Drive</title><p>HMI page missing; WebSocket at /ws</p>"; page = fallback; pagelen = sizeof fallback - 1; }

    struct sched_param sp = { .sched_priority = prio };
    if (pthread_setschedparam(pthread_self(), SCHED_RR, &sp)) logm("warning: cannot set priority %d", prio);
    signal(SIGPIPE, SIG_IGN);
    struct sigaction sa = { .sa_handler = on_term }; sigemptyset(&sa.sa_mask); sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);

    for (int i = 0; i < MAX_CLIENTS; i++) C[i].fd = -1;
    int ls = socket(AF_INET, SOCK_STREAM, 0), one = 1;
    setsockopt(ls, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons((uint16_t)port), .sin_addr.s_addr = htonl(INADDR_ANY) };
    int bound = -1;
    for (int tries = 0; tries < 20 && !stop; tries++) {             /* a previous instance may still be exiting */
        if ((bound = bind(ls, (struct sockaddr *)&a, sizeof a)) == 0) break;
        if (tries == 0) logm("bind :%d: %s (retrying for 10 s)", port, strerror(errno));
        struct timespec ts = { 0, 500000000L }; nanosleep(&ts, NULL);
    }
    if (bound != 0 || listen(ls, 8)) { logm("bind/listen :%d failed: %s", port, strerror(errno)); return 1; }

    int kfd = -1;
    uint64_t next_hb = mono_ms() + (uint64_t)hb_ms, t0 = mono_ms(), hbseq = 0;
    logm("listening on :%d, priority %d", port, prio);
    while (!stop) {
        sup_heartbeat();                                   /* M6: liveness pulse (select wakes at least every heartbeat_ms) */
        if (kfd < 0 && (kfd = open(dev, O_RDONLY)) >= 0) read_snapshot(kfd);
        fd_set rf; FD_ZERO(&rf); int maxfd = ls; FD_SET(ls, &rf);
        if (kfd >= 0) { FD_SET(kfd, &rf); if (kfd > maxfd) maxfd = kfd; }
        for (int i = 0; i < MAX_CLIENTS; i++) if (C[i].fd >= 0) { FD_SET(C[i].fd, &rf); if (C[i].fd > maxfd) maxfd = C[i].fd; }
        uint64_t now = mono_ms();
        uint64_t wait = next_hb > now ? next_hb - now : 0;
        struct timeval tv = { (time_t)(wait / 1000), (suseconds_t)((wait % 1000) * 1000) };
        int r = select(maxfd + 1, &rf, NULL, NULL, kfd >= 0 ? &tv : &(struct timeval){ 0, 200000 });
        if (r < 0) { if (errno == EINTR) continue; logm("select: %s", strerror(errno)); if (kfd >= 0) { close(kfd); kfd = -1; } continue; }

        if (kfd >= 0 && FD_ISSET(kfd, &rf)) {             /* state changed -> push to every client */
            if (read_snapshot(kfd) == 0) { for (int i = 0; i < MAX_CLIENTS; i++) if (C[i].fd >= 0 && C[i].ws) send_state(&C[i]); }
            else { close(kfd); kfd = -1; }
        }
        if (FD_ISSET(ls, &rf)) {
            int fd = accept(ls, NULL, NULL);
            if (fd >= 0) {
                int slot = -1; for (int i = 0; i < MAX_CLIENTS; i++) if (C[i].fd < 0) { slot = i; break; }
                if (slot < 0) close(fd);
                else {
                    fcntl(fd, F_SETFL, fcntl(fd, F_GETFL) | O_NONBLOCK);
                    setsockopt(fd, IPPROTO_TCP, TCP_NODELAY, &one, sizeof one);
                    C[slot] = (client){ .fd = fd, .since = mono_ms() };
                }
            }
        }
        for (int i = 0; i < MAX_CLIENTS; i++) {
            client *c = &C[i];
            if (c->fd < 0 || !FD_ISSET(c->fd, &rf)) continue;
            ssize_t n = recv(c->fd, c->in + c->inlen, sizeof c->in - 1 - c->inlen, 0);
            if (n <= 0) { if (n < 0 && errno == EAGAIN) continue; drop(c, "disconnected"); continue; }
            c->inlen += (size_t)n; c->in[c->inlen] = 0;
            if (c->ws) handle_ws(c); else handle_http(c);
        }
        /* review T3: a connection that has not become a WebSocket within HTTP_IDLE_MS is closed, so idle sockets cannot
         * fill the client slots and lock the screen out */
        for (int i = 0; i < MAX_CLIENTS; i++)
            if (C[i].fd >= 0 && !C[i].ws && mono_ms() - C[i].since > HTTP_IDLE_MS) drop(&C[i], "idle http connection");
        if (mono_ms() >= next_hb) {
            int n = 0; for (int i = 0; i < MAX_CLIENTS; i++) if (C[i].fd >= 0 && C[i].ws) n++;
            char ages[120]; ages_json(ages, sizeof ages);
            char hb[320]; int hl = snprintf(hb, sizeof hb, "{\"type\":\"heartbeat\",\"seq\":%llu,\"clients\":%d,\"uptime_s\":%llu,\"state_available\":%s,%s}",
                                            (unsigned long long)++hbseq, n, (unsigned long long)((mono_ms() - t0) / 1000), kfd >= 0 ? "true" : "false", ages);
            for (int i = 0; i < MAX_CLIENTS; i++) if (C[i].fd >= 0 && C[i].ws) ws_send(&C[i], 1, hb, (size_t)hl);
            next_hb = mono_ms() + (uint64_t)hb_ms;
        }
    }
    logm("exit: %llu messages sent, %llu clients dropped", sent_msgs, dropped);
    return 0;
}
