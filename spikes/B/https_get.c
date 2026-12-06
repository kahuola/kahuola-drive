/* Spike B: HTTPS GET from QNX using libcurl (the API hazardd will use). */
#include <stdio.h>
#include <curl/curl.h>
static size_t sink(void *p, size_t s, size_t n, void *ud) { *(size_t *)ud += s * n; return s * n; }
int main(int argc, char **argv) {
    const char *url = argc > 1 ? argv[1] : "https://api.github.com";
    size_t bytes = 0; long code = 0; double t = 0;
    curl_global_init(CURL_GLOBAL_DEFAULT);
    CURL *c = curl_easy_init();
    curl_easy_setopt(c, CURLOPT_URL, url);
    curl_easy_setopt(c, CURLOPT_USERAGENT, "kahuola-phase0");
    curl_easy_setopt(c, CURLOPT_WRITEFUNCTION, sink);
    curl_easy_setopt(c, CURLOPT_WRITEDATA, &bytes);
    curl_easy_setopt(c, CURLOPT_TIMEOUT, 20L);
    CURLcode rc = curl_easy_perform(c);
    curl_easy_getinfo(c, CURLINFO_RESPONSE_CODE, &code);
    curl_easy_getinfo(c, CURLINFO_TOTAL_TIME, &t);
    printf("%s -> %s, HTTP %ld, %zu bytes, %.3fs (%s)\n", url, rc == CURLE_OK ? "OK" : "FAIL", code, bytes, t,
           curl_version());
    curl_easy_cleanup(c); curl_global_cleanup();
    return rc == CURLE_OK && code == 200 ? 0 : 1;
}
