"""Inspect native input selection and the manifest without invoking the Android toolchain."""
from pathlib import Path
from tempfile import TemporaryDirectory
from unittest import TestCase
from zipfile import ZipFile
from xml.etree.ElementTree import parse
import runpy
import hashlib
import json
import os
import shutil
import subprocess
import re
from unittest import skipUnless

android = Path(__file__).resolve().parents[1]
config = runpy.run_path(str(android / "build.py"))
inputs = config["rune_inputs"]
ns = "{http://schemas.android.com/apk/res/android}"


class Host(TestCase):
    @skipUnless(shutil.which("jshell"), "Requires JDK 17 or later")
    def test_device_tests_typecheck_without_class_output(self):
        """Resolve real Android APIs and verify control flow. Never call generate()."""
        try:
            platform = config["sdk_root"]() / "platforms/android-36/android.jar"
        except SystemExit:
            self.skipTest("Android SDK 36 unavailable")
        if not platform.is_file():
            self.skipTest("Android SDK 36 unavailable")
        with TemporaryDirectory() as tmp:
            jars = [platform]
            for name, expected in config["SHIZUKU"].items():
                archive = android / "build" / (name + "-13.1.5.aar")
                if not archive.is_file():
                    self.skipTest("Requires the cached Shizuku SDK")
                self.assertEqual(hashlib.sha256(archive.read_bytes()).hexdigest(), expected)
                jar = Path(tmp) / (name + ".jar")
                with ZipFile(archive) as aar:
                    jar.write_bytes(aar.read("classes.jar"))
                jars.append(jar)
            source = """
            import javax.tools.*;
            import com.sun.source.util.JavacTask;
            void check() throws Exception {
                var compiler = ToolProvider.getSystemJavaCompiler();
                var errors = new DiagnosticCollector<JavaFileObject>();
                try (var files = compiler.getStandardFileManager(errors, null, null)) {
                    var units = files.getJavaFileObjects("src/local/mygent/app/FreefallPlan.java",
                        "src/local/mygent/app/TestActionService.java", "rune/RuneTests.java",
                        "rune/RuneBrowser.java", "rune/RuneRoute.java");
                    var options = List.of("-proc:none", "-sourcepath", "src", "--release", "17",
                        "-encoding", "UTF-8", "-classpath", CLASSPATH);
                    var task = (JavacTask) compiler.getTask(null, files, errors, options, null, units);
                    task.analyze();
                    var failures = errors.getDiagnostics().stream()
                        .filter(d -> d.getKind() == Diagnostic.Kind.ERROR).toList();
                    if (!failures.isEmpty()) throw new AssertionError(failures);
                    System.out.println("DEVICE_TYPES_OK");
                }
            }
            check();
            /exit
            """.replace("CLASSPATH", json.dumps(os.pathsep.join(map(str, jars))))
            result = subprocess.run([shutil.which("jshell"), "-s", "-"], input=source,
                                    cwd=android, text=True, capture_output=True, timeout=90, check=True)
            self.assertIn("DEVICE_TYPES_OK", result.stdout, result.stderr + result.stdout)

    @skipUnless(shutil.which("jshell"), "Requires JDK 17 or later")
    def test_rune_outbound_routes(self):
        sources = android.parent / "rune/src"
        code = (sources / "lib.rs").read_text(encoding="utf8")
        code += (sources / "android_review.rs").read_text(encoding="utf8")
        urls = set(re.findall(r'open_url_redacted\("(https://mygent\.invalid/[^"]+)"\)', code))
        self.assertEqual(urls, {"https://mygent.invalid/workspace"})
        self.assertIn('https://mygent.invalid/tests#{ticket:016x}', code)
        self.assertIn("https://mygent.invalid/view#{}", (sources / "browser.rs").read_text(encoding="utf8"))
        route = (android / "rune/RuneRoute.java").read_text(encoding="utf8").split("\n", 1)[1]
        checks = """
        void verify() {
            String base = "https://mygent.invalid/";
            if (RuneRoute.parse(base+"workspace").target()!=RuneRoute.Target.WORKSPACE) throw new AssertionError();
            if (RuneRoute.parse(base+"tests").target()!=RuneRoute.Target.TESTS) throw new AssertionError();
            var plan = RuneRoute.parse(base+"tests#ffffffffffffffff");
            if (plan.target()!=RuneRoute.Target.TESTS || Long.parseUnsignedLong(plan.page(),16)!=-1L) throw new AssertionError();
            for (String bad : List.of("tests#","tests#123","tests#ffffffffffffffff1","tests#tap%20save","tests#FFFFFFFFFFFFFFFF"))
                if (RuneRoute.parse(base+bad).target()!=RuneRoute.Target.DROP) throw new AssertionError();
            String page = "https://example.test/a%20b?q=1#heading";
            if (!page.equals(RuneRoute.parse(base+"view#"+page).page())) throw new AssertionError();
            if (RuneRoute.parse(page).target()!=RuneRoute.Target.EXTERNAL) throw new AssertionError();
            for (String bad : List.of("tests?run=1","workspace#open","view#javascript:1","view#file:///local",
                "view#http://example.test","view#https://user:pwd@example.test", "view#https://example.test/"+"a".repeat(4096))) {
                if (RuneRoute.parse(base+bad).target()!=RuneRoute.Target.DROP) throw new AssertionError();
            }
            System.out.println("ROUTES_OK");
        }
        verify();
        /exit
        """
        result = subprocess.run([shutil.which("jshell"), "-s", "-"], input=route + checks,
                                text=True, capture_output=True, timeout=30, check=True)
        self.assertIn("ROUTES_OK", result.stdout, result.stderr + result.stdout)

    @skipUnless(shutil.which("jshell"), "Requires JDK 17 or later")
    def test_android12_stream_bounds(self):
        code = (android / "src/local/mygent/app/BoundedInput.java").read_text(encoding="utf8")
        checks = """
        void verify() throws IOException {
            for (int n : List.of(0, 1, 8192, 8193)) {
                var bytes = new byte[n];
                if (BoundedInput.read(new ByteArrayInputStream(bytes), n).length != n) throw new AssertionError();
                if (BoundedInput.read(new ByteArrayInputStream(bytes), n+1).length != n) throw new AssertionError();
                try {
                    BoundedInput.read(new ByteArrayInputStream(new byte[n+1]), n);
                    throw new AssertionError();
                } catch (IOException expected) {}
            }
            System.out.println("BOUNDS_OK");
        }
        verify();
        /exit
        """
        result = subprocess.run([shutil.which("jshell"), "-s", "-"],
                                input=code.replace("package local.mygent.app;", "") + checks,
                                text=True, capture_output=True, timeout=30, check=True)
        self.assertIn("BOUNDS_OK", result.stdout, result.stderr + result.stdout)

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
            sdk = parse(manifest).find("uses-sdk")
            self.assertEqual(sdk.get(ns+"minSdkVersion"), "31")
            self.assertEqual(sdk.get(ns+"targetSdkVersion"), "36")
            app = parse(manifest).find("application")
            providers = {p.get(ns+"name"): p for p in app.findall("provider")}
            for service in ("Share", "Clipboard"):
                provider = providers[f"dev.rune.Rune{service}Provider"]
                self.assertEqual(provider.get(ns+"authorities"), f"local.mygent.app.rune.{service.lower()}")
                self.assertEqual(provider.get(ns+"exported"), "false")
                self.assertEqual(provider.get(ns+"grantUriPermissions"), "true")
            screens = {a.get(ns+"name"): a for a in app.findall("activity")}
            self.assertEqual([k for k,v in screens.items() if v.get(ns+"exported") == "true"], [".RuneHost"])
            self.assertIsNotNone(screens[".RuneHost"].find("intent-filter"))
            self.assertEqual(screens[".RuneHost"].find("meta-data").get(ns+"value"), "mygent_ui")
            self.assertIsNone(screens[".MainActivity"].find("intent-filter"))
            self.assertEqual(screens[".RuneBrowser"].get(ns+"exported"), "false")
            self.assertEqual(screens[".RuneBrowser"].get(ns+"process"), ":sites")
            self.assertEqual(screens[".RuneTests"].get(ns+"exported"), "false")
            self.assertIsNone(screens[".RuneTests"].find("intent-filter"))
            self.assertEqual(app.get(ns+"usesCleartextTraffic"), "false")
            self.assertEqual(len(app.findall("service")), len(parse(android/"AndroidManifest.xml").findall("application/service")))
