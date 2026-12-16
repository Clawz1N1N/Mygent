from pathlib import Path
import plistlib
import tempfile
import unittest
from package_lab import stage
from prepare_wda import make_workspace
import xml.etree.ElementTree as ET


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
                     "CFBundlePackageType": "APPL", "CFBundleShortVersionString": "0.4.0"}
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
            self.assertIn("Version: 0.4.0\n", (root / "DEBIAN/control").read_text())

    def test_reject_simulator(self):
        self.info["CFBundleSupportedPlatforms"] = ["iPhoneSimulator"]
        (self.app / "Info.plist").write_bytes(plistlib.dumps(self.info))
        with self.assertRaises(ValueError):
            stage(self.app, self.root / "bad", "rootful")

    def test_workspace_keeps_each_target_separate(self):
        projects = [self.root / "Mygent & Lab.xcodeproj", self.root / "WebDriverAgent.xcodeproj"]
        for project in projects:
            project.mkdir()
            (project / "project.pbxproj").write_text("fixture", encoding="utf8")
        path = make_workspace(self.root, *projects)
        tree = ET.parse(path / "contents.xcworkspacedata")
        self.assertEqual([item.get("location") for item in tree.findall("FileRef")],
                         ["absolute:" + str(item.resolve()) for item in projects])
        with self.assertRaises(FileExistsError):
            make_workspace(self.root, *projects)


if __name__ == "__main__":
    unittest.main()
