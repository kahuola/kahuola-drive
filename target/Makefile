# Kahu Ola Drive — QNX target code (M2: kahuolafs, hazardd, kwatch) + host unit tests.
#   make            cross-compile for QNX x86_64 (needs: source ~/qnx800/qnxsdp-env.sh)
#   make test       host unit tests with gcc (+ ASan/UBSan)
#   make deploy     copy binaries + config to the QEMU target (ssh alias "qnx")
QCC      ?= qcc
QFLAGS   := -Vgcc_ntox86_64 -std=gnu11 -Wall -Wextra -O2 -D_QNX_SOURCE
OUT      := build/x86_64
COMMON   := common/kjson.c common/kconf.c common/corridor.c common/summary.c common/httpcheck.c
RISK     := common/kgeo.c common/hz.c common/risk.c
ALERT    := common/alertpolicy.c

all: $(OUT)/kahuolafs $(OUT)/hazardd $(OUT)/riskd $(OUT)/alertd $(OUT)/hmi-bridge $(OUT)/kwatch $(OUT)/cpuhog $(OUT)/setclock $(OUT)/test_main $(OUT)/sup_child $(OUT)/ksupervisor

$(OUT):
	mkdir -p $@
$(OUT)/kahuolafs: kahuolafs/kahuolafs.c common/kjson.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/hazardd: hazardd/hazardd.c common/winpolicy.c $(COMMON) common/supervisor.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^ -lcurl -lsocket -lm
$(OUT)/riskd: riskd/riskd.c $(COMMON) $(RISK) common/supervisor.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^ -lm
# unit tests cross-compiled for the target (run from /data/kahuola/tests, see scripts/deploy.sh)
$(OUT)/test_main: tests/test_main.c tests/test_risk.c tests/test_alert.c tests/test_boundary.c tests/test_winpolicy.c tests/test_rules.c tests/test_supervisor.c common/winpolicy.c common/supervisor.c $(COMMON) $(RISK) $(ALERT) | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^ -lm
$(OUT)/sup_child: tests/sup_child.c common/supervisor.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/ksupervisor: supervisor/ksupervisor.c common/supervisor.c common/kconf.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/alertd: alertd/alertd.c common/alertpolicy.c common/kjson.c common/kconf.c common/supervisor.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/hmi-bridge: hmi/hmi-bridge.c common/kconf.c common/supervisor.c common/httpcheck.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^ -lsocket -lcrypto
$(OUT)/setclock: tools/setclock.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/cpuhog: tools/cpuhog.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^
$(OUT)/kwatch: tools/kwatch.c | $(OUT)
	$(QCC) $(QFLAGS) -o $@ $^

test:
	mkdir -p build/host
	gcc -std=c11 -D_DEFAULT_SOURCE -Wall -Wextra -O2 -o build/host/sup_child tests/sup_child.c common/supervisor.c
	gcc -std=c11 -D_DEFAULT_SOURCE -Wall -Wextra -O2 -o build/host/test_main tests/test_main.c tests/test_risk.c tests/test_alert.c tests/test_boundary.c tests/test_winpolicy.c tests/test_rules.c tests/test_supervisor.c common/winpolicy.c common/supervisor.c $(COMMON) $(RISK) $(ALERT) -lm
	cd tests && ../build/host/test_main
	gcc -std=c11 -D_DEFAULT_SOURCE -g -O1 -fsanitize=address,undefined -fno-sanitize-recover=all -fno-omit-frame-pointer -o build/host/test_main_asan tests/test_main.c tests/test_risk.c tests/test_alert.c tests/test_boundary.c tests/test_winpolicy.c tests/test_rules.c tests/test_supervisor.c common/winpolicy.c common/supervisor.c $(COMMON) $(RISK) $(ALERT) -lm
	cd tests && ../build/host/test_main_asan

fuzz:
	mkdir -p build/host
	gcc -std=gnu11 -D_DEFAULT_SOURCE -g -O1 -fsanitize=address,undefined,float-cast-overflow -fno-sanitize-recover=all -fno-omit-frame-pointer \
	    -o build/host/fuzz_parsers tests/fuzz_parsers.c $(COMMON) $(RISK) -lm
	cd tests && ../build/host/fuzz_parsers $(FUZZ_ITERS)

www:
	python3 -I scripts/build_hmi.py

test-web: www
	node --test web/tests/*.test.mjs

deploy: all
	scripts/deploy.sh

clean:
	rm -rf build

.PHONY: all test deploy clean www test-web fuzz
FUZZ_ITERS ?= 100000
