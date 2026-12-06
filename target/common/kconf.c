#include "kconf.h"
#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static char *trim(char *s) {
    while (isspace((unsigned char)*s)) s++;
    char *e = s + strlen(s);
    while (e > s && isspace((unsigned char)e[-1])) *--e = 0;
    return s;
}

int kconf_load(kconf *c, const char *path) {
    memset(c, 0, sizeof *c);
    FILE *f = fopen(path, "r");
    if (!f) return -1;
    char line[512];
    while (fgets(line, sizeof line, f)) {
        char *h = strchr(line, '#'); if (h) *h = 0;
        char *eq = strchr(line, '='); if (!eq) continue;
        *eq = 0;
        char *k = trim(line), *v = trim(eq + 1);
        if (!*k || c->n >= KCONF_MAX) continue;
        snprintf(c->key[c->n], sizeof c->key[0], "%s", k);
        snprintf(c->val[c->n], sizeof c->val[0], "%s", v);
        c->n++;
    }
    fclose(f);
    return 0;
}

const char *kconf_str(const kconf *c, const char *key, const char *def) {
    for (int i = c->n - 1; i >= 0; i--) if (!strcmp(c->key[i], key)) return c->val[i];
    return def;
}
long kconf_int(const kconf *c, const char *key, long def) {
    const char *v = kconf_str(c, key, NULL); if (!v) return def;
    char *e; long r = strtol(v, &e, 10); return e == v ? def : r;
}
double kconf_dbl(const kconf *c, const char *key, double def) {
    const char *v = kconf_str(c, key, NULL); if (!v) return def;
    char *e; double r = strtod(v, &e); return e == v ? def : r;
}
