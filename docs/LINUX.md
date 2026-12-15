# StarNet on Linux (community port)

This independent, unofficial fork is based on upstream **v0.16.0**. It uses the actual Tauri/Rust desktop shell and a bundled Node.js 22 runtime, not Wine, Electron or a browser shortcut.

## Status

- Tested on CachyOS (Arch Linux), x86_64, KDE Plasma / Wayland: release compilation, native window startup, backend health, all 298 frontend scripts, and simultaneous loading of both ONNX runtimes.
- Upstream parent-watch and Linux process-tree tests passed.
- AppImage build and extracted-runtime GUI/health smoke passed on CachyOS. The build script sets `NO_STRIP=1` because older linuxdeploy strip versions cannot parse modern RELR ELF sections. Cross-distro compatibility is not yet certified.
- Ubuntu 22.04/24.04 packaged GUI smoke and Debian 12/Fedora 44 compile/package checks are configured in [Linux desktop CI](../.github/workflows/linux-desktop.yml); consult the actual run outcomes. Provider sign-in, real-model calls, MCP, voice quality and ARM64 are not fully validated.
- Linux updates are manual. This fork is not an official StarNet distribution.

## Build prerequisites

Use Node.js **22.x** (e.g. with nvm), a current stable Rust toolchain, Git and enough free disk space. Install dependencies appropriate to your distribution. The commands below are starting points; only CachyOS x86_64 has been tested.

Arch/CachyOS:

```bash
sudo pacman -S --needed base-devel git curl wget file webkit2gtk-4.1 gtk3 librsvg openssl libayatana-appindicator dbus patchelf dpkg
```

Debian/Ubuntu (with WebKitGTK 4.1 packages available):

```bash
sudo apt install build-essential git curl wget file libwebkit2gtk-4.1-dev libgtk-3-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev libdbus-1-dev libxdo-dev patchelf dpkg
```

A working Secret Service keyring is recommended for provider credentials. GStreamer plugins, zenity and xdg-utils may be required for optional desktop features.

## Build and install

```bash
git clone --branch linux --single-branch https://github.com/sypcerr/starnet-linux.git
cd starnet-linux
./scripts/build-linux.sh
./scripts/install-linux.sh src-tauri/target/release/bundle/deb/StarNet_0.16.0_amd64.deb
```

Use the actual filename printed by the build script if it differs. Alternatively, make the locally built AppImage executable and launch it. If FUSE is unavailable, pass `--appimage-extract-and-run`. Build on the target distribution when glibc versions differ. For a DEB-only build, set `STARNET_LINUX_BUNDLES=deb`. The credential-free smoke test is `python3 scripts/smoke-linux.py path/to/StarNet.AppImage`; it checks frontend initialization and backend health, not every in-app feature. The second script extracts the locally built Debian package into your home and adds an application-menu entry, without replacing your system Node.js or using sudo. It refuses to overwrite an existing installation or launcher.

The Debian package is a packaging intermediate for native installation on the same host; a package built on Arch is not necessarily compatible with older Debian/Ubuntu systems. Build on the target distribution.

## Uninstall

Close StarNet, then remove its versioned installation directory and launcher. For v0.16.0:

```bash
rm -r ~/.local/opt/starnet-0.16.0
rm ~/.local/share/applications/starnet.desktop
```

Your station data and credentials are intentionally not removed. Back up your workspaces before changing versions.

## Credits and licensing

Original project: [androoAGI/starnet](https://github.com/androoAGI/starnet), Andrew Sims, MIT license. Linux runtime packaging and ONNX isolation patches adapted from [mvalancy/starnet-linux](https://github.com/mvalancy/starnet-linux), MIT license; ported from revision c77de083fcd22cfa8cfca033c0a0a7835f4d6de4 to upstream v0.16.0 with its newer lifecycle and shell security changes preserved. See [LICENSE](../LICENSE) and [NOTICE.md](../NOTICE.md). No affiliation with the original maintainers is implied.
