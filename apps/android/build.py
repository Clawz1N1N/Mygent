"""Build an independently installable test APK with the stock JDK and Android SDK."""
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile
from urllib.request import urlopen
import xml.etree.ElementTree as ET
import hashlib
import os
import shutil
import subprocess
import time


ROOT = Path(__file__).resolve().parent
WEB = ROOT.parent / "web"
BUILD = ROOT / "build"
DEBUG_KEY = BUILD / "debug.jks"
APK = BUILD / "mygent-debug.apk"
SUFFIX = ".exe" if os.name == "nt" else ""

# Official Shizuku SDK 13.1.5. AARs contain only code and manifest declarations.
SHIZUKU = {
    "api": "4def9bde498ef8626614c2fc5db9af4749c86f16f6c33e3f5658d35e70bab59b",
    "provider": "b0f18cd9812464ec171c53cac93a819fe411718a3965c311f01eb4de265381b3",
    "aidl": "33fe7191cdd69fcb66d649264f3b0c47acb2f3d6343afc05b98dbbff6f221963",
    "shared": "4659642c9339be0a26e9c65bb8648f7ad6d8f4a465f557993ccbc78802381635",
}


def dependency(filename, url, expected):
    cached = BUILD / filename
    if not cached.exists():
        # Identical content-addressed artifacts on Maven Central and its Google mirror.
        mirror = url.replace("https://repo.maven.apache.org/maven2/",
                             "https://maven-central.storage-download.googleapis.com/maven2/")
        for retry, source in enumerate([url, mirror, url, mirror]):
            try:
                with urlopen(source, timeout=60) as response:
                    data = response.read(2**20)
                break
            except OSError:
                if retry == 3:
                    raise
                time.sleep(2 ** retry)
        if hashlib.sha256(data).hexdigest() != expected:
            raise SystemExit(f"Unexpected download digest: {url}")
        cached.write_bytes(data)
    if hashlib.sha256(cached.read_bytes()).hexdigest() != expected:
        raise SystemExit(f"Invalid cached dependency: {cached}")
    return cached


def dependencies(tmp):
    jars = []
    for name, expected in SHIZUKU.items():
        filename = f"{name}-13.1.5.aar"
        url = f"https://repo.maven.apache.org/maven2/dev/rikka/shizuku/{name}/13.1.5/{filename}"
        archive = dependency(filename, url, expected)
        jar = tmp / (name + ".jar")
        with ZipFile(archive) as aar:
            jar.write_bytes(aar.read("classes.jar"))
        jars.append(jar)
    return jars


def sdk_root():
    for name in ("ANDROID_HOME", "ANDROID_SDK_ROOT"):
        if name in os.environ:
            return Path(os.environ[name])
    for base in (Path.home() / "AppData/Local/Android", Path.home() / "Library/Android",
                 Path.home() / "Android"):
        for sdk in (base / "Sdk", base / "sdk", base):
            if (sdk / "platforms/android-36/android.jar").is_file():
                return sdk
    raise SystemExit("Set ANDROID_HOME to your Android SDK (platform 36, build-tools 36.0.0)")


def run(tool, *args):
    subprocess.run([str(tool), *map(str, args)], check=True, cwd=ROOT)


def jdk(tool):
    home = os.environ.get("JAVA_HOME")
    return Path(home) / "bin" / (tool + SUFFIX) if home else tool


def rune_inputs(tmp, root):
    """Keep existing grants and components alongside the native host."""
    manifest = ROOT / "AndroidManifest.xml"
    if root is None:
        return manifest, [], {}
    root = Path(root).resolve(strict=True)
    jars = [root / "rune-android.jar", root / "kotlin-stdlib.jar"]
    for jar, entry in zip(jars, ["dev/rune/RuneActivity.class", "kotlin/Unit.class"]):
        with ZipFile(jar) as archive:
            if entry not in archive.namelist():
                raise ValueError(f"Missing {entry} in {jar.name}")
    libs = {}
    for abi, machine in (("arm64-v8a", 183), ("x86_64", 62)):
        library = root / abi / "libmygent_ui.so"
        if library.is_file():
            with library.open("rb") as stream:
                header = stream.read(20)
            if (header[:6] != b"\x7fELF\x02\x01" or header[16:18] != b"\x03\x00"
                    or int.from_bytes(header[18:], "little") != machine):
                raise ValueError(f"Wrong shared library ABI for {abi}")
            libs[f"lib/{abi}/{library.name}"] = library
    if not libs:
        raise ValueError("Missing Mygent Rune shared library")
    ns = "http://schemas.android.com/apk/res/android"
    ET.register_namespace("android", ns)
    a = "{" + ns + "}"
    tree = ET.parse(manifest)
    app = tree.find("application")
    tree.getroot().insert(1, ET.Element("uses-permission", {a+"name": "android.permission.ACCESS_NETWORK_STATE"}))
    app.set(a+"extractNativeLibs", "true")
    for purpose in ("Share", "Clipboard"):
        ET.SubElement(app, "provider", {
            a+"name": f"dev.rune.Rune{purpose}Provider",
            a+"authorities": tree.getroot().attrib["package"] + ".rune." + purpose.lower(),
            a+"exported": "false", a+"grantUriPermissions": "true"})
    ET.SubElement(app, "uses-library", {a+"name": "androidx.window.extensions", a+"required": "false"})
    main = app.find(f"activity[@{a}name='.MainActivity']")
    launcher = main.find("intent-filter")
    main.remove(launcher)
    main.set(a+"exported", "false")
    host = ET.SubElement(app, "activity", {
        a+"name": ".RuneHost", a+"exported": "true", a+"windowSoftInputMode": "adjustNothing",
        a+"theme": "@android:style/Theme.DeviceDefault.NoActionBar",
        a+"configChanges": "orientation|screenSize|screenLayout|smallestScreenSize|uiMode|keyboard|keyboardHidden|navigation|density|fontScale|locale|layoutDirection"})
    host.append(launcher)
    ET.SubElement(host, "meta-data", {a+"name": "dev.rune.lib_name", a+"value": "mygent_ui"})
    ET.SubElement(app, "activity", {a+"name": ".RuneBrowser", a+"exported": "false", a+"process": ":sites"})
    ET.SubElement(app, "activity", {a+"name": ".RuneTests", a+"exported": "false"})
    out = tmp / "AndroidManifest.xml"
    tree.write(out, encoding="utf-8", xml_declaration=True)
    return out, jars, libs


def package(tmp, sdk):
    tools = sdk / "build-tools/36.0.0"
    android = sdk / "platforms/android-36/android.jar"
    aapt = tools / ("aapt2" + SUFFIX)
    assets = tmp / "assets"
    classes = tmp / "classes"
    assets.mkdir()
    classes.mkdir()
    manifest, rune_jars, native = rune_inputs(tmp, os.environ.get("MYGENT_RUNE_ANDROID"))
    minimum = ET.parse(manifest).find("uses-sdk").attrib["{http://schemas.android.com/apk/res/android}minSdkVersion"]
    jars = dependencies(tmp) + rune_jars
    annotations = dependency("annotation-1.3.0.jar",
        "https://dl.google.com/dl/android/maven2/androidx/annotation/annotation/1.3.0/annotation-1.3.0.jar",
        "97dc45afefe3a1e421da42b8b6e9f90491477c45fc6178203e3a5e8a05ee8553")
    shutil.copyfile(ROOT / "Shizuku-LICENSE.txt", assets / "Shizuku-LICENSE.txt")
    for file in WEB.rglob("*"):
        path = file.relative_to(WEB)
        if not file.is_file() or any(p.startswith(".") for p in path.parts):
            continue
        if ".test." in file.name or file.suffix not in {
            ".html", ".css", ".js", ".mjs", ".wasm", ".webmanifest", ".svg", ".json",
            ".png", ".woff2", ".txt"
        }:
            continue
        if not file.resolve().is_relative_to(WEB.resolve()):
            raise SystemExit(f"Asset outside apps/web: {path}")
        (assets / path).parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(file, assets / path)

    for name in ("index.html", "app.js", "kernel.wasm", "pq.js", "standard.json",
                 "hub.js", "hub.css", "backup.js", "mesh.js", "cloud.js", "mobile.js", "mobile.css"):
        if not (assets / name).is_file() or not (assets / name).stat().st_size:
            raise SystemExit(f"Missing apps/web/{name}. Build web assets first.")
    run(aapt, "compile", "--dir", "res", "-o", tmp / "res.zip")
    run(aapt, "link", "-I", android, "--manifest", manifest,
        "-A", assets, "-o", tmp / "base.apk", tmp / "res.zip")
    classpath = os.pathsep.join(map(str, [android, annotations, *jars]))
    run(jdk("javac"), "--release", "17", "-encoding", "UTF-8", "-cp", classpath,
        "-d", classes, *sorted((ROOT / "src").rglob("*.java")),
        *(sorted((ROOT / "rune").glob("*.java")) if native else []))
    run(jdk("java"), "-cp", tools / "lib/d8.jar", "com.android.tools.r8.D8",
        "--min-api", minimum, "--lib", android, "--output", tmp, *jars, *classes.rglob("*.class"))
    with ZipFile(tmp / "base.apk", "a") as archive:
        for dex in sorted(tmp.glob("classes*.dex")):
            archive.write(dex, dex.name)
        for path, lib in native.items():
            archive.write(lib, path, compress_type=8)
    run(tools / ("zipalign" + SUFFIX), "4", tmp / "base.apk", tmp / "aligned.apk")
    if not DEBUG_KEY.exists():
        run(jdk("keytool"), "-genkeypair", "-keystore", DEBUG_KEY, "-storepass", "android",
            "-keypass", "android", "-alias", "debug", "-keyalg", "RSA", "-keysize", "2048",
            "-validity", "3650", "-dname", "CN=Mygent Local Debug")
    signer = tools / "lib/apksigner.jar"
    run(jdk("java"), "-jar", signer, "sign", "--ks", DEBUG_KEY, "--ks-pass", "pass:android",
        "--v4-signing-enabled", "false", "--out", tmp / "signed.apk", tmp / "aligned.apk")
    run(jdk("java"), "-jar", signer, "verify", "--verbose", tmp / "signed.apk")
    with ZipFile(tmp / "signed.apk") as archive:
        for path, lib in native.items():
            if archive.read(path) != lib.read_bytes():
                raise SystemExit(f"Missing or changed Rune library: {path}")
        for item in assets.rglob("*"):
            if item.is_file() and archive.read(item.relative_to(tmp).as_posix()) != item.read_bytes():
                raise SystemExit(f"APK asset mismatch: {item}")
    (tmp / "signed.apk").replace(APK)
    print(APK)


if __name__ == "__main__":
    BUILD.mkdir(exist_ok=True)
    with TemporaryDirectory(dir=BUILD) as temp:
        package(Path(temp), sdk_root())
