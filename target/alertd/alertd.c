/* alertd — deadline-bound alerting (Kahu Ola Drive, M4).
 *
 * - Highest scheduling priority of our processes (SCHED_FIFO 63 by default), memory locked.
 * - Woken by ionotify on /dev/kahuola (pulse) and by a periodic timer (tick_ms) that catches riskd going silent
 *   and any missed notification.
 * - Policy: common/alertpolicy.c (escalation immediate, de-escalation after a hold, repeat suppression, reminders,
 *   DATA_UNAVAILABLE for UNKNOWN / silent riskd).
 * - Deadline: for every threat write by riskd, the time from that write (kahuolafs mono_ns.threat) until alertd has
 *   finished handling it (alert section written if needed) must be <= deadline_ms. Every miss is counted, logged,
 *   and shown in the alert section ("deadline": {"checked", "misses"}).
 * - Per-update timings go only to timing_log on the target (INTERNAL, not for publication).
 *
 * Usage: alertd [-c /data/kahuola/etc/alertd.conf] [-v]
 * Test-only: test_delay_ms in the config adds an artificial delay before publishing, to prove misses are detected.
 */
#include <errno.h>
#include <fcntl.h>
#include <pthread.h>
#include <sched.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/neutrino.h>
#include <sys/iomsg.h>
#include <time.h>
#include <unistd.h>

#include "../common/supervisor.h"
#include "../common/alertpolicy.h"
#include "../common/kconf.h"
#include "../common/kjson.h"

#define PULSE_NOTIFY (_PULSE_CODE_MINAVAIL + 1)
#define PULSE_TICK   (_PULSE_CODE_MINAVAIL + 2)

typedef struct {
    char dev[64], timing_log[200];
    int deadline_ms, tick_ms, priority, test_delay_ms, heartbeat_ms;
    al_config pol;
} config;

static int verbose;
static void logm(const char *fmt, ...) { va_list ap; va_start(ap, fmt); fprintf(stderr, "alertd: "); vfprintf(stderr, fmt, ap); fputc('\n', stderr); va_end(ap); }

static uint64_t mono_ns(void) { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec; }

static int load_config(const char *path, config *c) {
    kconf k;
    if (kconf_load(&k, path)) { logm("cannot read %s", path); return -1; }
    snprintf(c->dev, sizeof c->dev, "%s", kconf_str(&k, "dev", "/dev/kahuola"));
    snprintf(c->timing_log, sizeof c->timing_log, "%s", kconf_str(&k, "timing_log", ""));
    c->deadline_ms = (int)kconf_int(&k, "deadline_ms", 1000);
    c->tick_ms = (int)kconf_int(&k, "tick_ms", 250);
    c->priority = (int)kconf_int(&k, "priority", 63);
    c->test_delay_ms = (int)kconf_int(&k, "test_delay_ms", 0);
    c->heartbeat_ms = (int)kconf_int(&k, "heartbeat_s", 2) * 1000;
    c->pol.hold_ms = (uint64_t)kconf_int(&k, "deescalate_hold_s", 60) * 1000;
    c->pol.reminder_ms = (uint64_t)kconf_int(&k, "reminder_s", 300) * 1000;
    c->pol.threat_timeout_ms = (uint64_t)kconf_int(&k, "threat_timeout_s", 15) * 1000;
    if (c->tick_ms < 50) c->tick_ms = 50;
    return 0;
}

/* ---- message templates (deterministic, no AI) ---- */
static const char *LVL_MSG[5][3] = {
    { "No known hazards", "Aucun danger connu", "Sin peligros conocidos" },
    { "Advisory: hazard in the region", "Avis : danger dans la région", "Aviso: peligro en la región" },
    { "Watch: hazard nearby", "Vigilance : danger à proximité", "Vigilancia: peligro cercano" },
    { "Warning: hazard close to you or on your route", "Avertissement : danger proche ou sur votre itinéraire",
      "Advertencia: peligro cercano o en su ruta" },   /* WARNING also comes from route-ahead rules (release review I8) */
    { "EVACUATE: leave the area now", "ÉVACUEZ : quittez la zone maintenant", "EVACÚE: salga del área ahora" },
};
static const char *MSG_UNAVAIL[3] = { "Hazard data unavailable - drive with caution", "Données de danger indisponibles - prudence",
                                      "Datos de peligro no disponibles - conduzca con precaución" };
static const char *MSG_STALE[3] = { "Hazard data is out of date", "Les données de danger ne sont pas à jour", "Los datos de peligro no están actualizados" };
static const char *MSG_CLEAR[3] = { "All clear: no known hazards", "Fin d'alerte : aucun danger connu", "Sin alerta: no hay peligros conocidos" };

/* ---- state shared between handler steps ---- */
static struct {
    al_state pol;
    uint64_t last_threat_mono;      /* mono_ns.threat already handled */
    uint64_t threat_seq;
    char route_id[32], route_label[96], route_status[32];
    uint32_t checked, misses, skipped, publish_failures;
    uint64_t threat_writes_seen;    /* kahuolafs write counter of the last threat write handled */
    al_kind last_kind; al_priority last_prio; int last_sound, last_is_alert;
    int published;
    uint64_t last_pub_ms;           /* alert section heartbeat: republished at least every heartbeat_ms */
    FILE *timing;
    /* last raised alerts, so a screen that was disconnected (e.g. starved link) can show what it missed */
    struct { uint32_t id; al_kind kind; al_level level; int data_ok, stale; char reason[48]; uint64_t mono_ms; } recent[5];
    int nrecent;
} A;

static void remember_alert(uint64_t now_ms) {
    const al_state *s = &A.pol;
    if (A.nrecent == 5) { memmove(&A.recent[0], &A.recent[1], 4 * sizeof A.recent[0]); A.nrecent = 4; }
    A.recent[A.nrecent].id = s->alerts_raised; A.recent[A.nrecent].kind = A.last_kind; A.recent[A.nrecent].level = s->shown;
    A.recent[A.nrecent].data_ok = s->data_ok; A.recent[A.nrecent].stale = s->stale; A.recent[A.nrecent].mono_ms = now_ms;
    snprintf(A.recent[A.nrecent].reason, sizeof A.recent[0].reason, "%s", s->data_ok ? s->last_reason : s->data_reason);
    A.nrecent++;
}

static void json_esc(const char *in, char *out, size_t len) {
    size_t o = 0;
    for (; *in && o + 2 < len; in++) { if (*in == '"' || *in == '\\') out[o++] = '\\'; out[o++] = *in; }
    out[o] = 0;
}

static int publish(const config *c, uint64_t now_ms) {
    const al_state *s = &A.pol;
    int lang_msg_kind = A.last_kind;
    const char *const *msg = !s->data_ok ? MSG_UNAVAIL : lang_msg_kind == AK_ALL_CLEAR ? MSG_CLEAR
                           : (lang_msg_kind == AK_DATA_STALE || (s->stale && s->shown == AL_NONE)) ? MSG_STALE : LVL_MSG[s->shown];
    char rl[200]; json_esc(A.route_label, rl, sizeof rl);
    char buf[3000];
    int n = snprintf(buf, sizeof buf,
        "alert {\"id\":%u,\"kind\":\"%s\",\"alert\":%s,\"priority\":\"%s\",\"sound\":%s,\"level\":\"%s\",\"last_known\":%s,"
        "\"data\":\"%s\",\"data_reason\":\"%s\",\"reason\":\"%s\",\"pending_deescalation\":%s%s%s,"
        "\"message\":{\"en\":\"%s\",\"fr\":\"%s\",\"es\":\"%s\"},"
        "\"route\":{\"id\":\"%s\",\"label\":\"%s\",\"status\":\"%s\"},\"threat_seq\":%llu,"
        "\"deadline_ms\":%d,\"deadline\":{\"checked\":%u,\"misses\":%u,\"skipped\":%u,\"publish_failures\":%u},\"mono_ms\":%llu}\n",
        s->alerts_raised, AL_KIND_NAMES[A.last_kind], A.last_is_alert ? "true" : "false", AL_PRIORITY_NAMES[A.last_prio],
        A.last_sound ? "true" : "false", AL_LEVEL_NAMES[s->shown], s->data_ok ? "false" : "true",
        !s->data_ok ? "unavailable" : s->stale ? "stale" : "ok", s->data_reason, s->last_reason,
        s->pending ? "\"" : "null", s->pending ? AL_LEVEL_NAMES[s->pending_level] : "", s->pending ? "\"" : "",
        msg[0], msg[1], msg[2], A.route_id, rl, A.route_status, (unsigned long long)A.threat_seq,
        c->deadline_ms, A.checked, A.misses, A.skipped, A.publish_failures, (unsigned long long)now_ms);
    if (n <= 0 || (size_t)n >= sizeof buf) { logm("alert too large"); return -1; }
    /* append "recent":[...] before the closing brace */
    n -= 2;
    n += snprintf(buf + n, sizeof buf - (size_t)n, ",\"recent\":[");
    for (int i = 0; i < A.nrecent && (size_t)n < sizeof buf - 200; i++)
        n += snprintf(buf + n, sizeof buf - (size_t)n, "%s{\"id\":%u,\"kind\":\"%s\",\"level\":\"%s\",\"data\":\"%s\",\"reason\":\"%s\",\"mono_ms\":%llu}",
                      i ? "," : "", A.recent[i].id, AL_KIND_NAMES[A.recent[i].kind], AL_LEVEL_NAMES[A.recent[i].level],
                      !A.recent[i].data_ok ? "unavailable" : A.recent[i].stale ? "stale" : "ok", A.recent[i].reason,
                      (unsigned long long)A.recent[i].mono_ms);
    n += snprintf(buf + n, sizeof buf - (size_t)n, "]}\n");
    if ((size_t)n >= sizeof buf) { logm("alert too large"); return -1; }
    int fd = open(c->dev, O_WRONLY);
    int ok = fd >= 0 && write(fd, buf, (size_t)n) == n;
    if (fd >= 0) close(fd);
    if (!ok) { A.publish_failures++; A.published = 0; logm("PUBLISH FAILED: %s (will retry)", strerror(errno)); return -1; }  /* retried next tick */
    A.published = 1; A.last_pub_ms = now_ms;
    return 0;
}

/* Reads the snapshot from fd, runs the policy, publishes, checks the deadline. */
static void handle(const config *c, int fd) {
    static char buf[16384];
    ssize_t r, tot = 0;
    if (lseek(fd, 0, SEEK_SET) < 0) return;
    while ((r = read(fd, buf + tot, sizeof buf - 1 - (size_t)tot)) > 0) tot += r;
    if (tot <= 0) return;
    kj_tok *t; if (kj_parse_alloc(buf, (size_t)tot, &t) <= 0) { logm("unparsable snapshot"); return; }

    uint64_t mono_threat = (uint64_t)kj_num(buf, t, kj_get(buf, t, kj_get(buf, t, 0, "mono_ns"), "threat"), 0);
    uint64_t threat_writes = (uint64_t)kj_num(buf, t, kj_get(buf, t, kj_get(buf, t, 0, "writes"), "threat"), 0);
    int th = kj_get(buf, t, 0, "threat");
    al_input in = { .now_ms = mono_ns() / 1000000ULL };
    char lv[16] = "";
    kj_str(buf, t, kj_get(buf, t, th, "level"), lv, sizeof lv);
    in.have_threat = mono_threat != 0 && lv[0];
    in.threat_update_ms = mono_threat / 1000000ULL;
    if (in.have_threat) {
        in.unknown = al_level_from_name(lv, &in.level) != 0;
        kj_str(buf, t, kj_get(buf, t, th, "reason"), in.reason, sizeof in.reason);
        int ds = kj_get(buf, t, th, "data_state");
        in.stale = kj_eq(buf, t, ds, "stale");
        in.incomplete = !(in.stale || kj_eq(buf, t, ds, "fresh") || kj_eq(buf, t, ds, "missing"));   /* riskd always writes one */
        int hz = kj_get(buf, t, th, "hazards");
        if (hz >= 0 && t[hz].type == KJ_ARRAY && t[hz].size > 0) kj_str(buf, t, kj_get(buf, t, kj_at(t, hz, 0), "id"), in.top_id, sizeof in.top_id);
        int rt = kj_get(buf, t, th, "route");
        kj_str(buf, t, kj_get(buf, t, rt, "status"), in.route_status, sizeof in.route_status);
        kj_str(buf, t, kj_get(buf, t, rt, "id"), A.route_id, sizeof A.route_id);
        kj_str(buf, t, kj_get(buf, t, rt, "label"), A.route_label, sizeof A.route_label);
        snprintf(A.route_status, sizeof A.route_status, "%s", in.route_status);
    }
    A.threat_seq = (uint64_t)kj_num(buf, t, kj_get(buf, t, 0, "seq"), 0);
    free(t);

    int new_threat = mono_threat != 0 && mono_threat != A.last_threat_mono;
    al_decision d = al_step(&A.pol, &c->pol, &in);
    int pub_rc = 0, published_now = 0;
    if (d.kind == AK_NOTHING && A.published && in.now_ms - A.last_pub_ms >= (uint64_t)c->heartbeat_ms)
        publish(c, in.now_ms);                          /* heartbeat: lets the screen detect a dead alertd */
    if (d.kind != AK_NOTHING || !A.published) {
        published_now = 1;
        if (d.kind != AK_NOTHING) { A.last_kind = d.kind; A.last_prio = d.priority; A.last_sound = d.sound; A.last_is_alert = d.is_alert; }
        if (d.is_alert) remember_alert(in.now_ms);
        if (c->test_delay_ms > 0 && new_threat) { struct timespec sl = { c->test_delay_ms / 1000, (c->test_delay_ms % 1000) * 1000000L }; nanosleep(&sl, NULL); }
        pub_rc = publish(c, in.now_ms);
        if (d.is_alert)
            logm("ALERT #%u %s %s level=%s data=%s reason=%s", A.pol.alerts_raised, AL_KIND_NAMES[d.kind], AL_PRIORITY_NAMES[d.priority],
                 AL_LEVEL_NAMES[A.pol.shown], A.pol.data_ok ? (A.pol.stale ? "stale" : "ok") : "unavailable",
                 A.pol.data_ok ? A.pol.last_reason : A.pol.data_reason);
    }

    if (new_threat) {                                    /* deadline check for this threat write */
        uint64_t done = mono_ns(), lat = done > mono_threat ? done - mono_threat : 0;
        A.last_threat_mono = mono_threat;
        A.checked++;
        /* threat writes that were coalesced while alertd was not running cannot be proven on time: count them as misses */
        if (A.threat_writes_seen && threat_writes > A.threat_writes_seen + 1) {
            uint32_t sk = (uint32_t)(threat_writes - A.threat_writes_seen - 1);
            A.skipped += sk; A.misses += sk;
            logm("DEADLINE MISS: %u threat write(s) coalesced before alertd could handle them", sk);
        }
        if (threat_writes) A.threat_writes_seen = threat_writes;
        /* a needed alert that could not be written did not meet its deadline */
        int miss = lat > (uint64_t)c->deadline_ms * 1000000ULL || (published_now && pub_rc != 0);
        if (A.timing) fprintf(A.timing, "%llu,%s,%llu,%d\n", (unsigned long long)A.threat_seq, AL_KIND_NAMES[d.kind],
                              (unsigned long long)(lat / 1000ULL), miss);
        if (miss) {
            A.misses++;
            logm("DEADLINE MISS #%u (threat seq %llu, kind %s)", A.misses, (unsigned long long)A.threat_seq, AL_KIND_NAMES[d.kind]);
            publish(c, done / 1000000ULL);              /* the miss counter is visible in the alert section */
        }
    }
}

static volatile sig_atomic_t stop;
static void on_term(int s) { (void)s; stop = 1; }

int main(int argc, char **argv) {
    const char *cfg = "/data/kahuola/etc/alertd.conf"; int opt;
    while ((opt = getopt(argc, argv, "c:v")) != -1) {
        if (opt == 'c') cfg = optarg; else if (opt == 'v') verbose = 1;
        else { fprintf(stderr, "usage: %s [-c conf] [-v]\n", argv[0]); return 2; }
    }
    config c;
    if (load_config(cfg, &c)) return 1;
    al_init(&A.pol);

    if (mlockall(MCL_CURRENT | MCL_FUTURE) != 0) logm("warning: mlockall: %s", strerror(errno));
    struct sched_param sp = { .sched_priority = c.priority };
    int e = pthread_setschedparam(pthread_self(), SCHED_FIFO, &sp);
    if (e) { logm("cannot set SCHED_FIFO %d: %s", c.priority, strerror(e)); return 1; }

    if (c.timing_log[0]) { A.timing = fopen(c.timing_log, "a"); if (A.timing) setvbuf(A.timing, NULL, _IOLBF, 0); }

    int chid = ChannelCreate(_NTO_CHF_PRIVATE);
    int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    if (chid < 0 || coid < 0) { logm("channel: %s", strerror(errno)); return 1; }

    struct sigevent tev; SIGEV_PULSE_INIT(&tev, coid, c.priority, PULSE_TICK, 0);
    timer_t tid;
    if (timer_create(CLOCK_MONOTONIC, &tev, &tid) == -1) { logm("timer_create: %s", strerror(errno)); return 1; }
    struct itimerspec its = { { c.tick_ms / 1000, (c.tick_ms % 1000) * 1000000L }, { c.tick_ms / 1000, (c.tick_ms % 1000) * 1000000L } };
    timer_settime(tid, 0, &its, NULL);

    struct sigaction sa = { .sa_handler = on_term }; sigemptyset(&sa.sa_mask);
    sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);

    int fd = -1;
    struct sigevent nev; SIGEV_PULSE_INIT(&nev, coid, c.priority, PULSE_NOTIFY, 0); SIGEV_MAKE_UPDATEABLE(&nev);
    logm("start: SCHED_FIFO %d, deadline %d ms, hold %llus, reminder %llus, riskd timeout %llus%s", c.priority, c.deadline_ms,
         (unsigned long long)c.pol.hold_ms / 1000, (unsigned long long)c.pol.reminder_ms / 1000,
         (unsigned long long)c.pol.threat_timeout_ms / 1000, c.test_delay_ms ? " [TEST DELAY ACTIVE]" : "");

    while (!stop) {
        if (fd < 0) {                                       /* (re)open /dev/kahuola */
            fd = open(c.dev, O_RDONLY);
            if (fd >= 0 && MsgRegisterEvent(&nev, fd) == -1) logm("MsgRegisterEvent: %s", strerror(errno));
        }
        if (fd >= 0) {
            handle(&c, fd);
            int r = 0;                                      /* arm; if already triggered, handle again */
            while (!stop && (r = ionotify(fd, _NOTIFY_ACTION_POLLARM, _NOTIFY_COND_INPUT, &nev)) != -1 && (r & _NOTIFY_COND_INPUT)) handle(&c, fd);
            if (r == -1) { logm("ionotify: %s (reopening)", strerror(errno)); close(fd); fd = -1; }
        }
        sup_heartbeat();                                    /* M6: liveness pulse (tick timer guarantees a wake-up) */
        struct _pulse p;
        if (MsgReceivePulse(chid, &p, sizeof p, NULL) == -1 && errno != EINTR) { logm("MsgReceivePulse: %s", strerror(errno)); break; }
    }
    logm("exit: %u threat updates checked, %u deadline misses", A.checked, A.misses);
    if (A.timing) fclose(A.timing);
    return 0;
}
