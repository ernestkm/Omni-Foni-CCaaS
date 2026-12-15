#!/usr/bin/env bash
# Generates SPDX JSON SBOMs with syft.
# Usage: scripts/generate-sbom.sh [target] [name]
#   target defaults to dir:.
#   SBOM_DIR defaults to ./sbom (override or keep it out of git).
set -euo pipefail

command -v syft >/dev/null || { echo 'syft is required (https://github.com/anchore/syft)' >&2; exit 1; }

target=${1:-dir:.}
name=${2:-omni-foni}
out=${SBOM_DIR:-./sbom}
install -d -m 750 "$out"

syft "$target" \
  --exclude './node_modules' \
  --exclude './web/node_modules' \
  --exclude './web/dist' \
  -o "spdx-json=$out/$name.spdx.json"

echo "wrote $out/$name.spdx.json"
