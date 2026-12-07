/* alertpolicy tests: a scripted drive, each step with its expected decision (written before the first run). */
#include "../common/alertpolicy.h"
#include <stdio.h>
#include <string.h>

extern int t_fails, t_checks;

typedef struct {
    const char *what;
    uint64_t now_s, update_s;      /* monotonic now / time of riskd's last threat write */
    const char *level;             /* riskd level name ("UNKNOWN" allowed); NULL = no threat section */
    const char *reason, *top;
    int stale;
    const char *exp_kind; int exp_sound; const char *exp_shown; int exp_data_ok;
} step;

/* hold 60 s, reminder 300 s, riskd timeout 15 s */
static const step DRIVE[] = {
    { "start, no riskd yet",                  0,   0, NULL,       "",                 "",   0, "DATA_UNAVAILABLE", 1, "NONE",     0 },
    { "riskd: no hazard data",                2,   2, "UNKNOWN",  "NO_HAZARD_DATA",   "",   0, "UPDATE",           0, "NONE",     0 },
    { "data arrives: WATCH",                  5,   5, "WATCH",    "FIRE_NEAR_ROUTE_AHEAD", "f1", 0, "ESCALATION",  1, "WATCH",    1 },
    { "heartbeat, same content",             10,  10, "WATCH",    "FIRE_NEAR_ROUTE_AHEAD", "f1", 0, "NOTHING",     0, "WATCH",    1 },
    { "same level, other top hazard",        15,  15, "WATCH",    "FIRE_NEAR_ROUTE_AHEAD", "f2", 0, "UPDATE",      0, "WATCH",    1 },
    { "WARNING",                             20,  20, "WARNING",  "FIRE_NEAR_VEHICLE", "f2",   0, "ESCALATION",    1, "WARNING",  1 },
    { "drops to WATCH (hold starts)",        30,  30, "WATCH",    "FIRE_NEARBY",      "f2",   0, "NOTHING",        0, "WARNING",  1 },
    { "back to WARNING within hold",         40,  40, "WARNING",  "FIRE_NEAR_VEHICLE", "f2",  0, "NOTHING",        0, "WARNING",  1 },
    { "drops to ADVISORY (hold restarts)",   50,  50, "ADVISORY", "FIRE_IN_REGION",   "f2",   0, "NOTHING",        0, "WARNING",  1 },
    { "WATCH during hold",                   80,  80, "WATCH",    "FIRE_NEARBY",      "f2",   0, "NOTHING",        0, "WARNING",  1 },
    { "hold elapsed -> highest seen (WATCH)",111, 111, "ADVISORY", "FIRE_IN_REGION",   "f2",   0, "DEESCALATION",   0, "WATCH",    1 },
    { "EVACUATE: immediate",                 112, 112, "EVACUATE", "FIRE_AT_VEHICLE",  "f3",   0, "ESCALATION",     1, "EVACUATE", 1 },
    { "still EVACUATE, 200 s later",         312, 312, "EVACUATE", "FIRE_AT_VEHICLE",  "f3",   0, "NOTHING",        0, "EVACUATE", 1 },
    { "still EVACUATE, 300 s -> reminder",   412, 412, "EVACUATE", "FIRE_AT_VEHICLE",  "f3",   0, "REMINDER",       1, "EVACUATE", 1 },
    { "riskd silent 16 s",                   428, 412, "EVACUATE", "FIRE_AT_VEHICLE",  "f3",   0, "DATA_UNAVAILABLE", 1, "EVACUATE", 0 },
    { "still silent",                        440, 412, "EVACUATE", "FIRE_AT_VEHICLE",  "f3",   0, "NOTHING",        0, "EVACUATE", 0 },
    /* review #7: returning data at a lower level keeps the last known level (EVACUATE) and goes through the hold */
    { "riskd back, now WATCH (hold starts)",  445, 445, "WATCH",    "FIRE_NEARBY",      "f3",   0, "DATA_RESTORED",  0, "EVACUATE", 1 },
    { "stale data during the hold",          450, 450, "WATCH",    "FIRE_NEARBY",      "f3",   1, "NOTHING",        0, "EVACUATE", 1 },
    { "stale, no threat -> UNKNOWN",         460, 460, "UNKNOWN",  "STALE_DATA_NO_KNOWN_THREAT", "", 1, "DATA_UNAVAILABLE", 1, "EVACUATE", 0 },
    { "UNKNOWN, other reason",               470, 470, "UNKNOWN",  "NO_HAZARD_DATA",   "",     0, "UPDATE",         0, "EVACUATE", 0 },
    { "fresh data, NONE (restored, hold starts)",480, 480, "NONE",  "NO_THREAT_FOUND",  "",     0, "DATA_RESTORED",  0, "EVACUATE", 1 },
    { "ADVISORY during the hold",            490, 490, "ADVISORY", "SMOKE",            "s1",   0, "NOTHING",        0, "EVACUATE", 1 },
    { "NONE during the hold",                500, 500, "NONE",     "NO_THREAT_FOUND",  "",     0, "NOTHING",        0, "EVACUATE", 1 },
    { "hold elapsed -> highest seen (ADVISORY)",541, 541, "NONE",  "NO_THREAT_FOUND",  "",     0, "DEESCALATION",   0, "ADVISORY", 1 },
    { "NONE for 19 s",                       560, 560, "NONE",     "NO_THREAT_FOUND",  "",     0, "NOTHING",        0, "ADVISORY", 1 },
    { "NONE for 80 s -> all clear",          621, 621, "NONE",     "NO_THREAT_FOUND",  "",     0, "ALL_CLEAR",      0, "NONE",     1 },
};

/* alertd restarted by the supervisor (recorded 2026-12-06: numbering back to 1, a tone on every update of the same alert;
 * and a restart during a pending de-escalation lowered the level at once). al_resume() continues as the uninterrupted alertd
 * would have: same epoch and numbering, no alert for the restart itself, a lower level only after the full hold counted
 * from the restart, escalation immediate, reminders from the last alert. Expected results written before the first run. */
static al_decision rs_step(al_state *s, const al_config *c, uint64_t t_s, const char *lv) {
    al_input in = { .have_threat = 1, .now_ms = t_s * 1000, .threat_update_ms = t_s * 1000 };
    in.unknown = al_level_from_name(lv, &in.level) != 0;
    snprintf(in.reason, sizeof in.reason, "%s", in.unknown ? "NO_HAZARD_DATA" : "FIRE_NEAR_VEHICLE");
    return al_step(s, c, &in);
}
static void rs_init(al_state *s, const char *shown, int data_ok, const char *pending, uint64_t last_alert_s, uint64_t now_s) {
    al_init(s); s->epoch = 777;                              /* the new alertd's own epoch, replaced by the predecessor's */
    al_resume_info r = { .epoch = 1234, .last_id = 9, .data_ok = data_ok, .last_alert_ms = last_alert_s * 1000 };
    al_level_from_name(shown, &r.shown);
    if (pending) { r.pending = 1; al_level_from_name(pending, &r.pending_level); }
    snprintf(r.reason, sizeof r.reason, "FIRE_NEAR_VEHICLE"); if (!data_ok) snprintf(r.data_reason, sizeof r.data_reason, "RISKD_SILENT");
    al_resume(s, &r, now_s * 1000);
}
#define RS_CHECK(cond, ...) do { t_checks++; if (!(cond)) { t_fails++; fprintf(stderr, "FAIL resume: " __VA_ARGS__); fputc('\n', stderr); } } while (0)
static void test_alert_resume(const al_config *c) {
    al_state s; al_decision d;
    /* 1. same level after the restart: no alert, no tone, numbering unchanged */
    const char *lv[] = { "WATCH", "WARNING", "EVACUATE" };
    for (int i = 0; i < 3; i++) {
        rs_init(&s, lv[i], 1, NULL, 900, 1000);
        d = rs_step(&s, c, 1001, lv[i]);
        RS_CHECK(!d.is_alert && !d.sound && s.alerts_raised == 9 && s.epoch == 1234 && !strcmp(AL_LEVEL_NAMES[s.shown], lv[i]),
                 "same %s after restart: %s sound=%d #%u epoch %llu", lv[i], AL_KIND_NAMES[d.kind], d.sound, s.alerts_raised, (unsigned long long)s.epoch);
    }
    /* 2. escalation stays immediate */
    rs_init(&s, "WARNING", 1, NULL, 900, 1000);
    d = rs_step(&s, c, 1001, "EVACUATE");
    RS_CHECK(d.kind == AK_ESCALATION && d.sound && s.shown == AL_EVACUATE && s.alerts_raised == 10, "escalation after restart: %s #%u", AL_KIND_NAMES[d.kind], s.alerts_raised);
    /* 3. killed during a pending de-escalation (WARNING shown, WATCH pending): the full hold from the restart */
    rs_init(&s, "WARNING", 1, "WATCH", 900, 1000);
    d = rs_step(&s, c, 1001, "WATCH");
    RS_CHECK(!d.is_alert && s.shown == AL_WARNING && s.pending, "pending at restart: %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    d = rs_step(&s, c, 1059, "WATCH");
    RS_CHECK(!d.is_alert && s.shown == AL_WARNING, "pending: lowered before the full hold (59 s): %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    d = rs_step(&s, c, 1060, "WATCH");
    RS_CHECK(d.kind == AK_DEESCALATION && !d.sound && s.shown == AL_WATCH && s.alerts_raised == 10, "pending: not lowered after the full hold: %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    /* 4. the highest level seen during the hold wins, the pending level included */
    rs_init(&s, "EVACUATE", 1, "WARNING", 900, 1000);
    rs_step(&s, c, 1001, "ADVISORY");
    d = rs_step(&s, c, 1060, "ADVISORY");
    RS_CHECK(d.kind == AK_DEESCALATION && s.shown == AL_WARNING, "pending level kept as the highest seen: %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    /* 5. lower level, no pending recorded (killed before it was published): the hold starts at the restart */
    rs_init(&s, "WARNING", 1, NULL, 900, 1000);
    rs_step(&s, c, 1001, "NONE");
    d = rs_step(&s, c, 1050, "NONE");
    RS_CHECK(!d.is_alert && s.shown == AL_WARNING, "no pending recorded: lowered early: %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    d = rs_step(&s, c, 1061, "NONE");
    RS_CHECK(d.kind == AK_ALL_CLEAR && s.shown == AL_NONE, "no pending recorded: not cleared after the hold: %s", AL_KIND_NAMES[d.kind]);
    /* 6. the level comes back during the hold: the hold is cancelled, no alert */
    rs_init(&s, "WARNING", 1, "WATCH", 900, 1000);
    d = rs_step(&s, c, 1010, "WARNING");
    RS_CHECK(!d.is_alert && !s.pending && s.shown == AL_WARNING, "level back during hold: %s pending %d", AL_KIND_NAMES[d.kind], s.pending);
    /* 7. data: lost after the restart -> DATA_UNAVAILABLE, last known level kept; already unavailable -> nothing new */
    rs_init(&s, "WARNING", 1, NULL, 900, 1000);
    d = rs_step(&s, c, 1001, "UNKNOWN");
    RS_CHECK(d.kind == AK_DATA_UNAVAILABLE && s.shown == AL_WARNING && !s.data_ok, "data lost after restart: %s", AL_KIND_NAMES[d.kind]);
    rs_init(&s, "WARNING", 0, NULL, 900, 1000);
    d = rs_step(&s, c, 1001, "UNKNOWN");
    RS_CHECK(!d.is_alert && !d.sound && s.shown == AL_WARNING, "still unavailable after restart: %s sound=%d", AL_KIND_NAMES[d.kind], d.sound);
    /* 8. unavailable on screen, data back lower (kahuolafs restart: riskd restarts too): last known kept, full hold */
    rs_init(&s, "WARNING", 0, NULL, 900, 1000);
    d = rs_step(&s, c, 1005, "WATCH");
    RS_CHECK(d.kind == AK_DATA_RESTORED && !d.sound && s.shown == AL_WARNING && s.pending, "data back lower: %s shown %s", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
    d = rs_step(&s, c, 1064, "WATCH");
    RS_CHECK(!d.is_alert && s.shown == AL_WARNING, "data back lower: lowered before the hold: %s", AL_KIND_NAMES[d.kind]);
    d = rs_step(&s, c, 1065, "WATCH");
    RS_CHECK(d.kind == AK_DEESCALATION && s.shown == AL_WATCH, "data back lower: not lowered after the hold: %s", AL_KIND_NAMES[d.kind]);
    rs_init(&s, "WARNING", 0, NULL, 900, 1000);
    d = rs_step(&s, c, 1005, "WARNING");
    RS_CHECK(d.kind == AK_DATA_RESTORED && !d.sound && s.shown == AL_WARNING, "data back same level: %s sound=%d", AL_KIND_NAMES[d.kind], d.sound);
    rs_init(&s, "WARNING", 0, NULL, 900, 1000);
    d = rs_step(&s, c, 1005, "EVACUATE");
    RS_CHECK(d.kind == AK_ESCALATION && d.sound && s.shown == AL_EVACUATE, "data back higher: %s", AL_KIND_NAMES[d.kind]);
    /* 9. reminders count from the last alert, not from the restart (SR-9: every 5 min) */
    rs_init(&s, "WARNING", 1, NULL, 750, 1000);             /* last alert 250 s before the restart */
    d = rs_step(&s, c, 1049, "WARNING");
    RS_CHECK(!d.is_alert, "reminder too early: %s", AL_KIND_NAMES[d.kind]);
    d = rs_step(&s, c, 1050, "WARNING");
    RS_CHECK(d.kind == AK_REMINDER && d.sound && s.alerts_raised == 10, "reminder 300 s after the last alert: %s", AL_KIND_NAMES[d.kind]);
    rs_init(&s, "WARNING", 1, NULL, 0, 1000);               /* unknown -> counted from the restart */
    d = rs_step(&s, c, 1299, "WARNING"); RS_CHECK(!d.is_alert, "reminder, unknown last alert: early %s", AL_KIND_NAMES[d.kind]);
    d = rs_step(&s, c, 1300, "WARNING"); RS_CHECK(d.kind == AK_REMINDER, "reminder, unknown last alert: %s", AL_KIND_NAMES[d.kind]);
    /* 10. no predecessor: unchanged behaviour (INITIAL WARNING sounds, numbering from 1, own epoch) */
    al_init(&s); s.epoch = 777;
    d = rs_step(&s, c, 1, "WARNING");
    RS_CHECK(d.kind == AK_INITIAL && d.sound && s.alerts_raised == 1 && s.epoch == 777, "fresh start: %s sound=%d #%u", AL_KIND_NAMES[d.kind], d.sound, s.alerts_raised);
    al_kind k; RS_CHECK(al_kind_from_name("DATA_RESTORED", &k) == 0 && k == AK_DATA_RESTORED && al_kind_from_name("x", &k) != 0, "kind names");
    printf("  alert policy: restart (resume) cases incl. pending de-escalation and reminders\n");
}

void test_alert(void) {
    al_state s; al_init(&s);
    al_config c = { .hold_ms = 60000, .reminder_ms = 300000, .threat_timeout_ms = 15000 };
    uint32_t raised_before = 0;
    for (size_t i = 0; i < sizeof DRIVE / sizeof DRIVE[0]; i++) {
        const step *st = &DRIVE[i];
        al_input in = { .have_threat = st->level != NULL, .stale = st->stale, .now_ms = st->now_s * 1000, .threat_update_ms = st->update_s * 1000 };
        if (st->level) {
            in.unknown = al_level_from_name(st->level, &in.level) != 0;
            snprintf(in.reason, sizeof in.reason, "%s", st->reason);
            snprintf(in.top_id, sizeof in.top_id, "%s", st->top);
        }
        al_decision d = al_step(&s, &c, &in);
        int ok = !strcmp(AL_KIND_NAMES[d.kind], st->exp_kind) && d.sound == st->exp_sound &&
                 !strcmp(AL_LEVEL_NAMES[s.shown], st->exp_shown) && s.data_ok == st->exp_data_ok;
        t_checks++;
        if (!ok) {
            t_fails++;
            fprintf(stderr, "FAIL alert step %zu (%s): expected %s sound=%d shown=%s data_ok=%d, got %s sound=%d shown=%s data_ok=%d\n",
                    i, st->what, st->exp_kind, st->exp_sound, st->exp_shown, st->exp_data_ok,
                    AL_KIND_NAMES[d.kind], d.sound, AL_LEVEL_NAMES[s.shown], s.data_ok);
        }
        t_checks++;
        if (d.is_alert != (s.alerts_raised != raised_before)) { t_fails++; fprintf(stderr, "FAIL alert counter at step %zu\n", i); }
        raised_before = s.alerts_raised;
    }
    printf("  alert policy: %zu scripted steps, %u alerts raised\n", sizeof DRIVE / sizeof DRIVE[0], s.alerts_raised);
    /* DATA_STALE notice at an unchanged level */
    al_init(&s);
    { al_input a1 = { .have_threat = 1, .level = AL_WATCH, .now_ms = 0, .threat_update_ms = 0 }; snprintf(a1.reason, sizeof a1.reason, "X");
      al_step(&s, &c, &a1);
      al_input a2 = a1; a2.now_ms = a2.threat_update_ms = 5000; a2.stale = 1;
      al_decision d = al_step(&s, &c, &a2);
      t_checks++; if (d.kind != AK_DATA_STALE || s.shown != AL_WATCH) { t_fails++; fprintf(stderr, "FAIL DATA_STALE notice: got %s\n", AL_KIND_NAMES[d.kind]); } }
    /* review #7 exact scenario: EVACUATE -> 1 s UNKNOWN (tunnel) -> NONE must not clear the alert before the hold */
    al_init(&s);
    struct { uint64_t t; const char *lv; const char *kind; const char *shown; } R[] = {
        { 0, "EVACUATE", "INITIAL", "EVACUATE" }, { 1, "UNKNOWN", "DATA_UNAVAILABLE", "EVACUATE" }, { 2, "NONE", "DATA_RESTORED", "EVACUATE" },
        { 30, "NONE", "NOTHING", "EVACUATE" }, { 62, "NONE", "ALL_CLEAR", "NONE" } };
    for (size_t i = 0; i < sizeof R / sizeof *R; i++) {
        al_input in = { .have_threat = 1, .now_ms = R[i].t * 1000, .threat_update_ms = R[i].t * 1000 };
        in.unknown = al_level_from_name(R[i].lv, &in.level) != 0;
        snprintf(in.reason, sizeof in.reason, "%s", in.unknown ? "NO_GPS_FIX" : "X");
        al_decision d = al_step(&s, &c, &in);
        t_checks++;
        if (strcmp(AL_KIND_NAMES[d.kind], R[i].kind) || strcmp(AL_LEVEL_NAMES[s.shown], R[i].shown)) {
            t_fails++; fprintf(stderr, "FAIL review #7 step t=%llu: expected %s shown %s, got %s shown %s\n", (unsigned long long)R[i].t,
                               R[i].kind, R[i].shown, AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown]);
        }
    }
    /* review W5: a threat without a known data_state (not from riskd, e.g. {"level":"NONE"} written by hand) is never
     * taken as confirmed data: DATA_UNAVAILABLE, the last known level stays shown */
    al_init(&s);
    { al_input a = { .have_threat = 1, .level = AL_WATCH, .now_ms = 1000, .threat_update_ms = 1000 };
      al_step(&s, &c, &a);
      al_input b = { .have_threat = 1, .level = AL_NONE, .incomplete = 1, .now_ms = 2000, .threat_update_ms = 2000 };
      al_decision d = al_step(&s, &c, &b);
      t_checks++; if (d.kind != AK_DATA_UNAVAILABLE || s.data_ok || s.shown != AL_WATCH || strcmp(s.data_reason, "THREAT_INCOMPLETE")) {
          t_fails++; fprintf(stderr, "FAIL W5 incomplete threat: got %s shown %s reason %s\n", AL_KIND_NAMES[d.kind], AL_LEVEL_NAMES[s.shown], s.data_reason); }
      al_state s2; al_init(&s2);
      d = al_step(&s2, &c, &b);
      t_checks++; if (d.kind != AK_DATA_UNAVAILABLE || s2.data_ok) { t_fails++; fprintf(stderr, "FAIL W5 incomplete first threat: got %s\n", AL_KIND_NAMES[d.kind]); } }
    test_alert_resume(&c);
}
