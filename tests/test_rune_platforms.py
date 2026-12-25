"""Inspect client selection and host inputs without compiling or packaging."""
from pathlib import Path
import hashlib
import io
import json
import re
import runpy
import tempfile
import unittest
from unittest.mock import Mock


root = Path(__file__).resolve().parents[1]
unix = runpy.run_path(str(root / "tools/rune_unix.py"))
release = runpy.run_path(str(root / "tools/release_apps.py"))


class RunePlatformInputs(unittest.TestCase):
    def test_receipts_are_required_and_change_detection_precedes_copying(self):
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            sample = folder / "fixture.txt"
            sample.write_bytes(b"private test data")
            check = release["desktop_input"]
            with self.assertRaisesRegex(ValueError, "Expected exactly one"):
                check(folder, sample.name)
            digest = hashlib.sha256(sample.read_bytes()).hexdigest()
            (folder / "fixture.txt.sha256").write_text(digest + "\n")
            self.assertEqual(check(folder, sample.name), sample)
            sample.write_bytes(b"changed")
            with self.assertRaisesRegex(ValueError, "digest mismatch"):
                check(folder, sample.name)

    def test_member_and_architecture_mismatches_stop_verification(self):
        verify = release["verify_elf"]
        header = bytearray(64)
        header[:6] = b"\x7fELF\x02\x01"
        header[18] = 183
        verify(header, "arm64")
        with self.assertRaisesRegex(ValueError, "architecture"):
            verify(header, "x64")
        member = Mock(size=7)
        member.name = "lib/mygent/tools/start-rune.mjs"
        member.isdir.return_value = False
        package = Mock()
        package.__iter__ = lambda _: iter([member])
        package.extractfile.return_value = io.BytesIO(b"changed")
        with self.assertRaisesRegex(ValueError, "Stale"):
            release["verify_linux"](package, "arm64")
        member.name = "lib/mygent/../unapproved"
        with self.assertRaisesRegex(ValueError, "Unexpected"):
            release["verify_linux"](package, "arm64")
        with self.assertRaisesRegex(ValueError, "Incomplete"):
            release["verify_linux"]([], "arm64")

    def test_unix_subscription_files_follow_the_installed_gui(self):
        expected = json.loads((root / "tools/windows/rune-files.json").read_text())
        self.assertEqual(set(unix["PINS"]), {"darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"})
        for target, digest in unix["PINS"].items():
            self.assertRegex(digest, "^[a-f0-9]{64}$")
            with tempfile.TemporaryDirectory() as tmp:
                gui, host, node = unix["layout"](target, Path(tmp))
                unix["install_modules"](host)
                base = gui.parent.parent
                mac = target.startswith("darwin-")
                self.assertEqual(host, base / ("Resources/host" if mac else "lib/mygent"))
                self.assertEqual(node, base / ("Helpers/node" if mac else "lib/mygent/runtime/node"))
                self.assertEqual(sorted(p.relative_to(host).as_posix() for p in host.rglob("*") if p.is_file()), sorted(expected))
                for name in expected:
                    self.assertEqual((host / name).read_bytes(), (root / name).read_bytes())
        with self.assertRaises(ValueError):
            unix["layout"]("unknown", root)

    def test_web_runtime_version_and_entry_are_derived_from_the_lock(self):
        lock = (root / "apps/rune/Cargo.lock").read_text()
        self.assertEqual(len(re.findall(r'^name = "wasm-bindgen"$', lock, re.M)), 1)
        launcher = (root / "apps/web/rune-launch.js").read_text()
        self.assertIn("location.replace('./rune.html')", launcher)
        self.assertIn("!location.search && !location.hash", launcher)
        page = (root / "apps/web/index.html").read_text(encoding="utf8")
        self.assertIn('<script type="module" src="app.js"></script>\n<script type="module" src="workspace.js"></script>', page)

    def test_ios_bridge_and_rust_share_the_report_abi(self):
        header = (root / "apps/ios/RuneBridge.h").read_text()
        native = (root / "apps/rune/src/ios_review.rs").read_text(encoding="utf8")
        method = "mygent_wda_result_v2"
        params = re.search(method + r"\(([^)]*)\)", header)[1]
        args = re.search("fn " + method + r"\(([^)]*)\)", native)[1]
        self.assertEqual(re.findall(r"uint(32|64)_t", params), re.findall(r": u(32|64)", args))
        self.assertIn(method + "(", (root / "apps/ios/Sources/RuneTestsController.swift").read_text(encoding="utf8"))
