# Spike C — resource manager `/dev/kahuola`
`kahuola_resmgr.c`: minimal dispatch/iofunc resmgr, `resmgr_attach("/dev/kahuola")`, custom `io_read` returning a JSON threat-state string with correct offset handling (EOF on 2nd read of the same open).
Run: `./build_run.sh` → `cat /dev/kahuola` prints `{"level":"NONE",…}`; the path disappears when the process is slain.  **PASS**
Runs as root (needs PROCMGR_AID_PATHSPACE). Phase 1: add `io_write`/notify (`ionotify`) so riskd can push state and readers can poll.
