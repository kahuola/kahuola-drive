#!/bin/bash
set -e
source ~/qnx800/qnxsdp-env.sh >/dev/null
cd "$(dirname "$0")"; mkdir -p build
qcc -Vgcc_ntox86_64 -Wall -O2 -o build/hello hello.c
file build/hello
scp -q build/hello qnx:/tmp/hello && ssh qnx /tmp/hello
