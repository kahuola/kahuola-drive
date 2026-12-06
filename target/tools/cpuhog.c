/* cpuhog — CPU load generator for M4 tests: N busy-loop threads at a given priority (SCHED_RR) for S seconds.
 * The controlling (main) thread runs at SCHED_FIFO priority+1, so it can always stop the load on time
 * (otherwise high-priority load starves its own controller and never ends). Usage: cpuhog threads priority seconds */
#include <pthread.h>
#include <sched.h>
#include <stdio.h>
#include <stdlib.h>
#include <unistd.h>
static volatile int stop;
static void *spin(void *a) { (void)a; volatile unsigned long x = 0; while (!stop) x++; return NULL; }
int main(int argc, char **argv) {
    if (argc != 4) { fprintf(stderr, "usage: %s threads priority seconds\n", argv[0]); return 2; }
    int n = atoi(argv[1]), prio = atoi(argv[2]), secs = atoi(argv[3]);
    if (prio < 1 || prio > 61) { fprintf(stderr, "priority must be 1..61 (controller runs at priority+1, below alertd's 63)\n"); return 2; }
    struct sched_param mp = { .sched_priority = prio + 1 };
    if (pthread_setschedparam(pthread_self(), SCHED_FIFO, &mp)) { fprintf(stderr, "cannot raise controller priority\n"); return 1; }
    pthread_attr_t at; pthread_attr_init(&at); pthread_attr_setinheritsched(&at, PTHREAD_EXPLICIT_SCHED);
    struct sched_param sp = { .sched_priority = prio };
    pthread_attr_setschedpolicy(&at, SCHED_RR); pthread_attr_setschedparam(&at, &sp);
    pthread_t t[64];
    for (int i = 0; i < n && i < 64; i++) if (pthread_create(&t[i], &at, spin, NULL)) { perror("pthread_create"); return 1; }
    sleep((unsigned)secs); stop = 1;
    for (int i = 0; i < n && i < 64; i++) pthread_join(t[i], NULL);
    return 0;
}
