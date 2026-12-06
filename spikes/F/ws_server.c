/* Spike F: tiny single-client HTTP + WebSocket server on the QNX target (port 8080).
 *   GET /      -> serves a test page (so the browser loads from the same origin)
 *   GET /ws    -> RFC 6455 upgrade, then pushes one JSON text frame per second.
 * Uses libcrypto (SHA-1/base64) from the target's OpenSSL. Zero PII: only synthetic threat state. */
#include <arpa/inet.h>
#include <netinet/in.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/socket.h>
#include <time.h>
#include <unistd.h>
#include <openssl/evp.h>
#include <openssl/sha.h>

static const char *PAGE =
"<!doctype html><meta charset=utf-8><title>Kahu Ola Drive - Spike F</title>"
"<body style='font:16px system-ui;margin:2em'><h1>Kahu Ola Drive &mdash; Spike F</h1>"
"<p id=s>connecting&hellip;</p><pre id=m style='background:#eee;padding:1em'></pre><script>"
"const ws=new WebSocket('ws://'+location.host+'/ws');let n=0;"
"ws.onopen=()=>s.textContent='connected to QNX target';"
"ws.onclose=()=>s.textContent='disconnected';"
"ws.onmessage=e=>{n++;m.textContent='#'+n+'  '+e.data};</script>";

static int send_all(int fd, const void *b, size_t n) {
    const char *p = b; while (n) { ssize_t w = send(fd, p, n, MSG_NOSIGNAL); if (w <= 0) return -1; p += w; n -= w; } return 0;
}
static int ws_text(int fd, const char *s) {           /* server->client frames are unmasked */
    size_t n = strlen(s); unsigned char h[4]; size_t hl;
    h[0] = 0x81; if (n < 126) { h[1] = n; hl = 2; } else { h[1] = 126; h[2] = n >> 8; h[3] = n & 255; hl = 4; }
    return send_all(fd, h, hl) || send_all(fd, s, n) ? -1 : 0;
}
static void handle(int fd) {
    char req[4096]; ssize_t r = recv(fd, req, sizeof req - 1, 0); if (r <= 0) return; req[r] = 0;
    char *key = strstr(req, "Sec-WebSocket-Key:");
    if (strncmp(req, "GET /ws", 7) || !key) {           /* plain HTTP: serve the page */
        char hdr[256]; int hl = snprintf(hdr, sizeof hdr, "HTTP/1.1 200 OK\r\nContent-Type: text/html\r\n"
            "Content-Length: %zu\r\nConnection: close\r\n\r\n", strlen(PAGE));
        send_all(fd, hdr, hl); send_all(fd, PAGE, strlen(PAGE)); return;
    }
    key += 18; while (*key == ' ') key++;
    char k[128]; size_t kl = strcspn(key, "\r\n"); if (kl > 60) return;
    snprintf(k, sizeof k, "%.*s258EAFA5-E914-47DA-95CA-C5AB0DC85B11", (int)kl, key);
    unsigned char sha[SHA_DIGEST_LENGTH], acc[64];
    SHA1((unsigned char *)k, strlen(k), sha); EVP_EncodeBlock(acc, sha, SHA_DIGEST_LENGTH);
    char resp[256]; int rl = snprintf(resp, sizeof resp, "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\n"
        "Connection: Upgrade\r\nSec-WebSocket-Accept: %s\r\n\r\n", acc);
    if (send_all(fd, resp, rl)) return;
    fprintf(stderr, "ws: client connected\n");
    const char *lv[] = { "NONE", "ADVISORY", "WATCH", "WARNING" };
    for (unsigned seq = 1;; seq++) {
        struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t);
        char j[256]; snprintf(j, sizeof j, "{\"seq\":%u,\"uptime_ms\":%lld,\"threat\":\"%s\",\"src\":\"qnx-target\"}",
                              seq, t.tv_sec * 1000LL + t.tv_nsec / 1000000, lv[(seq / 5) % 4]);
        if (ws_text(fd, j)) break;
        sleep(1);
    }
    fprintf(stderr, "ws: client gone\n");
}
int main(int argc, char **argv) {
    int port = argc > 1 ? atoi(argv[1]) : 8080, one = 1;
    signal(SIGPIPE, SIG_IGN);
    int s = socket(AF_INET, SOCK_STREAM, 0); setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof one);
    struct sockaddr_in a = { .sin_family = AF_INET, .sin_port = htons(port), .sin_addr.s_addr = htonl(INADDR_ANY) };
    if (bind(s, (void *)&a, sizeof a) || listen(s, 4)) { perror("bind/listen"); return 1; }
    fprintf(stderr, "ws_server listening on :%d\n", port);
    for (;;) { int c = accept(s, NULL, NULL); if (c < 0) continue; handle(c); close(c); }
}
