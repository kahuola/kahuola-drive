/* ksupervisor — Kahu Ola process supervisor (M6, docs/ARCHITECTURE.md). Starts the services of a manifest (config/services.conf)
 * through common/supervisor.c, restarts them by policy (crash, kill, missing heartbeat), logs every change and publishes
 * its status as the "supervisor" section of /dev/kahuola (on every change and every 30 s). Backend: KAHUOLA_SUPERVISOR.
 * SIGTERM/SIGINT: stops every service (SIGTERM, then SIGKILL after 2 s) and exits. Started by scripts/kahuola-start.sh.
 * Usage: ksupervisor -c services.conf [-d /dev/kahuola] [-p priority]      (log lines on stdout) */
#include "../common/supervisor.h"
#include <errno.h>
#include <fcntl.h>
#include <sched.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

static volatile sig_atomic_t stop;
static void on_term(int s) { (void)s; stop = 1; }

static void logline(const char *msg) {
    char ts[32]; time_t t = time(NULL); struct tm tm; gmtime_r(&t, &tm); strftime(ts, sizeof ts, "%Y-%m-%dT%H:%M:%SZ", &tm);
    printf("%s ksupervisor: %s\n", ts, msg); fflush(stdout);
}

static void publish(const char *dev) {
    char json[1000], msg[1100];
    if (sup_status_json(json, sizeof json) < 0) { logline("status too large for the supervisor section"); return; }
    int n = snprintf(msg, sizeof msg, "supervisor %s\n", json);
    int fd = open(dev, O_WRONLY);
    if (fd < 0) return;                                  /* /dev/kahuola restarting: next change or 30 s tick retries */
    if (write(fd, msg, (size_t)n) != n) { char e[96]; snprintf(e, sizeof e, "write %s: %s", dev, strerror(errno)); logline(e); }
    close(fd);
}

int main(int argc, char **argv) {
    const char *cfg = "/data/kahuola/etc/services.conf", *dev = "/dev/kahuola";
    int prio = 0, opt;
    while ((opt = getopt(argc, argv, "c:d:p:")) != -1) {
        if (opt == 'c') cfg = optarg; else if (opt == 'd') dev = optarg; else if (opt == 'p') prio = atoi(optarg);
        else { fprintf(stderr, "usage: %s -c services.conf [-d /dev/kahuola] [-p priority]\n", argv[0]); return 2; }
    }
    if (prio > 0) { struct sched_param sp = { .sched_priority = prio }; if (sched_setscheduler(0, SCHED_RR, &sp) == -1) { char e[96]; snprintf(e, sizeof e, "priority %d: %s", prio, strerror(errno)); logline(e); } }
    struct sigaction sa; memset(&sa, 0, sizeof sa); sa.sa_handler = on_term; sigemptyset(&sa.sa_mask);
    sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);
    sup_set_logger(logline);
    char err[256];
    if (sup_load(cfg, err, sizeof err)) { logline(err); return 1; }
    { char m[160]; snprintf(m, sizeof m, "backend %s, %d services from %s", sup_backend(), sup_count(), cfg); logline(m); }
    if (sup_start_all()) logline("not every service started (see above); continuing to supervise");
    publish(dev);
    time_t last = time(NULL);
    while (!stop) {
        int ch = sup_poll(500);
        if (ch > 0 || time(NULL) - last >= 30) { publish(dev); last = time(NULL); }
    }
    logline("stopping all services");
    sup_stop_all();
    publish(dev);
    logline("exit");
    return 0;
}
