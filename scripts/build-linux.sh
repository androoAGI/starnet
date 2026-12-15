#!/usr/bin/env bash
# Build on Linux; the resulting Debian bundle can also be extracted without root.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
[[ "$(uname -s)" == Linux ]] || { echo "Linux required." >&2; exit 1; }
for tool in node npm cargo rustc pkg-config patchelf dpkg-deb; do
  command -v "$tool" >/dev/null || { echo "Missing dependency: $tool (see docs/LINUX.md)" >&2; exit 1; }
done
[[ "$(node -p 'process.versions.node.split(".")[0]')" == 22 ]] || { echo "Use Node.js 22.x (see docs/LINUX.md)." >&2; exit 1; }
npm ci --no-audit --no-fund
node --test test/prepare-node.test.js test/parent-watch.test.js
npm run desktop:build -- --bundles deb -- --locked
printf '\nLinux bundle:\n'
find src-tauri/target/release/bundle/deb -maxdepth 1 -name '*.deb' -type f -print
