#!/bin/bash
# Builds the decision core for the browser: site/core/kahuola_core.c + target/common/{kjson,hz,risk,kgeo,corridor,alertpolicy,summary}.c, unchanged,
# with wasi-sdk (https://github.com/WebAssembly/wasi-sdk, version 34.0, in ~/tools/wasi-sdk or $WASI_SDK).
#   site/core/build.sh [OUT]   (default: site/core/kahuola_core.wasm, committed so the site builds without wasi-sdk)
set -euo pipefail
cd "$(dirname "$0")"
WASI=${WASI_SDK:-$HOME/tools/wasi-sdk}; T=../../target/common; OUT=${1:-kahuola_core.wasm}
grep -q '^34\.0' "$WASI/VERSION" || { echo "wasi-sdk 34.0 expected in $WASI" >&2; exit 2; }
"$WASI/bin/clang" --target=wasm32-wasip1 --sysroot="$WASI/share/wasi-sysroot" -std=c11 -D_DEFAULT_SOURCE -Oz \
  -ffunction-sections -fdata-sections -mexec-model=reactor -Wall -Wextra -Werror \
  -ffile-prefix-map="$PWD/"= -ffile-prefix-map="$WASI/"=wasi-sdk/ \
  -Wl,--gc-sections -Wl,--strip-all -o "$OUT" kahuola_core.c $T/kjson.c $T/hz.c $T/risk.c $T/kgeo.c $T/corridor.c $T/alertpolicy.c $T/summary.c -lm
echo "built $OUT ($(wc -c < "$OUT") bytes)"
