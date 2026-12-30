#!/usr/bin/env bash
# Copy dist/cli archives into DEST so owlpost-ops can merge them with
# desktop/release/ before desktop/scripts/publish-github-release.js runs.
#
# Env:
#   DEST  - destination directory (required), typically ARTIFACTS_DIR
#   SRC   - source directory (default: <repo>/dist/cli)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="${SRC:-"$ROOT/dist/cli"}"

if [ -z "${DEST:-}" ]; then
  echo "DEST is required (directory that publish-github-release.js will upload)" >&2
  exit 1
fi
if [ ! -d "$SRC" ]; then
  echo "CLI archive directory not found: $SRC (run make build-cli first)" >&2
  exit 1
fi

mkdir -p "$DEST"
shopt -s nullglob
files=("$SRC"/owlpost-cli_*)
if [ ${#files[@]} -eq 0 ]; then
  echo "No owlpost-cli_* files in $SRC" >&2
  exit 1
fi
cp -a "${files[@]}" "$DEST/"
echo "Staged ${#files[@]} CLI archive file(s) into $DEST"
