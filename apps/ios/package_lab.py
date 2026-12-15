"""Wrap a developer-signed iPhoneOS Mygent.app for an existing lab package manager."""
import argparse
import os
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tempfile


LAYOUTS = {
    "rootless": ("iphoneos-arm64", "var/jb/Applications"),
    "rootful": ("iphoneos-arm", "Applications"),
}


def stage(app, root, layout):
    architecture, prefix = LAYOUTS[layout]
    if app.name != "Mygent.app" or app.is_symlink() or not app.is_dir():
        raise ValueError("Expected Mygent.app")
    if any(path.is_symlink() or not (path.is_file() or path.is_dir()) for path in app.rglob("*")):
        raise ValueError("Unexpected link or special file in the device bundle")
    info = plistlib.loads((app / "Info.plist").read_bytes())
    version = info.get("CFBundleShortVersionString", "")
    if (info.get("CFBundleSupportedPlatforms") != ["iPhoneOS"]
            or info.get("CFBundleExecutable") != "Mygent"
            or info.get("CFBundlePackageType") != "APPL"
            or not re.fullmatch(r"\d+\.\d+\.\d+", version, re.ASCII)
            or not (app / "_CodeSignature/CodeResources").is_file()
            or not (app / "Mygent").is_file() or not (app / "web/index.html").is_file()):
        raise ValueError("Expected a signed Mygent iPhoneOS application")
    target = root / prefix / app.name
    shutil.copytree(app, target, copy_function=shutil.copy)
    for item in [root, *root.rglob("*")]:
        item.chmod(0o755 if item.is_dir() or os.access(item, os.X_OK) else 0o644)
    metadata = root / "DEBIAN"
    metadata.mkdir(mode=0o755)
    (metadata / "control").write_text(
        f"Package: local.mygent.lab\nName: Mygent Lab\nVersion: {version}\n"
        f"Architecture: {architecture}\nSection: Utilities\n"
        f"Maintainer: Mygent <mygent@localhost>\n"
        f"Description: Mygent for an existing {layout} test device\n", encoding="ascii")
    return target


def package(app, layout):
    output = Path(__file__).resolve().parent / "build" / f"mygent-{layout}.deb"
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=output.parent) as folder:
        root = Path(folder) / "package"
        target = stage(app, root, layout)
        subprocess.run(["xcrun", "lipo", target / "Mygent", "-verify_arch", "arm64"], check=True)
        subprocess.run(["codesign", "--verify", "--deep", "--strict", target], check=True)
        signature = subprocess.run(["codesign", "--display", "--verbose=4", target],
                                   check=True, stderr=subprocess.PIPE, text=True).stderr
        if not re.search(r"^TeamIdentifier=[A-Z0-9]{10}$", signature, re.MULTILINE):
            raise ValueError("Expected an Apple developer team signature")
        archive = Path(folder) / "mygent.deb"
        subprocess.run(["dpkg-deb", "--root-owner-group", "-Zgzip", "--build", root, archive], check=True)
        subprocess.run(["dpkg-deb", "--info", archive], check=True)
        archive.replace(output)
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("app", type=Path)
    parser.add_argument("layout", choices=LAYOUTS)
    args = parser.parse_args()
    package(args.app, args.layout)
