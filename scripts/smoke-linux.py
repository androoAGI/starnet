#!/usr/bin/env python3
"""Boot a packaged StarNet in a disposable profile; no real accounts or provider calls."""
import argparse
import os
from pathlib import Path
import re
import signal
import subprocess
import tempfile
import time
import urllib.request

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument("executable", type=Path)
parser.add_argument("--timeout", type=int, default=120)
parser.add_argument("--fuse", action="store_true", help="Run the AppImage with its normal FUSE mount")
args = parser.parse_args()
exe = args.executable.resolve(strict=True)
# Inherit only the display/session plumbing needed by GTK, never provider keys.
env = {k: os.environ[k] for k in (
    "PATH", "LANG", "LC_ALL", "DISPLAY", "XAUTHORITY", "WAYLAND_DISPLAY",
    "XDG_RUNTIME_DIR", "XDG_SESSION_TYPE", "GDK_BACKEND", "DBUS_SESSION_BUS_ADDRESS"
) if k in os.environ}
env.update({"SKYNET_EDGE_TTS_PROBE": "0",
            "STARNET_EDGE_TTS_PROBE": "0"})
if not args.fuse:
    env["APPIMAGE_EXTRACT_AND_RUN"] = "1"
with tempfile.TemporaryDirectory(prefix="starnet-linux-smoke-") as directory:
    profile = Path(directory)
    for key, name in (("HOME", "home"), ("XDG_DATA_HOME", "data"),
                      ("XDG_CONFIG_HOME", "config"), ("XDG_CACHE_HOME", "cache"),
                      ("XDG_STATE_HOME", "state")):
        path = profile / name
        path.mkdir()
        env[key] = str(path)
    startup = Path(env["XDG_DATA_HOME"]) / "ai.skynet.harness" / "startup.log"
    # Separate session and process group: never terminate an existing user's application.
    with (profile / "desktop.log").open("w") as output:
        child = subprocess.Popen(
            ["dbus-run-session", "--", str(exe)], env=env, stdout=output,
            stderr=subprocess.STDOUT, start_new_session=True,
        )
        try:
            deadline = time.monotonic() + args.timeout
            while time.monotonic() < deadline:
                if child.poll() is not None:
                    raise RuntimeError(f"Desktop exited prematurely ({child.returncode})")
                log = startup.read_text(errors="replace") if startup.is_file() else ""
                port = re.search(r" port=(\d+) ", log)
                boot = re.search(r"page-boot: passed .*? (\d+) of (\d+) station scripts ran", log)
                if port and boot and boot.group(1) == boot.group(2) and "page-start: passed" in log:
                    try:
                        with urllib.request.urlopen(f"http://127.0.0.1:{port.group(1)}/api/health", timeout=2) as response:
                            if response.status == 200 and response.read().strip() == b"ok":
                                print(f"PASS: packaged GUI boot; {boot.group(1)}/{boot.group(2)} scripts; HTTP 200")
                                break
                    except OSError:
                        pass
                time.sleep(0.5)
            else:
                raise RuntimeError("Packaged application did not pass boot/health checks before timeout")
        except Exception:
            # Print only bounded diagnostics; the scratch environment has no user credentials.
            if startup.is_file():
                print(startup.read_text(errors="replace")[-6000:])
            print((profile / "desktop.log").read_text(errors="replace")[-6000:])
            raise
        finally:
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                child.wait(timeout=10)
            except subprocess.TimeoutExpired:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait()
            # A wrapper may exit before its children; remove only this test process group.
            try:
                os.killpg(child.pid, signal.SIGKILL)
            except ProcessLookupError:
                pass
