/* hazardd look-ahead window: when to fetch a new window (pure, no I/O; unit-tested in tests/test_winpolicy.c).
 *
 * hazardd fetches hazard data only for a section of the planned route around the vehicle ([win_start, win_end], km along
 * the route, see corr_window). Expected behaviour:
 *   - refresh when the vehicle is OUTSIDE the window (behind it or past it);
 *   - refresh when it is within margin_km of the window start, unless the window starts at the route start (turning back);
 *   - refresh when it is within margin_km of the window end, or past the window middle, unless the window ends at the
 *     route end (driving on: keeps at least half the look-ahead ahead of the vehicle; the previous rule);
 *   - refresh after a position JUMP of more than jump_km between two reads (GPS jump, demo loop restart, route restart);
 *   - never when the progress is unknown (< 0);
 *   - the first position and every jump count only when CONFIRMED by confirm_reads consecutive reads agreeing (within jump_km) on the new position;
 *     a single glitch that flips back is ignored. Edge/outside checks use the last trusted position;
 *   - RATE LIMIT: a needed refresh stays pending until min_interval_s have passed since the last attempt (any refresh),
 *     and at most max_refreshes window refreshes start in any window_s seconds. A GPS glitch therefore cannot hammer
 *     the Worker, while a real move (turning back, demo loop restart) is followed within one read.
 * The margin is capped at half the distance kept behind the vehicle (back_km), so a fresh window never re-triggers itself. */
#ifndef KAHUOLA_WINPOLICY_H
#define KAHUOLA_WINPOLICY_H
#include <time.h>

#define WIN_MAX_HIST 32
typedef struct { double margin_km, jump_km, back_km; int confirm_reads, min_interval_s, max_refreshes, window_s; } win_policy;
typedef struct { double last_p, cand_p; int cand_n, pending; const char *reason; time_t hist[WIN_MAX_HIST]; int nhist; } win_track;

void win_init(win_track *t);
/* p: progress along the route (km, < 0 unknown); window [ws, we] valid when have_window. Returns 1 when a window refresh
 * should start now and sets *why to the reason. */
int win_check(win_track *t, const win_policy *pol, double p, int have_window, double ws, double we, double route_len,
              time_t now, time_t last_attempt, const char **why);
/* Trusted (confirmed) progress, km; < 0 until confirmed. Windows must be placed around this, not the raw reading. */
double win_trusted(const win_track *t);
/* After every refresh attempt: window_triggered = 1 if win_check asked for it (counts towards max_refreshes). */
void win_done(win_track *t, time_t now, int window_triggered);
#endif
