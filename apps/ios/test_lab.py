from pathlib import Path
import plistlib
import tempfile
import unittest
from unittest.mock import patch, Mock
import io
import json
import contextlib
import start_lab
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


class AutomaticLabTest(unittest.TestCase):
    device = "00008020-ABCDEF0123456789"
    simulator = "550E8400-E29B-41D4-A716-446655440000"
    real = ["--device", device, "--team", "ABCDEFGHIJ", "--bundle-id", "net.example.MyAgent"]

    def test_real_device_requires_distinct_team_and_app_id(self):
        for args in [["--device", self.device], ["--device", self.simulator],
                     ["--simulator", self.device], [*self.real, "--port", "9000"],
                     [*self.real, "--bundle-id", "edited; echo command"],
                     [*self.real, "--bundle-id", "com.apple.Preferences"],
                     [*self.real, "--mac-target", "com.apple.Preferences"]]:
            with self.subTest(argv=args), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                start_lab.options(args)

    def test_commands(self):
        args = start_lab.options(self.real)
        runner = Path("My Runner.xcodeproj")
        home = Path("My Agent")
        build, install, launch, test = start_lab.commands(args, home, runner)
        for cmd in (build, test):
            self.assertIn("DEVELOPMENT_TEAM=ABCDEFGHIJ", cmd)
            self.assertIn("platform=iOS,id=" + self.device, cmd)
        self.assertIn(runner, test)
        self.assertEqual(test[-1], "test")
        self.assertIn("WebDriverAgentRunner", test)
        self.assertIn("devicectl", install)
        self.assertEqual(launch[-1], args.bundle_id)
        args = start_lab.options(["--simulator", self.simulator])
        build, install, launch, test = start_lab.commands(args, home, runner)
        self.assertNotIn("-allowProvisioningUpdates", test)
        self.assertIn("platform=iOS Simulator,id=" + self.simulator, build)
        self.assertEqual(install[1:4], ["simctl", "install", self.simulator])
        self.assertEqual(launch[-1], "local.mygent.app")

    def test_only_patch_the_lab_copy(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runner = root / "WebDriverAgent.xcodeproj"
            runner.mkdir()
            pbx = runner / "project.pbxproj"
            key = "PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentRunner;\n"
            pbx.write_text(key)
            with self.assertRaisesRegex(ValueError, "pinned"):
                start_lab.stage(root, "net.example.Agent", runner)
            pbx.write_text(key * 6 + "PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentLib;\n")
            with patch.object(start_lab.shutil, "copytree") as copy:
                home = start_lab.stage(root, "net.example.Agent", runner)
            self.assertEqual([p.args[1] for p in copy.call_args_list],
                             [home / "Sources", home / "GuestKit", home.parent / "web"])
            self.assertTrue((home / "../../tools/browser-extension/page.js").is_file())
            self.assertIn("com.facebook.WebDriverAgentLib", pbx.read_text())
            self.assertEqual(pbx.read_text().count("net.example.Agent.wda;"), 6)
            self.assertIn("net.example.Agent.activity", (home / "project.yml").read_text())
            self.assertIn("local.mygent.app.activity", (start_lab.IOS / "project.yml").read_text())

    def test_runner_only_omits_all_mygent_assets(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            runner = root / "WebDriverAgent.xcodeproj"
            runner.mkdir()
            key = "PRODUCT_BUNDLE_IDENTIFIER = com.facebook.WebDriverAgentRunner;\n"
            (runner / "project.pbxproj").write_text(key * 6)
            with patch.object(start_lab.shutil, "copytree") as copy:
                self.assertEqual(root, start_lab.stage(root, "net.example.Agent", runner, runner_only=True))
                copy.assert_not_called()
            self.assertFalse((root / "apps").exists())

    def test_probe_requires_an_idle_runner(self):
        value = {"ready": True, "os": {"name": "iOS"}}
        with patch.object(start_lab.http.client, "HTTPConnection") as connect:
            response = connect.return_value.getresponse.return_value
            response.status = 200
            for fields, ok in [({}, False), ({"sessionId": "abc"}, False), ({"sessionId": None}, True)]:
                response.read.return_value = json.dumps({"value": value, **fields}).encode()
                self.assertEqual(start_lab.probe(), ok)
            connect.assert_called_with("127.0.0.1", 8100, timeout=2)

    def test_attach_only_forwards_the_chosen_device_and_pairs_the_helper(self):
        device = ["--device", self.device, "--attach"]
        with contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
            start_lab.options(device)
        args = start_lab.options([*device, "--mac-target", "net.example.App"])
        children = [Mock(), Mock()]
        for child in children:
            child.poll.return_value = None
        with patch.object(start_lab, "prepare") as prepare, patch.object(start_lab, "stage") as stage, \
             patch.object(start_lab.subprocess, "run") as install, \
             patch.object(start_lab.subprocess, "Popen", side_effect=children) as spawn, \
             patch.object(start_lab, "probe", return_value=True), patch.object(start_lab.socket, "socket"), \
             patch.object(start_lab.time, "sleep", side_effect=KeyboardInterrupt), self.assertRaises(KeyboardInterrupt):
            start_lab.start(args, Path("unused"))
        prepare.assert_not_called()
        stage.assert_not_called()
        install.assert_not_called()
        actual = [c.args[0] for c in spawn.call_args_list]
        self.assertEqual(actual[0], ["iproxy", "-l", "127.0.0.1", "-u", self.device, "8100:8100"])
        self.assertEqual(actual[1][0], "node")
        self.assertEqual(actual[1][-2:], ["net.example.App", "http://127.0.0.1:17347"])
        for child in children:
            child.terminate.assert_called_once()

    def test_runner_only_does_not_replace_mygent_and_stops_processes(self):
        args = start_lab.options([*self.real, "--runner-only", "--mac-target", "net.example.App"])
        root = Path("Mygent Lab")
        children = [Mock() for _ in range(3)]
        for child in children:
            child.poll.return_value = None
        with patch.object(start_lab, "prepare"), patch.object(start_lab, "stage", return_value=root), \
             patch.object(start_lab.subprocess, "run") as install, \
             patch.object(start_lab.subprocess, "Popen", side_effect=children) as popen, \
             patch.object(start_lab, "probe", return_value=True), patch.object(start_lab.socket, "socket"), \
             patch.object(start_lab.time, "sleep", side_effect=KeyboardInterrupt), \
             self.assertRaises(KeyboardInterrupt):
            start_lab.start(args, root)
        install.assert_not_called()
        commands = [call.args[0] for call in popen.call_args_list]
        self.assertEqual([cmd[0] for cmd in commands], ["iproxy", "xcodebuild", "node"])
        self.assertIn("127.0.0.1", commands[0])
        self.assertEqual(commands[2][-1], "http://127.0.0.1:17347")
        for child in children:
            child.terminate.assert_called_once()


if __name__ == "__main__":
    unittest.main()
