/* kjson — minimal JSON tokenizer (jsmn-style, written for Kahu Ola Drive). No allocation inside the parser.
 * Tokens reference the input buffer; the caller owns both. Strings are not unescaped (compare raw bytes). */
#ifndef KJSON_H
#define KJSON_H
#include <stddef.h>

typedef enum { KJ_UNDEF = 0, KJ_OBJECT, KJ_ARRAY, KJ_STRING, KJ_PRIMITIVE } kj_type;

typedef struct {
    kj_type type;
    int start, end;   /* byte range in input; strings exclude the quotes */
    int size;         /* objects: number of keys; arrays: number of elements */
    int parent;
} kj_tok;

#define KJ_ERR_NOMEM -1  /* not enough tokens */
#define KJ_ERR_INVAL -2  /* invalid JSON */
#define KJ_ERR_PART  -3  /* truncated input */

/* Parses js[0..len). If toks == NULL, only counts tokens. Returns token count or KJ_ERR_*.
 * toks must have room for count + 1 entries: a sentinel is written after the last token. */
int kj_parse(const char *js, size_t len, kj_tok *toks, int ntoks);

/* Index of the token following the subtree rooted at i (i.e. its next sibling). */
int kj_skip(const kj_tok *t, int i);
/* Value token index for key in object token obj, or -1. */
int kj_get(const char *js, const kj_tok *t, int obj, const char *key);
/* Index of the n-th element of array token arr, or -1. */
int kj_at(const kj_tok *t, int arr, int n);
/* 1 if token i is a string/primitive equal to s. */
int kj_eq(const char *js, const kj_tok *t, int i, const char *s);
/* Copy token text (raw) into out (NUL-terminated, truncated). Returns length copied. */
int kj_str(const char *js, const kj_tok *t, int i, char *out, size_t outlen);
/* Numeric value of a primitive token (strtod), or def. */
double kj_num(const char *js, const kj_tok *t, int i, double def);

/* Allocating helper: parses with exactly the needed token count. *out must be freed by the caller. */
int kj_parse_alloc(const char *js, size_t len, kj_tok **out);

/* Quick structural check used by /dev/kahuola writers: one complete JSON object, nothing after it. */
int kj_is_object(const char *js, size_t len);
#endif
