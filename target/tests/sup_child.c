/* Test child for tests/test_supervisor.c (not a product binary). Usage:
 *   sup_child beat <ms|-1> <exit_code>   heartbeat every 50 ms for ms (-1 forever), then exit with exit_code
 *   sup_child hang <ms>                  heartbeat for ms, then stop heartbeating and sleep (a hung daemon)
 *   sup_child touch <path> <delay_ms>    after delay_ms create path (ready), then heartbeat forever
 *   sup_child order <file> <tag>         append tag to file, then heartbeat forever
 *   sup_child noterm                     ignore SIGTERM, heartbeat forever */
#include "../common/supervisor.h"
#include <fcntl.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static void ms_sleep(int ms) { struct timespec ts = { ms / 1000, (ms % 1000) * 1000000L }; nanosleep(&ts, NULL); }
static void beat_for(int ms) { for (int t = 0; ms < 0 || t < ms; t += 50) { sup_heartbeat(); ms_sleep(50); } }

int main(int argc, char **argv) {
    if (argc < 2) return 2;
    if (!strcmp(argv[1], "beat") && argc >= 4) { beat_for(atoi(argv[2])); return atoi(argv[3]); }
    if (!strcmp(argv[1], "hang") && argc >= 3) { beat_for(atoi(argv[2])); for (;;) ms_sleep(1000); }
    if (!strcmp(argv[1], "touch") && argc >= 4) { ms_sleep(atoi(argv[3])); int fd = open(argv[2], O_WRONLY | O_CREAT, 0644); if (fd >= 0) close(fd); beat_for(-1); }
    if (!strcmp(argv[1], "order") && argc >= 4) { FILE *f = fopen(argv[2], "a"); if (f) { fprintf(f, "%s\n", argv[3]); fclose(f); } beat_for(-1); }
    if (!strcmp(argv[1], "noterm")) { signal(SIGTERM, SIG_IGN); beat_for(-1); }
    return 2;
}
