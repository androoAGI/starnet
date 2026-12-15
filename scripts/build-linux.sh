#!/usr/bin/env bash
# Build on Linux; the resulting Debian bundle can also be extracted without root.
set -euo pipefail
umask 022
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ "$(uname -s)" == Linux ]] || { echo "Linux required." >&2; exit 1; }
for tool in node npm cargo rustc pkg-config patchelf dpkg-deb; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool (see docs/LINUX.md)" >&2; exit 1; }
done
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]] || { echo "Use Node.js 22.x (see docs/LINUX.md)." >&2; exit 1; }
npm ci --no-audit --no-fund
node --test test/prepare-node.test.js test/parent-watch.test.js
# linuxdeploy bundles a strip binary that cannot parse modern RELR ELF sections.
# Extraction mode also permits building on CI runners without FUSE.
export NO_STRIP=1 APPIMAGE_EXTRACT_AND_RUN=1
npm run desktop:build -- --bundles "${STARNET_LINUX_BUNDLES:-deb,appimage}" -- --locked
printf '\nLinux bundle:\n'
find src-tauri/target/release/bundle -maxdepth 2 -type f \( -name '*.deb' -o -name '*.AppImage' \) -print
