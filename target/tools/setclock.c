/* setclock — set CLOCK_REALTIME to an epoch value (fault tests for a wrong system clock). Usage: setclock EPOCH_SECONDS */
#include <stdio.h>
#include <stdlib.h>
#include <time.h>
int main(int argc, char **argv) {
    if (argc != 2) { fprintf(stderr, "usage: %s epoch_seconds\n", argv[0]); return 2; }
    struct timespec ts = { (time_t)strtoll(argv[1], NULL, 10), 0 };
    if (clock_settime(CLOCK_REALTIME, &ts) != 0) { perror("clock_settime"); return 1; }
    return 0;
}
