import Foundation
import XCTest
import ZIPFoundation
@testable import GuestKit

final class GuestKitTests: XCTestCase {
    @available(macOS 13, iOS 16, *)
    func testRunnerReadiness() {
        for state in ["unselected", "ready", "hidden", "gone", "on", "off"] {
            XCTAssertTrue(RunnerGesture.allowed(state, next: nil, batch: true))
            XCTAssertTrue(RunnerGesture.allowed("tap", next: state, batch: true))
            XCTAssertFalse(RunnerGesture.allowed(state, next: nil, batch: false))
        }
        var watch = RunnerStability()
        let rect = CGRect(x: 5, y: 6, width: 24, height: 24)
        let moved = rect.offsetBy(dx: 1, dy: 0)
        let start = ContinuousClock.now
        XCTAssertFalse(watch.observe(id: "control", rect: rect, at: start))
        XCTAssertFalse(watch.observe(id: "control", rect: rect, at: start + .milliseconds(95)))
        XCTAssertTrue(watch.observe(id: "control", rect: rect, at: start + .milliseconds(96)))
        XCTAssertTrue(watch.matches(id: "control", rect: rect))
        XCTAssertFalse(watch.matches(id: "control", rect: moved))
        XCTAssertFalse(watch.matches(id: "other", rect: rect))
        XCTAssertFalse(watch.observe(id: "control", rect: moved, at: start + .milliseconds(120)))
        XCTAssertFalse(watch.observe(id: "new", rect: moved, at: start + .milliseconds(240)))
        XCTAssertFalse(watch.observe(id: "new", rect: .zero, at: start + .milliseconds(340)))
        XCTAssertFalse(watch.observe(id: "new", rect: moved, at: start + .milliseconds(460)))
        XCTAssertTrue(watch.observe(id: "new", rect: moved, at: start + .milliseconds(600)))
    }

    @available(macOS 13, iOS 16, *)
    func testRunnerDeadline() async throws {
        let immediate = try await RunnerDeadline.run(until: .now + .seconds(5)) { 42 }
        XCTAssertEqual(immediate, 42)
        do {
            try await RunnerDeadline.run(until: .now) { XCTFail("Expired gesture dispatched") }
            XCTFail("Accepted an expired request")
        } catch RunnerDeadline.expired {}
        do {
            try await RunnerDeadline.run(until: .now + .milliseconds(30)) {
                try await Task.sleep(for: .seconds(5))
                XCTFail("Stalled transfer was not cancelled")
            }
            XCTFail("Accepted a late result")
        } catch RunnerDeadline.expired {}
    }

    @available(macOS 13, iOS 16, *)
    func testRunnerStopCancelsPendingDeadline() async throws {
        let work = Task {
            try await RunnerDeadline.run(until: .now + .seconds(10)) {
                try await Task.sleep(for: .seconds(5))
            }
        }
        work.cancel()
        do {
            try await work.value
            XCTFail("Stop was treated as success")
        } catch is CancellationError {}
    }

    func testPartialRunnerResultsNeverBecomeSuccessOrFailure() throws {
        func report(_ passed: [Bool], _ stopped: Bool) -> GuestRunReport? {
            GuestRunReport(planned: 2, passed: passed, times: passed.map { _ in 15 }, interrupted: stopped)
        }
        let partial = try XCTUnwrap(report([true], true))
        XCTAssertEqual(partial.outcome, .interrupted)
        XCTAssertEqual(partial.completed, 1)
        XCTAssertEqual(partial.elapsed, 15)
        XCTAssertEqual(partial.slowestStep, 1)
        XCTAssertEqual(partial.peakMilliseconds, 15)
        XCTAssertEqual(report([], true)?.slowestStep, 0)
        XCTAssertEqual(report([true, true], false)?.slowestStep, 1)
        let failed = try XCTUnwrap(GuestRunReport(planned: 3, passed: [true, false], times: [3, 19], interrupted: false))
        XCTAssertEqual(failed.slowestStep, 2)
        XCTAssertEqual(failed.peakMilliseconds, 19)
        XCTAssertEqual(report([], true)?.completed, 0)
        XCTAssertEqual(report([true, true], false)?.outcome, .passed)
        XCTAssertEqual(report([false], false)?.outcome, .failed)
        XCTAssertNil(report([true], false))
        XCTAssertNil(report([false], true))
        XCTAssertNil(report([true, true], true))
        XCTAssertNil(report([false, true], false))
        XCTAssertNil(GuestRunReport(planned: 2, passed: [true], times: [-1], interrupted: true))
    }

    func testVerifiedTargetCannotCrossGuestOrDataFolder() throws {
        let guest = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Work"))
        let target = try XCTUnwrap(GuestRunnerTarget(guest: guest, host: "org.example.Host", marker: "demo.ready"))
        var history = GuestTestHistory()
        XCTAssertNil(history.target(for: guest))
        history.record(target)
        XCTAssertEqual(history.target(for: guest)?.host, "org.example.Host")
        XCTAssertEqual(history.target(for: guest)?.marker, "demo.ready")
        XCTAssertNil(history.target(for: try XCTUnwrap(GuestLaunch(name: "Demo.app"))))
        XCTAssertNil(history.target(for: try XCTUnwrap(GuestLaunch(name: "Other.app", container: "Work"))))
        XCTAssertNil(GuestTestHistory().target(for: guest))
    }

    func testTimingBaselineRequiresSameHostProfileMarkerAndPlan() throws {
        let a = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Work"))
        let b = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Home"))
        let one = try XCTUnwrap(GuestRunnerTarget(guest: a, host: "org.example.Host", marker: "ready"))
        let two = try XCTUnwrap(GuestRunnerTarget(guest: b, host: one.host, marker: one.marker))
        let alternate = try XCTUnwrap(GuestRunnerTarget(guest: a, host: one.host, marker: "other"))
        let steps = [(element: "open", expect: "tap"), (element: "next", expect: "visible")]
        let edited = [(element: "exit", expect: "tap"), (element: "next", expect: "gone")]
        let pass = try XCTUnwrap(GuestRunReport(planned: 2, passed: [true, true], times: [3, 12], interrupted: false))
        var history = GuestTestHistory()
        XCTAssertNil(history.remember(steps, for: one, report: pass, sessionClosed: true))
        XCTAssertTrue(history.ambiguousMarker(for: two))
        XCTAssertFalse(history.ambiguousMarker(for: one))
        XCTAssertNil(history.remember(steps, for: two, report: pass, sessionClosed: true))
        XCTAssertNil(history.remember(edited, for: one, report: pass, sessionClosed: false))
        XCTAssertEqual(history.remember(steps, for: one, report: pass, sessionClosed: true)?.elapsed, 15)
        XCTAssertNil(history.remember(edited, for: one, report: pass, sessionClosed: true))
        XCTAssertNil(history.remember(edited, for: alternate, report: pass, sessionClosed: true))
        history.forget(a)
        XCTAssertNil(history.remember(edited, for: alternate, report: pass, sessionClosed: true))
    }

    func testPassingSequenceIsScopedToVerifiedGuestAndClosedRunner() throws {
        let guest = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Work"))
        let other = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Home"))
        let target = try XCTUnwrap(GuestRunnerTarget(guest: guest, host: "org.example.Host", marker: "demo.ready"))
        let steps = [(element: "button", expect: "tap"), (element: "next", expect: "visible")]
        let complete = try XCTUnwrap(GuestRunReport(planned: 2, passed: [true, true], times: [10, 12], interrupted: false))
        let failed = try XCTUnwrap(GuestRunReport(planned: 2, passed: [true, false], times: [10, 12], interrupted: false))
        let partial = try XCTUnwrap(GuestRunReport(planned: 2, passed: [true], times: [5], interrupted: true))
        var history = GuestTestHistory()
        history.remember(steps, for: target, report: complete, sessionClosed: false)
        XCTAssertNil(history.target(for: guest))
        history.remember(steps, for: target, report: complete, sessionClosed: true)
        XCTAssertNil(history.plan(for: other, host: target.host, marker: target.marker))
        XCTAssertNil(history.plan(for: guest, host: "org.example.Other", marker: target.marker))
        XCTAssertNil(history.plan(for: guest, host: target.host, marker: "different"))
        let replacement = [(element: "cancel", expect: "tap"), (element: "next", expect: "gone")]
        for report in [failed, partial] {
            history.remember(replacement, for: target, report: report, sessionClosed: true)
        }
        history.remember([("next", "visible"), ("save", "tap")], for: target, report: complete, sessionClosed: true)
        history.remember([("id\ntap bad", "tap"), ("save", "visible")], for: target, report: complete, sessionClosed: true)
        XCTAssertEqual(history.plan(for: guest, host: target.host, marker: target.marker), "tap button\nvisible next")
        let changed = try XCTUnwrap(GuestRunnerTarget(guest: guest, host: target.host, marker: "new.marker"))
        history.record(changed)
        history.record(target)
        XCTAssertNil(history.plan(for: guest, host: target.host, marker: target.marker))
        history.remember(replacement, for: target, report: complete, sessionClosed: true)
        XCTAssertEqual(history.plan(for: guest, host: target.host, marker: target.marker), "tap cancel\ngone next")
        history.forget(guest)
        XCTAssertNil(history.target(for: guest))
        XCTAssertNil(history.plan(for: guest, host: target.host, marker: target.marker))
    }

    func testGuestRunnerTargetsAreLocalAndRequireVisibleMarkerIDs() throws {
        let guest = try XCTUnwrap(GuestLaunch(name: "Test Guest.app", container: "Debug-2"))
        let host = "org.example.LiveContainer"
        let target = try XCTUnwrap(GuestRunnerTarget(guest: guest, host: host, marker: "app.tests.ready"))
        XCTAssertEqual(GuestLaunch(link: target.launchURL.absoluteString), guest)
        XCTAssertEqual(target.marker, "app.tests.ready")
        XCTAssertTrue(target.needsConfirmation(element: "save", expect: "absent"))
        XCTAssertTrue(target.needsConfirmation(element: "save", expect: "visible"))
        XCTAssertTrue(target.needsConfirmation(element: target.marker, expect: "unique"))
        XCTAssertFalse(target.needsConfirmation(element: target.marker, expect: "visible"))
        XCTAssertFalse(target.needsConfirmation(element: "save", expect: "tap"))
        XCTAssertEqual(RunnerGesture.allCases.compactMap { $0.direction }, ["up", "down", "left", "right"])
        XCTAssertEqual(RunnerGesture.doubleTap.nativeGesture?.route, "doubleTap")
        XCTAssertEqual(RunnerGesture.twoFingerTap.nativeGesture?.route, "twoFingerTap")
        XCTAssertNil(RunnerGesture.doubleTap.nativeGesture?.seconds)
        XCTAssertEqual(RunnerGesture.longPress.nativeGesture?.route, "touchAndHold")
        XCTAssertEqual(RunnerGesture.longPress.nativeGesture?.seconds, 0.8)
        XCTAssertNil(RunnerGesture.tap.nativeGesture)
        XCTAssertEqual(RunnerGesture.turnOn.requiredState, "on")
        XCTAssertEqual(RunnerGesture.turnOff.requiredState, "off")
        XCTAssertNil(RunnerGesture.turnOff.selection)
        XCTAssertFalse(RunnerGesture.allowed("turnOn", next: "selected", batch: true, element: "x", nextElement: "x"))
        XCTAssertFalse(RunnerGesture.allowed("off", next: nil, batch: false))
        for gesture in RunnerGesture.allCases {
            let op = gesture.rawValue
            XCTAssertFalse(target.needsConfirmation(element: "list", expect: op))
            if let expected = gesture.requiredState {
                XCTAssertTrue(RunnerGesture.allowed(op, next: expected, batch: true, element: "x", nextElement: "x"))
                XCTAssertFalse(RunnerGesture.allowed(op, next: expected, batch: true, element: "x", nextElement: "y"))
                XCTAssertFalse(RunnerGesture.allowed(op, next: "visible", batch: true, element: "x", nextElement: "x"))
            } else {
                XCTAssertTrue(RunnerGesture.allowed(op, next: "visible", batch: true))
            }
            XCTAssertFalse(RunnerGesture.allowed(op, next: "visible", batch: false))
            XCTAssertFalse(RunnerGesture.allowed(op, next: nil, batch: true))
            for next in RunnerGesture.allCases {
                XCTAssertFalse(RunnerGesture.allowed(op, next: next.rawValue, batch: true))
            }
        }
        for id in ["", " ", "one\ntwo", "abc\u{202e}def", String(repeating: "x", count: 129)] {
            XCTAssertNil(GuestRunnerTarget(guest: guest, host: host, marker: id))
        }
        for bundle in ["", "host", "com.Apple.UIKit", "app..host", "org.host&url=error"] {
            XCTAssertNil(GuestRunnerTarget(guest: guest, host: bundle, marker: "ready"))
        }
    }

    private func scratch() throws -> URL {
        let url = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        try FileManager.default.createDirectory(at: url, withIntermediateDirectories: false)
        addTeardownBlock { try? FileManager.default.removeItem(at: url) }
        return url
    }

    private func fixture(_ folder: URL, extra: String? = nil, large: Bool = false,
                         executable: Bool = true, format: PropertyListSerialization.PropertyListFormat = .binary) throws -> URL {
        let file = folder.appendingPathComponent(UUID().uuidString + ".ipa")
        let archive = try Archive(url: file, accessMode: .create)
        func add(_ path: String, _ bytes: Data) throws {
            try archive.addEntry(with: path, type: .file, uncompressedSize: Int64(bytes.count),
                                 compressionMethod: .deflate) { position, size in
                let start = Int(position)
                return bytes.subdata(in: start..<min(start + size, bytes.count))
            }
        }
        let info = try PropertyListSerialization.data(fromPropertyList: [
            "CFBundleDisplayName": "Test fixture", "CFBundleIdentifier": "org.example.tests",
            "CFBundleExecutable": "Fixture", "CFBundlePackageType": "APPL",
            "MinimumOSVersion": "18.0", "CFBundleVersion": "1",
            "Padding": large ? String(repeating: "a", count: 1_048_577) : ""
        ], format: format, options: 0)
        try add("Payload/Test.app/Info.plist", info)
        try add("Payload/Test.app/PlugIns/Extension.appex/Info.plist", Data([0]))
        try add("Payload/Test.app/_CodeSignature/CodeResources", Data([0]))
        if executable { try add("Payload/Test.app/Fixture", Data([0])) }
        if let extra { try add(extra, info) }
        return file
    }

    func testInstalledShortcutsNeedNoIPAAndRespectContainerIdentity() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let alice = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Alice"))
        let bob = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Bob"))
        let first = try await library.linkInstalled(alice)
        let second = try await library.linkInstalled(bob)
        let repeated = try await library.linkInstalled(alice)
        XCTAssertEqual(first, repeated)
        XCTAssertNotEqual(first, second)
        let reopened = GuestLibrary(root: root)
        let profiles = try await reopened.profiles()
        XCTAssertTrue(profiles.isEmpty)
        let files = try FileManager.default.contentsOfDirectory(atPath: root.path)
        XCTAssertEqual(Set(files), Set([first.uuidString + ".url", second.uuidString + ".url"]))
        let bad = root.appendingPathComponent(UUID().uuidString + ".url")
        try "livecontainer://livecontainer-launch?bundle-name=Demo.app&callback=abc"
            .write(to: bad, atomically: true, encoding: .utf8)
        let restored = try await reopened.shortcuts()
        XCTAssertEqual(restored.map(\.target), [alice, bob])
        try await reopened.forgetShortcut(first)
        try await reopened.forgetShortcut(first)
        let remaining = try await library.shortcuts()
        XCTAssertEqual(remaining.map(\.target), [bob])
    }

    func testShortcutEditsPreserveIdentityAndRejectConflicts() async throws {
        let root = try scratch().appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let original = try XCTUnwrap(GuestLaunch(name: "Test.app"))
        let other = try XCTUnwrap(GuestLaunch(name: "Test.app", container: "Work"))
        let updated = try XCTUnwrap(GuestLaunch(name: "Test.app", container: "Home"))
        let id = try await library.linkInstalled(original)
        let links = try await library.shortcuts()
        let first = try XCTUnwrap(links.first)
        let copy = try await library.linkInstalled(other)
        do {
            try await library.updateShortcut(first, to: other)
            XCTFail("Replaced an existing folder shortcut")
        } catch GuestError.duplicateShortcut {}
        try await library.updateShortcut(first, to: updated)
        do {
            try await library.updateShortcut(first, to: original)
            XCTFail("Stale edit replaced a newer change")
        } catch GuestError.staleShortcut {}
        do {
            try await library.forgetShortcut(id, expected: original)
            XCTFail("Stale deletion removed a newer change")
        } catch GuestError.staleShortcut {}
        let reopened = GuestLibrary(root: root)
        let saved = try await reopened.shortcuts()
        XCTAssertEqual(saved.count, 2)
        XCTAssertEqual(saved.first { $0.id == copy }?.target, other)
        let edited = try XCTUnwrap(saved.first { $0.id == id })
        XCTAssertEqual(edited.target, updated)
        try await reopened.forgetShortcut(id)
        do {
            try await library.updateShortcut(edited, to: original)
            XCTFail("Edit resurrected a removed shortcut")
        } catch GuestError.staleShortcut {}
    }

    func testMultilingualGuestRoundTrip() throws {
        let guest = try XCTUnwrap(GuestLaunch(name: "Застосунок 1.app", container: "仕事用"))
        let link = try XCTUnwrap(guest.url?.absoluteString)
        XCTAssertEqual(GuestLaunch(link: link), guest)
        XCTAssertNil(GuestLaunch(link: link.replacingOccurrences(of: "%20", with: "+")))
        XCTAssertNotNil(GuestLaunch(name: String(repeating: "名", count: 41) + ".app"))
        XCTAssertNil(GuestLaunch(name: String(repeating: "名", count: 42) + ".app"))
        XCTAssertNil(GuestLaunch(name: "Фото\u{202e}.app"))
    }

    func testTemporaryHandoffCreatesNoProfileAndUsesInstalledFilename() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let file = try fixture(dir)
        let original = try Data(contentsOf: file)
        let inspected = try await library.inspectForHandoff(file)
        XCTAssertEqual(inspected.appFilename, "Test.app")
        XCTAssertEqual(inspected.suggestedGuestName, "org.example.tests.app")
        XCTAssertEqual(try Data(contentsOf: file), original)
        let alias = dir.appendingPathComponent("alias.ipa")
        try FileManager.default.createSymbolicLink(at: alias, withDestinationURL: file)
        let missing = try fixture(dir, executable: false)
        let multiple = try fixture(dir, extra: "Payload/Second.app/Info.plist")
        for bad in [alias, missing, multiple, dir] {
            do { _ = try await library.inspectForHandoff(bad); XCTFail("Unexpected handoff") }
            catch is GuestError {}
        }
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.path))
        let profiles = try await library.profiles()
        XCTAssertTrue(profiles.isEmpty)
    }

    func testLiveContainerLinkStaysWithItsOwnProfile() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let ipa = try fixture(dir)
        let first = try await library.importPackage(ipa)
        let second = try await library.importPackage(ipa)
        let link = "livecontainer://livecontainer-launch?bundle-name=My%20Test.app&container-folder-name=Work"
        let target = try XCTUnwrap(GuestLaunch(link: link))
        XCTAssertEqual(first.appFilename, "Test.app")
        XCTAssertEqual(target.name, "My Test.app")
        XCTAssertEqual(target.container, "Work")
        XCTAssertEqual(target.url?.absoluteString, link)
        for invalid in [link + "&open-url=malicious", link + "&bundle-name=Test.app",
                        link + "#frag", link + "%2F..", link.replacingOccurrences(of: "launch?", with: "launch/path?")] {
            XCTAssertNil(GuestLaunch(link: invalid))
        }
        try await library.setLaunchTarget(target, for: first.id)
        let reopened = GuestLibrary(root: root)
        let selected = try await reopened.launchTarget(first.id)
        let other = try await reopened.launchTarget(second.id)
        let fixtures = try await reopened.files(first.id)
        XCTAssertEqual(selected, target)
        XCTAssertNil(other)
        XCTAssertTrue(fixtures.isEmpty)
        try await reopened.setLaunchTarget(nil, for: first.id)
        let cleared = try await library.launchTarget(first.id)
        XCTAssertNil(cleared)
    }

    func testHandoffSurvivesRestartWithoutAssumingInstallation() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let ipa = try fixture(dir)
        let first = try await library.importPackage(ipa)
        let second = try await library.importPackage(ipa)
        try await library.setHandoffPending(true, for: first.id)
        let reopened = GuestLibrary(root: root)
        let profiles = try await reopened.profiles()
        let pending = await reopened.pendingHandoffs(in: profiles)
        XCTAssertEqual(pending, Set([first.id]))
        let link = try await reopened.launchTarget(first.id)
        XCTAssertNil(link)
        try await reopened.setHandoffPending(true, for: second.id)
        try await reopened.setLaunchTarget(try XCTUnwrap(GuestLaunch(name: "Test.app")), for: first.id)
        let remaining = await reopened.pendingHandoffs(in: profiles)
        XCTAssertEqual(remaining, Set([second.id]))
        try await reopened.setHandoffPending(false, for: second.id)
        let done = await reopened.pendingHandoffs(in: profiles)
        XCTAssertTrue(done.isEmpty)
        try await reopened.remove(first.id)
        do {
            try await reopened.setHandoffPending(true, for: first.id)
            XCTFail("A deleted package cannot be handed off")
        } catch GuestError.missing {}
    }

    func testKeepShortcutOnlyRemovesLinkedProfileAndReusesShortcut() async throws {
        let dir = try scratch()
        let library = GuestLibrary(root: dir.appendingPathComponent("library"))
        let ipa = try fixture(dir)
        let first = try await library.importPackage(ipa)
        let second = try await library.importPackage(ipa)
        do {
            try await library.keepShortcutAndRemove(first.id)
            XCTFail("Unlinked package should be preserved")
        } catch GuestError.missing {}
        let guest = try XCTUnwrap(GuestLaunch(name: "Demo.app", container: "Test"))
        let shortcut = try await library.linkInstalled(guest)
        try await library.setLaunchTarget(guest, for: first.id)
        try await library.keepShortcutAndRemove(first.id)
        let entries = try await library.shortcuts()
        XCTAssertEqual(entries.map(\.id), [shortcut])
        let profiles = try await library.profiles()
        XCTAssertEqual(profiles.map(\.id), [second.id])
    }

    func testDataStaysWithItsOwnProfile() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let ipa = try fixture(dir, extra: "../outside")
        let first = try await library.importPackage(ipa)
        let second = try await library.importPackage(ipa)
        XCTAssertNotEqual(first.id, second.id)
        XCTAssertEqual(first.title, "Test fixture")
        XCTAssertTrue(first.hasCodeResources)
        XCTAssertFalse(first.hasProvisioningFile)
        XCTAssertFalse(FileManager.default.fileExists(atPath: root.appendingPathComponent("outside").path))
        let file = dir.appendingPathComponent("session.txt")
        try Data("fixture".utf8).write(to: file)
        try await library.addFile(file, to: first.id)
        let files = try await library.files(first.id)
        XCTAssertEqual(files.map(\.lastPathComponent), ["session.txt"])
        let empty = try await library.files(second.id)
        XCTAssertTrue(empty.isEmpty)
        let restored = GuestLibrary(root: root)
        try await restored.remove(first.id)
        let listing = try await restored.profiles()
        XCTAssertEqual(listing.map(\.id), [second.id])
        let copy = await restored.package(second.id)
        XCTAssertEqual(try Data(contentsOf: copy), try Data(contentsOf: ipa))
        XCTAssertFalse(FileManager.default.fileExists(atPath: files[0].path))
    }

    func testRefusesAmbiguousOversizedAndIncompleteAppsWithoutRetainingPartialImports() async throws {
        let dir = try scratch()
        let root = dir.appendingPathComponent("library")
        let library = GuestLibrary(root: root)
        let rejected = try [fixture(dir, extra: "Payload/Second.app/Info.plist"),
                            fixture(dir, large: true), fixture(dir, executable: false)]
        for file in rejected {
            do { _ = try await library.importPackage(file); XCTFail("Unexpected import") }
            catch is GuestError {}
        }
        XCTAssertTrue(try FileManager.default.contentsOfDirectory(atPath: root.path).isEmpty)
        let item = try await library.importPackage(fixture(dir, format: .xml))
        XCTAssertEqual(item.bundle, "org.example.tests")
    }

    func testLinkedStateIsBoundToOneProfileAndOneScene() async throws {
        let dir = try scratch()
        let library = GuestLibrary(root: dir.appendingPathComponent("library"))
        let ipa = try fixture(dir)
        let first = try await library.importPackage(ipa)
        let second = try await library.importPackage(ipa)
        let state = GuestSession()
        state.write(Data([3]), for: "total")
        try await library.saveSession(state.snapshot(), profile: first.id, scene: "task-board")
        let data = try await library.session(first.id, scene: "task-board")
        let restored = try GuestSession(restoring: data)
        XCTAssertEqual(restored.read("total"), Data([3]))
        let otherScene = try await library.session(first.id, scene: "other")
        let otherProfile = try await library.session(second.id, scene: "task-board")
        XCTAssertNil(otherScene)
        XCTAssertNil(otherProfile)
        do { _ = try await library.session(first.id, scene: "../escape"); XCTFail("Invalid scene") }
        catch GuestError.file {}
        do { try await library.saveSession(Data(), profile: first.id, scene: "task-board"); XCTFail("Bad snapshot") }
        catch is DecodingError {}
        let saved = try await library.session(first.id, scene: "task-board")
        XCTAssertEqual(saved, data)
        try await library.remove(first.id)
        do { _ = try await library.session(first.id, scene: "task-board"); XCTFail("Deleted profile") }
        catch GuestError.missing {}
    }

    func testPeerReviewsPermitOnlyFixedNonSensitiveAssertions() {
        XCTAssertNotNil(LibraryAssertion(["element":"library.details", "expect":"absent"]))
        XCTAssertNil(LibraryAssertion(["element":"library.delete", "expect":"tap"]))
        XCTAssertNil(LibraryAssertion(["element":"file.0", "expect":"enabled"]))
        XCTAssertNil(LibraryAssertion(["element":"profile.000", "expect":"unique"]))
        XCTAssertNil(LibraryAssertion(["element":"library.import", "expect":"unique", "text":"extra"]))
    }

    func testDriverRejectsAmbiguousOrUnapprovedTaps() throws {
        let plan = try NativeStep.parse("find library.import\ntap library.details\nselected library.details")
        XCTAssertEqual(plan.count, 3)
        let tap = plan[1]
        for count in [0, 2] {
            XCTAssertFalse(tap.passes(matches: count, enabled: true, selected: true, approved: true))
        }
        XCTAssertFalse(tap.passes(matches: 1, enabled: true, selected: false, approved: false))
        XCTAssertFalse(tap.passes(matches: 1, enabled: false, selected: true, approved: true))
        XCTAssertTrue(tap.passes(matches: 1, enabled: true, selected: false, approved: true))
        XCTAssertTrue(plan[2].passes(matches: 1, enabled: true, selected: true, approved: false))
        for bad in ["", "run test", "tap *", "tap one two", String(repeating: "find ok\n", count: 2049)] {
            XCTAssertThrowsError(try NativeStep.parse(bad))
        }
    }
}
