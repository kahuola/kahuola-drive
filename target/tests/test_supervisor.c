/* Supervisor (common/supervisor.h, M6). Expected behaviour written BEFORE the implementation. Real child processes
 * (tests/sup_child.c) are spawned, crashed, hung and stopped; timings are short (tens to hundreds of ms) and checked
 * with generous tolerances so the test also passes on the QEMU target. */
#include "../common/supervisor.h"
#include <errno.h>
#include <signal.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

extern int t_fails, t_checks;
#define SCHECK(c, ...) do { t_checks++; if (!(c)) { t_fails++; fprintf(stderr, "FAIL %s:%d: ", __FILE__, __LINE__); fprintf(stderr, __VA_ARGS__); fputc('\n', stderr); } } while (0)

static char LOG[16384]; static size_t loglen;
static void logger(const char *line) { size_t n = strlen(line); if (loglen + n + 2 < sizeof LOG) { memcpy(LOG + loglen, line, n); loglen += n; LOG[loglen++] = '\n'; LOG[loglen] = 0; } }
static const char *CHILD;
static char MF[200], ORD[200], RDY[200];   /* per-process names under $TMPDIR (default /tmp): parallel runs never collide */

static uint64_t now_ms(void) { struct timespec t; clock_gettime(CLOCK_MONOTONIC, &t); return (uint64_t)t.tv_sec * 1000 + (uint64_t)t.tv_nsec / 1000000; }
#define WAIT(cond, ms) do { uint64_t _e = now_ms() + (ms); while (!(cond) && now_ms() < _e) sup_poll(20); } while (0)
static sup_status_t S(const char *n) { sup_status_t s; memset(&s, 0, sizeof s); sup_status(n, &s); return s; }
static int alive(pid_t p) { return p > 0 && (kill(p, 0) == 0 || errno == EPERM); }
/* The supervisor has reaped the child (waitpid) when these checks run, but on QNX the process can still answer kill(pid, 0)
 * for a moment while it is torn down; allow up to 500 ms (this race made the target run flaky, release review). */
static int gone(pid_t p) { for (int i = 0; i < 50 && alive(p); i++) usleep(10000); return !alive(p); }

static int load(const char *body, char *err, size_t errlen) {
    FILE *f = fopen(MF, "w"); if (!f) return -2;
    fputs(body, f); fclose(f);
    loglen = 0; LOG[0] = 0;
    return sup_load(MF, err, errlen);
}
static char M[4096];
#define MANIFEST(...) (snprintf(M, sizeof M, __VA_ARGS__), M)

void test_supervisor(void) {
    char err[200];
    CHILD = access("../build/host/sup_child", X_OK) == 0 ? "../build/host/sup_child" : "./sup_child";
    { const char *td = getenv("TMPDIR"); if (!td || !*td) td = "/tmp"; long id = (long)getpid();
      snprintf(MF, sizeof MF, "%s/kahuola-sup-%ld.conf", td, id); snprintf(ORD, sizeof ORD, "%s/kahuola-sup-%ld.order", td, id);
      snprintf(RDY, sizeof RDY, "%s/kahuola-sup-%ld.ready", td, id); }
    sup_set_logger(logger);
    unsetenv("KAHUOLA_SUPERVISOR");

    /* 1. manifest validation: never half-applied */
    SCHECK(load(MANIFEST("[a]\npath = %s\nargs = beat -1 0\nrestart = sometimes\n", CHILD), err, sizeof err) != 0 && strstr(err, "restart"), "bad restart value: %s", err);
    SCHECK(load(MANIFEST("[a]\npath = %s\ncolour = red\n", CHILD), err, sizeof err) != 0 && strstr(err, "colour"), "unknown key: %s", err);
    SCHECK(load("[a]\nargs = x\n", err, sizeof err) != 0 && strstr(err, "path"), "missing path: %s", err);
    SCHECK(load(MANIFEST("[a]\npath = %s\n[a]\npath = %s\n", CHILD, CHILD), err, sizeof err) != 0 && strstr(err, "duplicate"), "duplicate: %s", err);
    SCHECK(load(MANIFEST("[a]\npath = %s\ndepends = zz\n", CHILD), err, sizeof err) != 0 && strstr(err, "zz"), "unknown dependency: %s", err);
    SCHECK(load(MANIFEST("[a]\npath = %s\ndepends = b\n[b]\npath = %s\ndepends = a\n", CHILD, CHILD), err, sizeof err) != 0 && strstr(err, "cycl"), "cycle: %s", err);
    unsetenv("KSUP_TEST_UNSET");
    SCHECK(load(MANIFEST("[a]\npath = %s\nargs = -c ${KSUP_TEST_UNSET}\n", CHILD), err, sizeof err) != 0 && strstr(err, "KSUP_TEST_UNSET"), "unset variable: %s", err);
    setenv("KSUP_TEST_MS", "-1", 1);
    SCHECK(load(MANIFEST("# comment\n[a]\npath = %s   # trailing comment\nargs = beat ${KSUP_TEST_MS} 0\n", CHILD), err, sizeof err) == 0 && sup_count() == 1, "valid manifest with ${VAR}: %s", err);
    SCHECK(!strcmp(sup_backend(), "watchdog"), "default backend %s", sup_backend());

    /* 2. start order follows depends (listed in reverse), ready_path gates the dependant */
    unlink(ORD); unlink(RDY);
    SCHECK(load(MANIFEST("[c]\npath = %s\nargs = order %s c\ndepends = b\n"
                         "[b]\npath = %s\nargs = order %s b\ndepends = a\n"
                         "[a]\npath = %s\nargs = touch %s 300\nready_path = %s\n", CHILD, ORD, CHILD, ORD, CHILD, RDY, RDY), err, sizeof err) == 0, "order manifest: %s", err);
    uint64_t t0 = now_ms();
    SCHECK(sup_start_all() == 0, "start_all");
    SCHECK(now_ms() - t0 >= 250, "dependants waited for a's ready_path (%llu ms)", (unsigned long long)(now_ms() - t0));
    WAIT(S("c").state == SUP_RUNNING, 2000);
    { char o[64] = ""; uint64_t e = now_ms() + 3000;
      do { FILE *f = fopen(ORD, "r"); size_t n = f ? fread(o, 1, sizeof o - 1, f) : 0; o[n] = 0; if (f) fclose(f); if (strlen(o) >= 4) break; sup_poll(20); } while (now_ms() < e);
      /* the supervisor guarantees the START order (its log); which child process runs first is up to the scheduler, so
       * the order file only proves both ran (comparing it made this check flaky under ASan) */
      const char *lb = strstr(LOG, "b: started"), *lc = strstr(LOG, "c: started");
      SCHECK(lb && lc && lb < lc && strstr(o, "b\n") && strstr(o, "c\n"), "start order b then c (log), both ran; file '%s'", o); }
    SCHECK(S("a").state == SUP_RUNNING && alive(S("a").pid) && S("b").pid > 0 && S("c").pid > 0, "all running");
    { char j[1024]; int n = sup_status_json(j, sizeof j);
      SCHECK(n > 0 && strstr(j, "\"backend\":\"watchdog\"") && strstr(j, "\"name\":\"a\"") && strstr(j, "\"state\":\"running\""), "status JSON: %s", j); }
    pid_t pa = S("a").pid, pb = S("b").pid;
    sup_stop_all();
    SCHECK(gone(pa) && gone(pb) && S("a").state == SUP_STOPPED && S("c").state == SUP_STOPPED, "stop_all: children gone");
    sup_poll(300);
    SCHECK(S("a").pid == 0 && S("a").restarts == 0, "no restart after stop_all");

    /* 3. crash -> restart (always) after restart_delay_ms; restarts counted; logged */
    SCHECK(load(MANIFEST("[r]\npath = %s\nargs = beat 300 3\nrestart = always\nrestart_delay_ms = 150\nmax_restarts = 10\n", CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all(); pid_t p1 = S("r").pid;
    WAIT(S("r").pid != p1 && S("r").state == SUP_RUNNING, 2000);
    SCHECK(S("r").restarts == 1 && S("r").pid != p1 && alive(S("r").pid), "restarted once: restarts %d", S("r").restarts);
    SCHECK(!strcmp(S("r").last_exit, "exit 3"), "last exit '%s'", S("r").last_exit);
    SCHECK(strstr(LOG, "r: exited (exit 3)") && strstr(LOG, "r: restart 1 in 150 ms"), "logged:\n%s", LOG);
    sup_stop_all();

    /* 3b. kill -9 (as slay -f) is a failure too */
    SCHECK(load(MANIFEST("[k]\npath = %s\nargs = beat -1 0\nrestart = on-failure\nrestart_delay_ms = 50\n", CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all(); p1 = S("k").pid; kill(p1, SIGKILL);
    WAIT(S("k").pid != p1 && S("k").state == SUP_RUNNING, 2000);
    SCHECK(S("k").restarts == 1 && !strcmp(S("k").last_exit, "signal 9"), "SIGKILL -> restart (%d, %s)", S("k").restarts, S("k").last_exit);
    sup_stop_all();

    /* 4. on-failure: exit 0 is not restarted; never: nothing restarted */
    SCHECK(load(MANIFEST("[z]\npath = %s\nargs = beat 100 0\nrestart = on-failure\nrestart_delay_ms = 50\n"
                         "[n]\npath = %s\nargs = beat 100 4\nrestart = never\n", CHILD, CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all();
    WAIT(S("z").state == SUP_EXITED && S("n").state == SUP_EXITED, 2000);
    sup_poll(300);
    SCHECK(S("z").state == SUP_EXITED && S("z").restarts == 0 && !strcmp(S("z").last_exit, "exit 0"), "on-failure, exit 0: %s %d", SUP_STATE_NAMES[S("z").state], S("z").restarts);
    SCHECK(S("n").state == SUP_EXITED && S("n").restarts == 0 && !strcmp(S("n").last_exit, "exit 4"), "never: %s %d", SUP_STATE_NAMES[S("n").state], S("n").restarts);
    sup_stop_all();

    /* 5. crash loop: back-off doubles (50, 100, 200 ...) and max_restarts within the window -> FAILED, no more spawns */
    SCHECK(load(MANIFEST("[f]\npath = %s\nargs = beat 0 1\nrestart = always\nrestart_delay_ms = 50\nmax_restarts = 3\nrestart_window_s = 60\n", CHILD), err, sizeof err) == 0, "%s", err);
    t0 = now_ms(); sup_start_all();
    WAIT(S("f").state == SUP_FAILED, 4000);
    uint64_t took = now_ms() - t0;
    SCHECK(S("f").state == SUP_FAILED && S("f").restarts == 3 && S("f").pid == 0, "FAILED after 3 restarts (state %s, %d)", SUP_STATE_NAMES[S("f").state], S("f").restarts);
    SCHECK(took >= 50 + 100 + 200 - 20, "back-off doubled: %llu ms", (unsigned long long)took);
    SCHECK(strstr(LOG, "restart 2 in 100 ms") && strstr(LOG, "restart 3 in 200 ms") && strstr(LOG, "f: FAILED"), "back-off and FAILED logged:\n%s", LOG);
    sup_poll(500); SCHECK(S("f").restarts == 3 && S("f").state == SUP_FAILED, "no more restarts");
    sup_stop_all();

    /* 6. heartbeat: a hung process (no heartbeat) is killed after heartbeat_ms and restarted; a healthy one is never killed */
    SCHECK(load(MANIFEST("[h]\npath = %s\nargs = hang 200\nrestart = always\nrestart_delay_ms = 50\nheartbeat_ms = 400\n"
                         "[ok]\npath = %s\nargs = beat -1 0\nheartbeat_ms = 400\n", CHILD, CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all(); p1 = S("h").pid; pid_t pok = S("ok").pid;
    t0 = now_ms();
    WAIT(S("h").pid != p1 && S("h").pid > 0, 3000);
    took = now_ms() - t0;
    SCHECK(gone(p1) && S("h").heartbeat_kills == 1 && !strcmp(S("h").last_exit, "heartbeat timeout"), "hung child killed (%d, '%s')", S("h").heartbeat_kills, S("h").last_exit);
    SCHECK(took >= 500 && took <= 1500, "killed after its last heartbeat + 400 ms (%llu ms after start)", (unsigned long long)took);
    SCHECK(strstr(LOG, "h: no heartbeat for"), "heartbeat kill logged:\n%s", LOG);
    WAIT(0, 1300);
    SCHECK(S("ok").pid == pok && S("ok").heartbeat_kills == 0 && S("ok").restarts == 0, "healthy child untouched over 3x heartbeat_ms");
    /* a stopped process (SIGSTOP) is a hung process */
    kill(pok, SIGSTOP);
    WAIT(S("ok").pid != pok && S("ok").pid > 0, 2000);
    SCHECK(gone(pok) && S("ok").heartbeat_kills == 1 && S("ok").pid > 0, "SIGSTOPped child killed and restarted");
    sup_stop_all();

    /* 7. sup_restart: new process at once, not counted as a failure; stop_all escalates to SIGKILL for a child ignoring SIGTERM */
    SCHECK(load(MANIFEST("[m]\npath = %s\nargs = beat -1 0\n[t]\npath = %s\nargs = noterm\n", CHILD, CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all(); p1 = S("m").pid;
    SCHECK(sup_restart("m") == 0 && S("m").pid != p1 && S("m").pid > 0 && gone(p1) && S("m").restarts == 0, "manual restart");
    SCHECK(sup_restart("nope") == -1, "restart unknown name");
    pid_t pt = S("t").pid;
    usleep(300000);              /* let the child install its SIGTERM-ignore first (the race made this check flaky) */
    t0 = now_ms();
    sup_stop_all(); took = now_ms() - t0;
    SCHECK(gone(pt) && took >= 1500 && took <= 3500, "SIGTERM ignored -> SIGKILL after ~2 s (%llu ms)", (unsigned long long)took);

    /* 7b. a restarted dependency restarts its dependants once it is ready again (they hold state in it, e.g. /dev/kahuola);
     *     not counted as their failure; logged */
    unlink(RDY);
    SCHECK(load(MANIFEST("[a]\npath = %s\nargs = touch %s 100\nready_path = %s\nrestart_delay_ms = 50\n"
                         "[b]\npath = %s\nargs = beat -1 0\ndepends = a\n[c]\npath = %s\nargs = beat -1 0\n", CHILD, RDY, RDY, CHILD, CHILD), err, sizeof err) == 0, "%s", err);
    sup_start_all(); pid_t da = S("a").pid, db = S("b").pid, dc = S("c").pid;
    unlink(RDY); kill(da, SIGKILL);
    WAIT(S("b").pid != db && S("b").pid > 0, 3000);
    SCHECK(S("a").pid != da && S("a").restarts == 1 && S("b").pid != db && S("b").pid > 0 && S("b").restarts == 0, "dependant b restarted with a (b restarts %d)", S("b").restarts);
    SCHECK(S("c").pid == dc, "independent c untouched");
    SCHECK(strstr(LOG, "b: restarted because a restarted"), "logged:\n%s", LOG);
    sup_stop_all();

    /* 8. a spawn failure (missing binary) follows the restart policy and ends FAILED, never crashes the supervisor */
    SCHECK(load("[x]\npath = /nonexistent/kahuola-binary\nrestart = always\nrestart_delay_ms = 20\nmax_restarts = 2\n", err, sizeof err) == 0, "%s", err);
    sup_start_all();
    WAIT(S("x").state == SUP_FAILED, 3000);
    SCHECK(S("x").state == SUP_FAILED, "missing binary -> FAILED (%s, '%s')", SUP_STATE_NAMES[S("x").state], S("x").last_exit);
    sup_stop_all();

    /* 9. daemon side without a supervisor: no-op; with a closed descriptor: no SIGPIPE death */
    unsetenv("KAHUOLA_SUP_FD"); sup_heartbeat(); SCHECK(1, "heartbeat without supervisor");
    { int fds[2]; if (pipe(fds) == 0) { close(fds[0]); char v[16]; snprintf(v, sizeof v, "%d", fds[1]); setenv("KAHUOLA_SUP_FD", v, 1);
        sup_heartbeat(); SCHECK(1, "heartbeat into a closed pipe survived"); close(fds[1]); unsetenv("KAHUOLA_SUP_FD"); } }

    /* 10. backend selection */
    setenv("KAHUOLA_SUPERVISOR", "plms", 1);
    SCHECK(load(MANIFEST("[a]\npath = %s\n", CHILD), err, sizeof err) != 0 && strstr(err, "PLMS"), "plms stub refuses: %s", err);
    setenv("KAHUOLA_SUPERVISOR", "magic", 1);
    SCHECK(load(MANIFEST("[a]\npath = %s\n", CHILD), err, sizeof err) != 0 && strstr(err, "magic"), "unknown backend: %s", err);
    unsetenv("KAHUOLA_SUPERVISOR");
    unlink(MF); unlink(ORD); unlink(RDY);
    printf("  supervisor: manifest checks, dependency order + ready, crash/kill restart, policies, back-off + FAILED, heartbeat kill (hang, SIGSTOP), manual restart, SIGKILL escalation, spawn failure, backends\n");
}
