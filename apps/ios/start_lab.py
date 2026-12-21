"""Build and launch Mygent and a pinned XCTest runner on a paired Apple device."""

import argparse
import http.client
import json
from pathlib import Path
import re
import shutil
import socket
import subprocess
import sys
import tempfile
import time

from prepare_wda import prepare

IOS = Path(__file__).resolve().parent
DEVICE_ID = r"(?:[\dA-Fa-f]{8}-[\dA-Fa-f]{16}|[\dA-Fa-f]{40})"
SIMULATOR_ID = r"[\dA-Fa-f]{8}(?:-[\dA-Fa-f]{4}){3}-[\dA-Fa-f]{12}"
APP_ID = r"[A-Za-z][A-Za-z0-9-]*(?:\.[A-Za-z0-9][A-Za-z0-9-]*)+"


def options(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    target = parser.add_mutually_exclusive_group(required=True)
    target.add_argument("--device", help="Paired iPhone/iPad UDID")
    target.add_argument("--simulator", help="Booted simulator UDID")
    parser.add_argument("--team", help="Apple developer team identifier for physical devices")
    parser.add_argument("--bundle-id", help="Unique bundle identifier for Mygent")
    parser.add_argument("--runner-only", action="store_true", help="Keep the installed Mygent version")
    parser.add_argument("--attach", action="store_true", help="Pair a Mac to an existing signed USB device runner without building or launching apps")
    parser.add_argument("--mac-target", help="Start the paired Mac helper for this test bundle ID")
    parser.add_argument("--port", type=int, default=17347, choices=(17347, 17349, 17350),
                        help="Trusted local Mygent desktop port used with --mac-target")
    args = parser.parse_args(argv)
    if args.attach:
        if not args.mac_target or not args.device or args.team or args.bundle_id or args.runner_only:
            parser.error("--attach needs only --device, --mac-target and an optional --port")
        args.runner_only = True
    if args.device:
        if not re.fullmatch(DEVICE_ID, args.device):
            parser.error("Supply a hardware UDID from Xcode")
        if not args.attach and (not re.fullmatch(r"[A-Z0-9]{10}", args.team or "") or not args.bundle_id):
            parser.error("A physical device requires --team and --bundle-id for signing")
    elif not re.fullmatch(SIMULATOR_ID, args.simulator) or args.team:
        parser.error("Use a simulator UUID without --team")
    args.bundle_id = args.bundle_id or "local.mygent.app"
    for item in (args.bundle_id, args.mac_target):
        if item is not None and (len(item) > 150 or item.lower().startswith("com.apple.")
                                 or not re.fullmatch(APP_ID, item, re.ASCII)):
            parser.error("Check the application identifier")
    return args


def stage(folder, bundle, runner, *, runner_only=False):
    # Edit a private copy. Each target needs an independent bundle identifier.
    pbx = runner / "project.pbxproj"
    data = pbx.read_text(encoding="utf8")
    key = "PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentRunner;"
    if data.count(key) != 6:
        raise ValueError("Review the pinned runner signing settings")
    pbx.write_text(data.replace(key, f"PRODUCT_BUNDLE_IDENTIFIER = {bundle}.wda;"), encoding="utf8")
    if runner_only:
        return folder
    # Keep the same relative paths as the real project.yml.
    home = folder / "apps" / "ios"
    home.mkdir(parents=True)
    spec = (IOS / "project.yml").read_text(encoding="utf8")
    if spec.count("PRODUCT_BUNDLE_IDENTIFIER: local.mygent.app") != 2:
        raise ValueError("Check the application and Live Activity identifiers")
    spec = spec.replace("PRODUCT_BUNDLE_IDENTIFIER: local.mygent.app",
                        f"PRODUCT_BUNDLE_IDENTIFIER: {bundle}")
    (home / "project.yml").write_text(spec, encoding="utf8")
    shutil.copytree(IOS / "Sources", home / "Sources")
    shutil.copytree(IOS / "GuestKit", home / "GuestKit",
                    ignore=shutil.ignore_patterns(".build", ".swiftpm"))
    shutil.copytree(IOS.parent / "web", home.parent / "web")
    bridge = Path("tools/browser-extension/page.js")
    (folder / bridge.parent).mkdir(parents=True)
    shutil.copy2(IOS.parent.parent / bridge, folder / bridge)
    return home


def commands(args, home, runner):
    physical = bool(args.device)
    identifier = args.device or args.simulator
    platform = "iOS" if physical else "iOS Simulator"
    sdk = "iphoneos" if physical else "iphonesimulator"
    flags = ["-configuration", "Debug", "-sdk", sdk, "-destination", f"platform={platform},id={identifier}"]
    if physical:
        flags += ["-allowProvisioningUpdates", f"DEVELOPMENT_TEAM={args.team}", "CODE_SIGN_STYLE=Automatic"]
    app = home / "Build/Build/Products" / f"Debug-{sdk}" / "Mygent.app"
    build = ["xcodebuild", "-project", home / "Mygent.xcodeproj", "-scheme", "Mygent",
             "-derivedDataPath", home / "Build", *flags, "build"]
    test = ["xcodebuild", "-project", runner, "-scheme", "WebDriverAgentRunner",
            "-derivedDataPath", home / "RunnerBuild", *flags, "-parallel-testing-enabled", "NO", "test"]
    if physical:
        install = ["xcrun", "devicectl", "device", "install", "app", "--device", identifier, app]
        launch = ["xcrun", "devicectl", "device", "process", "launch", "--device", identifier, args.bundle_id]
    else:
        install = ["xcrun", "simctl", "install", identifier, app]
        launch = ["xcrun", "simctl", "launch", identifier, args.bundle_id]
    return build, install, launch, test


def probe():
    connection = http.client.HTTPConnection("127.0.0.1", 8100, timeout=2)
    try:
        connection.request("GET", "/status")
        response = connection.getresponse()
        info = json.loads(response.read(65536))
        if response.status != 200 or not isinstance(info, dict):
            return False
        value = info.get("value")
        return ("sessionId" in info and info["sessionId"] is None and isinstance(value, dict)
                and value.get("ready") is True and isinstance(value.get("os"), dict))
    except (OSError, ValueError, http.client.HTTPException):
        return False
    finally:
        connection.close()


def start(args, folder):
    if args.simulator or args.mac_target:
        with socket.socket() as check:
            check.bind(("127.0.0.1", 8100))
    if not args.attach:
        runner = prepare(folder / "WDA", automatic=True)
        home = stage(folder, args.bundle_id, runner, runner_only=args.runner_only)
        build, install, launch, test = commands(args, home, runner)
        if not args.runner_only:
            subprocess.run(["xcodegen", "generate", "--spec", "project.yml"], cwd=home, check=True)
            subprocess.run(build, check=True)
            subprocess.run(install, check=True)
    children = []

    def spawn(cmd):
        children.append(subprocess.Popen(cmd))

    def running():
        for child in children:
            if child.poll() is not None:
                raise RuntimeError(f"{child.args[0]} ended with status {child.returncode}")

    try:
        if args.mac_target and args.device:
            spawn(["iproxy", "-l", "127.0.0.1", "-u", args.device, "8100:8100"])
        if not args.runner_only:
            subprocess.run(launch, check=True)
        if not args.attach:
            spawn(test)
        if args.simulator or args.mac_target:
            for _ in range(10 if args.attach else 240):
                running()
                if probe():
                    break
                time.sleep(1)
            else:
                raise RuntimeError("The local WebDriverAgent did not become ready")
            print("Verified idle loopback runner.", flush=True)
        else:
            print("Wait for ServerURLHere in the Xcode output. Return to Mygent and check the runner.", flush=True)
        if args.mac_target:
            spawn(["node", IOS / "lab.mjs", args.mac_target, f"http://127.0.0.1:{args.port}"])
        print("Keep this process open. End the active session before pressing Ctrl+C.", flush=True)
        while True:
            running()
            time.sleep(1)
    finally:
        for child in reversed(children):
            if child.poll() is None:
                child.terminate()
                try:
                    child.wait(timeout=15)
                except subprocess.TimeoutExpired:
                    child.kill()
                    child.wait()


def main():
    args = options()
    if sys.platform != "darwin":
        raise SystemExit("Use macOS with Xcode and a trusted device or booted iOS simulator.")
    tools = [] if args.attach else ["xcodebuild", "xcrun", "git"]
    if not args.runner_only:
        tools.append("xcodegen")
    if args.mac_target:
        tools.append("node")
        if args.device:
            tools.append("iproxy")
    missing = [name for name in tools if not shutil.which(name)]
    if missing:
        raise SystemExit("Install these tools first: " + ", ".join(missing))
    try:
        with tempfile.TemporaryDirectory(prefix="MygentLab-") as directory:
            start(args, Path(directory))
    except KeyboardInterrupt:
        print("USB bridge stopped. The existing runner stays active on the device." if args.attach
              else "Local lab stopped. Check the device to confirm the runner exited.")
    except (OSError, subprocess.CalledProcessError, RuntimeError, ValueError) as exc:
        raise SystemExit(f"Lab setup failed. Check Xcode signing, device trust and ports.\n{exc}") from exc


if __name__ == "__main__":
    main()
