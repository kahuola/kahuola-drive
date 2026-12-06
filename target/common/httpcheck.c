#include "httpcheck.h"
#include <string.h>
#include <strings.h>

static size_t hv_len(const char *v) { size_t n = strcspn(v, "\r\n"); while (n && (v[n - 1] == ' ' || v[n - 1] == '\t')) n--; return n; }

int http_origin_ok(const char *origin, const char *host) {
    if (!origin) return 1;
    if (!host) return 0;
    size_t ol = hv_len(origin), hl = hv_len(host);
    if (hl == 0) return 0;
    size_t skip;
    if (ol > 7 && !strncasecmp(origin, "http://", 7)) skip = 7;
    else if (ol > 8 && !strncasecmp(origin, "https://", 8)) skip = 8;
    else return 0;
    return ol - skip == hl && !strncasecmp(origin + skip, host, hl);
}
