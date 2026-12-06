/* Mutation fuzzer for the JSON tokenizer, bundle summary, bundle loader and decision function (host only).
 * Build/run: make fuzz   (gcc -fsanitize=address,undefined). Deterministic: fuzz_parsers [iterations] [seed]
 * Any sanitizer report or crash is a failure. Seeds: real fixture bundles + a /dev/kahuola snapshot. */
#include "../common/hz.h"
#include "../common/kjson.h"
#include "../common/risk.h"
#include "../common/summary.h"
#include <math.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static uint64_t rs;
static uint32_t rnd(void) { rs ^= rs << 13; rs ^= rs >> 7; rs ^= rs << 17; return (uint32_t)(rs >> 11); }
static uint32_t rn(uint32_t n) { return n ? rnd() % n : 0; }

static char *slurp(const char *p, size_t *len) {
    FILE *f = fopen(p, "rb"); if (!f) return NULL;
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    char *b = malloc((size_t)n + 1); if (fread(b, 1, (size_t)n, f) != (size_t)n) { fclose(f); free(b); return NULL; }
    fclose(f); b[n] = 0; *len = (size_t)n; return b;
}

static const char *TOKENS[] = { "{", "}", "[", "]", "\"", ":", ",", "\\", "-", "0", "1e999", "-1e999", "NaN", "nan", "-inf", "inf", "1e400", "null", "true",
                                "\"coordinates\":[]", "\"coordinates\":[[]]", "\"coordinates\":[[[]]]", "[[0,0]]", "1e-400",
                                "\"type\":\"Polygon\"", "\"type\":\"MultiPolygon\"", "\"type\":\"Point\"", "\"severity\":99",
                                "\"kind\":\"fire\"", "\"tiles\":[\"-999_99\",\"x\"]", "\"expires\":\"9999-99-99T99:99:99Z\"", "\x01", "\xff" };

/* mutate src into dst (capacity cap); returns new length */
static size_t mutate(const char *src, size_t n, char *dst, size_t cap) {
    if (n > cap) n = cap;
    memcpy(dst, src, n);
    int ops = 1 + (int)rn(8);
    for (int k = 0; k < ops; k++) {
        size_t pos = n ? rn((uint32_t)n) : 0;
        switch (rn(7)) {
        case 0: if (n) dst[pos] ^= (char)(1u << rn(8)); break;                                  /* bit flip */
        case 1: if (n) dst[pos] = "{}[]\":,\\-0"[rn(10)]; break;                                 /* structural char */
        case 2: n = pos; break;                                                                   /* truncate */
        case 3: { size_t l = rn(64); if (pos + l > n) l = n - pos; memmove(dst + pos, dst + pos + l, n - pos - l); n -= l; break; }  /* delete */
        case 4: { const char *t = TOKENS[rn(sizeof TOKENS / sizeof *TOKENS)]; size_t l = strlen(t);   /* insert token */
                  if (n + l < cap) { memmove(dst + pos + l, dst + pos, n - pos); memcpy(dst + pos, t, l); n += l; } break; }
        case 5: { size_t a = n ? rn((uint32_t)n) : 0, l = rn(256); if (a + l > n) l = n - a;          /* duplicate chunk */
                  if (n + l < cap) { memmove(dst + pos + l, dst + pos, n - pos); memmove(dst + pos, dst + a + (a >= pos ? l : 0), l); n += l; } break; }
        case 6: { size_t l = 1 + rn(400); if (n + 2 * l < cap) {                                       /* deep nesting */
                  memmove(dst + pos + l, dst + pos, n - pos); memset(dst + pos, rn(2) ? '[' : '{', l); n += l; } break; }
        }
    }
    return n;
}

static void exercise(const char *js, size_t n) {
    /* tokenizer: count, allocate, then random walks */
    (void)kj_parse(js, n, NULL, 0);
    (void)kj_is_object(js, n);
    kj_tok *t = NULL; int nt = kj_parse_alloc(js, n, &t);
    if (nt > 0) {
        for (int w = 0; w < 20; w++) {
            int i = 0;
            for (int d = 0; d < 6 && i >= 0 && i < nt; d++) {
                if (t[i].type == KJ_OBJECT) i = kj_get(js, t, i, rn(2) ? "features" : "properties");
                else if (t[i].type == KJ_ARRAY) i = kj_at(t, i, (int)rn((uint32_t)t[i].size + 2));
                else { char b[32]; kj_str(js, t, i, b, sizeof b); (void)kj_num(js, t, i, 0); break; }
            }
        }
        free(t);
    }
    char err[128]; bundle_summary s; (void)summarize_bundle(js, n, &s, err, sizeof err);
    char out[2048]; (void)summary_json(&s, out, sizeof out);
    hz_set hz;
    if (hz_load(&hz, js, n, err, sizeof err) == 0) {
        kg_pt p = { -114.47, 48.47 };
        for (int i = 0; i < hz.n; i++) (void)hz_dist_km(&hz.f[i], p);
        static kg_pt route[] = { { -114.31, 48.19 }, { -114.34, 48.41 }, { -114.47, 48.47 }, { -114.66, 48.69 } };
        risk_input in = { .have_pos = 1, .pos = p, .speed_kmh = 90, .route = route, .route_n = 4, .route_km_hint = -1, .route_id = "fz",
                          .hz = &hz, .data = DATA_FRESH, .now = hz_parse_iso("2026-12-01T12:00:00Z") };
        risk_output o; risk_eval(&in, &o);
        char j[4096]; (void)risk_json(&o, NULL, j, sizeof j);
        hz_free(&hz);
    }
}

int main(int argc, char **argv) {
    long iters = argc > 1 ? atol(argv[1]) : 100000;
    rs = argc > 2 ? strtoull(argv[2], NULL, 10) : 0x9E3779B97F4A7C15ULL;
    const char *seeds[] = { "data/bundle_mt_fixture.json", "data/bundle_ca_fixture.json", "data/bundle_bc_corridor_fixture.json", "data/snapshot_sample.json" };
    char *seed[4]; size_t seedn[4]; int ns = 0;
    for (int i = 0; i < 4; i++) { seed[ns] = slurp(seeds[i], &seedn[ns]); if (seed[ns]) ns++; else fprintf(stderr, "skip seed %s\n", seeds[i]); }
    if (!ns) { fprintf(stderr, "no seeds\n"); return 2; }
    for (int i = 0; i < ns; i++) exercise(seed[i], seedn[i]);                      /* unmutated seeds first */
    size_t cap = 0; for (int i = 0; i < ns; i++) if (seedn[i] > cap) cap = seedn[i];
    cap = cap * 2 + 4096;
    char *buf = malloc(cap);
    for (long it = 0; it < iters; it++) {
        int k = (int)rn((uint32_t)ns);
        size_t n = mutate(seed[k], seedn[k], buf, cap);
        char *exact = malloc(n ? n : 1); memcpy(exact, buf, n);            /* exact-size copy: ASan catches 1-byte overreads */
        exercise(exact, n);
        free(exact);
        if ((it + 1) % 20000 == 0) fprintf(stderr, "  %ld iterations\n", it + 1);
    }
    printf("fuzz: %ld iterations over %d seeds, no sanitizer findings\n", iters, ns);
    for (int i = 0; i < ns; i++) free(seed[i]);
    free(buf);
    return 0;
}
