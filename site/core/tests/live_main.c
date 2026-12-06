/* Native driver for the browser glue (equality tests): live_main BUNDLE < lines ("e lat lon now data age": threat JSON,
 * "t lat lon seed": tiles, "a now_ms snapshot": alert section, "c": bundle summary) -> one output line per input
 * line. The same lines go through the WebAssembly build (core.js); the outputs must be byte-identical. */
#include <stdio.h>
#include <stdlib.h>
int kc_load(const char *js, size_t len);
int kc_eval(double lat, double lon, double now, int data, double data_age_s, char *out, size_t cap);
int kc_tiles(double lat, double lon, double radius_km, int padding, unsigned seed, char *out, size_t cap);
int kc_alert(const char *buf, size_t tot, double now_ms, char *out, size_t cap);
const char *kc_alert_kind(void);
int kc_accept(const char *js, size_t len, char *out, size_t cap);
#include <string.h>
int main(int argc, char **argv) {
    if (argc < 2) return 2;
    FILE *f = fopen(argv[1], "rb"); if (!f) return 2;
    fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
    char *b = malloc((size_t)n + 1); if (fread(b, 1, (size_t)n, f) != (size_t)n) return 2; b[n] = 0; fclose(f);
    if (kc_load(b, (size_t)n) != 0) { puts("LOAD-FAILED"); return 1; }   /* the bundle stays in b for 'c' */
    static char out[16384]; double lat, lon, now, age; int d; unsigned seed;
    char kind[8];
    while (scanf("%7s", kind) == 1) {
        if (kind[0] == 'e' && scanf("%lf %lf %lf %d %lf", &lat, &lon, &now, &d, &age) == 5) { int k = kc_eval(lat, lon, now, d, age, out, sizeof out); printf("%d %s\n", k, k > 0 ? out : ""); }
        else if (kind[0] == 'a' && scanf("%lf ", &now) == 1) {          /* a NOW_MS <snapshot JSON on the rest of the line> */
            static char snap[16384]; if (!fgets(snap, sizeof snap, stdin)) return 2; snap[strcspn(snap, "\n")] = 0;
            int k = kc_alert(snap, strlen(snap), now, out, sizeof out); printf("%d %s %s\n", k, kc_alert_kind(), k > 0 ? out : ""); }
        else if (kind[0] == 'c') { int k = kc_accept(b, (size_t)n, out, sizeof out); printf("%d %s\n", k, k > 0 ? out : ""); }
        else if (kind[0] == 't' && scanf("%lf %lf %u", &lat, &lon, &seed) == 3) { int k = kc_tiles(lat, lon, 90, 4, seed, out, sizeof out); printf("%d %s\n", k, k > 0 ? out : ""); }
        else return 2;
    }
    return 0;
}
