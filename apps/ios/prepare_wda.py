"""Prepare a clean, pinned Xcode workspace for manual signing and testing."""
import argparse
from pathlib import Path
from subprocess import PIPE, run
import xml.etree.ElementTree as ET

REVISION = "532b093ce86376ad0130d225a8a122171564b38e"
REPO = "https://github.com/appium/appium-ios.git"


def configure(scheme):
    tree = ET.parse(scheme)
    test = tree.find("TestAction")
    if test is None or test.get("shouldUseLaunchSchemeArgsEnv") != "YES":
        raise ValueError("Review the upstream scheme before running tests")
    for key, value in (("USE_IP", "127.0.0.1"), ("USE_PORT", "8100")):
        var = tree.find(f"LaunchAction/EnvironmentVariables/EnvironmentVariable[@key='{key}']")
        if var is None or var.get("value") != f"$({key})" or var.get("isEnabled") != "YES":
            raise ValueError("Unexpected upstream network defaults")
        var.set("value", value)
    tree.write(scheme, encoding="UTF-8", xml_declaration=True)


def make_workspace(folder, mygent, wda):
    """Reference two independent projects rather than copying signed products."""
    document = ET.Element("Workspace", version="1.0")
    for project in (mygent, wda):
        path = project.resolve(strict=True)
        if path.suffix != ".xcodeproj" or not (path / "project.pbxproj").is_file():
            raise ValueError("Generate the Mygent and WebDriverAgent projects first")
        ET.SubElement(document, "FileRef", location="absolute:" + str(path))
    workspace = folder / "MygentLab.xcworkspace"
    workspace.mkdir()
    ET.ElementTree(document).write(workspace / "contents.xcworkspacedata",
                                   encoding="UTF-8", xml_declaration=True)
    return workspace


def prepare(folder, mygent=None, *, automatic=False):
    if mygent and not (mygent / "project.pbxproj").is_file():
        raise ValueError("Run XcodeGen in apps/ios first")
    folder.mkdir()
    def git(*args):
        return run(["git", *args], cwd=folder, check=True, text=True, stdout=PIPE).stdout.strip()

    git("init")
    git("sparse-checkout", "init", "--cone")
    git("sparse-checkout", "set", "packages/webdriveragent")
    git("fetch", "--depth=1", REPO, REVISION)
    git("checkout", "--detach", "FETCH_HEAD")
    if git("rev-parse", "HEAD") != REVISION:
        raise ValueError("Unexpected source revision")
    project = folder / "packages/webdriveragent/WebDriverAgent.xcodeproj"
    configure(project / "xcshareddata/xcschemes/WebDriverAgentRunner.xcscheme")
    if not automatic:
        print("Open in Xcode, review loopback settings and select your development team")
        print((make_workspace(folder, mygent, project) if mygent else project).resolve())
    return project


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("new_directory", type=Path)
    parser.add_argument("--with-mygent", action="store_true",
                        help="Create a combined workspace including apps/ios/Mygent.xcodeproj")
    args = parser.parse_args()
    mygent = Path(__file__).resolve().parent / "Mygent.xcodeproj"
    prepare(args.new_directory.expanduser(), mygent if args.with_mygent else None)
