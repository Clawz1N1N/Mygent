from pathlib import Path
import plistlib
import tempfile
import unittest
from package_lab import stage


class LayoutTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.root = Path(folder.name)
        self.app = self.root / "Mygent.app"
        for name in ["_CodeSignature/CodeResources", "Mygent", "web/index.html"]:
            path = self.app / name
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_bytes(b"fixture")
        self.info = {"CFBundleSupportedPlatforms": ["iPhoneOS"], "CFBundleExecutable": "Mygent",
                     "CFBundlePackageType": "APPL", "CFBundleShortVersionString": "0.3.0"}
        (self.app / "Info.plist").write_bytes(plistlib.dumps(self.info))

    def test_layouts(self):
        for mode, prefix, arch in [("rootless", "var/jb/Applications", "iphoneos-arm64"),
                                   ("rootful", "Applications", "iphoneos-arm")]:
            root = self.root / mode
            target = stage(self.app, root, mode)
            self.assertEqual(target, root / prefix / "Mygent.app")
            self.assertEqual((target / "Mygent").read_bytes(), b"fixture")
            self.assertEqual([p.name for p in (root / "DEBIAN").iterdir()], ["control"])
            self.assertIn(f"Architecture: {arch}\n", (root / "DEBIAN/control").read_text())

    def test_reject_simulator(self):
        self.info["CFBundleSupportedPlatforms"] = ["iPhoneSimulator"]
        (self.app / "Info.plist").write_bytes(plistlib.dumps(self.info))
        with self.assertRaises(ValueError):
            stage(self.app, self.root / "bad", "rootful")


if __name__ == "__main__":
    unittest.main()
