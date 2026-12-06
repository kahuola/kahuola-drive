/* hazardd window refresh policy (common/winpolicy.h). Expected behaviour written before the implementation.
 * A small simulation: one progress read per second (as hazardd's loop), a window refresh recentres the window at
 * [p - back, p + ahead] clipped to the route (corr_window without the tile shrink), periodic refresh every 300 s.
 * "Uncovered seconds" = seconds the vehicle was outside the fetched window (riskd would report missing data). */
#include "../common/winpolicy.h"
#include <math.h>
#include <stdio.h>

extern int t_fails, t_checks;
#define CHECK(c) do { t_checks++; if (!(c)) { t_fails++; fprintf(stderr, "FAIL %s:%d: %s (win_refreshes %d, uncovered %d, max run %d)\n", __FILE__, __LINE__, #c, s.win_refreshes, s.uncovered, s.max_uncovered_run); } } while (0)

static const win_policy POL = { .margin_km = 10, .jump_km = 20, .back_km = 20, .confirm_reads = 2, .min_interval_s = 10, .max_refreshes = 12, .window_s = 600 };
#define ROUTE 304.0

typedef struct { win_track t; double ws, we; int have, period; time_t last_attempt, next_periodic; int refreshes, win_refreshes, uncovered, max_uncovered_run, run; } sim;

static int PERIOD = 100000;   /* routine refresh off: the policy alone; one scenario uses hazardd's 300 s */
static void sim_init(sim *s) { win_init(&s->t); s->have = 0; s->period = PERIOD; s->last_attempt = -100000; s->next_periodic = 0; s->refreshes = s->win_refreshes = s->uncovered = s->max_uncovered_run = s->run = 0; }
static void sim_refresh(sim *s, double p, time_t now, int win) {
    if (win_trusted(&s->t) >= 0) p = win_trusted(&s->t);       /* as hazardd: the window goes around the trusted position */
    if (p < 0) p = 0;
    s->ws = p - 20 < 0 ? 0 : p - 20; s->we = p + 250 > ROUTE ? ROUTE : p + 250; s->have = 1;
    s->last_attempt = now; s->next_periodic = now + s->period; s->refreshes++; s->win_refreshes += win;
    win_done(&s->t, now, win);
}
static void sim_step(sim *s, double p, time_t now) {
    const char *why = 0;
    if (win_check(&s->t, &POL, p, s->have, s->ws, s->we, ROUTE, now, s->last_attempt, &why)) sim_refresh(s, p, now, 1);
    else if (now >= s->next_periodic) sim_refresh(s, p, now, 0);
    int out = s->have && p >= 0 && (p < s->ws - 1e-9 || p > s->we + 1e-9);
    s->uncovered += out; s->run = out ? s->run + 1 : 0; if (s->run > s->max_uncovered_run) s->max_uncovered_run = s->run;
}

void test_winpolicy(void) {
    sim s; time_t t;
    const double v = 100.0 / 3600;                 /* 100 km/h in km/s */

    /* 0. unknown progress: never; start/end of the route are not edges */
    sim_init(&s); sim_refresh(&s, 0, 0, 0);
    const char *why = 0;
    CHECK(!win_check(&s.t, &POL, -1, 1, 0, 250, ROUTE, 100, 0, &why));
    CHECK(!win_check(&s.t, &POL, 5, 1, 0, 250, ROUTE, 100, 0, &why));           /* near the start of a window that starts at km 0 */
    win_init(&s.t);
    CHECK(!win_check(&s.t, &POL, 300, 1, 54, ROUTE, ROUTE, 100, 0, &why));      /* near the end of a window that ends at the route end */

    /* 1. normal forward drive, 0 -> 304 km: never uncovered, few refreshes (the previous "middle" rule) */
    sim_init(&s); sim_refresh(&s, 0, 0, 0);
    for (t = 1; t <= (time_t)(ROUTE / v); t++) sim_step(&s, t * v, t);
    CHECK(s.uncovered == 0);
    CHECK(s.win_refreshes >= 1 && s.win_refreshes <= 3);

    /* 2. turning back along the route: forward to km 150, then back to km 0 */
    sim_init(&s); sim_refresh(&s, 0, 0, 0);
    double p = 0;
    for (t = 1; p < 150; t++) { p += v; sim_step(&s, p, t); }
    int before = s.win_refreshes;
    for (; p > 0; t++) { p -= v; sim_step(&s, p < 0 ? 0 : p, t); }
    CHECK(s.uncovered == 0);                                                     /* refreshed before leaving the window */
    CHECK(s.win_refreshes - before >= 1 && s.win_refreshes - before <= 16);      /* about one per margin (10 km), not more */

    /* 3. jump to the start of the route (e.g. route restarted) from km 200 */
    sim_init(&s); sim_refresh(&s, 0, 0, 0);
    for (t = 1, p = 0; p < 200; t++) { p += v; sim_step(&s, p, t); }
    sim_step(&s, 0, t); sim_step(&s, 0, t + 1);
    CHECK(s.max_uncovered_run <= 1);                                             /* refreshed on the confirming read */
    win_init(&s.t);   /* a jump inside the window still refreshes once (position not trusted) */
    sim_init(&s); sim_refresh(&s, 100, 0, 0);
    sim_step(&s, 100, 49); sim_step(&s, 100, 50); int r0 = s.win_refreshes; sim_step(&s, 125, 51); sim_step(&s, 125, 52);
    CHECK(s.win_refreshes == r0 + 1);

    /* 4. demo loop restart: replay x60 (1.67 km/s), 0 -> 304 -> jump to 0, three loops */
    sim_init(&s); sim_refresh(&s, 0, 0, 0);
    t = 0;
    for (int loop = 0; loop < 3; loop++) for (p = 0; p <= ROUTE; p += 100.0 * 60 / 3600) sim_step(&s, p, ++t);
    CHECK(s.max_uncovered_run <= 1);                                             /* at most the restart tick itself */
    CHECK(s.win_refreshes <= 3 * 3);

    /* 5. oscillating around the window start edge (stop-and-go, GPS noise +-2 km for 10 min) */
    sim_init(&s); sim_refresh(&s, 100, 0, 0);                                    /* window [80, 350] */
    for (t = 1; t <= 600; t++) sim_step(&s, 90 + ((t & 1) ? 2 : -2), t);
    CHECK(s.win_refreshes <= 1);                                                 /* the first crossing recentres; then quiet */
    CHECK(s.uncovered == 0);

    /* 6. GPS glitch alternating between km 50 and km 250 every second for 10 min: never confirmed, no window refresh */
    sim_init(&s); sim_refresh(&s, 50, 0, 0);
    for (t = 1; t <= 600; t++) sim_step(&s, (t & 1) ? 250 : 50, t);
    CHECK(s.win_refreshes == 0);
    /* 7. slow glitch: position flips between km 50 and km 250 every 3 s (confirmed each time) for 10 min: rate-limited */
    sim_init(&s); sim_refresh(&s, 50, 0, 0);
    for (t = 1; t <= 600; t++) sim_step(&s, ((t / 3) & 1) ? 250 : 50, t);
    CHECK(s.win_refreshes <= 12);
    for (t = 601; t <= 1200; t++) sim_step(&s, ((t / 3) & 1) ? 250 : 50, t);
    CHECK(s.win_refreshes <= 24);                                                /* the cap holds over every 10 min */
    /* 8. realistic: routine refresh every 300 s as well, turning back: never uncovered */
    PERIOD = 300; sim_init(&s); sim_refresh(&s, 0, 0, 0);
    for (t = 1, p = 0; p < 150; t++) { p += v; sim_step(&s, p, t); }
    for (; p > 0; t++) { p -= v; sim_step(&s, p < 0 ? 0 : p, t); }
    CHECK(s.uncovered == 0);
    PERIOD = 100000;
    printf("  window policy: forward, turn back, jump, demo loop restart, edge oscillation, fast and slow GPS glitch\n");
}
