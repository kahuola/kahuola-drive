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
    char dev[64], timing_log[200], state_file[128];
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
    snprintf(c->state_file, sizeof c->state_file, "%s", kconf_str(&k, "state_file", "/dev/shmem/kahuola-alertd.state"));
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
    int resume_tried;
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
        "alert {\"id\":%u,\"epoch\":%llu,\"kind\":\"%s\",\"alert\":%s,\"priority\":\"%s\",\"sound\":%s,\"level\":\"%s\",\"last_known\":%s,"
        "\"data\":\"%s\",\"data_reason\":\"%s\",\"reason\":\"%s\",\"pending_deescalation\":%s%s%s,"
        "\"message\":{\"en\":\"%s\",\"fr\":\"%s\",\"es\":\"%s\"},"
        "\"route\":{\"id\":\"%s\",\"label\":\"%s\",\"status\":\"%s\"},\"threat_seq\":%llu,"
        "\"deadline_ms\":%d,\"deadline\":{\"checked\":%u,\"misses\":%u,\"skipped\":%u,\"publish_failures\":%u},\"mono_ms\":%llu}\n",
        s->alerts_raised, (unsigned long long)s->epoch, AL_KIND_NAMES[A.last_kind], A.last_is_alert ? "true" : "false", AL_PRIORITY_NAMES[A.last_prio],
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
    /* the same section, kept in RAM for a successor that finds /dev/kahuola empty (kahuolafs restarted): see resume().
     * One write() in place: /dev/shmem has no rename() on QNX 8.0 (ENOSYS). A copy cut short by a crash during the write
     * does not parse, and the successor then starts fresh (logged). */
    if (c->state_file[0]) {
        int sf = open(c->state_file, O_WRONLY | O_CREAT | O_TRUNC, 0600);
        if (sf >= 0) { if (write(sf, buf + 6, (size_t)n - 6) != n - 6) logm("state file: short write"); close(sf); }   /* without "alert " */
    }
    return 0;
}

/* Restart (SR-9, SR-18). A restarted alertd takes over the alert section its predecessor published: in /dev/kahuola when
 * only alertd restarted, else in the state file (RAM, /dev/shmem) when /dev/kahuola started empty (kahuolafs restarted by
 * the supervisor). Same epoch and numbering, level shown, data state, pending de-escalation (its hold restarts in full),
 * time of the last alert, recent alerts: see al_resume(). kahuola-start.sh deletes the state file, so a system or scene
 * start is fresh. Returns 1 if resumed. */
static int resume(const char *js, const kj_tok *t, int pa, const char *src) {
    if (pa < 0 || t[pa].type != KJ_OBJECT) return 0;
    uint64_t now_ms = mono_ns() / 1000000ULL;
    al_resume_info r; memset(&r, 0, sizeof r);
    double id = kj_num(js, t, kj_get(js, t, pa, "id"), -1), ep = kj_num(js, t, kj_get(js, t, pa, "epoch"), 0);
    char lv[16] = "", data[16] = "", pend[16] = "", kind[24] = "", prio[16] = "", snd[8] = "", isal[8] = "";
    kj_str(js, t, kj_get(js, t, pa, "level"), lv, sizeof lv);
    kj_str(js, t, kj_get(js, t, pa, "data"), data, sizeof data);
    if (!(id >= 0 && id <= 4e9 && id == (double)(uint32_t)id) || al_level_from_name(lv, &r.shown) != 0) return 0;
    r.last_id = (uint32_t)id;
    r.epoch = ep >= 1 && ep <= 9e15 && ep == (double)(uint64_t)ep ? (uint64_t)ep : A.pol.epoch;
    r.data_ok = strcmp(data, "unavailable") != 0; r.stale = !strcmp(data, "stale");
    int pi = kj_get(js, t, pa, "pending_deescalation");
    if (pi >= 0 && t[pi].type == KJ_STRING) { kj_str(js, t, pi, pend, sizeof pend); r.pending = al_level_from_name(pend, &r.pending_level) == 0; }
    kj_str(js, t, kj_get(js, t, pa, "reason"), r.reason, sizeof r.reason);
    kj_str(js, t, kj_get(js, t, pa, "data_reason"), r.data_reason, sizeof r.data_reason);
    /* recent alerts (SR-12), oldest first; the newest gives the time of the last alert (reminders) */
    int ra = kj_get(js, t, pa, "recent");
    A.nrecent = 0;
    if (ra >= 0 && t[ra].type == KJ_ARRAY)
        for (int i = t[ra].size > 5 ? t[ra].size - 5 : 0; i < t[ra].size; i++) {
            int e = kj_at(t, ra, i); char k2[24] = "", l2[16] = "", d2[16] = "";
            double eid = kj_num(js, t, kj_get(js, t, e, "id"), -1), em = kj_num(js, t, kj_get(js, t, e, "mono_ms"), 0);
            kj_str(js, t, kj_get(js, t, e, "kind"), k2, sizeof k2); kj_str(js, t, kj_get(js, t, e, "level"), l2, sizeof l2);
            kj_str(js, t, kj_get(js, t, e, "data"), d2, sizeof d2);
            al_kind ek; al_level el;
            if (!(eid >= 0 && eid <= 4e9 && eid == (double)(uint32_t)eid) || al_kind_from_name(k2, &ek) || al_level_from_name(l2, &el)) continue;
            typeof(A.recent[0]) *x = &A.recent[A.nrecent++];
            x->id = (uint32_t)eid; x->kind = ek; x->level = el; x->data_ok = strcmp(d2, "unavailable") != 0; x->stale = !strcmp(d2, "stale");
            x->mono_ms = em >= 0 && em <= 9e15 ? (uint64_t)em : 0;
            kj_str(js, t, kj_get(js, t, e, "reason"), x->reason, sizeof x->reason);
        }
    if (A.nrecent) r.last_alert_ms = A.recent[A.nrecent - 1].mono_ms;
    al_resume(&A.pol, &r, now_ms);
    /* the section is republished as it was until the policy decides otherwise */
    kj_str(js, t, kj_get(js, t, pa, "kind"), kind, sizeof kind);
    kj_str(js, t, kj_get(js, t, pa, "priority"), prio, sizeof prio);
    kj_str(js, t, kj_get(js, t, pa, "sound"), snd, sizeof snd);
    kj_str(js, t, kj_get(js, t, pa, "alert"), isal, sizeof isal);
    if (al_kind_from_name(kind, &A.last_kind)) A.last_kind = AK_UPDATE;
    A.last_prio = AP_INFO; for (int i = 0; i < 3; i++) if (!strcmp(prio, AL_PRIORITY_NAMES[i])) A.last_prio = (al_priority)i;
    A.last_sound = !strcmp(snd, "true"); A.last_is_alert = !strcmp(isal, "true");
    logm("resumed from %s: alert #%u (epoch %llu) %s, data %s%s%s; numbering goes on, a lower level waits for the full hold",
         src, r.last_id, (unsigned long long)r.epoch, AL_LEVEL_NAMES[r.shown], data[0] ? data : "?", r.pending ? ", pending " : "", r.pending ? pend : "");
    return 1;
}

static int resume_file(const config *c) {
    if (!c->state_file[0]) return 0;
    static char fb[4096];
    int fd = open(c->state_file, O_RDONLY); if (fd < 0) return 0;
    ssize_t n = read(fd, fb, sizeof fb - 1); close(fd);
    if (n <= 0) return 0;
    kj_tok *t; if (kj_parse_alloc(fb, (size_t)n, &t) <= 0) { logm("state file unparsable: fresh start"); return 0; }
    int ok = resume(fb, t, 0, c->state_file);
    free(t);
    return ok;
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
    if (!A.pol.started && !A.resume_tried) {             /* (re)start: continue as the uninterrupted alertd would have */
        A.resume_tried = 1;
        if (!resume(buf, t, kj_get(buf, t, 0, "alert"), "/dev/kahuola")) resume_file(c);
    }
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
    A.pol.epoch = mono_ns() / 1000000ULL;              /* a new numbering, unless a previous alertd's alert is found (handle) */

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
