/* summary — validates a kahuola.hazards/1 bundle and extracts what hazardd publishes on /dev/kahuola. */
#ifndef SUMMARY_H
#define SUMMARY_H
#include <stddef.h>

#define SUM_KINDS 6
#define SUM_SOURCES 12
extern const char *const SUM_KIND_NAMES[SUM_KINDS];   /* fire, fire_perimeter, smoke, weather_alert, aqi, fire_report */

typedef struct {
    char schema[32], mode[16], generated[40];
    int ntiles, features, max_severity;
    int by_kind[SUM_KINDS];
    int nsources;
    char src_name[SUM_SOURCES][12], src_status[SUM_SOURCES][12];
    char event[65];               /* recorded past event id (bundle "event.id"), "" for live data and the Dec 2 fixtures */
} bundle_summary;

/* 0 = valid bundle, otherwise a negative code; err gets a short reason. */
int summarize_bundle(const char *js, size_t len, bundle_summary *s, char *err, size_t errlen);
/* 1 if id is a valid event id: 1-64 characters [a-z0-9-]. */
int summary_event_id_ok(const char *id);
/* 0 if the bundle is the one configured: same mode and same event ("" = none). Otherwise -1 and err says why
 * (a bundle or cache from another scenario is never used). */
int summary_matches(const bundle_summary *s, const char *mode, const char *event, char *err, size_t errlen);
/* Appends `"by_kind":{...},"sources":{...}` style JSON fragments; returns bytes written or -1. */
int summary_json(const bundle_summary *s, char *buf, size_t len);
#endif
