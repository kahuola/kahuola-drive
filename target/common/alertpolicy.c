#include "alertpolicy.h"
#include <stdio.h>
#include <string.h>

const char *const AL_LEVEL_NAMES[5] = { "NONE", "ADVISORY", "WATCH", "WARNING", "EVACUATE" };
const char *const AL_KIND_NAMES[] = { "NOTHING", "UPDATE", "INITIAL", "ESCALATION", "DEESCALATION", "ALL_CLEAR", "REMINDER",
                                      "DATA_UNAVAILABLE", "DATA_RESTORED", "DATA_STALE" };
const char *const AL_PRIORITY_NAMES[3] = { "info", "caution", "urgent" };

int al_level_from_name(const char *n, al_level *out) {
    for (int i = 0; i < 5; i++) if (!strcmp(n, AL_LEVEL_NAMES[i])) { *out = (al_level)i; return 0; }
    return -1;
}

void al_init(al_state *s) { memset(s, 0, sizeof *s); s->data_ok = 1; }

int al_kind_from_name(const char *n, al_kind *out) {
    for (int i = 0; i <= AK_DATA_STALE; i++) if (!strcmp(n, AL_KIND_NAMES[i])) { *out = (al_kind)i; return 0; }
    return -1;
}

void al_resume(al_state *s, const al_resume_info *r, uint64_t now_ms) {
    s->started = 1;
    s->epoch = r->epoch; s->alerts_raised = r->last_id;
    s->shown = r->shown; s->data_ok = r->data_ok ? 1 : 0; s->stale = r->stale ? 1 : 0;
    snprintf(s->data_reason, sizeof s->data_reason, "%s", s->data_ok ? "" : r->data_reason);
    snprintf(s->last_reason, sizeof s->last_reason, "%s", r->reason);
    /* a pending de-escalation: its start is not known -> the full hold from now (later, never earlier) */
    s->pending = r->pending && s->data_ok && r->pending_level < r->shown;
    s->pending_level = s->pending ? r->pending_level : AL_NONE; s->pending_since_ms = now_ms;
    /* reminders count from the last raised alert; unknown or implausible -> now */
    s->last_alert_ms = r->last_alert_ms && r->last_alert_ms <= now_ms ? r->last_alert_ms : now_ms;
}

static al_priority level_priority(al_level l) { return l >= AL_WARNING ? AP_URGENT : l == AL_WATCH ? AP_CAUTION : AP_INFO; }
static int level_sound(al_level l) { return l >= AL_WATCH; }

static al_decision raise(al_state *s, const al_input *in, al_kind k, al_priority p, int sound) {
    s->alerts_raised++;
    s->last_alert_ms = in->now_ms;
    return (al_decision){ k, p, sound, 1 };
}

static void remember(al_state *s, const al_input *in) {
    snprintf(s->last_reason, sizeof s->last_reason, "%s", in->reason);
    snprintf(s->last_top, sizeof s->last_top, "%s", in->top_id);
    snprintf(s->last_route, sizeof s->last_route, "%s", in->route_status);
}

al_decision al_step(al_state *s, const al_config *c, const al_input *in) {
    al_decision none = { AK_NOTHING, AP_INFO, 0, 0 };

    /* 1. Is usable threat data available? */
    const char *unavail = NULL;
    if (!in->have_threat) unavail = "RISKD_NOT_RUNNING";
    else if (in->now_ms > in->threat_update_ms && in->now_ms - in->threat_update_ms > c->threat_timeout_ms) unavail = "RISKD_SILENT";
    else if (in->incomplete) unavail = "THREAT_INCOMPLETE";
    else if (in->unknown) unavail = in->reason[0] ? in->reason : "UNKNOWN";

    if (!s->started) {
        s->started = 1;
        remember(s, in);
        if (unavail) {
            s->data_ok = 0; snprintf(s->data_reason, sizeof s->data_reason, "%s", unavail);
            return raise(s, in, AK_DATA_UNAVAILABLE, AP_CAUTION, 1);
        }
        s->shown = in->level; s->stale = in->stale;
        return raise(s, in, AK_INITIAL, s->shown >= AL_ADVISORY ? level_priority(s->shown) : AP_INFO, level_sound(s->shown));
    }

    if (unavail) {                                         /* 2. data unavailable: keep last known level visible */
        s->pending = 0;
        if (s->data_ok) {
            s->data_ok = 0; snprintf(s->data_reason, sizeof s->data_reason, "%s", unavail);
            remember(s, in);
            return raise(s, in, AK_DATA_UNAVAILABLE, AP_CAUTION, 1);
        }
        if (strcmp(s->data_reason, unavail)) { snprintf(s->data_reason, sizeof s->data_reason, "%s", unavail); return (al_decision){ AK_UPDATE, AP_CAUTION, 0, 0 }; }
        return none;
    }

    if (!s->data_ok) {                                     /* 3. data restored */
        al_level prev = s->shown;
        s->data_ok = 1; s->data_reason[0] = 0; s->pending = 0; s->stale = in->stale;
        remember(s, in);
        if (in->level > prev) { s->shown = in->level; return raise(s, in, AK_ESCALATION, level_priority(in->level), level_sound(in->level)); }
        /* Lower than the last known level: a brief data gap must not skip the de-escalation hold. Keep the last known
         * level and start the hold now (the normal de-escalation path then lowers it). */
        if (in->level < prev) { s->pending = 1; s->pending_level = in->level; s->pending_since_ms = in->now_ms; }
        return raise(s, in, AK_DATA_RESTORED, AP_INFO, 0);
    }

    if (in->level > s->shown) {                            /* 4. escalation: immediate */
        s->shown = in->level; s->pending = 0; s->stale = in->stale;
        remember(s, in);
        return raise(s, in, AK_ESCALATION, level_priority(in->level), level_sound(in->level));
    }

    if (in->level < s->shown) {                            /* 5. de-escalation: hold */
        if (!s->pending) { s->pending = 1; s->pending_level = in->level; s->pending_since_ms = in->now_ms; }
        else if (in->level > s->pending_level) s->pending_level = in->level;   /* highest level seen during the hold */
        if (in->now_ms - s->pending_since_ms >= c->hold_ms) {
            s->shown = s->pending_level; s->pending = 0; s->stale = in->stale;
            remember(s, in);
            return s->shown == AL_NONE ? raise(s, in, AK_ALL_CLEAR, AP_INFO, 0) : raise(s, in, AK_DEESCALATION, AP_INFO, 0);
        }
        return none;
    }

    s->pending = 0;                                        /* 6. same level */
    if (in->stale && !s->stale) { s->stale = 1; remember(s, in); return raise(s, in, AK_DATA_STALE, AP_CAUTION, 0); }
    if (!in->stale && s->stale) { s->stale = 0; remember(s, in); return (al_decision){ AK_UPDATE, AP_INFO, 0, 0 }; }
    if (s->shown >= AL_WARNING && in->now_ms - s->last_alert_ms >= c->reminder_ms)   /* 7. reminder */
        return raise(s, in, AK_REMINDER, AP_URGENT, 1);
    if (strcmp(s->last_reason, in->reason) || strcmp(s->last_top, in->top_id) || strcmp(s->last_route, in->route_status)) {
        remember(s, in);
        return (al_decision){ AK_UPDATE, level_priority(s->shown), 0, 0 };   /* repeat suppressed, content refreshed */
    }
    return none;
}
