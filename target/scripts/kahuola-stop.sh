#!/bin/sh
# Runs ON THE TARGET. Stops all Kahu Ola processes (the supervisor first, so it does not restart them).
slay ksupervisor 2>/dev/null && sleep 3          # SIGTERM: it stops its services (SIGKILL after 2 s)
for p in ksupervisor riskd hazardd hmi-bridge alertd cpuhog kwatch kahuolafs; do slay -f $p 2>/dev/null; done
echo stopped
