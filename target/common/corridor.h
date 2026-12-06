/* corridor — route polyline -> set of 1° tiles within radius_km, plus random padding tiles.
 * Tile id "<lonFloor>_<latFloor>" (worker/docs/CONTRACT.md §1). Pure functions except the RNG source. */
#ifndef CORRIDOR_H
#define CORRIDOR_H
#include <stddef.h>

#define CORR_MAX_POINTS 4096
#define CORR_MAX_TILES  64          /* Worker limit per request */

typedef struct { double lat, lon; } corr_pt;
typedef struct { int lon, lat; } corr_tile;
typedef struct { int n; corr_tile t[CORR_MAX_TILES]; int truncated; } corr_tiles;

/* Route file: one "lat,lon" per line; '#' comments and blank lines ignored. Returns point count or -1. */
int corr_load_route(const char *path, corr_pt *pts, int max);
/* Tiles touched by circles of radius_km around the route (sampled every <= 5 km). */
void corr_tiles_for_route(const corr_pt *pts, int n, double radius_km, corr_tiles *out);
/* Adds up to `count` padding tiles chosen at random from the ring 1..3 tiles around the corridor.
 * rnd(n) must return a uniform value in [0, n). */
void corr_add_padding(corr_tiles *ts, int count, unsigned (*rnd)(unsigned n));
/* Shuffles tile order so the request does not reveal the route direction. */
void corr_shuffle(corr_tiles *ts, unsigned (*rnd)(unsigned n));
/* "-122_37,-121_37,..." into buf. Returns length or -1 if too small. */
int corr_format(const corr_tiles *ts, char *buf, size_t len);
/* Look-ahead window for long routes: tiles for the route section [progress_km - back_km, progress_km + ahead_km].
 * If that needs more than max_tiles, ahead_km is reduced (in 10 % steps, never below 20 km) until it fits.
 * Returns the ahead distance actually used; *win_start / *win_end get the window in km along the route. */
double corr_window(const corr_pt *pts, int n, double progress_km, double back_km, double ahead_km, double radius_km,
                   int max_tiles, corr_tiles *out, double *win_start, double *win_end);
double corr_route_len_km(const corr_pt *pts, int n);
/* Great-circle distance in km. */
double corr_dist_km(corr_pt a, corr_pt b);
#endif
