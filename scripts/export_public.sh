#!/bin/bash
# Public release export (owner decision 2026-12-05): the committed tree at HEAD, minus the paths in
# scripts/public_exclude.txt, written to a NEW folder outside the project as a fresh git repository with ONE commit by
# "Kahu Ola Team". The full history stays private in this repository. No remote is added and nothing is pushed.
#   scripts/export_public.sh <new-folder-outside-the-project>
# Uncommitted changes are not exported (HEAD only).
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT=$(pwd -P)
DEST_IN=${1:?usage: scripts/export_public.sh <new-folder-outside-the-project>}
PARENT=$(dirname "$DEST_IN")
[ -d "$PARENT" ] || { echo "refusing: parent folder $PARENT does not exist" >&2; exit 2; }
DEST="$(cd "$PARENT" && pwd -P)/$(basename "$DEST_IN")"
case "$DEST/" in "$ROOT"/*) echo "refusing: $DEST is inside the project" >&2; exit 2;; esac
[ -e "$DEST" ] && { echo "refusing: $DEST already exists" >&2; exit 2; }
[ -z "$(git status --porcelain)" ] || echo "note: uncommitted changes are not exported (HEAD only)" >&2

mapfile -t EXCLUDE < <(grep -vE '^[[:space:]]*(#|$)' scripts/public_exclude.txt)
mkdir "$DEST"
git archive --format=tar HEAD | tar -x -C "$DEST"
for p in "${EXCLUDE[@]}"; do
  case "$p" in /*|*..*) echo "refusing exclude entry: $p" >&2; exit 2;; esac
  rm -rf -- "${DEST:?}/$p"
done

cd "$DEST"
git init -q -b main
git add -A
GIT_AUTHOR_NAME="Kahu Ola Team" GIT_AUTHOR_EMAIL="noreply@kahuola.org" \
GIT_COMMITTER_NAME="Kahu Ola Team" GIT_COMMITTER_EMAIL="noreply@kahuola.org" \
  git -c user.name="Kahu Ola Team" -c user.email="noreply@kahuola.org" commit -q -m "Kahu Ola Drive (prototype): public release

Hazard alerts on QNX 8.0 in QEMU, with a Cloudflare Worker for public hazard data. Prototype, not for real driving
decisions. Apache-2.0; third-party items in NOTICE; no QNX software included.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
echo "exported $(git ls-files | wc -l) files to $DEST (1 commit, no remote)"
