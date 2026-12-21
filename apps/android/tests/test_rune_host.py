"""Inspect native input selection and the manifest without invoking the Android toolchain."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from zipfile import ZipFile
from xml.etree.ElementTree import parse
import runpy

android = Path(__file__).resolve().parents[1]
inputs = runpy.run_path(str(android / "build.py"))["rune_inputs"]
ns = "{http://schemas.android.com/apk/res/android}"


class Host(TestCase):
    def test_default_manifest_unchanged(self):
        self.assertEqual(inputs(None, None), (android / "AndroidManifest.xml", [], {}))

    def test_rune_variant_requires_host_and_correct_abi(self):
        with TemporaryDirectory() as work:
            root = Path(work)
            for file, entry in (("rune-android.jar", "dev/rune/RuneActivity.class"),
                                ("kotlin-stdlib.jar", "kotlin/Unit.class")):
                with ZipFile(root / file, "w") as jar:
                    jar.writestr(entry, b"input fixture")
            with self.assertRaisesRegex(ValueError, "Missing Mygent"):
                inputs(root, root)
            lib = root / "arm64-v8a/libmygent_ui.so"
            lib.parent.mkdir()
            lib.write_bytes(b"\x7fELF\x02\x01" + bytes(10) + b"\x03\x00\x3e\x00")
            with self.assertRaisesRegex(ValueError, "Wrong shared library ABI"):
                inputs(root, root)
            lib.write_bytes(lib.read_bytes()[:18]+b"\xb7\x00")
            manifest, jars, libs = inputs(root, root)
            self.assertEqual(list(libs), ["lib/arm64-v8a/libmygent_ui.so"])
            self.assertEqual(len(jars), 2)
            app = parse(manifest).find("application")
            screens = {a.get(ns+"name"): a for a in app.findall("activity")}
            self.assertEqual([k for k,v in screens.items() if v.get(ns+"exported") == "true"], [".RuneHost"])
            self.assertIsNotNone(screens[".RuneHost"].find("intent-filter"))
            self.assertEqual(screens[".RuneHost"].find("meta-data").get(ns+"value"), "mygent_ui")
            self.assertIsNone(screens[".MainActivity"].find("intent-filter"))
            self.assertEqual(screens[".RuneBrowser"].get(ns+"exported"), "false")
            self.assertEqual(screens[".RuneBrowser"].get(ns+"process"), ":sites")
            self.assertEqual(app.get(ns+"usesCleartextTraffic"), "false")
            self.assertEqual(len(app.findall("service")), len(parse(android/"AndroidManifest.xml").findall("application/service")))
