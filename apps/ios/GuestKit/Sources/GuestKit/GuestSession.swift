import Foundation

/// Per-instance, in-memory state. No guest-selected paths, WebKit storage or
/// system credentials. Linked, trusted Swift code still shares the host process.
public final class GuestSession {
    public let id = UUID()
    public private(set) var revision: UInt64 = 0
    private var values: [String: Data] = [:]

    public init() {}

    public convenience init(restoring data: Data?) throws {
        self.init()
        guard let data else { return }
        guard data.count <= 6 * 1024 * 1024 else { throw GuestError.file }
        let saved = try JSONDecoder().decode([String: Data].self, from: data)
        guard saved.count <= 64 else { throw GuestError.file }
        for (key, value) in saved {
            guard write(value, for: key) else { throw GuestError.file }
        }
    }

    public func snapshot() throws -> Data { try JSONEncoder().encode(values) }

    public func read(_ key: String) -> Data? { values[key] }

    @discardableResult public func write(_ value: Data, for key: String) -> Bool {
        guard !key.isEmpty, key.utf8.count <= 64,
              value.count <= 65536, values[key] != nil || values.count < 64 else { return false }
        if values[key] != value {
            values[key] = value
            revision &+= 1
        }
        return true
    }

    public func clear() {
        if !values.isEmpty { revision &+= 1 }
        values.removeAll()
    }
}

/// Preview cadence is independent of assertions. Never cache targets for taps.
public struct GuestPreviewGate {
    private var previous: UInt64?
    private var capturedAt: TimeInterval = 0
    public init() {}
    public mutating func shouldCapture(revision: UInt64, now: TimeInterval, force: Bool = false) -> Bool {
        guard force || previous != revision || now - capturedAt >= 0.5 else { return false }
        previous = revision
        capturedAt = now
        return true
    }
}

/// Plans must target registered controls. The only allowed mutation is a tap
/// on a guest-designated control, separately approved in the native interface.
public struct GuestTestPlan {
    public let steps: [NativeStep]

    public init(script: String, controls: Set<String>, tappable: Set<String>) throws {
        let steps = try NativeStep.parse(script)
        guard steps.allSatisfy({ controls.contains($0.id) && ($0.action != .tap || tappable.contains($0.id)) })
        else { throw NativeStep.InvalidPlan() }
        self.steps = steps
    }

    public init(checks: [[String: String]], controls: Set<String>, tappable: Set<String>) throws {
        guard (1...4).contains(checks.count) else { throw NativeStep.InvalidPlan() }
        let lines: [String] = try checks.map { check in
            guard check.count == 2, let id = check["element"], controls.contains(id),
                  !id.contains(where: { $0.isWhitespace }),
                  let command = check["expect"], NativeStep.Action(rawValue: command) != nil
            else { throw NativeStep.InvalidPlan() }
            return command + " " + id
        }
        try self.init(script: lines.joined(separator: "\n"), controls: controls, tappable: tappable)
    }

    /// The local WDA batch dialect resolves exact IDs inside one registered scene.
    /// Both "unique" and "visible" require a single visible UIKit control here.
    public init(batch: [[String: String]], controls: Set<String>, tappable: Set<String>) throws {
        guard batch.count >= 2 else { throw NativeStep.InvalidPlan() }
        var lines = [String]()
        var needsCheck = false
        var remaining = 16 * 1024 + 1
        for item in batch {
            guard item.count == 2, let id = item["element"], controls.contains(id),
                  !id.contains(where: { $0.isWhitespace }), let command = item["expect"],
                  ["unique", "visible", "enabled", "disabled", "selected", "absent", "tap"].contains(command),
                  !(needsCheck && command == "tap")
            else { throw NativeStep.InvalidPlan() }
            remaining -= command.utf8.count + id.utf8.count + 2
            guard remaining >= 0 else { throw NativeStep.InvalidPlan() }
            needsCheck = command == "tap"
            let action = ["unique", "visible"].contains(command) ? "find" : command
            lines.append(action + " " + id)
        }
        guard !needsCheck else { throw NativeStep.InvalidPlan() }
        try self.init(script: lines.joined(separator: "\n"), controls: controls, tappable: tappable)
    }
}
