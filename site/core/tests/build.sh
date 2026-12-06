#!/bin/bash
# Builds the scenario runner twice, natively (gcc) and to WebAssembly (wasi-sdk), from the same sources:
#   site/core/tests/build.sh OUTDIR     -> OUTDIR/scen-host, OUTDIR/scen.wasm
# The target/tests suites are compiled unchanged, with trace.h forced in (risk_eval -> kc_trace_eval).
set -euo pipefail
cd "$(dirname "$0")"
OUT=$1; mkdir -p "$OUT"
T=../../../target; WASI=${WASI_SDK:-$HOME/tools/wasi-sdk}
CORE="$T/common/kjson.c $T/common/hz.c $T/common/risk.c $T/common/kgeo.c"
SUITES="$T/tests/test_risk.c $T/tests/test_boundary.c $T/tests/test_rules.c"
build() {   # $1 compiler, $2 output, $3 extra flags
  local o="$OUT/obj-$(basename "$2")"; rm -rf "$o"; mkdir -p "$o"
  for f in $SUITES; do $1 $3 -include trace.h -c "$f" -o "$o/$(basename "$f" .c).o"; done
  for f in $CORE scenarios_main.c trace.c; do $1 $3 -c "$f" -o "$o/$(basename "$f" .c).o"; done
  $1 $3 -o "$2" "$o"/*.o -lm
}
build gcc "$OUT/scen-host" "-std=c11 -D_DEFAULT_SOURCE -O2 -w"
build "$WASI/bin/clang --target=wasm32-wasip1 --sysroot=$WASI/share/wasi-sysroot" "$OUT/scen.wasm" "-std=c11 -D_DEFAULT_SOURCE -O2 -w -D_WASI_EMULATED_PROCESS_CLOCKS"
