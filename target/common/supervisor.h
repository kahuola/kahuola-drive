/* supervisor — process supervision for Kahu Ola Drive (M6, docs/ARCHITECTURE.md). Daemons and demo scripts never depend on which
 * backend runs them. Tests: tests/test_supervisor.c (real child processes, host and target).
 *
 * Manifest (config/services.conf), one section per service, in any order:
 *     [riskd]
 *     path = /data/kahuola/bin/riskd
 *     args = -c ${RCONF}              # split on spaces after ${VAR} expansion from the environment (unset -> error)
 *     priority = 10                   # 0 = inherit; policy = fifo | rr | other (default other)
 *     restart = always                # always | on-failure | never
 *     max_restarts = 5                # within restart_window_s (default 60): more -> FAILED, no more restarts
 *     restart_delay_ms = 200          # first delay; doubles per consecutive failure, max 10 s; reset after 30 s up
 *     heartbeat_ms = 5000             # 0 = no heartbeat; otherwise no heartbeat for this long -> SIGKILL + restart
 *     depends = kahuolafs             # comma list; started after them (and after their ready_path exists)
 *     ready_path = /dev/kahuola       # optional: the service counts as ready when this path exists (timeout ready_timeout_ms, 5000)
 *     log = /data/kahuola/log/riskd.log   # stdout/stderr appended here (default /dev/null); stdin is /dev/null
 *   Global keys before the first section: none required. Unknown keys, a duplicate name, a missing path, an unknown or
 *   cyclic dependency, or a bad value are load errors (the manifest is never half-applied).
 *
 * Expected behaviour of the watchdog backend (the default):
 *   - start_all starts every service in dependency order; a dependency must be running and ready first;
 *   - an exited child is restarted by its policy (always: any exit; on-failure: non-zero exit or signal; never: no restart);
 *     the delay doubles per consecutive failure (restart_delay_ms, 2x, 4x, ... max 10 s) and resets after 30 s up;
 *   - more than max_restarts restarts within restart_window_s -> state FAILED, logged, no further restarts;
 *   - heartbeat_ms > 0: no heartbeat for heartbeat_ms since the last one (or since start) -> SIGKILL, logged, restarted
 *     (a hung or stopped process is treated like a crash);
 *   - a service restarted by policy restarts its dependants once it is ready again (they keep state or connections in it,
 *     e.g. /dev/kahuola); logged, not counted as their failure;
 *   - sup_restart: terminate (SIGTERM, then SIGKILL after 2 s) and start again at once, not counted as a failure;
 *   - stop_all: SIGTERM to every child in reverse dependency order, SIGKILL to any still alive after 2 s; no restarts;
 *   - every state change is reported through the logger callback (one line, no vehicle data).
 * Backend "plms": a stub until the official PLMS documentation and licence are confirmed; sup_load fails.
 * Backend selection: environment KAHUOLA_SUPERVISOR = watchdog (default) | plms.
 *
 * Daemon side: sup_heartbeat() sends at most one heartbeat per 100 ms over the descriptor the supervisor passes in
 * KAHUOLA_SUP_FD. Without a supervisor it does nothing; it never blocks, and a vanished supervisor never kills the daemon
 * (SIGPIPE is ignored for the heartbeat write). */
#ifndef KAHUOLA_SUPERVISOR_H
#define KAHUOLA_SUPERVISOR_H
#include <stddef.h>
#include <stdint.h>
#include <sys/types.h>

#define SUP_MAX_SERVICES 12
typedef enum { SUP_STOPPED = 0, SUP_RUNNING, SUP_BACKOFF, SUP_FAILED, SUP_EXITED } sup_run_state;
extern const char *const SUP_STATE_NAMES[5];      /* stopped running backoff failed exited */

typedef struct {
    char name[24];
    sup_run_state state;
    pid_t pid;                 /* 0 when not running */
    int restarts;              /* restarts since start_all (failures and heartbeat kills; not sup_restart) */
    int heartbeat_kills;
    char last_exit[40];        /* "exit 3", "signal 9", "heartbeat timeout", "spawn failed: ..." */
    uint64_t up_ms;            /* time since the current process started (0 if not running) */
} sup_status_t;

/* --- the interface --- */
int  sup_load(const char *manifest_path, char *err, size_t errlen);   /* 0 ok; chooses the backend */
int  sup_start_all(void);                                             /* 0 ok; -1 if a service could not be started/readied */
void sup_stop_all(void);
int  sup_status(const char *name, sup_status_t *st);                  /* 0 ok, -1 unknown name */
int  sup_restart(const char *name);
void sup_heartbeat(void);                                             /* called by each daemon in its main loop */

/* --- driving the watchdog backend (ksupervisor's loop) --- */
int  sup_poll(int timeout_ms);                    /* waits up to timeout_ms; handles exits, heartbeats, restarts; returns state changes */
int  sup_count(void);
int  sup_status_at(int i, sup_status_t *st);
int  sup_status_json(char *buf, size_t len);      /* {"backend":"watchdog","services":[{"name":..,"state":..,"restarts":N,..}]} */
void sup_set_logger(void (*fn)(const char *line));
const char *sup_backend(void);
#endif
