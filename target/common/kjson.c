#include "kjson.h"
#include <stdlib.h>
#include <string.h>

/* A primitive must be exactly true, false, null, or a JSON number (RFC 8259): no NaN/Infinity, no leading zeros. */
static int valid_primitive(const char *s, size_t n) {
    if ((n == 4 && !memcmp(s, "true", 4)) || (n == 5 && !memcmp(s, "false", 5)) || (n == 4 && !memcmp(s, "null", 4))) return 1;
    size_t i = 0;
    if (i < n && s[i] == '-') i++;
    if (i >= n) return 0;
    if (s[i] == '0') i++;
    else if (s[i] >= '1' && s[i] <= '9') { while (i < n && s[i] >= '0' && s[i] <= '9') i++; }
    else return 0;
    if (i < n && s[i] == '.') { i++; size_t d = i; while (i < n && s[i] >= '0' && s[i] <= '9') i++; if (i == d) return 0; }
    if (i < n && (s[i] == 'e' || s[i] == 'E')) {
        i++; if (i < n && (s[i] == '+' || s[i] == '-')) i++;
        size_t d = i; while (i < n && s[i] >= '0' && s[i] <= '9') i++; if (i == d) return 0;
    }
    return i == n;
}

static int new_tok(kj_tok *toks, int ntoks, int *n, kj_type type, int start, int end, int parent) {
    if (toks) {
        if (*n >= ntoks) return KJ_ERR_NOMEM;
        toks[*n] = (kj_tok){ type, start, end, 0, parent };
    }
    return (*n)++;
}

int kj_parse(const char *js, size_t len, kj_tok *toks, int ntoks) {
    int n = 0, parent = -1;          /* parent = index of the innermost open container */
    int depth = 0, root_done = 0;
    /* when counting (toks == NULL) we still need container types: keep a small stack */
    enum { MAXD = 256 };
    kj_type stack_t[MAXD]; int stack_i[MAXD];
    int expect_key[MAXD];
    for (size_t p = 0; p < len; p++) {
        char c = js[p];
        switch (c) {
        case '{': case '[': {
            if (root_done) return KJ_ERR_INVAL;
            if (depth >= MAXD) return KJ_ERR_INVAL;
            if (depth > 0 && stack_t[depth - 1] == KJ_OBJECT && expect_key[depth - 1]) return KJ_ERR_INVAL;
            int i = new_tok(toks, ntoks, &n, c == '{' ? KJ_OBJECT : KJ_ARRAY, (int)p, -1, parent);
            if (i < 0) return i;
            if (toks && parent >= 0 && (stack_t[depth - 1] == KJ_ARRAY)) toks[parent].size++;
            stack_t[depth] = c == '{' ? KJ_OBJECT : KJ_ARRAY; stack_i[depth] = i; expect_key[depth] = (c == '{');
            depth++; parent = i;
            break;
        }
        case '}': case ']': {
            if (depth == 0) return KJ_ERR_INVAL;
            kj_type want = c == '}' ? KJ_OBJECT : KJ_ARRAY;
            if (stack_t[depth - 1] != want) return KJ_ERR_INVAL;
            if (toks) toks[stack_i[depth - 1]].end = (int)p + 1;
            depth--;
            parent = depth > 0 ? stack_i[depth - 1] : -1;
            if (depth == 0) root_done = 1;
            else if (stack_t[depth - 1] == KJ_OBJECT) expect_key[depth - 1] = 1; /* value of a key closed */
            break;
        }
        case '"': {
            size_t s = ++p;
            for (; p < len && js[p] != '"'; p++) {
                if ((unsigned char)js[p] < 0x20) return KJ_ERR_INVAL;
                if (js[p] == '\\') { if (++p >= len) return KJ_ERR_PART; }
            }
            if (p >= len) return KJ_ERR_PART;
            if (depth == 0) { if (root_done) return KJ_ERR_INVAL; }
            int i = new_tok(toks, ntoks, &n, KJ_STRING, (int)s, (int)p, parent);
            if (i < 0) return i;
            if (depth == 0) { root_done = 1; break; }
            if (stack_t[depth - 1] == KJ_OBJECT) {
                if (expect_key[depth - 1]) { if (toks) toks[parent].size++; expect_key[depth - 1] = 0; parent = i; /* key owns next value */ }
                else { expect_key[depth - 1] = 1; parent = stack_i[depth - 1]; }
            } else if (toks) toks[parent].size++;
            break;
        }
        case ':':
            if (depth == 0 || stack_t[depth - 1] != KJ_OBJECT || expect_key[depth - 1]) return KJ_ERR_INVAL;
            break;
        case ',':
            if (depth == 0) return KJ_ERR_INVAL;
            parent = stack_i[depth - 1];
            if (stack_t[depth - 1] == KJ_OBJECT) expect_key[depth - 1] = 1;
            break;
        case ' ': case '\t': case '\n': case '\r':
            break;
        default: {
            if (!(c == '-' || (c >= '0' && c <= '9') || c == 't' || c == 'f' || c == 'n')) return KJ_ERR_INVAL;
            if (depth > 0 && stack_t[depth - 1] == KJ_OBJECT && expect_key[depth - 1]) return KJ_ERR_INVAL;
            if (depth == 0 && root_done) return KJ_ERR_INVAL;
            size_t s = p;
            for (; p < len; p++) {
                char d = js[p];
                if (d == ',' || d == ']' || d == '}' || d == ' ' || d == '\t' || d == '\n' || d == '\r') break;
                if ((unsigned char)d < 0x20 || d == '"' || d == ':' || d == '{' || d == '[') return KJ_ERR_INVAL;
            }
            if (!valid_primitive(js + s, p - s)) return KJ_ERR_INVAL;
            int i = new_tok(toks, ntoks, &n, KJ_PRIMITIVE, (int)s, (int)p, parent);
            if (i < 0) return i;
            p--;
            if (depth == 0) { root_done = 1; break; }
            if (stack_t[depth - 1] == KJ_OBJECT) { expect_key[depth - 1] = 1; parent = stack_i[depth - 1]; }
            else if (toks) toks[parent].size++;
            break;
        }
        }
    }
    if (depth != 0) return KJ_ERR_PART;
    if (!root_done) return KJ_ERR_PART;
    if (toks) {                              /* sentinel for subtree skipping */
        if (n >= ntoks) return KJ_ERR_NOMEM;
        toks[n] = (kj_tok){ KJ_UNDEF, 0x7fffffff, 0x7fffffff, 0, -1 };
    }
    return n;
}

/* Generic subtree skip using parent links: next token whose start is beyond the container's end. */
/* Relies on the sentinel token (start = INT_MAX) that kj_parse writes after the last token. */
static int skip_sub(const kj_tok *t, int i) {
    if (t[i].type == KJ_STRING || t[i].type == KJ_PRIMITIVE) return i + 1;
    int j = i + 1;
    while (t[j].start < t[i].end) j++;
    return j;
}

int kj_skip(const kj_tok *t, int i) { return skip_sub(t, i); }

int kj_get(const char *js, const kj_tok *t, int obj, const char *key) {
    if (obj < 0 || t[obj].type != KJ_OBJECT) return -1;
    int j = obj + 1, end = t[obj].end, klen = (int)strlen(key);
    /* tokens inside the object start before its end; ntok bound is implicit via end */
    for (int k = 0; k < t[obj].size; k++) {
        if (t[j].start >= end) return -1;
        int v = j + 1;                                    /* key token j, value token v */
        if (t[j].type == KJ_STRING && t[j].end - t[j].start == klen && memcmp(js + t[j].start, key, klen) == 0) return v;
        j = skip_sub(t, v);
    }
    return -1;
}

int kj_at(const kj_tok *t, int arr, int n) {
    if (arr < 0 || t[arr].type != KJ_ARRAY || n < 0 || n >= t[arr].size) return -1;
    int j = arr + 1;
    for (int k = 0; k < n; k++) j = skip_sub(t, j);
    return j;
}

int kj_eq(const char *js, const kj_tok *t, int i, const char *s) {
    if (i < 0 || (t[i].type != KJ_STRING && t[i].type != KJ_PRIMITIVE)) return 0;
    int l = (int)strlen(s);
    return t[i].end - t[i].start == l && memcmp(js + t[i].start, s, l) == 0;
}

int kj_str(const char *js, const kj_tok *t, int i, char *out, size_t outlen) {
    if (!outlen) return 0;
    if (i < 0) { out[0] = 0; return 0; }
    size_t l = (size_t)(t[i].end - t[i].start);
    if (l >= outlen) l = outlen - 1;
    memcpy(out, js + t[i].start, l); out[l] = 0;
    return (int)l;
}

double kj_num(const char *js, const kj_tok *t, int i, double def) {
    if (i < 0 || t[i].type != KJ_PRIMITIVE) return def;
    char buf[64]; kj_str(js, t, i, buf, sizeof buf);
    char *e; double v = strtod(buf, &e);
    return e == buf ? def : v;
}

int kj_parse_alloc(const char *js, size_t len, kj_tok **out) {
    *out = NULL;
    int n = kj_parse(js, len, NULL, 0);
    if (n < 0) return n;
    kj_tok *t = calloc((size_t)n + 1, sizeof *t);   /* + sentinel */
    if (!t) return KJ_ERR_NOMEM;
    int r = kj_parse(js, len, t, n + 1);
    if (r < 0) { free(t); return r; }
    *out = t;
    return r;
}

int kj_is_object(const char *js, size_t len) {
    while (len && (js[len - 1] == '\n' || js[len - 1] == ' ' || js[len - 1] == '\r')) len--;
    size_t s = 0; while (s < len && js[s] == ' ') s++;
    if (s >= len || js[s] != '{') return 0;
    int n = kj_parse(js + s, len - s, NULL, 0);
    return n > 0;
}
