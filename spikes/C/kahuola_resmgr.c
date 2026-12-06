/* Spike C: minimal resource manager. Registers /dev/kahuola; read() returns the current threat state. */
#include <errno.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/iofunc.h>
#include <sys/dispatch.h>

static const char *state =
    "{\"level\":\"NONE\",\"source\":\"spike-c\",\"msg\":\"Kahu Ola Drive threat state\"}\n";

static resmgr_connect_funcs_t connect_funcs;
static resmgr_io_funcs_t io_funcs;
static iofunc_attr_t attr;

static int io_read(resmgr_context_t *ctp, io_read_t *msg, RESMGR_OCB_T *ocb) {
    int status = iofunc_read_verify(ctp, msg, ocb, NULL);
    if (status != EOK) return status;
    if ((msg->i.xtype & _IO_XTYPE_MASK) != _IO_XTYPE_NONE) return ENOSYS;

    size_t len = strlen(state);
    size_t off = (size_t)ocb->offset;
    size_t n = off < len ? len - off : 0;
    if (n > (size_t)msg->i.nbytes) n = msg->i.nbytes;

    _IO_SET_READ_NBYTES(ctp, n);
    if (n) {
        SETIOV(ctp->iov, (void *)(state + off), n);
        ocb->offset += n;
        ocb->attr->flags |= IOFUNC_ATTR_ATIME;
    }
    return _RESMGR_NPARTS(n ? 1 : 0);
}

int main(void) {
    dispatch_t *dpp = dispatch_create();
    if (!dpp) { perror("dispatch_create"); return EXIT_FAILURE; }

    iofunc_func_init(_RESMGR_CONNECT_NFUNCS, &connect_funcs, _RESMGR_IO_NFUNCS, &io_funcs);
    io_funcs.read = io_read;
    iofunc_attr_init(&attr, S_IFNAM | 0444, NULL, NULL);
    attr.nbytes = strlen(state);

    resmgr_attr_t rattr; memset(&rattr, 0, sizeof rattr);
    rattr.nparts_max = 1; rattr.msg_max_size = 2048;

    if (resmgr_attach(dpp, &rattr, "/dev/kahuola", _FTYPE_ANY, 0, &connect_funcs, &io_funcs, &attr) == -1) {
        perror("resmgr_attach"); return EXIT_FAILURE;
    }
    dispatch_context_t *ctp = dispatch_context_alloc(dpp);
    printf("kahuola_resmgr: /dev/kahuola registered\n"); fflush(stdout);
    for (;;) {
        if (!(ctp = dispatch_block(ctp))) { perror("dispatch_block"); return EXIT_FAILURE; }
        dispatch_handler(ctp);
    }
}
