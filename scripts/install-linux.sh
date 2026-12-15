#!/usr/bin/env bash
# Install a trusted, locally built .deb into the current user's home, without sudo.
set -euo pipefail
[[ $# == 1 ]] || { echo "Usage: $0 path/to/StarNet.deb" >&2; exit 2; }
[[ "$(uname -s)" == Linux ]] || { echo "Linux required." >&2; exit 1; }
package="$(realpath -- "$1")"
[[ -f "$package" ]] || { echo "Package not found." >&2; exit 1; }
command -v dpkg-deb >/dev/null || { echo "Install dpkg (dpkg-deb) first." >&2; exit 1; }
[[ "$(dpkg-deb -f "$package" Package)" == star-net ]] || { echo "Not a StarNet package." >&2; exit 1; }
version="$(dpkg-deb -f "$package" Version)"
arch="$(dpkg-deb -f "$package" Architecture)"
[[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+([.+~-][a-zA-Z0-9.+~-]+)?$ ]] || { echo "Unexpected package version." >&2; exit 1; }
case "$(uname -m):$arch" in x86_64:amd64|aarch64:arm64) ;; *) echo "Architecture mismatch: $arch" >&2; exit 1;; esac
prefix="$HOME/.local/opt"
dest="$prefix/starnet-$version"
apps="${XDG_DATA_HOME:-$HOME/.local/share}/applications"
entry="$apps/starnet.desktop"
[[ ! -e "$dest" && ! -L "$dest" ]] || { echo "Already installed: $dest" >&2; exit 1; }
[[ ! -e "$entry" && ! -L "$entry" ]] || { echo "Existing desktop entry: $entry; remove or back it up before installing." >&2; exit 1; }
# Desktop Entry spec: escape backslash, double quote, backtick and dollar in quoted Exec.
# Reject unusual path characters instead of emitting an ambiguous desktop entry.
if [[ "$dest" =~ [\"\$\`\%] || "$dest" == *$'\n'* ]]; then
  echo "Unsupported home path for desktop entry." >&2
  exit 1
fi
mkdir -p -- "$prefix" "$apps"
stage="$(mktemp -d "$prefix/.starnet-install-XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT
dpkg-deb -x "$package" "$stage"
[[ -x "$stage/usr/bin/skynet-desktop" && -x "$stage/usr/bin/starnet-node" && -f "$stage/usr/lib/StarNet/sidecar/index.js" ]] || { echo "Unexpected StarNet package layout." >&2; exit 1; }
if ldd "$stage/usr/bin/skynet-desktop" | grep -q 'not found'; then
  echo "Missing shared libraries; see docs/LINUX.md." >&2
  ldd "$stage/usr/bin/skynet-desktop" >&2
  exit 1
fi
icon="usr/share/icons/hicolor/128x128/apps/skynet-desktop.png"
[[ -f "$stage/$icon" ]] || { echo "Missing app icon." >&2; exit 1; }
mv -- "$stage" "$dest"
cat > "$entry" <<DESKTOP
[Desktop Entry]
Type=Application
Name=StarNet
Comment=Local-first AI agent station (community Linux build)
Exec="$dest/usr/bin/skynet-desktop"
Icon=$dest/$icon
Terminal=false
Categories=Development;
StartupWMClass=skynet-desktop
DESKTOP
if command -v desktop-file-validate >/dev/null; then desktop-file-validate "$entry"; fi
printf 'Installed StarNet %s at %s\nOpen StarNet from your desktop application menu.\n' "$version" "$dest"
