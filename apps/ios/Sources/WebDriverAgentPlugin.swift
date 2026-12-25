import UIKit
import GuestKit
import ImageIO
import UniformTypeIdentifiers

private final class WDANetworkGuard: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest,
                    completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

private struct LabError: LocalizedError {
    let reason: String
    init(_ reason: String) { self.reason = reason }
    var errorDescription: String? { reason }
}

/// A reviewed step or set of assertions against the developer's dedicated WDA XCTest
/// runner on the same iPhone or simulator. No general HTTP or WebDriver proxy.
@MainActor
final class WebDriverAgentPlugin {
    private let lease = RunnerLease()
    private(set) var guestHistory = GuestTestHistory()
    private var busy = false
    private var background = UIBackgroundTaskIdentifier.invalid
    private var work: Task<Void, Never>?
    private var checkID: String?
    private var cancelReview: (() -> Void)?

    func forgetHistory(for guest: GuestLaunch) {
        guestHistory.forget(guest)
    }

    /// Only the owning native screen may cancel without an external check ID.
    func cancelLocal() {
        work?.cancel()
        cancelReview?()
    }

    func handle(_ fields: [String: Any], from host: UIViewController, linkedGuest: GuestLaunch? = nil, nativeReport: Bool = false, reply: @escaping PluginReply) {
        guard fields["scene"] == nil else {
            reply(nil, "Choose a linked scene in the local inspector.")
            return
        }
        if fields["action"] as? String == "cancelCheck" {
            if let id = fields["checkId"] as? String, id == checkID {
                cancelLocal()
            }
            reply(["ok": true], nil)
            return
        }
        guard !busy, UIApplication.shared.applicationState == .active, host.presentedViewController == nil else {
            reply(["error": "Close other dialogs and wait for the current test."], nil)
            return
        }
        let step: WDAStep
        do { step = try WDAStep(fields, linkedGuest: linkedGuest) }
        catch { reply(["error": error.localizedDescription], nil); return }
        var review = step.review
        if let target = step.guestTest, guestHistory.ambiguousMarker(for: target) {
            review = "This host and marker also matched a different guest or data folder. A shared marker cannot prove the active profile. Verify the profile or use a unique marker before testing.\n\n" + review
        }
        let confirm = UIAlertController(title: "WebDriverAgent · local test",
            message: review + "\nUse only your own build and trusted runner on this device. Never enter secrets.",
            preferredStyle: .alert)
        busy = true
        checkID = step.checkID
        let cancel = { [weak self] in
            guard let self, self.cancelReview != nil else { return }
            self.cancelReview = nil
            self.checkID = nil
            self.busy = false
            reply(["message": "Cancelled.", "cancelled": true], nil)
        }
        cancelReview = { [weak confirm] in
            confirm?.dismiss(animated: false)
            cancel()
        }
        confirm.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in cancel() })
        let restarting = step.action == "restartGuest"
        confirm.addAction(UIAlertAction(title: restarting ? "Restart host" : "Continue", style: restarting ? .destructive : .default) { _ in
            guard self.cancelReview != nil else { return }
            self.cancelReview = nil
            guard UIApplication.shared.applicationState == .active else {
                self.busy = false
                self.checkID = nil
                reply(["error": "Return to Mygent."], nil)
                return
            }
            self.background = UIApplication.shared.beginBackgroundTask(withName: "Complete approved local test") {
                self.work?.cancel()
                self.finishBackground()
            }
            self.work = Task {
                defer {
                    self.finishBackground()
                    self.work = nil
                    self.checkID = nil
                    self.busy = false
                }
                guard self.background != .invalid else {
                    reply(["error": "Unable to reserve time to complete the test."], nil)
                    return
                }
                do {
                    var result = try await step.execute(lease: self.lease, nativeReport: nativeReport)
                    if result["verifiedGuest"] as? Bool == true, let target = step.guestTest {
                        self.guestHistory.record(target)
                    }
                    if nativeReport, step.action == "batch", let target = step.guestTest,
                       let passed = result["passed"] as? [Bool], let times = result["times"] as? [Int],
                       let report = GuestRunReport(planned: step.checks.count, passed: passed, times: times,
                                                   interrupted: result["interrupted"] as? Bool == true) {
                        if let previous = self.guestHistory.remember(step.checks, for: target, report: report,
                                sessionClosed: result["canRecover"] == nil && !Task.isCancelled) {
                            result["previousElapsed"] = previous.elapsed
                        }
                    }
                    reply(result, nil)
                }
                catch is CleanupError {
                    reply(["canRecover": true, "error": "Session cleanup unconfirmed. Review the interrupted session before retrying. No steps will be replayed."], nil)
                }
                catch is CancellationError { reply(["cancelled": true, "message": "Check stopped."], nil) }
                catch let error as LabError { reply(["error": error.reason], nil) }
                catch {
                    reply(["error": "Runner unavailable on 127.0.0.1:8100. A step may have run. Inspect the app and choose Check runner."], nil)
                }
            }
        })
        host.present(confirm, animated: true)
    }

    private func finishBackground() {
        if background != .invalid {
            let task = background
            background = .invalid
            UIApplication.shared.endBackgroundTask(task)
        }
    }
}

// No session identifiers cross the web bridge or survive an app restart.
private actor RunnerLease {
    private var owned: String?
    func record(_ id: String?) { owned = id }
    func owns(_ id: String) -> Bool { owned == id }
}

private struct CleanupError: Error {}

private struct WDAStep {
    let action: String
    let bundle: String
    let guest: String
    let element: String
    let text: String
    let direction: String
    let expected: String
    let review: String
    let guestTest: GuestRunnerTarget?
    private(set) var checkID: String? = nil
    private(set) var checks = [(element: String, expect: String)]()

    init(_ fields: [String: Any], linkedGuest: GuestLaunch?) throws {
        action = fields["action"] as? String ?? ""
        bundle = fields["bundleId"] as? String ?? ""
        guest = Bundle.main.bundleIdentifier ?? ""
        element = fields["element"] as? String ?? ""
        text = fields["text"] as? String ?? ""
        direction = fields["direction"] as? String ?? ""
        expected = fields["expected"] as? String ?? ""
        // A web request cannot supply a launch URL. The target is a typed
        // value from the native IPA library and never comes from JSON.
        if action == "restartGuest" && linkedGuest == nil {
            throw LabError("Choose a LiveContainer guest in the native library first.")
        }
        if let linkedGuest {
            guard ["batch", "capture", "verifyGuest", "restartGuest"].contains(action), bundle != guest,
                  let target = GuestRunnerTarget(guest: linkedGuest, host: bundle, marker: element) else {
                throw LabError("Check the LiveContainer host ID and enter an exact guest-only marker.")
            }
            guestTest = target
        } else {
            guestTest = nil
        }
        if action == "status" || action == "recover" {
            review = action == "status" ? "Check the dedicated runner at 127.0.0.1:8100?"
                : "End the interrupted Mygent session on 127.0.0.1:8100? No actions will be replayed."
            return
        }
        guard !guest.isEmpty, bundle.utf8.count <= 200, !bundle.lowercased().hasPrefix("com.apple."),
              bundle.range(of: #"\A[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z"#, options: .regularExpression) != nil
        else { throw LabError("Enter the bundle ID of your own installed test app.") }
        var heading = "Launch or activate \(bundle).\n"
        if let linkedGuest {
            heading += "Guest \(linkedGuest.name) · \(linkedGuest.container.isEmpty ? "default" : linkedGuest.container)\n"
            if action == "restartGuest" {
                review = "Restart \(bundle)? This closes the current guest and may discard unsaved work.\n"
                    + "Open \(linkedGuest.name) · \(linkedGuest.container.isEmpty ? "default" : linkedGuest.container) and verify the visible marker \(element). No screenshots or gestures."
                return
            }
            if action == "verifyGuest" {
                review = heading + "Wait for the unique visible marker \(element)? No screenshots or gestures."
                return
            }
            heading += action == "capture" ? "Verify guest marker \(element) before and after capture.\n"
                : "Verify visible guest marker \(element) at launch, immediately before each gesture and when confirming assertions.\n"
        }
        if action == "capture" {
            review = heading + "Capture the whole device screen, including overlays, for local preview?"
            return
        }
        let forbidden = CharacterSet.controlCharacters.union(.newlines)
            .union(CharacterSet(charactersIn: "\u{202A}\u{202B}\u{202C}\u{202D}\u{202E}\u{2066}\u{2067}\u{2068}\u{2069}"))
        if action == "check" || action == "batch" {
            let batch = action == "batch"
            guard let id = fields["checkId"] as? String,
                  id.range(of: #"\A[a-f0-9]{32}\z"#, options: .regularExpression) != nil,
                  let list = fields["checks"] as? [[String: String]],
                  (batch ? list.count >= 2 : (1...4).contains(list.count))
            else { throw LabError("Invalid number of test steps.") }
            var labels = [String]()
            var budget = 16 * 1024
            for (index, item) in list.enumerated() {
                guard let name = item["element"], let expectation = item["expect"],
                      item.count == 2,
                      !batch || name.range(of: #"\A[A-Za-z0-9_.-]{1,128}\z"#, options: .regularExpression) != nil,
                      RunnerGesture.allowed(expectation, next: index + 1 < list.count ? list[index+1]["expect"] : nil, batch: batch, element: name, nextElement: index + 1 < list.count ? list[index+1]["element"] : nil),
                      name.utf8.count <= 128, !name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
                      name.rangeOfCharacter(from: forbidden) == nil
                else { throw LabError("Invalid assertion.") }
                budget -= name.utf8.count + expectation.utf8.count + 2
                guard budget >= -1 else { throw LabError("Review one script of up to 16 KiB at a time.") }
                checks.append((name, expectation))
                let label = expectation == "longPress" ? "longPress (0.8 s)" : expectation
                labels.append("• \(label) · \(name)")
            }
            checkID = id
            review = heading + (batch ? "Run once? Gestures may change app data.\n" : "Run these read-only checks?\n") + labels.joined(separator: "\n")
            return
        }
        guard !element.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty,
              element.utf8.count <= 128, element.rangeOfCharacter(from: forbidden) == nil
        else { throw LabError("Enter one accessibility ID.") }
        guard expected.isEmpty || (["tap","type","swipe"].contains(action) &&
              expected.utf8.count <= 128 && !expected.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty &&
              expected.rangeOfCharacter(from: forbidden) == nil)
        else { throw LabError("Invalid expected control.") }
        let after = expected.isEmpty ? "" : "\nThen check for one visible, enabled “\(expected)” on this screen."
        switch action {
        case "find": review = heading + "Find “\(element)”?"
        case "tap": review = heading + "Tap “\(element)” once?" + after
        case "swipe" where ["up","down","left","right"].contains(direction):
            review = heading + "Swipe \(direction) on “\(element)”?" + after
        case "type" where !text.isEmpty && text.utf8.count <= 128 && text.rangeOfCharacter(from: forbidden) == nil:
            review = heading + "Type “\(text)” in “\(element)”?" + after
        default: throw LabError("Invalid action or text. Enter up to 128 bytes of single-line test text.")
        }
    }

    func execute(lease: RunnerLease, nativeReport: Bool) async throws -> [String: Any] {
        let settings = URLSessionConfiguration.ephemeral
        settings.httpShouldSetCookies = false
        settings.urlCredentialStorage = nil
        settings.httpCookieStorage = nil
        settings.urlCache = nil
        settings.timeoutIntervalForResource = 12
        settings.connectionProxyDictionary = [:]
        let client = URLSession(configuration: settings, delegate: WDANetworkGuard(), delegateQueue: nil)
        defer { client.invalidateAndCancel() }
        let deadline = ContinuousClock.now.advanced(by: .seconds(21))
        typealias JSON = [String: Any]
        func call(_ path: String, _ body: JSON? = nil, delete: Bool = false) async throws -> JSON {
            try Task.checkCancellation()
            if !delete && path != "/status" && ContinuousClock.now >= deadline {
                throw LabError("Test timed out. Verify the app before retrying.")
            }
            var request = URLRequest(url: URL(string: "http://127.0.0.1:8100" + path)!)
            request.timeoutInterval = path == "/status" || delete ? 3 : 12
            request.cachePolicy = .reloadIgnoringLocalCacheData
            request.httpMethod = delete ? "DELETE" : body == nil ? "GET" : "POST"
            if let body {
                request.setValue("application/json", forHTTPHeaderField: "Content-Type")
                request.httpBody = try JSONSerialization.data(withJSONObject: body)
            }
            let limit = path.hasSuffix("/screenshot") ? 16 * 1024 * 1024 : 256 * 1024
            let receive: @Sendable () async throws -> Data = { [request] in
                let (bytes, response) = try await client.bytes(for: request)
                let transfer = bytes.task
                guard (response as? HTTPURLResponse)?.statusCode == 200,
                      response.expectedContentLength <= Int64(limit) else {
                    transfer.cancel()
                    throw LabError("Runner rejected a step. Inspect the test before retrying.")
                }
                return try await withTaskCancellationHandler {
                    var data = Data()
                    for try await byte in bytes {
                        guard data.count < limit else {
                            transfer.cancel()
                            throw LabError("Runner response too large.")
                        }
                        data.append(byte)
                    }
                    return data
                } onCancel: { transfer.cancel() }
            }
            // Keep cleanup and session creation independent. A late session ID
            // must still be recorded and released after cancellation or expiry.
            let data: Data
            do {
                if delete || path == "/status" || path == "/session" {
                    data = try await receive()
                } else {
                    data = try await RunnerDeadline.run(until: deadline, operation: receive)
                }
            } catch RunnerDeadline.expired {
                throw LabError("Test timed out. Verify the app before retrying.")
            } catch where Task.isCancelled {
                throw CancellationError()
            } catch where path == "/status" {
                throw LabError("No WebDriverAgent response on 127.0.0.1:8100. Start the signed XCTest runner on this device, then check again.")
            }
            guard let json = try JSONSerialization.jsonObject(with: data) as? JSON, json["value"] != nil,
                  (json["value"] as? JSON)?["error"] == nil else { throw LabError("Unexpected WebDriverAgent response.") }
            return json
        }
        func releaseSession(_ id: String) async throws {
            _ = try await call("/session/" + id, delete: true)
            let after = try await call("/status")
            guard after["sessionId"] is NSNull, (after["value"] as? JSON)?["ready"] as? Bool == true
            else { throw LabError("Could not confirm cleanup. Check the runner again.") }
            await lease.record(nil)
        }
        let began = ContinuousClock.now
        let info = try await call("/status")
        guard let value = info["value"] as? JSON, value["ready"] as? Bool == true,
              let os = value["os"] as? JSON, let version = os["version"] as? String,
              version.range(of: #"\A[0-9]+(?:\.[0-9]+){0,3}\z"#, options: .regularExpression) != nil
        else { throw LabError("Runner not ready. Verify the signed XCTest process on this device.") }
        let span = began.duration(to: .now).components
        let elapsed = span.seconds * 1000 + span.attoseconds / 1_000_000_000_000_000
        let diagnostics = "iOS \(version) · 127.0.0.1:8100 · \(elapsed) ms"
        if let current = info["sessionId"] as? String {
            guard Self.isID(current), await lease.owns(current) else {
                throw LabError("Another client owns this runner. End that test in its original client.")
            }
            if action == "status" {
                return ["ready": false, "canRecover": true, "message": "Interrupted Mygent session · " + diagnostics]
            }
            guard action == "recover" else { throw LabError("Choose Check runner and end the interrupted Mygent session first.") }
            try await releaseSession(current)
            return ["ready": true, "message": "Interrupted session closed · " + diagnostics]
        }
        guard info["sessionId"] is NSNull else { throw LabError("Unexpected runner status.") }
        await lease.record(nil)
        if action == "status" || action == "recover" {
            return ["message": "Ready · " + diagnostics, "ready": true]
        }
        var options: JSON = ["bundleId": bundle, "forceAppLaunch": false, "shouldTerminateApp": false]
        // WDA opens this deep link against the specified signed host. Never
        // retry a failed guest launch by activating the host without the link.
        if let guestTest {
            // WDA can skip initialUrl for an already foregrounded host. A cold
            // start is a separate, explicitly reviewed preflight, never a retry.
            options["initialUrl"] = guestTest.launchURL.absoluteString
            options["forceAppLaunch"] = action == "restartGuest"
        }
        let capabilities = options
        try Task.checkCancellation()
        // Once session creation is sent, recover its ID even during a stop so
        // the dedicated runner can be released. No assertion runs after stop.
        let id = try await Task {
            let created = try await call("/session", ["capabilities": ["alwaysMatch": capabilities, "firstMatch": [JSON()]]])
            guard let id = created["sessionId"] as? String, Self.isID(id),
                  (created["value"] as? JSON)?["sessionId"] as? String == id else {
                throw LabError("Missing session ID. Restart the runner.")
            }
            return id
        }.value
        await lease.record(id)
        let base = "/session/" + id
        func foreground() async throws {
            let result = try await call(base + "/wda/activeAppInfo")
            guard result["sessionId"] as? String == id,
                  (result["value"] as? JSON)?["bundleId"] as? String == bundle
            else { throw LabError("The test app is no longer in the foreground.") }
        }
        func capture(_ verify: () async throws -> Void) async throws -> JSON {
            _ = try await call(base + "/appium/settings", ["settings": ["screenshotQuality": 0]])
            try await verify()
            let result = try await call(base + "/screenshot")
            try await verify()
            guard result["sessionId"] as? String == id, let png = result["value"] as? String, let data = Data(base64Encoded: png),
                  let source = CGImageSourceCreateWithData(data as CFData, nil),
                  let format = CGImageSourceGetType(source), (format as String) == UTType.png.identifier,
                  let image = CGImageSourceCreateThumbnailAtIndex(source, 0, [
                    kCGImageSourceCreateThumbnailFromImageAlways: true,
                    kCGImageSourceCreateThumbnailWithTransform: true,
                    kCGImageSourceThumbnailMaxPixelSize: 1600
                  ] as CFDictionary) else { throw LabError("Expected a PNG screenshot.") }
            let output = NSMutableData()
            guard let sink = CGImageDestinationCreateWithData(output as CFMutableData, UTType.jpeg.identifier as CFString, 1, nil)
            else { throw LabError("Image encoder unavailable.") }
            CGImageDestinationAddImage(sink, image, [kCGImageDestinationLossyCompressionQuality: 0.82] as CFDictionary)
            guard CGImageDestinationFinalize(sink), output.length <= 3_700_000 else {
                throw LabError("Screenshot too large.")
            }
            return ["message": "Local preview. Review before sharing.", "jpeg": (output as Data).base64EncodedString()]
        }
        // Retain only confirmed observations. If WDA disconnects in the
        // middle of a gesture, never infer success, failure or a safe retry.
        var passed = [Bool]()
        var times = [Int]()
        func perform() async throws -> JSON {
            if action == "check" || action == "batch" || guestTest != nil {
                let batch = action == "batch"
                var stability = RunnerStability()
                var readyTarget: String?
                var stateTarget: String?
                func inspect(_ item: (element: String, expect: String), checked: Bool = false) async throws -> Bool {
                    try Task.checkCancellation()
                    if !checked { try await foreground() }
                    let result = try await call(base + "/elements", ["using": "accessibility id", "value": item.element])
                    guard result["sessionId"] as? String == id, let list = result["value"] as? [JSON]
                    else { throw LabError("The runner session changed or the lookup failed.") }
                    if (batch || guestTest != nil) && list.count > 1 { throw LabError("Ambiguous accessibility ID. Batch stopped.") }
                    let ok: Bool
                    if item.expect == "absent" { ok = list.isEmpty }
                    else if item.expect == "gone" && list.isEmpty { ok = true }
                    else if list.count != 1 {
                        if item.expect == "ready" { stability = RunnerStability() }
                        ok = false
                    }
                    else if item.expect == "unique" { ok = true }
                    else {
                        guard let ref = (list[0]["element-6066-11e4-a52e-4f735466cecf"] ?? list[0]["ELEMENT"]) as? String,
                              Self.isID(ref) else { throw LabError("Invalid element reference.") }
                        let path = base + "/element/" + ref + "/"
                        func read(_ attribute: String) async throws -> Bool {
                            let state = try await call(path + attribute)
                            guard state["sessionId"] as? String == id, let value = state["value"] as? Bool
                            else { throw LabError("Unexpected element state.") }
                            return value
                        }
                        // The pinned WDA returns a switch's wdValue as "1" or "0".
                        // Never request the value of a text field or generic element.
                        func switchIsOn() async throws -> Bool {
                            let kind = try await call(path + "name")
                            guard kind["sessionId"] as? String == id,
                                  kind["value"] as? String == "XCUIElementTypeSwitch"
                            else { throw LabError("Expected a native iOS switch.") }
                            try await foreground()
                            let result = try await call(path + "attribute/value")
                            guard result["sessionId"] as? String == id, let value = result["value"] as? String,
                                  value == "0" || value == "1" else { throw LabError("Invalid iOS switch state.") }
                            return value == "1"
                        }
                        if ["selected", "unselected", "on", "off"].contains(item.expect),
                           let stateTarget, stateTarget != ref {
                            throw LabError("Control changed during state verification. Inspect before retrying.")
                        }
                        func readBounds() async throws -> CGRect {
                            let frame = try await call(path + "rect")
                            guard frame["sessionId"] as? String == id,
                                  let rect = frame["value"] as? [String: Double],
                                  let x = rect["x"], let y = rect["y"],
                                  let w = rect["width"], let h = rect["height"]
                            else { throw LabError("Missing or invalid control bounds.") }
                            return CGRect(x: x, y: y, width: w, height: h)
                        }
                        if item.expect == "hidden" || item.expect == "gone" {
                            ok = try await read("displayed") == false
                        } else if item.expect == "on" || item.expect == "off" {
                            ok = try await switchIsOn() == (item.expect == "on")
                        } else if item.expect == "ready" {
                            if try await read("displayed"), try await read("enabled") {
                                let bounds = try await readBounds()
                                ok = stability.observe(id: ref, rect: bounds)
                            } else {
                                stability = RunnerStability()
                                ok = false
                            }
                        } else if let gesture = RunnerGesture(rawValue: item.expect) {
                            if try await read("displayed"), try await read("enabled") {
                                try await foreground()
                                if readyTarget == item.element {
                                    let bounds = try await readBounds()
                                    guard stability.matches(id: ref, rect: bounds) else {
                                        throw LabError("Control changed after ready. No gesture sent for this step.")
                                    }
                                }
                                // A switch value and accessibility selection are distinct.
                                // Even a no-op requires the same guest and same control afterwards.
                                var alreadyMatched = false
                                if let required = gesture.requiredState {
                                    stateTarget = ref
                                    if let desired = gesture.selection {
                                        alreadyMatched = try await read("selected") == desired
                                    } else {
                                        alreadyMatched = try await switchIsOn() == (required == "on")
                                    }
                                    try await foreground()
                                }
                                // The host bundle can remain active after a guest exits.
                                // Resolve its marker after all checks on the gesture target.
                                if let guestTest {
                                    guard try await inspect((guestTest.marker, "visible"), checked: true) else {
                                        throw LabError("Guest marker lost. Remaining actions cancelled.")
                                    }
                                }
                                try Task.checkCancellation()
                                if alreadyMatched {
                                    try await foreground()
                                    return true
                                }
                                let response: JSON
                                if let gesture = gesture.nativeGesture {
                                    var parameters = JSON()
                                    if let seconds = gesture.seconds { parameters["duration"] = seconds }
                                    response = try await call(base + "/wda/element/" + ref + "/" + gesture.route, parameters)
                                } else if let direction = gesture.direction {
                                    response = try await call(base + "/wda/element/" + ref + "/swipe", ["direction": direction])
                                } else {
                                    response = try await call(path + "click", [:])
                                }
                                guard response["sessionId"] as? String == id
                                else { throw LabError("Session changed after gesture. Inspect the app.") }
                                ok = true
                            } else { ok = false }
                        } else {
                            let attribute = item.expect == "visible" ? "displayed" : (["selected", "unselected"].contains(item.expect) ? "selected" : "enabled")
                            let value = try await read(attribute)
                            ok = ["disabled", "unselected"].contains(item.expect) ? !value : value
                        }
                    }
                    try await foreground()
                    return ok
                }
                if let guestTest {
                    // The host may show its own UI while preparing a guest.
                    // Wait for the guest itself before checking its controls.
                    let until = ContinuousClock.now.advanced(by: .seconds(6))
                    var interval = 32
                    while !(try await inspect((guestTest.marker, "visible"))) {
                        guard ContinuousClock.now < until else {
                            throw LabError("Guest marker not visible. No gestures were sent. Check the launch in LiveContainer.")
                        }
                        try await Task.sleep(for: .milliseconds(interval))
                        interval = min(320, interval * 2)
                    }
                    if action == "verifyGuest" || action == "restartGuest" {
                        return ["verifiedGuest": true, "message": "Host active and guest marker visible. Review your test sequence. The target will be checked again before running."]
                    }
                    if action == "capture" {
                        return try await capture {
                            guard try await inspect((guestTest.marker, "visible")) else {
                                throw LabError("Guest changed or disappeared. Preview discarded.")
                            }
                        }
                    }
                }
                for item in checks {
                    let start = ContinuousClock.now
                    if item.expect == "ready" { stability = RunnerStability() }
                    let timeout: Duration = item.expect == "ready" ? .seconds(6) : .milliseconds(2500)
                    // Share the preceding foreground guard only for adjacent observations.
                    let observes = RunnerGesture(rawValue: item.expect) == nil
                    var ok = try await inspect(item, checked: !passed.isEmpty && observes)
                    var interval = 16
                    while batch && !ok && observes && start.duration(to: .now) < timeout {
                        try await Task.sleep(for: .milliseconds(interval))
                        if start.duration(to: .now) >= timeout { break }
                        interval = min(320, interval * 2)
                        ok = try await inspect(item)
                    }
                    if item.expect == "ready" && start.duration(to: .now) >= timeout { ok = false }
                    // A missing element can otherwise pass an "absent" assertion
                    // against the launcher after an unexpected guest termination.
                    if ok, let guestTest, guestTest.needsConfirmation(element: item.element, expect: item.expect) {
                        guard try await inspect((guestTest.marker, "visible"), checked: true) else {
                            throw LabError("Cannot confirm the assertion. The guest marker is no longer visible.")
                        }
                    }
                    if observes { stateTarget = nil }
                    readyTarget = ok && item.expect == "ready" ? item.element : nil
                    passed.append(ok)
                    if batch {
                        let span = start.duration(to: .now).components
                        times.append(Int(span.seconds * 1000 + span.attoseconds / 1_000_000_000_000_000))
                        if !ok { break }
                    }
                }
                if batch { return ["passed": passed, "times": times] }
                return ["passed": passed]
            }
            if action == "capture" { return try await capture(foreground) }
            try await foreground()
            let result = try await call(base + "/elements", ["using": "accessibility id", "value": element])
            guard result["sessionId"] as? String == id, let list = result["value"] as? [JSON], list.count == 1,
                  let ref = (list[0]["element-6066-11e4-a52e-4f735466cecf"] ?? list[0]["ELEMENT"]) as? String,
                  Self.isID(ref) else { throw LabError("Expected one matching element.") }
            let path = base + "/element/" + ref
            if action == "type" {
                let kind = try await call(path + "/name")
                guard kind["sessionId"] as? String == id, let type = kind["value"] as? String,
                      ["XCUIElementTypeTextField","XCUIElementTypeTextView","XCUIElementTypeSearchField"].contains(type)
                else { throw LabError("Choose a standard non-secure text field.") }
            }
            try await foreground()
            let response: JSON
            switch action {
            case "find": return ["message": "One element matched."]
            case "tap": response = try await call(path + "/click", [:])
            case "type": response = try await call(path + "/value", ["text": text])
            case "swipe": response = try await call(base + "/wda/element/" + ref + "/swipe", ["direction": direction])
            default: throw LabError("Unknown action.")
            }
            guard response["sessionId"] as? String == id else {
                throw LabError("Session changed after input. Inspect the app before retrying.")
            }
            if !expected.isEmpty {
                let until = ContinuousClock.now.advanced(by: .seconds(5))
                var interval = 40
                do {
                    repeat {
                        try await foreground()
                        let next = try await call(base + "/elements", ["using": "accessibility id", "value": expected])
                        guard next["sessionId"] as? String == id, let matches = next["value"] as? [JSON]
                        else { throw LabError("Invalid result.") }
                        var passed = matches.count == 1
                        if passed {
                            guard let control = (matches[0]["element-6066-11e4-a52e-4f735466cecf"] ?? matches[0]["ELEMENT"]) as? String,
                                  Self.isID(control) else { throw LabError("Invalid result reference.") }
                            for attr in ["displayed", "enabled"] {
                                let state = try await call(base + "/element/" + control + "/" + attr)
                                guard state["sessionId"] as? String == id, let value = state["value"] as? Bool
                                else { throw LabError("Unexpected state.") }
                                if !value { passed = false; break }
                            }
                        }
                        try await foreground()
                        if passed { return ["message": "PASS · Expected control visible and enabled."] }
                        try await Task.sleep(for: .milliseconds(interval))
                        interval = min(320, interval * 2)
                    } while ContinuousClock.now < until
                    return ["message": "FAIL · Expected control not verified. Inspect before retrying."]
                } catch { throw LabError("Action sent. Result uncertain. Inspect the app before retrying.") }
            }
            return ["message": "Runner accepted the step. Check the result in your test app."]
        }
        let result: Result<JSON, Error>
        do { result = .success(try await perform()) }
        catch {
            if nativeReport && action == "batch" && passed.count < checks.count {
                let message = (error as? LabError)?.reason
                    ?? (Task.isCancelled ? "Test stopped." : "Lost contact with the runner.")
                result = .success(["interrupted": true, "passed": passed, "times": times,
                                   "message": message + " Inspect the app before retrying."])
            } else { result = .failure(error) }
        }
        // Return only to this app, never to an arbitrary URL or another bundle.
        if bundle != guest, (try? await foreground()) != nil {
            _ = try? await call(base + "/wda/apps/activate", ["bundleId": guest])
        }
        do { try await Task { try await releaseSession(id) }.value }
        catch {
            guard nativeReport, action == "batch", var report = try? result.get() else { throw CleanupError() }
            report["canRecover"] = true
            report["message"] = ((report["message"] as? String).map { $0 + " " } ?? "")
                + "Session cleanup unconfirmed. Review the interrupted session before retrying."
            return report
        }
        return try result.get()
    }

    private static func isID(_ value: String) -> Bool {
        value.range(of: #"\A[A-Za-z0-9-]{1,96}\z"#, options: .regularExpression) != nil
    }
}
