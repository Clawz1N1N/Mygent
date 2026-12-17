"""Assemble an app-only release from local builds and downloaded Actions artifacts.

Usage: python tools/release_apps.py path/to/extracted/desktop path/to/extracted/ios
The iOS folder needs both unmodified Xcode archive and simulator ZIPs.
"""
from pathlib import Path
import argparse
import copy
import hashlib
import plistlib
import shutil
import tarfile
import tomllib
import zipfile

root = Path(__file__).resolve().parents[1]
version = tomllib.loads((root / "apps/desktop/Cargo.toml").read_text(encoding="utf8"))["package"]["version"]
web = {p.name: p.read_bytes() for p in (root / "apps/web").iterdir() if p.is_file() and p.suffix != ".md"}


def check(ok, message):
    if not ok:
        raise ValueError(message)


def unique(folder, name):
    hits = list(folder.rglob(name))
    check(len(hits) == 1, f"Expected exactly one {name} in {folder}")
    return hits[0]


def verify_web(archive, prefix):
    check(archive.testzip() is None, "Invalid archive")
    for name, data in web.items():
        check(archive.read(prefix + name) == data, "Stale asset " + name)


def verify_ios(z, prefix, device):
    verify_web(z, prefix + "web/")
    for base in ("", "PlugIns/MygentActivity.appex/"):
        info = plistlib.loads(z.read(prefix + base + "Info.plist"))
        check(info["CFBundleShortVersionString"] == version, "Incorrect iOS version")
        binary = z.read(prefix + base + info["CFBundleExecutable"])
        if device:
            check(binary[:8] == bytes.fromhex("cffaedfe0c000001"), "Expected arm64 Mach-O")


def package(desktop, ios):
    out = root / "dist" / version
    out.mkdir(parents=True, exist_ok=True)
    expected = set()

    def path(suffix):
        file = out / ("Mygent-" + suffix)
        expected.add(file)
        return file

    for arch, triple, cpu in [("x64", "x86_64", 62), ("arm64", "aarch64", 183)]:
        src = root / "target" / (triple + "-unknown-linux-musl") / "release/mygent"
        binary = src.read_bytes()
        check(binary.startswith(b"\x7fELF") and int.from_bytes(binary[18:20], "little") == cpu, triple)
        check(all(data in binary for data in web.values()), "Stale Linux host")
        dst = path("linux-" + arch + ".tar.gz")
        with tarfile.open(dst, "w:gz") as tar:
            info = tar.gettarinfo(str(src), "mygent")
            info.mode = 0o755
            info.uname = info.gname = ""
            with src.open("rb") as handle:
                tar.addfile(info, handle)
        with tarfile.open(dst) as tar:
            check(tar.extractfile("mygent").read() == binary, "Invalid tarball")

    win = root / "target/release/mygent.exe"
    binary = win.read_bytes()
    check(binary.startswith(b"MZ") and all(data in binary for data in web.values()), "Stale Windows host")
    shutil.copyfile(win, path("windows-x64.exe"))
    apk = root / "apps/android/build/mygent-debug.apk"
    with zipfile.ZipFile(apk) as z:
        verify_web(z, "assets/")
    shutil.copyfile(apk, path("android-debug.apk"))
    prefix = "Mygent.xcarchive/Products/Applications/Mygent.app/"
    ipa = path("ios-unsigned.ipa")
    with zipfile.ZipFile(unique(ios, "Mygent-device-unsigned.xcarchive.zip")) as z:
        verify_ios(z, prefix, True)
        with zipfile.ZipFile(ipa, "w") as payload:
            for item in z.infolist():
                if not item.filename.startswith(prefix):
                    continue
                entry = copy.copy(item)
                entry.filename = "Payload/Mygent.app/" + item.filename[len(prefix):]
                check(".." not in Path(entry.filename).parts, "Invalid path")
                payload.writestr(entry, z.read(item))
    with zipfile.ZipFile(ipa) as z:
        verify_ios(z, "Payload/Mygent.app/", True)
    with zipfile.ZipFile(unique(ios, "Mygent-simulator-unsigned.zip")) as z:
        verify_ios(z, "Mygent.app/", False)
    files = ["windows-x64.msi", "macos-intel.dmg", "macos-apple-silicon.dmg"]
    files += [f"linux-{arch}.{kind}" for arch in ("x64", "arm64") for kind in ("AppImage", "flatpak")]
    for suffix in files:
        dest = path(suffix)
        src = unique(desktop, dest.name)
        check(src.stat().st_size > 1000000, "Unexpected package size")
        data = src.read_bytes()
        if suffix.endswith(".dmg"):
            check(data[-512:-508] == b"koly", "Invalid disk image")
        elif suffix.endswith(".msi"):
            check(data.startswith(bytes.fromhex("d0cf11e0a1b11ae1")), "Incorrect MSI header")
        elif suffix.endswith(".AppImage"):
            check(data[:4] == b"\x7fELF" and data[8:11] == b"AI\x02", "Incorrect AppImage header")
        shutil.copyfile(src, dest)
    check(set(out.iterdir()) == expected, "Unexpected files in release directory")
    for file in sorted(expected):
        print(hashlib.sha256(file.read_bytes()).hexdigest(), file.name, sep="  ")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("desktop", type=Path)
    parser.add_argument("ios", type=Path)
    args = parser.parse_args()
    package(args.desktop, args.ios)
