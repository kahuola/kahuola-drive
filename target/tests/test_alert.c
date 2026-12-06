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
}
