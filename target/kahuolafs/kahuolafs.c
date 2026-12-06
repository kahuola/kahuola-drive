/* kahuolafs — resource manager for /dev/kahuola (Kahu Ola Drive, M2).
 *
 * read():   one JSON object  {"seq":N,"updated":"ISO","mono_ns":{...},"threat":{...},"hazards":{...},"alert":{...}}\n
 *           mono_ns = CLOCK_MONOTONIC time each section was last written (used by alertd for its deadline).
 *           Each open() gets a consistent snapshot, taken when reading from offset 0 (lseek(fd,0,SEEK_SET) to refresh).
 * write():  exactly one message per write(), "<section> <json-object>\n", section = threat | hazards | alert | supervisor.
 *           threat — riskd; hazards — hazardd; alert — alertd (M4); supervisor — ksupervisor (M6, max 1 KiB). Max 3 KiB per section.
 * ionotify: _NOTIFY_COND_INPUT fires when the state changed since this OCB's last snapshot.
 *
 * Permissions: the node is root:root 0644 (only root may write). Usage: kahuolafs [-p path] [-v]
 */
#include <errno.h>
#include <fcntl.h>
#include <signal.h>
#include <stdarg.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

struct kocb;
#define IOFUNC_OCB_T struct kocb
#include <sys/iofunc.h>
#include <sys/dispatch.h>

#include "../common/kjson.h"

#define SECTION_MAX 3072
#define SUP_MAX     1024
#define SNAP_MAX    (3 * SECTION_MAX + SUP_MAX + 512)

typedef struct kocb {
    iofunc_ocb_t hdr;          /* must be first */
    char *snap; size_t snaplen;
    uint64_t seen_seq;         /* state seq captured in this OCB's snapshot */
} kocb_t;

static struct {
    char threat[SECTION_MAX], hazards[SECTION_MAX], alert[SECTION_MAX], supervisor[SUP_MAX];
    uint64_t mono_threat, mono_hazards, mono_alert;
    uint64_t n_threat, n_hazards, n_alert;    /* writes per section (lets alertd detect writes it never saw) */
    uint64_t seq;
    char updated[40];
} st;

static iofunc_attr_t attr;
static iofunc_notify_t notify[3];
static int verbose;

static void vlog(const char *fmt, ...) {
    if (!verbose) return;
    va_list ap; va_start(ap, fmt); fprintf(stderr, "kahuolafs: "); vfprintf(stderr, fmt, ap); fputc('\n', stderr); va_end(ap);
}

static void now_iso(char *out, size_t len) {
    struct timespec ts; clock_gettime(CLOCK_REALTIME, &ts);
    struct tm tm; gmtime_r(&ts.tv_sec, &tm);
    strftime(out, len, "%Y-%m-%dT%H:%M:%SZ", &tm);
}

static size_t build_snapshot(char *buf, size_t len) {
    int w = snprintf(buf, len, "{\"seq\":%llu,\"updated\":\"%s\",\"writes\":{\"threat\":%llu,\"hazards\":%llu,\"alert\":%llu},\"mono_ns\":{\"threat\":%llu,\"hazards\":%llu,\"alert\":%llu},"
                     "\"threat\":%s,\"hazards\":%s,\"alert\":%s,\"supervisor\":%s}\n",
                     (unsigned long long)st.seq, st.updated, (unsigned long long)st.n_threat, (unsigned long long)st.n_hazards, (unsigned long long)st.n_alert,
                     (unsigned long long)st.mono_threat, (unsigned long long)st.mono_hazards,
                     (unsigned long long)st.mono_alert, st.threat, st.hazards, st.alert, st.supervisor);
    return (w < 0 || (size_t)w >= len) ? 0 : (size_t)w;
}

/* ---- OCB allocation (per-open snapshot) ---- */
static kocb_t *ocb_calloc(resmgr_context_t *ctp, iofunc_attr_t *a) { (void)ctp; (void)a; return calloc(1, sizeof(kocb_t)); }
static void ocb_free(kocb_t *o) { free(o->snap); free(o); }
static iofunc_funcs_t ocb_funcs = {
    .nfuncs = _IOFUNC_NFUNCS, .ocb_calloc = ocb_calloc, .ocb_free = ocb_free,
    .attr_lock = iofunc_attr_lock, .attr_unlock = iofunc_attr_unlock, .attr_trylock = iofunc_attr_trylock,
};
static iofunc_mount_t mountpoint = { .funcs = &ocb_funcs };

/* ---- I/O handlers ---- */
static int io_read(resmgr_context_t *ctp, io_read_t *msg, kocb_t *ocb) {
    int status = iofunc_read_verify(ctp, msg, &ocb->hdr, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    if (ocb->hdr.offset == 0 || !ocb->snap) {             /* fresh snapshot at the start of a read pass */
        char *b = realloc(ocb->snap, SNAP_MAX);
        if (!b) return ENOMEM;
        ocb->snap = b;
        ocb->snaplen = build_snapshot(ocb->snap, SNAP_MAX);
        ocb->seen_seq = st.seq;
    }
    size_t off = (size_t)ocb->hdr.offset;
    size_t n = off < ocb->snaplen ? ocb->snaplen - off : 0;
    if (n > (size_t)msg->i.nbytes) n = msg->i.nbytes;
    _IO_SET_READ_NBYTES(ctp, n);
    if (n) {
        SETIOV(ctp->iov, ocb->snap + off, n);
        ocb->hdr.offset += n;
        ocb->hdr.attr->flags |= IOFUNC_ATTR_ATIME;
    }
    return _RESMGR_NPARTS(n ? 1 : 0);
}

static int io_write(resmgr_context_t *ctp, io_write_t *msg, kocb_t *ocb) {
    int status = iofunc_write_verify(ctp, msg, &ocb->hdr, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    size_t nbytes = _IO_WRITE_GET_NBYTES(msg);
    if (nbytes == 0) { _IO_SET_WRITE_NBYTES(ctp, 0); return _RESMGR_NPARTS(0); }
    if (nbytes > SECTION_MAX + 16) return EMSGSIZE;
    char buf[SECTION_MAX + 17];
    if (resmgr_msgget(ctp, buf, nbytes, sizeof(msg->i)) != (ssize_t)nbytes) return EIO;
    buf[nbytes] = 0;

    char *sp = strchr(buf, ' ');
    if (!sp) return EINVAL;
    *sp = 0;
    const char *section = buf, *json = sp + 1;
    size_t jlen = strlen(json);
    while (jlen && (json[jlen - 1] == '\n' || json[jlen - 1] == '\r' || json[jlen - 1] == ' ')) jlen--;
    if (!jlen || jlen >= SECTION_MAX || !kj_is_object(json, jlen)) { vlog("rejected write: invalid JSON for '%s'", section); return EINVAL; }

    char *dst = NULL; uint64_t *mono = NULL, *cnt = NULL;
    if (!strcmp(section, "threat")) { dst = st.threat; mono = &st.mono_threat; cnt = &st.n_threat; }
    else if (!strcmp(section, "hazards")) { dst = st.hazards; mono = &st.mono_hazards; cnt = &st.n_hazards; }
    else if (!strcmp(section, "alert")) { dst = st.alert; mono = &st.mono_alert; cnt = &st.n_alert; }
    else if (!strcmp(section, "supervisor")) {                      /* status only: no mono/write counters (alertd ignores it) */
        static uint64_t sup_mono, sup_n;
        if (jlen >= SUP_MAX) { vlog("rejected write: supervisor section too large"); return EINVAL; }
        dst = st.supervisor; mono = &sup_mono; cnt = &sup_n;
    }
    if (!dst) { vlog("rejected write: unknown section '%s'", section); return EINVAL; }
    memcpy(dst, json, jlen); dst[jlen] = 0;
    (*cnt)++;
    { struct timespec ts; clock_gettime(CLOCK_MONOTONIC, &ts); *mono = (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec; }
    st.seq++;
    now_iso(st.updated, sizeof st.updated);

    char tmp[SNAP_MAX];
    attr.nbytes = build_snapshot(tmp, sizeof tmp);
    attr.flags |= IOFUNC_ATTR_MTIME | IOFUNC_ATTR_CTIME;
    vlog("seq %llu: %s updated (%zu bytes)", (unsigned long long)st.seq, section, jlen);

    iofunc_notify_trigger(notify, 1, IOFUNC_NOTIFY_INPUT);   /* wake armed readers */

    _IO_SET_WRITE_NBYTES(ctp, nbytes);
    return _RESMGR_NPARTS(0);
}

static int io_notify(resmgr_context_t *ctp, io_notify_t *msg, kocb_t *ocb) {
    int trig = 0;
    if (ocb->seen_seq != st.seq || !ocb->snap) trig |= _NOTIFY_COND_INPUT;   /* unseen state */
    trig |= _NOTIFY_COND_OUTPUT;                                              /* always writable */
    return iofunc_notify(ctp, msg, notify, trig, NULL, NULL);
}

static int io_close_ocb(resmgr_context_t *ctp, void *reserved, kocb_t *ocb) {
    iofunc_notify_remove(ctp, notify);
    return iofunc_close_ocb_default(ctp, reserved, &ocb->hdr);
}

static volatile sig_atomic_t stop;
static void on_term(int s) { (void)s; stop = 1; }

int main(int argc, char **argv) {
    const char *path = "/dev/kahuola";
    int opt;
    while ((opt = getopt(argc, argv, "p:v")) != -1) {
        if (opt == 'p') path = optarg; else if (opt == 'v') verbose = 1;
        else { fprintf(stderr, "usage: %s [-p path] [-v]\n", argv[0]); return 2; }
    }

    /* placeholder until riskd writes: never "NONE" (a reader must not see "no threat" when nothing was evaluated) */
    snprintf(st.threat, sizeof st.threat, "{\"level\":\"UNKNOWN\",\"reason\":\"RISKD_NOT_RUNNING\",\"data_state\":\"missing\",\"source\":\"init\"}");
    snprintf(st.hazards, sizeof st.hazards, "{\"state\":\"empty\",\"note\":\"hazardd not running\"}");
    snprintf(st.alert, sizeof st.alert, "{\"state\":\"none\",\"note\":\"alertd not running\"}");
    snprintf(st.supervisor, sizeof st.supervisor, "{\"backend\":\"none\",\"note\":\"no supervisor running\"}");
    now_iso(st.updated, sizeof st.updated);

    dispatch_t *dpp = dispatch_create();
    if (!dpp) { perror("dispatch_create"); return 1; }

    static resmgr_connect_funcs_t cf; static resmgr_io_funcs_t iof;
    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &cf, _RESMGR_IO_NFUNCS, &iof);
    iof.read = io_read; iof.write = io_write; iof.notify = io_notify; iof.close_ocb = io_close_ocb;

    iofunc_attr_init(&attr, S_IFNAM | 0644, NULL, NULL);
    attr.uid = 0; attr.gid = 0;
    attr.mount = &mountpoint;
    IOFUNC_NOTIFY_INIT(notify);
    { char tmp[SNAP_MAX]; attr.nbytes = build_snapshot(tmp, sizeof tmp); }

    resmgr_attr_t rattr; memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1; rattr.msg_max_size = SECTION_MAX + 256;
    if (resmgr_attach(dpp, &rattr, path, _FTYPE_ANY, 0, &cf, &iof, &attr) == -1) { perror("resmgr_attach"); return 1; }

    struct sigaction sa = { .sa_handler = on_term }; sigemptyset(&sa.sa_mask);
    sigaction(SIGTERM, &sa, NULL); sigaction(SIGINT, &sa, NULL);

    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    fprintf(stderr, "kahuolafs: %s ready\n", path);
    while (!stop) {
        dispatch_context_t *c = dispatch_block(ctp);
        if (!c) { if (errno == EINTR) continue; perror("dispatch_block"); break; }
        ctp = c;
        dispatch_handler(ctp);
    }
    fprintf(stderr, "kahuolafs: exiting\n");
    return 0;
}
