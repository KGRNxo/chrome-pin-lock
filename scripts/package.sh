#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
OUT_ZIP="$DIST_DIR/chrome-pin-lock-v1.0.0.zip"

mkdir -p "$DIST_DIR"
rm -f "$OUT_ZIP"

cd "$ROOT_DIR"
zip -r -q "$OUT_ZIP" \
  manifest.json \
  background.js \
  lock.html \
  lock.js \
  options.html \
  options.js \
  styles.css \
  lib/crypto.js \
  lib/policy.js \
  icons/icon-16.png \
  icons/icon-32.png \
  icons/icon-48.png \
  icons/icon-128.png \
  WINDOWS-INSTALLATION.md \
  windows/install-windows.ps1 \
  windows/install-windows.cmd \
  windows/uninstall-windows.ps1 \
  windows/uninstall-windows.cmd \
  windows/updates.xml.template

echo "Created $OUT_ZIP"
