/* kconf — tiny "key = value" config reader (# comments, no sections). */
#ifndef KCONF_H
#define KCONF_H
#define KCONF_MAX 48
typedef struct { int n; char key[KCONF_MAX][48]; char val[KCONF_MAX][256]; } kconf;
int kconf_load(kconf *c, const char *path);                 /* 0 ok, -1 errno set */
const char *kconf_str(const kconf *c, const char *key, const char *def);
long kconf_int(const kconf *c, const char *key, long def);
double kconf_dbl(const kconf *c, const char *key, double def);
#endif
