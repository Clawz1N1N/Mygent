"""Install the locked subscription host beside an already verified Rune application."""
import argparse
import hashlib
import json
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile
import tempfile

ROOT = Path(__file__).resolve().parents[1]
VERSION = "26.14.0"
# https://nodejs.org/dist/v26.14.0/SHASUMS256.txt
PINS = {
    "darwin-arm64": "1c65aaa7d4f1a86e3448f09c536ea45f6e23e2ef472390eee080e9a8deb9a1fe",
    "darwin-x64": "beb83702da2b17cef03a9b714ece776ccdc4cc424c21d6403e4f5d12d9a74ce8",
    "linux-arm64": "206121672327663b8b41d73a3a72bd412f4e5d336aad55cbdb3abe4af06787c7",
    "linux-x64": "a7fa9204c3f21869de0e3e6658ad8fbd119ade99de373d5791c3b72a7f34341c",
}


def layout(target, folder):
    if target not in PINS:
        raise ValueError("Unsupported Rune target")
    if target.startswith("darwin-"):
        root = folder / "image/Mygent.app/Contents"
        return root / "MacOS/Mygent", root / "Resources/host", root / "Helpers/node"
    root = folder / "usr"
    return root / "bin/mygent", root / "lib/mygent", root / "lib/mygent/runtime/node"


def install_node(target, node, host):
    stem = f"node-v{VERSION}-{target}"
    with tempfile.TemporaryDirectory() as tmp:
        archive = Path(tmp) / "node.tar.gz"
        subprocess.run(["curl", "-fsSL", "--proto", "=https", "--proto-redir", "=https",
                        "--retry", "3", "--max-time", "300", "-o", archive,
                        f"https://nodejs.org/dist/v{VERSION}/{stem}.tar.gz"], check=True)
        with archive.open("rb") as stream:
            if hashlib.file_digest(stream, "sha256").hexdigest() != PINS[target]:
                raise ValueError("Node runtime digest mismatch")
        with tarfile.open(archive, "r:gz") as tar:
            for member, dest in (("bin/node", node), ("LICENSE", host / "Node-LICENSE")):
                item = tar.getmember(f"{stem}/{member}")
                if not item.isfile() or not 0 < item.size <= 256 * 1024 * 1024:
                    raise ValueError("Invalid Node archive member")
                dest.parent.mkdir(exist_ok=True, parents=True)
                with tar.extractfile(item) as src, dest.open("xb") as out:
                    shutil.copyfileobj(src, out)
    node.chmod(0o755)


def install_modules(host):
    for name in json.loads((ROOT / "tools/windows/rune-files.json").read_text()):
        if not re.fullmatch(r"(apps/desktop/shell|tools(/copilot)?)/[a-z0-9-]+\.(cjs|mjs|json)", name):
            raise ValueError("Unexpected subscription module path")
        dest = host / name
        dest.parent.mkdir(exist_ok=True, parents=True)
        shutil.copyfile(ROOT / name, dest)


def macos(folder, binary, node, target):
    contents = binary.parent.parent
    bundle = contents.parent
    cpu = "arm64" if target.endswith("arm64") else "x86_64"
    for item in (binary, node):
        subprocess.run(["xcrun", "lipo", item, "-verify_arch", cpu], check=True)
    icons = folder / "Mygent.iconset"
    icons.mkdir()
    subprocess.run(["xcrun", "swift", ROOT / "tools/mac_icon.swift",
                    ROOT / "apps/web/mark.svg", icons], check=True, timeout=180)
    icon = contents / "Resources/Mygent.icns"
    subprocess.run(["iconutil", "-c", "icns", icons, "-o", icon], check=True)
    version = re.search(r'^version\s*=\s*"([0-9.]+)"', (ROOT / "apps/desktop/Cargo.toml").read_text(), re.M)[1]
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": "Mygent", "CFBundleName": "Mygent", "CFBundleIconFile": icon.name,
        "CFBundleIdentifier": "io.github.Clawz1N1N.Mygent", "CFBundleVersion": version,
        "CFBundleShortVersionString": version, "CFBundlePackageType": "APPL",
        "LSMinimumSystemVersion": "13.0", "NSHighResolutionCapable": True,
        "NSMicrophoneUsageDescription": "Use the microphone for local dictation.",
        "NSLocalNetworkUsageDescription": "Connect to devices you pair with Mygent.",
    }))
    for item in (node, bundle):
        subprocess.run(["codesign", "--force", "--sign", "-", item], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", bundle], check=True)
    (bundle.parent / "Applications").symlink_to("/Applications")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=sorted(PINS))
    parser.add_argument("gui", type=Path)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    gui, host, node = layout(args.target, args.folder)
    args.folder.mkdir(parents=True)
    gui.parent.mkdir(parents=True)
    shutil.copyfile(args.gui, gui)
    gui.chmod(0o755)
    install_modules(host)
    install_node(args.target, node, host)
    if args.target.startswith("darwin-"):
        macos(args.folder, gui, node, args.target)
