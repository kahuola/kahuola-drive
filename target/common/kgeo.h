/* kgeo — small-scale geometry for riskd/hazardd (pure, deterministic, host-testable).
 * Distances use a local equirectangular projection around a reference point (error < 1 % within ~300 km). */
#ifndef KGEO_H
#define KGEO_H
#include <stddef.h>

typedef struct { double lon, lat; } kg_pt;                 /* degrees */
typedef struct { int n; const kg_pt *p; } kg_ring;          /* closed ring (first == last) or polyline */

double kg_dist_km(kg_pt a, kg_pt b);                         /* great-circle */
/* Distance from p to segment a-b, in km (local projection around p). */
double kg_seg_dist_km(kg_pt p, kg_pt a, kg_pt b, double *t_out);
int    kg_in_ring(kg_pt p, kg_ring r);
/* Distance between segments a-b and c-d in km (local projection around a); 0 if they cross. *t_out = parameter on a-b. */
double kg_segseg_dist_km(kg_pt a, kg_pt b, kg_pt c, kg_pt d, double *t_out);                       /* ray casting, boundary counts as either */
/* Polygon = rings[0] outer, rings[1..] holes. 0 if p is inside, else distance to the nearest edge. */
double kg_poly_dist_km(kg_pt p, const kg_ring *rings, int nrings);
/* Bbox [w,s,e,n] expanded by km contains p? (cheap prefilter) */
int    kg_bbox_near(const double bbox[4], kg_pt p, double km);

/* ---- polylines (routes) ---- */
double kg_line_len_km(const kg_pt *pts, int n);
/* Projects p onto the polyline; returns km from the start of the closest point; *off_km = distance to the line.
 * Only segments whose start lies in [from_km, to_km] are considered (to_km < 0 = no limit). */
double kg_line_locate(const kg_pt *pts, int n, kg_pt p, double from_km, double to_km, double *off_km);
/* Point at distance km along the polyline (clamped). */
kg_pt  kg_line_at(const kg_pt *pts, int n, double km);
/* Sub-polyline between a_km and b_km into out (max outmax points). Returns point count. */
int    kg_line_slice(const kg_pt *pts, int n, double a_km, double b_km, kg_pt *out, int outmax);
#endif
