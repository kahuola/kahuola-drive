#!/bin/bash
# Local dev server. Reads FIRMS_MAP_KEY from ~/kahuola-drive/.env (never copied).
# Wrangler's local trace store (.wrangler/state/v3/observability) records outgoing request URLs, and FIRMS URLs carry the
# key in their path. It cannot be switched off from the CLI, so this wrapper deletes it before start and on exit.
cd "$(dirname "$0")/.."
TRACE=.wrangler/state/v3/observability
cleanup() { rm -rf "$TRACE"; }
trap cleanup EXIT INT TERM
cleanup
WRANGLER_SEND_METRICS=false npx wrangler dev --port 8787 --ip 127.0.0.1 --env-file ../.env --test-scheduled "$@"
