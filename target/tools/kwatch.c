/* kwatch — prints /dev/kahuola whenever it changes, using ionotify (no polling). Demo/test tool for M2.
 * Usage: kwatch [-p /dev/kahuola] [-n max_events] [-t timeout_s]   (exit 0 after n events, 3 on timeout) */
#include <errno.h>
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>
#include <sys/iomsg.h>
#include <sys/neutrino.h>

static int dump(int fd, int ev) {
    char buf[16384]; ssize_t n, tot = 0;
    if (lseek(fd, 0, SEEK_SET) < 0) return -1;
    while ((n = read(fd, buf + tot, sizeof buf - 1 - (size_t)tot)) > 0) tot += n;
    if (n < 0) return -1;
    buf[tot] = 0;
    struct timespec ts; clock_gettime(CLOCK_REALTIME, &ts);
    printf("[event %d] %s", ev, buf);
    fflush(stdout);
    return 0;
}

int main(int argc, char **argv) {
    const char *path = "/dev/kahuola"; int max = 0, timeout = 0, opt;
    while ((opt = getopt(argc, argv, "p:n:t:")) != -1) {
        if (opt == 'p') path = optarg; else if (opt == 'n') max = atoi(optarg); else if (opt == 't') timeout = atoi(optarg);
        else { fprintf(stderr, "usage: %s [-p path] [-n events] [-t timeout_s]\n", argv[0]); return 2; }
    }
    int fd = open(path, O_RDONLY);
    if (fd < 0) { perror(path); return 1; }
    int chid = ChannelCreate(_NTO_CHF_PRIVATE), coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    struct sigevent ev; SIGEV_PULSE_INIT(&ev, coid, SIGEV_PULSE_PRIO_INHERIT, _PULSE_CODE_MINAVAIL, 0);
    SIGEV_MAKE_UPDATEABLE(&ev);
    if (MsgRegisterEvent(&ev, fd) == -1) { perror("MsgRegisterEvent"); return 1; }

    int events = 0;
    if (dump(fd, events) != 0) { perror("read"); return 1; }      /* initial snapshot, marks it as seen */
    for (;;) {
        int r = ionotify(fd, _NOTIFY_ACTION_POLLARM, _NOTIFY_COND_INPUT, &ev);
        if (r == -1) { perror("ionotify"); return 1; }
        if (!(r & _NOTIFY_COND_INPUT)) {                               /* armed: wait for the pulse */
            struct _pulse p;
            if (timeout > 0) { uint64_t ns = (uint64_t)timeout * 1000000000ULL; TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_RECEIVE, NULL, &ns, NULL); }
            if (MsgReceivePulse(chid, &p, sizeof p, NULL) == -1) {
                if (errno == ETIMEDOUT) { fprintf(stderr, "kwatch: timeout after %d s\n", timeout); return 3; }
                perror("MsgReceivePulse"); return 1;
            }
        }
        events++;
        if (dump(fd, events) != 0) { perror("read"); return 1; }
        if (max && events >= max) return 0;
    }
}
