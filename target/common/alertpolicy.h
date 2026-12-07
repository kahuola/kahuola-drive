/* alertpolicy — what alertd shows and when (Kahu Ola Drive, M4). Pure: no I/O, no clock reads (time is an input).
 *
 *   ESCALATION       level rises                       -> immediately; cancels a pending de-escalation
 *   DEESCALATION     level falls and stays lower        -> after hold_ms (highest level seen during the hold wins)
 *   ALL_CLEAR        de-escalation to NONE              -> after hold_ms
 *   (suppressed)     same level again                   -> no alert; content changes are a silent UPDATE
 *   REMINDER         WARNING/EVACUATE still active      -> every reminder_ms
 *   DATA_UNAVAILABLE riskd says UNKNOWN, or riskd silent > threat_timeout_ms -> immediately; last known level stays shown
 *   DATA_RESTORED    data back                          -> immediately; a lower level still goes through the hold (escalation outranks it)
 *   DATA_STALE       threat known but hazard data stale -> notice, level unchanged
 *
 * Restart: alerts are numbered 1, 2, ... (alerts_raised) within an epoch. al_resume() lets a restarted alertd continue as
 * the uninterrupted alertd would have: same epoch and numbering, the level shown, data state, a pending de-escalation with
 * its highest level, and the time of the last alert (reminders). How much of a pending hold had passed is not known, so
 * the hold restarts in full at the restart: a level is never lowered earlier than without the restart, possibly later.
 * Escalation stays immediate. A restart by itself raises no alert.
 */
#ifndef ALERTPOLICY_H
#define ALERTPOLICY_H
#include <stdint.h>

typedef enum { AL_NONE = 0, AL_ADVISORY, AL_WATCH, AL_WARNING, AL_EVACUATE } al_level;
extern const char *const AL_LEVEL_NAMES[5];

typedef enum {
    AK_NOTHING = 0,          /* nothing to publish */
    AK_UPDATE,               /* silent content update (no alert, no sound) */
    AK_INITIAL, AK_ESCALATION, AK_DEESCALATION, AK_ALL_CLEAR, AK_REMINDER,
    AK_DATA_UNAVAILABLE, AK_DATA_RESTORED, AK_DATA_STALE,
} al_kind;
extern const char *const AL_KIND_NAMES[];

typedef enum { AP_INFO = 0, AP_CAUTION, AP_URGENT } al_priority;
extern const char *const AL_PRIORITY_NAMES[3];

typedef struct {
    int have_threat;               /* a threat section from riskd exists */
    int unknown;                   /* riskd level == UNKNOWN */
    al_level level;                /* valid if !unknown */
    char reason[48];               /* riskd reason */
    int stale;                     /* data_state == "stale" */
    int incomplete;                /* threat lacks a known data_state (not written by riskd): treated as unavailable (review W5) */
    char top_id[96];               /* top hazard id ("" if none) */
    char route_status[32];
    uint64_t threat_update_ms;     /* monotonic time riskd last wrote the threat (any write, heartbeat included) */
    uint64_t now_ms;               /* monotonic now */
} al_input;

typedef struct {
    uint64_t hold_ms, reminder_ms, threat_timeout_ms;
} al_config;

typedef struct {
    int started;
    al_level shown;                /* level currently shown to the driver */
    int data_ok;                   /* 0 = data unavailable (shown level is "last known") */
    char data_reason[48];
    int stale;
    int pending; al_level pending_level; uint64_t pending_since_ms;
    uint64_t last_alert_ms;
    char last_reason[48], last_top[96], last_route[32];
    uint32_t alerts_raised;
    uint64_t epoch;                /* identifies this numbering (alertd: its start time, or its predecessor's epoch) */
} al_state;

/* What a restarted alertd takes over from the alert section its predecessor published. */
typedef struct {
    uint64_t epoch; uint32_t last_id;
    al_level shown; int data_ok, stale;
    int pending; al_level pending_level;   /* "pending_deescalation" */
    uint64_t last_alert_ms;                /* monotonic time of the last raised alert (newest "recent" entry); 0 = unknown */
    char reason[48], data_reason[48];
} al_resume_info;

typedef struct {
    al_kind kind;
    al_priority priority;
    int sound;
    int is_alert;                  /* counts as a raised alert */
} al_decision;

void al_init(al_state *s);
/* After al_init, before the first al_step: continue from a previous alertd's alert (see "Restart" above). now_ms: monotonic. */
void al_resume(al_state *s, const al_resume_info *r, uint64_t now_ms);
int al_kind_from_name(const char *name, al_kind *out);      /* 0 ok */
/* Feed one observation (on every threat change and on a periodic tick). */
al_decision al_step(al_state *s, const al_config *c, const al_input *in);
int al_level_from_name(const char *name, al_level *out);   /* 0 ok; "UNKNOWN" -> -1 */
#endif
