# Spike B — HTTPS from the target
Target ships `curl 8.8.0` (libcurl 8.15.0) and `openssl` 3.x with a CA bundle; the SDP has the libcurl/OpenSSL headers and libs, so `hazardd` can use libcurl directly.
- `curl https://api.github.com` on target → HTTP 200, certificate verified (`ssl_verify_result=0`), ~0.4 s.
- `https_get.c` (libcurl, cross-compiled, `-lcurl`) → api.github.com 200 and api.weather.gc.ca 200.
Run: `./build_run.sh`  **PASS**. No host-side HTTPS proxy needed.
