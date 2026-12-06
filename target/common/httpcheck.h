/* httpcheck — small HTTP request checks for hmi-bridge, host-testable (release review T3). */
#ifndef KAHUOLA_HTTPCHECK_H
#define KAHUOLA_HTTPCHECK_H
#include <stddef.h>

/* WebSocket Origin check against cross-site WebSocket hijacking. origin/host point at the header values (ending at "\r\n"
 * or NUL), or are NULL when the header is absent. Returns 1 when the upgrade may proceed:
 *   - no Origin header (non-browser clients such as scripts/ws_watch.py), or
 *   - Origin is "http://<Host>" or "https://<Host>" exactly (case-insensitive), i.e. the HMI page served by this bridge.
 * Any other Origin (another web page open in a browser on the same machine), or an Origin without a Host, returns 0. */
int http_origin_ok(const char *origin, const char *host);

#endif
