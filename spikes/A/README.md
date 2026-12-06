# Spike A — toolchain
`hello.c` cross-compiled with `qcc -Vgcc_ntox86_64` (GCC 12.2.0, SDP 8.0 Build 141), copied with scp, run on the QEMU target.
Run: `./build_run.sh`  → `Hello from Kahu Ola Drive on QNX 8.0.0 … (x86pc)`  **PASS**
Note: the SDP toolchain (8.0 GA, Dec 2023) is older than the target image's kernel build (2026-06); binaries ran fine.
