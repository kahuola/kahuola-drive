#include "summary.h"
#include "kjson.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

const char *const SUM_KIND_NAMES[SUM_KINDS] = { "fire", "fire_perimeter", "smoke", "weather_alert", "aqi", "fire_report" };

/* Worker-supplied strings copied into the hazards status JSON: keep [A-Za-z0-9_.:+-] only, so a truncated escape or a quote
 * can never make that JSON invalid (release review U4). */
static void safe_chars(char *v) {
    for (; *v; v++)
        if (!((*v >= 'a' && *v <= 'z') || (*v >= 'A' && *v <= 'Z') || (*v >= '0' && *v <= '9') || strchr("_.:+-", *v))) *v = '_';
}

int summarize_bundle(const char *js, size_t len, bundle_summary *s, char *err, size_t errlen) {
    memset(s, 0, sizeof *s);
    s->max_severity = -1;
    kj_tok *t = NULL;
    int n = kj_parse_alloc(js, len, &t);
    if (n <= 0) { snprintf(err, errlen, "invalid JSON (%d)", n); return -1; }
    int rc = 0;
    if (t[0].type != KJ_OBJECT) { snprintf(err, errlen, "not an object"); rc = -2; goto out; }
    kj_str(js, t, kj_get(js, t, 0, "schema"), s->schema, sizeof s->schema);
    if (strcmp(s->schema, "kahuola.hazards/1")) { snprintf(err, errlen, "unexpected schema '%s'", s->schema); rc = -3; goto out; }
    kj_str(js, t, kj_get(js, t, 0, "mode"), s->mode, sizeof s->mode);
    kj_str(js, t, kj_get(js, t, 0, "generated"), s->generated, sizeof s->generated);
    int ev = kj_get(js, t, 0, "event");
    if (ev >= 0) {
        if (t[ev].type == KJ_OBJECT) kj_str(js, t, kj_get(js, t, ev, "id"), s->event, sizeof s->event);
        if (!summary_event_id_ok(s->event)) { snprintf(err, errlen, "invalid event id"); s->event[0] = 0; rc = -5; goto out; }
    }
    int tiles = kj_get(js, t, 0, "tiles");
    s->ntiles = (tiles >= 0 && t[tiles].type == KJ_ARRAY) ? t[tiles].size : 0;

    int src = kj_get(js, t, 0, "sources");
    if (src >= 0 && t[src].type == KJ_OBJECT) {
        int j = src + 1;
        for (int k = 0; k < t[src].size && s->nsources < SUM_SOURCES; k++) {
            int v = j + 1;
            kj_str(js, t, j, s->src_name[s->nsources], sizeof s->src_name[0]);
            kj_str(js, t, kj_get(js, t, v, "status"), s->src_status[s->nsources], sizeof s->src_status[0]);
            s->nsources++;
            j = kj_skip(t, v);
        }
    }

    int feats = kj_get(js, t, 0, "features");
    if (feats < 0 || t[feats].type != KJ_ARRAY) { snprintf(err, errlen, "missing features"); rc = -4; goto out; }
    s->features = t[feats].size;
    int f = feats + 1;
    for (int k = 0; k < t[feats].size; k++) {
        int props = kj_get(js, t, f, "properties");
        int kind = kj_get(js, t, props, "kind");
        for (int q = 0; q < SUM_KINDS; q++) if (kj_eq(js, t, kind, SUM_KIND_NAMES[q])) { s->by_kind[q]++; break; }
        int sev = (int)kj_num(js, t, kj_get(js, t, props, "severity"), -1);
        if (sev > s->max_severity) s->max_severity = sev;
        f = kj_skip(t, f);
    }
out:
    safe_chars(s->generated);
    for (int q = 0; q < s->nsources; q++) { safe_chars(s->src_name[q]); safe_chars(s->src_status[q]); }
    free(t);
    return rc;
}

int summary_event_id_ok(const char *id) {
    size_t n = id ? strlen(id) : 0;
    if (n < 1 || n > 64) return 0;
    for (size_t i = 0; i < n; i++) if (!((id[i] >= 'a' && id[i] <= 'z') || (id[i] >= '0' && id[i] <= '9') || id[i] == '-')) return 0;
    return 1;
}

int summary_matches(const bundle_summary *s, const char *mode, const char *event, char *err, size_t errlen) {
    if (strcmp(s->mode, mode)) { snprintf(err, errlen, "bundle mode '%s', configured '%s'", s->mode, mode); return -1; }
    if (strcmp(s->event, event ? event : "")) { snprintf(err, errlen, "bundle event '%s', configured '%s'", s->event, event ? event : ""); return -1; }
    return 0;
}

int summary_json(const bundle_summary *s, char *buf, size_t len) {
    size_t o = 0; int w;
#define PUT(...) do { w = snprintf(buf + o, len - o, __VA_ARGS__); if (w < 0 || (size_t)w >= len - o) return -1; o += (size_t)w; } while (0)
    if (s->event[0]) PUT("\"event\":\"%s\",", s->event);   /* [a-z0-9-] only (summarize_bundle rejects anything else) */
    PUT("\"generated\":\"%s\",\"bundle_mode\":\"%s\",\"tiles\":%d,\"features\":%d,\"max_severity\":%d,\"by_kind\":{",
        s->generated, s->mode, s->ntiles, s->features, s->max_severity);
    for (int q = 0; q < SUM_KINDS; q++) PUT("%s\"%s\":%d", q ? "," : "", SUM_KIND_NAMES[q], s->by_kind[q]);
    PUT("},\"sources\":{");
    for (int q = 0; q < s->nsources; q++) PUT("%s\"%s\":\"%s\"", q ? "," : "", s->src_name[q], s->src_status[q]);
    PUT("}");
#undef PUT
    return (int)o;
}
