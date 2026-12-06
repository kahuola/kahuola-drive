#include "../../../target/common/risk.h"
#include <stdio.h>
static char buf[8192];
static unsigned long n;
void kc_trace_eval(const risk_input *in, risk_output *out) {
    risk_eval(in, out);
    int k = risk_json(out, NULL, buf, sizeof buf);
    printf("%lu %d %s\n", ++n, k, k > 0 ? buf : "");
    k = risk_json_bounded(out, NULL, buf, sizeof buf, 3000);
    printf("%lu b%d %s\n", n, k, k > 0 ? buf : "");
}
