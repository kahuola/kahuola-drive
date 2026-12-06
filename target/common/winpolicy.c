/* hazardd look-ahead window refresh policy. Behaviour: see winpolicy.h; tests: tests/test_winpolicy.c. */
#include "winpolicy.h"
#include <math.h>
#include <string.h>

void win_init(win_track *t) { memset(t, 0, sizeof *t); t->last_p = -1; t->cand_p = -1; }

static int recent_refreshes(const win_track *t, const win_policy *pol, time_t now) {
    int n = 0;
    for (int i = 0; i < t->nhist; i++) if (now - t->hist[i] < pol->window_s) n++;
    return n;
}

int win_check(win_track *t, const win_policy *pol, double p, int have_window, double ws, double we, double route_len,
              time_t now, time_t last_attempt, const char **why) {
    if (p < 0 || !isfinite(p)) return 0;
    const char *r = NULL;
    /* trusted position: follow small moves; a jump must be confirmed by confirm_reads consecutive agreeing reads */
    if (t->last_p < 0 || fabs(p - t->last_p) > pol->jump_km) {        /* first position, or a jump: confirm it */
        if (t->cand_n > 0 && fabs(p - t->cand_p) <= pol->jump_km) t->cand_n++;
        else { t->cand_p = p; t->cand_n = 1; }
        if (t->cand_n < (pol->confirm_reads > 1 ? pol->confirm_reads : 1)) goto rate;   /* not trusted yet */
        r = t->last_p < 0 ? NULL : "position jump";
        t->last_p = p; t->cand_n = 0;
    } else { t->last_p = p; t->cand_n = 0; }
    if (have_window && !r) {
        double m = pol->margin_km, half_back = pol->back_km / 2;
        if (m > half_back) m = half_back;                      /* a fresh window never re-triggers itself */
        double tp = t->last_p > route_len ? route_len : t->last_p;   /* progress cannot pass the route end */
        const double eps = 0.05;                                      /* km: rounding */
        int at_start = ws <= 0.5, at_end = we >= route_len - 0.5;
        if (tp < ws - eps || tp > we + eps) r = "outside the window";
        else if (!at_start && tp < ws + m) r = "near the window start";
        else if (!at_end && tp > we - m) r = "near the window end";
        else if (!at_end && tp > ws + (we - ws) / 2) r = "past the window middle";
    }
    if (r) { t->pending = 1; t->reason = r; }
rate:
    if (!t->pending || !have_window) return 0;
    if (now - last_attempt < pol->min_interval_s) return 0;
    if (recent_refreshes(t, pol, now) >= pol->max_refreshes) return 0;
    if (why) *why = t->reason;
    return 1;
}

double win_trusted(const win_track *t) { return t->last_p; }

void win_done(win_track *t, time_t now, int window_triggered) {
    t->pending = 0;                                            /* any refresh recomputes the window around the vehicle */
    if (!window_triggered) return;
    if (t->nhist == WIN_MAX_HIST) { memmove(t->hist, t->hist + 1, sizeof t->hist[0] * (WIN_MAX_HIST - 1)); t->nhist--; }
    t->hist[t->nhist++] = now;
}
