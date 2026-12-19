"""Fetch pinned Electron archives and assemble offline Unix distributions."""
import argparse
import hashlib
from pathlib import Path
import plistlib
import re
import shutil
import subprocess
import tarfile


ROOT = Path(__file__).resolve().parents[1]
SHELL = (ROOT / "apps/desktop/src/shell.rs").read_text(encoding="utf8")
REV = re.search(r'const REV: &str = "([0-9.]+)"', SHELL)[1]
# The launcher is the source of truth. Reject unknown layouts or targets.
PINS = dict(re.findall(r'"((?:darwin|linux)-(?:arm64|x64))",\s*"[^"]+",\s*"([a-f0-9]{64})"', SHELL))
if set(PINS) != {"darwin-x64", "darwin-arm64", "linux-x64", "linux-arm64"}:
    raise ValueError("Review the runtime pins in shell.rs")
FOOTER = b"MYGENT-RUNTIME01"
MAX = 256 * 1024 * 1024  # apps/desktop/src/update.rs


def download(target, archive):
    if not archive.exists():
        url = f"https://github.com/electron/electron/releases/download/v{REV}/electron-v{REV}-{target}.zip"
        subprocess.run(["curl", "--disable", "--fail", "--silent", "--show-error",
                        "--location", "--proto", "=https", "--proto-redir", "=https",
                        "--connect-timeout", "20", "--max-time", "600", "--retry", "3",
                        "--max-filesize", "350000000", "--output", str(archive), url], check=True)
    digest = hashlib.sha256()
    with archive.open("rb") as stream:
        for chunk in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(chunk)
    if digest.hexdigest() != PINS[target]:
        raise ValueError(f"Unexpected Electron {REV} digest for {target}")


def verify_linux(path, target):
    """Verify both the updater's single-file layout and the embedded runtime."""
    if not 0 < path.stat().st_size <= MAX:
        raise ValueError("Linux update archive exceeds the updater limit")
    with tarfile.open(path, "r:gz") as package:
        entry = package.next()
        if (not entry or entry.name != "mygent" or not entry.isfile() or
                entry.mode != 0o755 or not 24 < entry.size <= MAX):
            raise ValueError("Invalid Linux archive member")
        data = package.extractfile(entry).read()
        if package.next() is not None:
            raise ValueError("Unexpected extra files in the Linux archive")
    size = int.from_bytes(data[-24:-16], "little")
    offset = len(data) - size - 24
    if not data.endswith(FOOTER) or size == 0 or offset < 64:
        raise ValueError("Missing Linux runtime")
    if hashlib.sha256(memoryview(data)[offset:-24]).hexdigest() != PINS[target]:
        raise ValueError("Incorrect embedded Linux runtime")
    arch = {"linux-x64": 62, "linux-arm64": 183}[target]
    if not data.startswith(b"\x7fELF\x02\x01") or int.from_bytes(data[18:20], "little") != arch:
        raise ValueError("Incorrect ELF architecture")
    return data[:offset]


def linux(target, archive, launcher, folder):
    # The portable updater extracts only 'mygent'. Embed the verified ZIP in
    # the ELF so upgrading the launcher always upgrades the runtime with it.
    executable = folder / "mygent"
    with executable.open("xb") as out:
        for path in (launcher, archive):
            with path.open("rb") as src:
                shutil.copyfileobj(src, out)
        out.write(archive.stat().st_size.to_bytes(8, "little") + FOOTER)
    executable.chmod(0o755)
    package = folder / f"Mygent-{target}.tar.gz"
    with tarfile.open(package, "x:gz", compresslevel=1) as tar:
        entry = tarfile.TarInfo("mygent")
        entry.mode = 0o755
        entry.size = executable.stat().st_size
        with executable.open("rb") as src:
            tar.addfile(entry, src)
    if verify_linux(package, target) != launcher.read_bytes():
        raise ValueError("Linux launcher changed while packaging")


def macos(target, archive, launcher, folder):
    version = re.search(r'^version\s*=\s*"([0-9.]+)"', (ROOT / "apps/desktop/Cargo.toml").read_text(), re.M)[1]
    cpu = "arm64" if target == "darwin-arm64" else "x86_64"
    stage = folder / "image"
    bundle = stage / "Mygent.app"
    contents = bundle / "Contents"
    resources = contents / "Resources"
    helper = contents / "Helpers/Electron.app"
    binary = contents / "MacOS/Mygent"
    unpack = folder / "electron"
    resources.mkdir(parents=True)
    helper.parent.mkdir()
    binary.parent.mkdir()
    shutil.copyfile(launcher, binary)
    binary.chmod(0o755)
    subprocess.run(["ditto", "-x", "-k", archive, unpack], check=True)
    (unpack / "Electron.app").rename(helper)
    for notice in ("LICENSE", "LICENSES.chromium.html"):
        shutil.copyfile(unpack / notice, resources / notice)
    for exe in (binary, helper / "Contents/MacOS/Electron"):
        subprocess.run(["xcrun", "lipo", exe, "-verify_arch", cpu], check=True)
    icons = folder / "Mygent.iconset"
    icons.mkdir()
    for size in (16, 32, 128, 256, 512):
        for scale in (1, 2):
            pixels = str(size * scale)
            name = f"icon_{size}x{size}" + ("@2x" if scale == 2 else "") + ".png"
            subprocess.run(["rsvg-convert", "-w", pixels, "-h", pixels, ROOT / "apps/web/mark.svg",
                            "-o", icons / name], check=True)
    icon = resources / "Mygent.icns"
    subprocess.run(["iconutil", "-c", "icns", icons, "-o", icon], check=True)
    # Keep the Rust supervisor out of the Dock. The nested Chromium app owns
    # the visible window and uses the same icon as the enclosing Finder app.
    (contents / "Info.plist").write_bytes(plistlib.dumps({
        "CFBundleExecutable": "Mygent", "CFBundleName": "Mygent", "CFBundleDisplayName": "Mygent",
        "CFBundleIconFile": icon.name, "CFBundleIdentifier": "io.github.Clawz1N1N.Mygent",
        "CFBundleVersion": version, "CFBundleShortVersionString": version,
        "CFBundlePackageType": "APPL", "LSMinimumSystemVersion": "13.0", "LSUIElement": True,
        "NSMicrophoneUsageDescription": "Use the microphone for local dictation.",
    }))
    plist = helper / "Contents/Info.plist"
    info = plistlib.loads(plist.read_bytes())
    info.update(CFBundleIconFile=icon.name, CFBundleDisplayName="Mygent",
                CFBundleIdentifier="io.github.Clawz1N1N.Mygent.browser",
                NSMicrophoneUsageDescription="Use the microphone for local dictation.")
    plist.write_bytes(plistlib.dumps(info))
    shutil.copyfile(icon, helper / "Contents/Resources" / icon.name)
    subprocess.run(["codesign", "--force", "--deep", "--sign", "-", helper], check=True)
    subprocess.run(["codesign", "--force", "--sign", "-", bundle], check=True)
    subprocess.run(["codesign", "--verify", "--deep", "--strict", bundle], check=True)
    (stage / "Applications").symlink_to("/Applications")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=sorted(PINS))
    parser.add_argument("launcher", type=Path)
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    args.folder.mkdir(parents=True, exist_ok=True)
    archive = args.folder / "electron.zip"
    download(args.target, archive)
    assemble = linux if args.target.startswith("linux-") else macos
    assemble(args.target, archive, args.launcher, args.folder)
