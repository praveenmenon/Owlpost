#!/usr/bin/env bash
# Cross-compile static owlpost CLI archives into dist/cli/.
# Used by owlpost-ops when attaching CLI binaries to desktop GitHub releases.
#
# Env:
#   CLI_VERSION  - archive version (default: git describe, then 0.0.0-dev)
#   DEST         - output directory (default: <repo>/dist/cli)
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

normalize_version() {
  local v="$1"
  v="${v#desktop-v}"
  v="${v#v}"
  v="${v//\//-}"
  printf '%s' "$v"
}

if [ -z "${CLI_VERSION:-}" ]; then
  if CLI_VERSION="$(git -C "$ROOT" describe --tags --always --dirty 2>/dev/null)"; then
    :
  else
    CLI_VERSION="0.0.0-dev"
  fi
fi
CLI_VERSION="$(normalize_version "$CLI_VERSION")"
if [ -z "$CLI_VERSION" ]; then
  echo "CLI_VERSION is empty after normalize" >&2
  exit 1
fi

DEST="${DEST:-"$ROOT/dist/cli"}"
rm -rf "$DEST"
mkdir -p "$DEST"

WORKDIR="$(mktemp -d)"
trap 'rm -rf "$WORKDIR"' EXIT

write_zip() {
  local archive="$1"
  local src="$2"
  local arcname="$3"
  python3 - "$archive" "$src" "$arcname" <<'PY'
import sys
import zipfile

archive, src, arcname = sys.argv[1], sys.argv[2], sys.argv[3]
with zipfile.ZipFile(archive, "w", compression=zipfile.ZIP_DEFLATED) as zf:
    zf.write(src, arcname=arcname)
PY
}

build_one() {
  local goos="$1"
  local goarch="$2"
  local bin_name="owlpost"
  if [ "$goos" = "windows" ]; then
    bin_name="owlpost.exe"
  fi
  local out_dir="$WORKDIR/${goos}_${goarch}"
  mkdir -p "$out_dir"
  echo "Building ${goos}/${goarch}..."
  (
    cd "$ROOT/backend"
    CGO_ENABLED=0 GOOS="$goos" GOARCH="$goarch" go build -trimpath -ldflags="-s -w" -o "$out_dir/$bin_name" ./cmd/owlpost
  )
  local stem="owlpost-cli_${CLI_VERSION}_${goos}_${goarch}"
  if [ "$goos" = "windows" ]; then
    write_zip "$DEST/${stem}.zip" "$out_dir/$bin_name" "$bin_name"
  else
    tar -C "$out_dir" -czf "$DEST/${stem}.tar.gz" "$bin_name"
  fi
}

build_one linux amd64
build_one linux arm64
build_one darwin amd64
build_one darwin arm64
build_one windows amd64

CHECKSUMS="$DEST/owlpost-cli_${CLI_VERSION}_checksums.txt"
(
  cd "$DEST"
  if command -v sha256sum >/dev/null 2>&1; then
    sha256sum owlpost-cli_"${CLI_VERSION}"_*.tar.gz owlpost-cli_"${CLI_VERSION}"_*.zip
  else
    shasum -a 256 owlpost-cli_"${CLI_VERSION}"_*.tar.gz owlpost-cli_"${CLI_VERSION}"_*.zip
  fi
) >"$CHECKSUMS"

echo "CLI archives written to $DEST (version $CLI_VERSION)"
ls -lh "$DEST"
