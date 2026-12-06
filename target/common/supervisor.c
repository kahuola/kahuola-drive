/* Supervisor: manifest, watchdog backend (default), plms stub, daemon-side heartbeat. Behaviour: supervisor.h.
 * Plain POSIX (posix_spawn, waitpid, pipes, select), so the same code is unit-tested on the host and runs on QNX. */
#include "supervisor.h"
#include <ctype.h>
#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <signal.h>
#include <spawn.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/select.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

extern char **environ;
const char *const SUP_STATE_NAMES[5] = { "stopped", "running", "backoff", "failed", "exited" };

#define MAX_ARGS 16
#define HB_FD 9                /* the heartbeat pipe's write end in every child */
#define MAX_DELAY_MS 10000
#define RESET_AFTER_MS 30000
#define TERM_GRACE_MS 2000

typedef enum { R_ALWAYS, R_ON_FAILURE, R_NEVER } restart_policy;
typedef struct {
    /* manifest */
    char name[24], path[256], argbuf[512], ready_path[256], log[256];
    char *argv[MAX_ARGS + 2];
    int priority, policy, max_restarts, window_s, delay_ms, heartbeat_ms, ready_timeout_ms;
    restart_policy restart;
    int ndeps, deps[SUP_MAX_SERVICES];
    /* runtime */
    sup_run_state state; pid_t pid; int hb_rd;
    uint64_t started_ms, last_beat_ms, next_start_ms;
    int restarts, consecutive, hb_kills, hb_killed, nfail; uint64_t fail_ms[64];
    int expect_exit, dep_pending;       /* exit requested by us (no restart policy); restart after dependency (index+1) */
    char last_exit[40];
} svc;

static svc SV[SUP_MAX_SERVICES]; static int NS, ORDER[SUP_MAX_SERVICES];
static int stopping, sigpipe_fd[2] = { -1, -1 };
static const char *BACKEND = "watchdog";
static void (*LOGFN)(const char *);

static uint64_t now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000; }
static void ms_sleep(int ms) { struct timespec ts = { ms / 1000, (ms % 1000) * 1000000L }; nanosleep(&ts, NULL); }
static void logf_(const char *fmt, ...) {
    if (!LOGFN) return;
    char b[256]; va_list ap; va_start(ap, fmt); vsnprintf(b, sizeof b, fmt, ap); va_end(ap); LOGFN(b);
}
void sup_set_logger(void (*fn)(const char *)) { LOGFN = fn; }
const char *sup_backend(void) { return BACKEND; }
int sup_count(void) { return NS; }

/* ---------------- manifest ---------------- */
static char *trim(char *s) { while (isspace((unsigned char)*s)) s++; char *e = s + strlen(s); while (e > s && isspace((unsigned char)e[-1])) *--e = 0; return s; }
static int find(const char *name) { for (int i = 0; i < NS; i++) if (!strcmp(SV[i].name, name)) return i; return -1; }

/* ${VAR} from the environment; unset -> error */
static int expand(const char *in, char *out, size_t len, char *err, size_t errlen) {
    size_t o = 0;
    for (const char *p = in; *p; ) {
        if (p[0] == '$' && p[1] == '{') {
            const char *e = strchr(p, '}'); if (!e) { snprintf(err, errlen, "unterminated ${ in '%s'", in); return -1; }
            char var[64]; size_t n = (size_t)(e - p - 2); if (n >= sizeof var) n = sizeof var - 1; memcpy(var, p + 2, n); var[n] = 0;
            const char *v = getenv(var); if (!v) { snprintf(err, errlen, "variable ${%s} is not set", var); return -1; }
            size_t vl = strlen(v); if (o + vl >= len) { snprintf(err, errlen, "value too long"); return -1; }
            memcpy(out + o, v, vl); o += vl; p = e + 1;
        } else { if (o + 1 >= len) { snprintf(err, errlen, "value too long"); return -1; } out[o++] = *p++; }
    }
    out[o] = 0; return 0;
}

static int set_key(svc *s, const char *k, const char *v, char (*deps)[256], char *err, size_t errlen) {
    char x[512]; if (expand(v, x, sizeof x, err, errlen)) return -1;
    char *end;
#define NUM(field, lo, hi) do { long n = strtol(x, &end, 10); if (!*x || *end || n < (lo) || n > (hi)) { snprintf(err, errlen, "[%s] %s: bad value '%s'", s->name, k, x); return -1; } s->field = (int)n; } while (0)
    if (!strcmp(k, "path")) snprintf(s->path, sizeof s->path, "%.255s", x);
    else if (!strcmp(k, "args")) snprintf(s->argbuf, sizeof s->argbuf, "%s", x);
    else if (!strcmp(k, "priority")) NUM(priority, 0, 255);
    else if (!strcmp(k, "policy")) { if (!strcmp(x, "fifo")) s->policy = SCHED_FIFO; else if (!strcmp(x, "rr")) s->policy = SCHED_RR; else if (!strcmp(x, "other")) s->policy = SCHED_OTHER;
                                     else { snprintf(err, errlen, "[%s] policy: bad value '%s'", s->name, x); return -1; } }
    else if (!strcmp(k, "restart")) { if (!strcmp(x, "always")) s->restart = R_ALWAYS; else if (!strcmp(x, "on-failure")) s->restart = R_ON_FAILURE; else if (!strcmp(x, "never")) s->restart = R_NEVER;
                                      else { snprintf(err, errlen, "[%s] restart: bad value '%s' (always | on-failure | never)", s->name, x); return -1; } }
    else if (!strcmp(k, "max_restarts")) NUM(max_restarts, 0, 64);
    else if (!strcmp(k, "restart_window_s")) NUM(window_s, 1, 86400);
    else if (!strcmp(k, "restart_delay_ms")) NUM(delay_ms, 0, MAX_DELAY_MS);
    else if (!strcmp(k, "heartbeat_ms")) NUM(heartbeat_ms, 0, 600000);
    else if (!strcmp(k, "ready_timeout_ms")) NUM(ready_timeout_ms, 0, 600000);
    else if (!strcmp(k, "ready_path")) snprintf(s->ready_path, sizeof s->ready_path, "%.255s", x);
    else if (!strcmp(k, "log")) snprintf(s->log, sizeof s->log, "%.255s", x);
    else if (!strcmp(k, "depends")) snprintf(deps[s - SV], 256, "%.255s", x);
    else { snprintf(err, errlen, "[%s] unknown key '%s'", s->name, k); return -1; }
#undef NUM
    return 0;
}

static int topo(char *err, size_t errlen) {          /* dependency order; detects cycles */
    int mark[SUP_MAX_SERVICES] = { 0 }, n = 0;
    for (int pass = 0; pass < NS; pass++) {
        int progressed = 0;
        for (int i = 0; i < NS; i++) {
            if (mark[i]) continue;
            int ready = 1; for (int d = 0; d < SV[i].ndeps; d++) if (!mark[SV[i].deps[d]]) ready = 0;
            if (ready) { mark[i] = 1; ORDER[n++] = i; progressed = 1; }
        }
        if (!progressed) break;
    }
    if (n != NS) { snprintf(err, errlen, "cyclic dependency in the manifest"); return -1; }
    return 0;
}

static int load_watchdog(const char *path, char *err, size_t errlen) {
    FILE *f = fopen(path, "r");
    if (!f) { snprintf(err, errlen, "cannot open %s: %s", path, strerror(errno)); return -1; }
    static char deps[SUP_MAX_SERVICES][256];
    memset(deps, 0, sizeof deps);
    svc *save = malloc(sizeof SV); int save_ns = NS;
    if (!save) { fclose(f); snprintf(err, errlen, "out of memory"); return -1; }
    memcpy(save, SV, sizeof SV);
    memset(SV, 0, sizeof SV); NS = 0;
    char line[640]; int ln = 0, rc = 0; svc *cur = NULL;
    while (fgets(line, sizeof line, f)) {
        ln++;
        char *h = strchr(line, '#'); if (h) *h = 0;
        char *s = trim(line); if (!*s) continue;
        if (*s == '[') {
            char *e = strchr(s, ']'); if (!e) { snprintf(err, errlen, "line %d: bad section", ln); rc = -1; break; }
            *e = 0; char *name = trim(s + 1);
            if (!*name || strlen(name) >= sizeof SV[0].name) { snprintf(err, errlen, "line %d: bad service name", ln); rc = -1; break; }
            if (find(name) >= 0) { snprintf(err, errlen, "duplicate service '%s'", name); rc = -1; break; }
            if (NS >= SUP_MAX_SERVICES) { snprintf(err, errlen, "too many services (max %d)", SUP_MAX_SERVICES); rc = -1; break; }
            cur = &SV[NS++]; snprintf(cur->name, sizeof cur->name, "%s", name);
            cur->restart = R_ALWAYS; cur->policy = SCHED_OTHER; cur->max_restarts = 5; cur->window_s = 60; cur->delay_ms = 200;
            cur->ready_timeout_ms = 5000; cur->hb_rd = -1;
            continue;
        }
        char *eq = strchr(s, '='); if (!eq || !cur) { snprintf(err, errlen, "line %d: expected key = value inside a [service]", ln); rc = -1; break; }
        *eq = 0;
        if (set_key(cur, trim(s), trim(eq + 1), deps, err, errlen)) { rc = -1; break; }
    }
    fclose(f);
    for (int i = 0; !rc && i < NS; i++) {
        svc *s = &SV[i];
        if (!s->path[0]) { snprintf(err, errlen, "[%s] path is missing", s->name); rc = -1; break; }
        int na = 0; s->argv[na++] = s->path;
        for (char *t = strtok(s->argbuf, " \t"); t && na < MAX_ARGS + 1; t = strtok(NULL, " \t")) s->argv[na++] = t;
        s->argv[na] = NULL;
        char d[256]; snprintf(d, sizeof d, "%.255s", deps[i]);
        for (char *t = strtok(d, ", \t"); t; t = strtok(NULL, ", \t")) {
            int j = find(t); if (j < 0) { snprintf(err, errlen, "[%s] depends on unknown service '%s'", s->name, t); rc = -1; break; }
            if (s->ndeps < SUP_MAX_SERVICES) s->deps[s->ndeps++] = j;
        }
    }
    if (!rc) rc = topo(err, errlen);
    if (rc) { memcpy(SV, save, sizeof SV); NS = save_ns; }          /* never half-applied */
    free(save);
    return rc;
}

/* ---------------- watchdog backend ---------------- */
static void on_sigchld(int s) { (void)s; int e = errno; if (sigpipe_fd[1] >= 0) { char c = 1; (void)!write(sigpipe_fd[1], &c, 1); } errno = e; }

static void init_signals(void) {
    if (sigpipe_fd[0] >= 0) return;
    if (pipe(sigpipe_fd) == 0) for (int i = 0; i < 2; i++) { fcntl(sigpipe_fd[i], F_SETFL, O_NONBLOCK); fcntl(sigpipe_fd[i], F_SETFD, FD_CLOEXEC); }
    struct sigaction sa; memset(&sa, 0, sizeof sa); sa.sa_handler = on_sigchld; sigemptyset(&sa.sa_mask); sa.sa_flags = SA_NOCLDSTOP;
    sigaction(SIGCHLD, &sa, NULL);
    signal(SIGPIPE, SIG_IGN);
}

static int sv_spawn(svc *s) {
    int hb[2] = { -1, -1 };
    if (pipe(hb) == 0) {
        if (hb[1] == HB_FD) { int d = fcntl(hb[1], F_DUPFD, HB_FD + 1); close(hb[1]); hb[1] = d; }   /* dup2 onto itself would keep FD_CLOEXEC */
        fcntl(hb[0], F_SETFD, FD_CLOEXEC); fcntl(hb[1], F_SETFD, FD_CLOEXEC); fcntl(hb[0], F_SETFL, O_NONBLOCK); fcntl(hb[1], F_SETFL, O_NONBLOCK);
    }
    posix_spawn_file_actions_t fa; posix_spawn_file_actions_init(&fa);
    posix_spawn_file_actions_addopen(&fa, 0, "/dev/null", O_RDONLY, 0);
    posix_spawn_file_actions_addopen(&fa, 1, s->log[0] ? s->log : "/dev/null", O_WRONLY | O_CREAT | O_APPEND, 0644);
    posix_spawn_file_actions_adddup2(&fa, 1, 2);
    if (hb[1] >= 0) posix_spawn_file_actions_adddup2(&fa, hb[1], HB_FD);
    posix_spawnattr_t at; posix_spawnattr_init(&at);
    short flags = POSIX_SPAWN_SETSIGDEF | POSIX_SPAWN_SETSIGMASK;
    sigset_t def, none; sigemptyset(&def); sigaddset(&def, SIGPIPE); sigaddset(&def, SIGCHLD); sigaddset(&def, SIGTERM); sigemptyset(&none);
    posix_spawnattr_setsigdefault(&at, &def); posix_spawnattr_setsigmask(&at, &none);
    if (s->priority > 0) {
        struct sched_param sp; memset(&sp, 0, sizeof sp); sp.sched_priority = s->priority;
        posix_spawnattr_setschedpolicy(&at, s->policy); posix_spawnattr_setschedparam(&at, &sp);
        flags |= POSIX_SPAWN_SETSCHEDULER | POSIX_SPAWN_SETSCHEDPARAM;
    }
    posix_spawnattr_setflags(&at, flags);
    /* environment: ours plus KAHUOLA_SUP_FD */
    int ne = 0; while (environ[ne]) ne++;
    char **env = calloc((size_t)ne + 2, sizeof *env); char fdv[32]; snprintf(fdv, sizeof fdv, "KAHUOLA_SUP_FD=%d", HB_FD);
    int k = 0; if (env) { for (int i = 0; i < ne; i++) if (strncmp(environ[i], "KAHUOLA_SUP_FD=", 15)) env[k++] = environ[i]; if (hb[1] >= 0) env[k++] = fdv; env[k] = NULL; }
    pid_t pid = 0;
    int r = env ? posix_spawn(&pid, s->path, &fa, &at, s->argv, env) : ENOMEM;
    free(env); posix_spawn_file_actions_destroy(&fa); posix_spawnattr_destroy(&at);
    if (hb[1] >= 0) close(hb[1]);
    uint64_t now = now_ms();
    if (r != 0) {
        if (hb[0] >= 0) close(hb[0]);
        snprintf(s->last_exit, sizeof s->last_exit, "spawn failed: %s", strerror(r));
        logf_("%s: spawn failed: %s", s->name, strerror(r));
        return -1;
    }
    s->pid = pid; s->hb_rd = hb[0]; s->state = SUP_RUNNING; s->started_ms = s->last_beat_ms = now; s->hb_killed = 0;
    logf_("%s: started (pid %d)", s->name, (int)pid);
    return 0;
}

static int path_exists(const char *p) { struct stat st; return stat(p, &st) == 0; }

static void schedule_restart(svc *s, uint64_t now);
static void terminate(svc *s);
static void failed_start(svc *s) { s->state = SUP_EXITED; schedule_restart(s, now_ms()); }

static void schedule_restart(svc *s, uint64_t now) {
    if (stopping || s->expect_exit) { s->state = SUP_STOPPED; s->expect_exit = 0; return; }
    int failure = !(s->restart == R_ON_FAILURE && !strcmp(s->last_exit, "exit 0"));
    if (s->restart == R_NEVER || !failure) { s->state = SUP_EXITED; return; }
    /* failures within the window */
    int n = 0; for (int i = 0; i < s->nfail; i++) if (now - s->fail_ms[i] < (uint64_t)s->window_s * 1000) s->fail_ms[n++] = s->fail_ms[i];
    s->nfail = n;
    if (s->nfail >= s->max_restarts) {
        s->state = SUP_FAILED;
        logf_("%s: FAILED (%d restarts within %d s, last: %s); not restarted", s->name, s->nfail, s->window_s, s->last_exit);
        return;
    }
    if (s->started_ms && now - s->started_ms >= RESET_AFTER_MS) s->consecutive = 0;
    long d = s->delay_ms; for (int i = 0; i < s->consecutive && d < MAX_DELAY_MS; i++) d *= 2;
    if (d > MAX_DELAY_MS) d = MAX_DELAY_MS;
    s->consecutive++;
    if (s->nfail < 64) s->fail_ms[s->nfail++] = now;
    s->restarts++;
    s->state = SUP_BACKOFF; s->next_start_ms = now + (uint64_t)d;
    logf_("%s: restart %d in %ld ms", s->name, s->restarts, d);
}

static void reap(void) {
    for (;;) {
        int st; pid_t p = waitpid(-1, &st, WNOHANG);
        if (p <= 0) break;
        for (int i = 0; i < NS; i++) {
            svc *s = &SV[i]; if (s->pid != p) continue;
            if (s->hb_killed) snprintf(s->last_exit, sizeof s->last_exit, "heartbeat timeout");
            else if (WIFEXITED(st)) snprintf(s->last_exit, sizeof s->last_exit, "exit %d", WEXITSTATUS(st));
            else if (WIFSIGNALED(st)) snprintf(s->last_exit, sizeof s->last_exit, "signal %d", WTERMSIG(st));
            else snprintf(s->last_exit, sizeof s->last_exit, "ended");
            s->pid = 0; if (s->hb_rd >= 0) { close(s->hb_rd); s->hb_rd = -1; }
            if (!stopping) logf_("%s: exited (%s)", s->name, s->last_exit);
            schedule_restart(s, now_ms());
        }
    }
}

int sup_poll(int timeout_ms) {
    if (strcmp(BACKEND, "watchdog")) return 0;
    init_signals();
    int changes = 0;
    uint64_t now = now_ms(), deadline = now + (uint64_t)(timeout_ms > 0 ? timeout_ms : 0);
    /* next timer: back-off end or heartbeat deadline */
    for (int i = 0; i < NS; i++) {
        svc *s = &SV[i];
        if (s->state == SUP_BACKOFF && s->next_start_ms < deadline) deadline = s->next_start_ms;
        if (s->state == SUP_RUNNING && s->heartbeat_ms > 0 && s->last_beat_ms + (uint64_t)s->heartbeat_ms < deadline) deadline = s->last_beat_ms + (uint64_t)s->heartbeat_ms;
    }
    fd_set rf; FD_ZERO(&rf); int mx = -1;
    if (sigpipe_fd[0] >= 0) { FD_SET(sigpipe_fd[0], &rf); mx = sigpipe_fd[0]; }
    for (int i = 0; i < NS; i++) if (SV[i].hb_rd >= 0) { FD_SET(SV[i].hb_rd, &rf); if (SV[i].hb_rd > mx) mx = SV[i].hb_rd; }
    uint64_t w = deadline > now ? deadline - now : 0;
    struct timeval tv = { (time_t)(w / 1000), (suseconds_t)((w % 1000) * 1000) };
    int r = select(mx + 1, &rf, NULL, NULL, &tv);
    now = now_ms();
    if (r > 0) {
        if (sigpipe_fd[0] >= 0 && FD_ISSET(sigpipe_fd[0], &rf)) { char b[64]; while (read(sigpipe_fd[0], b, sizeof b) > 0) {} }
        for (int i = 0; i < NS; i++) if (SV[i].hb_rd >= 0 && FD_ISSET(SV[i].hb_rd, &rf)) {
            char b[64]; ssize_t n; while ((n = read(SV[i].hb_rd, b, sizeof b)) > 0) SV[i].last_beat_ms = now;
        }
    }
    int before[SUP_MAX_SERVICES]; for (int i = 0; i < NS; i++) before[i] = (int)SV[i].state * 100000 + SV[i].pid % 100000;
    reap();
    for (int i = 0; i < NS; i++) {
        svc *s = &SV[i];
        if (s->state == SUP_RUNNING && s->heartbeat_ms > 0 && !s->hb_killed && now - s->last_beat_ms >= (uint64_t)s->heartbeat_ms && s->pid > 0) {
            logf_("%s: no heartbeat for %llu ms (limit %d), killing pid %d", s->name, (unsigned long long)(now - s->last_beat_ms), s->heartbeat_ms, (int)s->pid);
            s->hb_killed = 1; s->hb_kills++;
            kill(s->pid, SIGKILL);
        }
        if (s->state == SUP_BACKOFF && now >= s->next_start_ms && !stopping) {
            if (sv_spawn(s)) failed_start(s);
            else for (int j = 0; j < NS; j++) for (int d = 0; d < SV[j].ndeps; d++) if (SV[j].deps[d] == i) SV[j].dep_pending = i + 1;
        }
    }
    /* dependants of a restarted service: restart them once it is ready again (their connections/state are in it) */
    for (int i = 0; i < NS && !stopping; i++) {
        svc *s = &SV[i]; if (!s->dep_pending) continue;
        svc *dep = &SV[s->dep_pending - 1];
        if (dep->state != SUP_RUNNING || (dep->ready_path[0] && !path_exists(dep->ready_path))) continue;
        s->dep_pending = 0;
        if (s->state != SUP_RUNNING && s->state != SUP_BACKOFF) continue;   /* FAILED / exited / stopped stay so */
        if (s->pid > 0) { s->expect_exit = 1; terminate(s); }
        logf_("%s: restarted because %s restarted", s->name, dep->name);
        if (sv_spawn(s)) failed_start(s);
    }
    reap();
    for (int i = 0; i < NS; i++) if (before[i] != (int)SV[i].state * 100000 + SV[i].pid % 100000) changes++;
    return changes;
}

static int start_one(svc *s) {
    for (int d = 0; d < s->ndeps; d++) {
        svc *dep = &SV[s->deps[d]];
        uint64_t end = now_ms() + (uint64_t)dep->ready_timeout_ms;
        while ((dep->state != SUP_RUNNING || (dep->ready_path[0] && !path_exists(dep->ready_path))) && now_ms() < end) sup_poll(20);
        if (dep->state != SUP_RUNNING || (dep->ready_path[0] && !path_exists(dep->ready_path))) {
            logf_("%s: dependency %s not ready, not started", s->name, dep->name); return -1;
        }
    }
    if (sv_spawn(s)) { failed_start(s); return -1; }
    return 0;
}

int sup_start_all(void) {
    if (!strcmp(BACKEND, "plms")) return -1;
    init_signals(); stopping = 0;
    int rc = 0;
    for (int i = 0; i < NS; i++) { svc *s = &SV[i]; s->restarts = s->consecutive = s->hb_kills = s->nfail = s->expect_exit = s->dep_pending = 0; s->last_exit[0] = 0; }
    for (int k = 0; k < NS; k++) if (start_one(&SV[ORDER[k]])) rc = -1;
    return rc;
}

static void terminate(svc *s) {
    if (s->pid <= 0) return;
    kill(s->pid, SIGTERM);
    uint64_t end = now_ms() + TERM_GRACE_MS;
    while (s->pid > 0 && now_ms() < end) { reap(); if (s->pid > 0) ms_sleep(20); }
    if (s->pid > 0) { logf_("%s: did not stop on SIGTERM, SIGKILL", s->name); kill(s->pid, SIGKILL); while (s->pid > 0) { reap(); if (s->pid > 0) ms_sleep(10); } }
}

void sup_stop_all(void) {
    stopping = 1;
    for (int k = NS - 1; k >= 0; k--) {
        svc *s = &SV[ORDER[k]];
        if (s->pid > 0) kill(s->pid, SIGTERM);
    }
    uint64_t end = now_ms() + TERM_GRACE_MS;
    for (;;) {
        reap(); int left = 0; for (int i = 0; i < NS; i++) if (SV[i].pid > 0) left = 1;
        if (!left || now_ms() >= end) break;
        ms_sleep(20);
    }
    for (int i = 0; i < NS; i++) if (SV[i].pid > 0) { logf_("%s: did not stop on SIGTERM, SIGKILL", SV[i].name); kill(SV[i].pid, SIGKILL); }
    for (;;) { reap(); int left = 0; for (int i = 0; i < NS; i++) if (SV[i].pid > 0) left = 1; if (!left) break; ms_sleep(10); }
    for (int i = 0; i < NS; i++) { SV[i].state = SUP_STOPPED; SV[i].pid = 0; }
    stopping = 0;
}

int sup_restart(const char *name) {
    int i = find(name); if (i < 0) return -1;
    svc *s = &SV[i];
    s->expect_exit = 1; terminate(s);
    logf_("%s: restarted on request", s->name);
    if (sv_spawn(s)) { failed_start(s); return -1; }
    return 0;
}

int sup_status_at(int i, sup_status_t *st) {
    if (i < 0 || i >= NS) return -1;
    svc *s = &SV[i]; memset(st, 0, sizeof *st);
    snprintf(st->name, sizeof st->name, "%s", s->name);
    st->state = s->state; st->pid = s->pid; st->restarts = s->restarts; st->heartbeat_kills = s->hb_kills;
    snprintf(st->last_exit, sizeof st->last_exit, "%s", s->last_exit);
    st->up_ms = s->pid > 0 ? now_ms() - s->started_ms : 0;
    return 0;
}
int sup_status(const char *name, sup_status_t *st) { return sup_status_at(find(name), st); }

int sup_status_json(char *buf, size_t len) {
    size_t w = 0; int r;
#define PUT(...) do { r = snprintf(buf + w, len - w, __VA_ARGS__); if (r < 0 || (size_t)r >= len - w) return -1; w += (size_t)r; } while (0)
    PUT("{\"backend\":\"%s\",\"services\":[", BACKEND);
    for (int i = 0; i < NS; i++) {
        sup_status_t s; sup_status_at(i, &s);
        PUT("%s{\"name\":\"%s\",\"state\":\"%s\",\"restarts\":%d,\"heartbeat_kills\":%d,\"up_s\":%llu", i ? "," : "", s.name, SUP_STATE_NAMES[s.state],
            s.restarts, s.heartbeat_kills, (unsigned long long)(s.up_ms / 1000));
        if (s.last_exit[0]) { char e[48]; size_t o = 0; for (const char *p = s.last_exit; *p && o + 1 < sizeof e; p++) if (*p != '"' && *p != '\\' && (unsigned char)*p >= 0x20) e[o++] = *p; e[o] = 0; PUT(",\"last_exit\":\"%s\"", e); }
        PUT("}");
    }
    PUT("]}");
#undef PUT
    return (int)w;
}

/* ---------------- backend selection ---------------- */
int sup_load(const char *manifest_path, char *err, size_t errlen) {
    const char *b = getenv("KAHUOLA_SUPERVISOR");
    if (!b || !*b || !strcmp(b, "watchdog")) { BACKEND = "watchdog"; return load_watchdog(manifest_path, err, errlen); }
    if (!strcmp(b, "plms")) {
        BACKEND = "plms";
        snprintf(err, errlen, "PLMS backend not available: waiting for the official PLMS documentation and licence; use KAHUOLA_SUPERVISOR=watchdog");
        return -1;
    }
    snprintf(err, errlen, "unknown KAHUOLA_SUPERVISOR '%s' (watchdog | plms)", b);
    return -1;
}

/* ---------------- daemon side ---------------- */
void sup_heartbeat(void) {
    static int fd = -1, have; static char seen[16]; static uint64_t last;
    const char *v = getenv("KAHUOLA_SUP_FD");
    if (!v || !*v) { fd = -1; return; }
    if (!have || strcmp(v, seen)) {                       /* first call, or the descriptor changed */
        snprintf(seen, sizeof seen, "%s", v); have = 1; fd = atoi(v); last = 0;
        struct sigaction old; sigaction(SIGPIPE, NULL, &old); if (old.sa_handler == SIG_DFL) signal(SIGPIPE, SIG_IGN);
        if (fd >= 0) fcntl(fd, F_SETFL, O_NONBLOCK);
    }
    if (fd < 0) return;
    uint64_t now = now_ms();
    if (last && now - last < 100) return;
    last = now;
    char c = 'h';
    if (write(fd, &c, 1) < 0 && (errno == EPIPE || errno == EBADF)) fd = -1;   /* supervisor gone: stop trying */
}
