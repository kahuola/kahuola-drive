/* Forced include for the scenario runner (site/core/tests): every risk_eval call made by the UNCHANGED target/tests suites
 * goes through kc_trace_eval, which calls the real core and prints its threat JSON, one line per call. The same runner is
 * built natively (gcc) and to WebAssembly (wasi-sdk); identical trace files = identical results. */
#define risk_eval kc_trace_eval
