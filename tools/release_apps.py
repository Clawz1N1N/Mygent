"""Assemble an app-only release from local builds and downloaded Actions artifacts.

Usage: python tools/release_apps.py path/to/extracted/desktop path/to/extracted/ios
The iOS folder needs both unmodified Xcode archive and simulator ZIPs.
"""
from pathlib import Path
import argparse
import copy
import hashlib
import json
import plistlib
import shutil
import tarfile
import tomllib
import zipfile

root = Path(__file__).resolve().parents[1]
version = tomllib.loads((root / "apps/desktop/Cargo.toml").read_text(encoding="utf8"))["package"]["version"]
web = {p.name: p.read_bytes() for p in (root / "apps/web").iterdir() if p.is_file() and p.suffix != ".md"}
host_files = json.loads((root / "tools/windows/rune-files.json").read_text())


def check(ok, message):
    if not ok:
        raise ValueError(message)


def unique(folder, name):
    hits = list(folder.rglob(name))
    check(len(hits) == 1, f"Expected exactly one {name} in {folder}")
    return hits[0]


def desktop_input(folder, name):
    """Compare extracted files with the original CI receipt. Receipts stay out of dist."""
    src = unique(folder, name)
    receipt = unique(folder, name + ".sha256").read_text(encoding="ascii").strip()
    with src.open("rb") as stream:
        check(hashlib.file_digest(stream, "sha256").hexdigest() == receipt, "Desktop digest mismatch " + name)
    return src


def verify_web(archive, prefix):
    check(archive.testzip() is None, "Invalid archive")
    for name, data in web.items():
        check(archive.read(prefix + name) == data, "Stale asset " + name)


def verify_elf(header, arch):
    machine = {"x64": 62, "arm64": 183}[arch]
    check(len(header) >= 64 and header[:6] == b"\x7fELF\x02\x01" and
          int.from_bytes(header[18:20], "little") == machine, "Incorrect ELF architecture")


def verify_linux(package, arch):
    """Read each regular file once. Never unpack a supplied tarball."""
    prefix = "lib/mygent/"
    required = {"bin/mygent", prefix + "runtime/node", prefix + "Node-LICENSE",
                "share/applications/io.github.Clawz1N1N.Mygent.desktop",
                "share/icons/hicolor/256x256/apps/io.github.Clawz1N1N.Mygent.png"}
    modules = {prefix + name: root / name for name in host_files}
    remaining = required.union(modules)
    for index, item in enumerate(package):
        check(index < 128, "Too many Linux entries")
        name = item.name
        if item.isdir():
            check(any(p.startswith(name + "/") for p in required.union(modules)), "Invalid Linux directory")
            continue
        check(name in remaining and item.isfile() and 0 < item.size <= 256 * 1024 * 1024,
              "Unexpected, duplicate or empty Linux member")
        remaining.remove(name)
        with package.extractfile(item) as stream:
            if name in modules:
                expected = modules[name].read_bytes()
                check(item.size == len(expected) and stream.read() == expected, "Stale host module " + name)
            elif name in ("bin/mygent", prefix + "runtime/node"):
                check(item.mode & 0o7777 == 0o755, "Incorrect Linux permissions")
                verify_elf(stream.read(64), arch)
    check(not remaining, "Incomplete Linux package")


def verify_windows(binary):
    offset = int.from_bytes(binary[60:64], "little")
    check(binary.startswith(b"MZ") and offset >= 64 and binary[offset:offset+6] == b"PE\0\0\x64\x86" and
          binary[offset+92:offset+94] == b"\x02\x00", "Expected a Windows x64 GUI launcher")
    check(b"NODE_SEA_BLOB" in binary and b"mygent-rune.exe" in binary, "Missing native Windows host")
    for name in host_files + ["tools/windows/rune-entry.mjs"]:
        check((root / name).read_bytes() in binary, "Stale portable module " + name)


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

    for arch in ("x64", "arm64"):
        dst = path("linux-" + arch + ".tar.gz")
        src = desktop_input(desktop, dst.name)
        with tarfile.open(src, "r|gz") as archive:
            verify_linux(archive, arch)
        shutil.copyfile(src, dst)

    win = desktop_input(desktop, "Mygent-windows-x64.exe")
    binary = win.read_bytes()
    verify_windows(binary)
    shutil.copyfile(win, path("windows-x64.exe"))
    apk = root / "apps/android/build/mygent-debug.apk"
    with zipfile.ZipFile(apk) as z:
        verify_web(z, "assets/")
        for abi, arch in (("arm64-v8a", "arm64"), ("x86_64", "x64")):
            with z.open(f"lib/{abi}/libmygent_ui.so") as lib:
                verify_elf(lib.read(64), arch)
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
        src = desktop_input(desktop, dest.name)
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
