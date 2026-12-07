/* Browser glue for the Kahu Ola decision core (site "Try it live" page).
 * NOT decision code: it only passes inputs to the single source of the rules, target/common/risk.c (with hz.c, kgeo.c,
 * kjson.c), compiled unchanged to WebAssembly, and returns its threat JSON. The input is built like riskd's one-shot
 * evaluation (riskd -a lat,lon): same parameters, speed 90 km/h, risk_json_bounded(..., 3000), no timestamp. The only
 * difference is deliberate: there is no planned route (route NULL), so the core applies the vehicle-distance rules and
 * reports the route as NOT_EVALUATED. */
#include "../../target/common/hz.h"
#include "../../target/common/risk.h"
#include "../../target/common/corridor.h"
#include "../../target/common/alertpolicy.h"
#include "../../target/common/summary.h"
#include "../../target/common/kjson.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef __wasm__
#define EXPORT(name) __attribute__((export_name(name)))
#else
#define EXPORT(name)                     /* native build of the same glue, for the equality tests */
#endif

static hz_set H;
static int loaded;
static char err[128];

EXPORT("kc_alloc") void *kc_alloc(size_t n) { return malloc(n); }
EXPORT("kc_free") void kc_free(void *p) { free(p); }
EXPORT("kc_rules") const char *kc_rules(void) { return RISK_RULES_VERSION; }
EXPORT("kc_error") const char *kc_error(void) { return err; }

/* Loads a Worker bundle (the same JSON hazardd writes to /data/kahuola/hazards.json). 0 = ok. */
EXPORT("kc_load") int kc_load(const char *js, size_t len) {
    if (loaded) { hz_free(&H); loaded = 0; }
    err[0] = 0;
    if (hz_load(&H, js, len, err, sizeof err) != 0) return -1;
    loaded = 1;
    return 0;
}

/* data: 0 fresh, 1 stale, 2 missing (riskd's read_status). now: wall clock, epoch seconds. Returns the JSON length or -1. */
EXPORT("kc_eval") int kc_eval(double lat, double lon, double now, int data, double data_age_s, char *out, size_t cap) {
    risk_input in = { .route = NULL, .route_n = 0, .route_km_hint = -1, .route_id = "", .options = NULL, .noptions = 0,
                      .lookahead_km = 100, .escape_km = 3, .safe_km = 5, .stale_after_s = 900, .off_route_max_km = 5 };
    in.have_pos = 1; in.pos = (kg_pt){ lon, lat }; in.speed_kmh = 90;
    in.hz = loaded ? &H : NULL;
    in.data = loaded ? (data_state)(data < 0 || data > 2 ? DATA_MISSING : data) : DATA_MISSING;
    in.data_age_s = (long)data_age_s; in.now = (time_t)now;
    static risk_output o;
    risk_eval(&in, &o);
    return risk_json_bounded(&o, NULL, out, cap, 3000);
}

/* Tiles to request for a position, chosen by hazardd's own code (target/common/corridor.c): every 1° tile within radius_km
 * (hazardd.conf radius_km = 90: rule reach 80 km + 10 km margin), plus `padding` random tiles from the ring around them,
 * shuffled, so the request is not the visitor's tile. seed: random bits from the browser (crypto.getRandomValues).
 * Writes "-121_47,-120_47,..." to out. Returns its length or -1. The position itself is never part of the request. */
static unsigned rng;
static unsigned rnd(unsigned n) { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return n ? rng % n : 0; }
EXPORT("kc_tiles") int kc_tiles(double lat, double lon, double radius_km, int padding, unsigned seed, char *out, size_t cap) {
    rng = seed ? seed : 0x9e3779b9u;
    corr_pt p = { lat, lon };
    static corr_tiles ts;
    corr_tiles_for_route(&p, 1, radius_km, &ts);
    corr_add_padding(&ts, padding, rnd);
    corr_shuffle(&ts, rnd);
    return corr_format(&ts, out, cap);
}

/* ---- hazards status: hazardd's own acceptance checks and summary (target/common/summary.c) ----
 * A bundle hazardd would reject (not schema kahuola.hazards/1, wrong mode, ...) is rejected here too. On success writes
 * hazardd's summary fields ("generated", "bundle_mode", "tiles", "features", "sources", ...) to out and returns the length;
 * on failure writes the reason to kc_error() and returns -1. */
EXPORT("kc_accept") int kc_accept(const char *js, size_t len, char *out, size_t cap) {
    static bundle_summary s;
    err[0] = 0;
    if (summarize_bundle(js, len, &s, err, sizeof err) != 0 || summary_matches(&s, "live", "", err, sizeof err) != 0) return -1;
    int n = summary_json(&s, out, cap);
    if (n < 0) snprintf(err, sizeof err, "bundle summary too long");
    return n;
}

/* ---- alert section: alertd's policy (target/common/alertpolicy.c, unchanged) ----
 * kc_alert() is alertd's handle() + publish() without the QNX parts: it reads the same snapshot fields (seq,
 * mono_ns.threat, threat.level/reason/data_state/hazards[0].id/route) from a snapshot the page builds like kahuolafs,
 * runs al_step, and writes the alert section in alertd's layout and words. Left out, because they are measurements of
 * the QNX system, not of this page: "deadline_ms" and "deadline" (alertd's deadline counters). The message texts are
 * alertd.c's; site/tests/live.test.mjs fails if they drift apart. */
static const char *LVL_MSG[5][3] = {
    { "No known hazards", "Aucun danger connu", "Sin peligros conocidos" },
    { "Advisory: hazard in the region", "Avis : danger dans la région", "Aviso: peligro en la región" },
    { "Watch: hazard nearby", "Vigilance : danger à proximité", "Vigilancia: peligro cercano" },
    { "Warning: hazard close to you or on your route", "Avertissement : danger proche ou sur votre itinéraire",
      "Advertencia: peligro cercano o en su ruta" },
    { "EVACUATE: leave the area now", "ÉVACUEZ : quittez la zone maintenant", "EVACÚE: salga del área ahora" },
};
static const char *MSG_UNAVAIL[3] = { "Hazard data unavailable - drive with caution", "Données de danger indisponibles - prudence",
                                      "Datos de peligro no disponibles - conduzca con precaución" };
static const char *MSG_STALE[3] = { "Hazard data is out of date", "Les données de danger ne sont pas à jour", "Los datos de peligro no están actualizados" };
static const char *MSG_CLEAR[3] = { "All clear: no known hazards", "Fin d'alerte : aucun danger connu", "Sin alerta: no hay peligros conocidos" };

static al_config AC = { 60000, 300000, 15000 };       /* alertd.conf: deescalate_hold_s 60, reminder_s 300, threat_timeout_s 15 */
static struct {
    al_state pol;
    uint64_t threat_seq;
    char route_id[32], route_label[96], route_status[32];
    al_kind last_kind; al_priority last_prio; int last_sound, last_is_alert;
    struct { uint32_t id; al_kind kind; al_level level; int data_ok, stale; char reason[48]; uint64_t mono_ms; } recent[5];
    int nrecent;
} A;

static int alert_ready;
static uint64_t alert_epochs;                          /* each reset is a new numbering (alertd: a start with a fresh /dev/kahuola) */
EXPORT("kc_alert_reset") void kc_alert_reset(void) { memset(&A, 0, sizeof A); al_init(&A.pol); A.pol.epoch = ++alert_epochs; alert_ready = 1; }   /* = alertd start */

static void remember_alert(uint64_t now_ms) {
    const al_state *s = &A.pol;
    if (A.nrecent == 5) { memmove(&A.recent[0], &A.recent[1], 4 * sizeof A.recent[0]); A.nrecent = 4; }
    A.recent[A.nrecent].id = s->alerts_raised; A.recent[A.nrecent].kind = A.last_kind; A.recent[A.nrecent].level = s->shown;
    A.recent[A.nrecent].data_ok = s->data_ok; A.recent[A.nrecent].stale = s->stale; A.recent[A.nrecent].mono_ms = now_ms;
    snprintf(A.recent[A.nrecent].reason, sizeof A.recent[0].reason, "%s", s->data_ok ? s->last_reason : s->data_reason);
    A.nrecent++;
}

static void json_esc(const char *in, char *out, size_t len) {
    size_t o = 0;
    for (; *in && o + 2 < len; in++) { if (*in == '"' || *in == '\\') out[o++] = '\\'; out[o++] = *in; }
    out[o] = 0;
}

static int publish(uint64_t now_ms, char *buf, size_t cap) {
    const al_state *s = &A.pol;
    int lang_msg_kind = A.last_kind;
    const char *const *msg = !s->data_ok ? MSG_UNAVAIL : lang_msg_kind == AK_ALL_CLEAR ? MSG_CLEAR
                           : (lang_msg_kind == AK_DATA_STALE || (s->stale && s->shown == AL_NONE)) ? MSG_STALE : LVL_MSG[s->shown];
    char rl[200]; json_esc(A.route_label, rl, sizeof rl);
    int n = snprintf(buf, cap,
        "{\"id\":%u,\"epoch\":%llu,\"kind\":\"%s\",\"alert\":%s,\"priority\":\"%s\",\"sound\":%s,\"level\":\"%s\",\"last_known\":%s,"
        "\"data\":\"%s\",\"data_reason\":\"%s\",\"reason\":\"%s\",\"pending_deescalation\":%s%s%s,"
        "\"message\":{\"en\":\"%s\",\"fr\":\"%s\",\"es\":\"%s\"},"
        "\"route\":{\"id\":\"%s\",\"label\":\"%s\",\"status\":\"%s\"},\"threat_seq\":%llu,"
        "\"mono_ms\":%llu}",
        s->alerts_raised, (unsigned long long)s->epoch, AL_KIND_NAMES[A.last_kind], A.last_is_alert ? "true" : "false", AL_PRIORITY_NAMES[A.last_prio],
        A.last_sound ? "true" : "false", AL_LEVEL_NAMES[s->shown], s->data_ok ? "false" : "true",
        !s->data_ok ? "unavailable" : s->stale ? "stale" : "ok", s->data_reason, s->last_reason,
        s->pending ? "\"" : "null", s->pending ? AL_LEVEL_NAMES[s->pending_level] : "", s->pending ? "\"" : "",
        msg[0], msg[1], msg[2], A.route_id, rl, A.route_status, (unsigned long long)A.threat_seq,
        (unsigned long long)now_ms);
    if (n <= 0 || (size_t)n >= cap) return -1;
    n -= 1;                                              /* append "recent":[...] before the closing brace */
    n += snprintf(buf + n, cap - (size_t)n, ",\"recent\":[");
    for (int i = 0; i < A.nrecent && (size_t)n < cap - 200; i++)
        n += snprintf(buf + n, cap - (size_t)n, "%s{\"id\":%u,\"kind\":\"%s\",\"level\":\"%s\",\"data\":\"%s\",\"reason\":\"%s\",\"mono_ms\":%llu}",
                      i ? "," : "", A.recent[i].id, AL_KIND_NAMES[A.recent[i].kind], AL_LEVEL_NAMES[A.recent[i].level],
                      !A.recent[i].data_ok ? "unavailable" : A.recent[i].stale ? "stale" : "ok", A.recent[i].reason,
                      (unsigned long long)A.recent[i].mono_ms);
    n += snprintf(buf + n, cap - (size_t)n, "]}");
    return (size_t)n >= cap ? -1 : n;
}

/* snap: {"seq":N,"mono_ns":{"threat":T},"threat":{...riskd threat...}}; now_ms: the page's monotonic clock.
 * Writes the alert section to out; returns its length, or -1. kc_alert_kind() then tells what al_step decided. */
static al_kind last_decision;
EXPORT("kc_alert_kind") const char *kc_alert_kind(void) { return AL_KIND_NAMES[last_decision]; }
EXPORT("kc_alert") int kc_alert(const char *buf, size_t tot, double now_ms, char *out, size_t cap) {
    if (!alert_ready) kc_alert_reset();
    kj_tok *t; if (kj_parse_alloc(buf, tot, &t) <= 0) return -1;
    uint64_t mono_threat = (uint64_t)kj_num(buf, t, kj_get(buf, t, kj_get(buf, t, 0, "mono_ns"), "threat"), 0);
    int th = kj_get(buf, t, 0, "threat");
    al_input in = { .now_ms = (uint64_t)now_ms };
    char lv[16] = "";
    kj_str(buf, t, kj_get(buf, t, th, "level"), lv, sizeof lv);
    in.have_threat = mono_threat != 0 && lv[0];
    in.threat_update_ms = mono_threat / 1000000ULL;
    if (in.have_threat) {
        in.unknown = al_level_from_name(lv, &in.level) != 0;
        kj_str(buf, t, kj_get(buf, t, th, "reason"), in.reason, sizeof in.reason);
        int ds = kj_get(buf, t, th, "data_state");
        in.stale = kj_eq(buf, t, ds, "stale");
        in.incomplete = !(in.stale || kj_eq(buf, t, ds, "fresh") || kj_eq(buf, t, ds, "missing"));   /* riskd always writes one */
        int hz = kj_get(buf, t, th, "hazards");
        if (hz >= 0 && t[hz].type == KJ_ARRAY && t[hz].size > 0) kj_str(buf, t, kj_get(buf, t, kj_at(t, hz, 0), "id"), in.top_id, sizeof in.top_id);
        int rt = kj_get(buf, t, th, "route");
        kj_str(buf, t, kj_get(buf, t, rt, "status"), in.route_status, sizeof in.route_status);
        kj_str(buf, t, kj_get(buf, t, rt, "id"), A.route_id, sizeof A.route_id);
        kj_str(buf, t, kj_get(buf, t, rt, "label"), A.route_label, sizeof A.route_label);
        snprintf(A.route_status, sizeof A.route_status, "%s", in.route_status);
    }
    A.threat_seq = (uint64_t)kj_num(buf, t, kj_get(buf, t, 0, "seq"), 0);
    free(t);
    al_decision d = al_step(&A.pol, &AC, &in);
    last_decision = d.kind;
    if (d.kind != AK_NOTHING) { A.last_kind = d.kind; A.last_prio = d.priority; A.last_sound = d.sound; A.last_is_alert = d.is_alert; }
    if (d.is_alert) remember_alert(in.now_ms);
    return publish(in.now_ms, out, cap);
}
