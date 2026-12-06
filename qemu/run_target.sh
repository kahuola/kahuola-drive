#!/bin/bash
# Boot the QNX SDP 8.0 Quick Start QEMU image headless.
# - Base image is untouched; writes go to target-overlay.qcow2 (delete it to reset the target).
# - Serial console (root ksh) on unix socket ./serial.sock ; QEMU monitor on ./monitor.sock
# - Port forwards, localhost only: host 127.0.0.1:2222 -> target 22 (ssh), host 127.0.0.1:8080 -> target 8080 (HMI bridge)
cd "$(dirname "$0")"
exec qemu-system-x86_64 \
  -enable-kvm -cpu host -smp 4 -m 4G \
  -drive file=target-overlay.qcow2,format=qcow2,if=ide \
  -netdev user,id=net0,hostfwd=tcp:127.0.0.1:2222-:22,hostfwd=tcp:127.0.0.1:8080-:8080 \
  -device virtio-net-pci,netdev=net0,mac=52:54:00:cf:bf:ed \
  -display none -vga none \
  -chardev socket,id=ser0,path=./serial.sock,server=on,wait=off,logfile=./boot.log \
  -serial chardev:ser0 \
  -monitor unix:./monitor.sock,server,nowait \
  -pidfile ./qemu.pid "$@"
