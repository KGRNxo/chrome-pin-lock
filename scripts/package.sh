#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DIST_DIR="$ROOT_DIR/dist"
VERSION="$(node -p 'require(process.argv[1]).version' "$ROOT_DIR/manifest.json")"
CWS_ZIP="$DIST_DIR/chrome-pin-lock-cws-v${VERSION}.zip"
LOCAL_ZIP="$DIST_DIR/chrome-pin-lock-v${VERSION}.zip"

mkdir -p "$DIST_DIR"
rm -f "$CWS_ZIP" "$LOCAL_ZIP"

cd "$ROOT_DIR"

# 1. Chrome-Web-Store-Upload-Paket (ausschließlich Laufzeitdateien der Erweiterung)
zip -r -q "$CWS_ZIP" \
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
  icons/icon-128.png

# 2. Lokales Windows-Komplettpaket (Erweiterung + Windows-Installations-/Deinstallationsskripte)
zip -r -q "$LOCAL_ZIP" \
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
  PRIVACY.md \
  WINDOWS-INSTALLATION.md \
  windows/install-store-windows.ps1 \
  windows/install-store-windows.cmd \
  windows/store-config.txt \
  windows/install-windows.ps1 \
  windows/install-windows.cmd \
  windows/uninstall-windows.ps1 \
  windows/uninstall-windows.cmd \
  windows/updates.xml.template

echo "Created $CWS_ZIP"
echo "Created $LOCAL_ZIP"
