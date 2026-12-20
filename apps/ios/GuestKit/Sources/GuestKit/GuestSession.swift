import Foundation

/// Per-instance, in-memory state. No guest-selected paths, WebKit storage or
/// system credentials. Linked, trusted Swift code still shares the host process.
public final class GuestSession {
    public let id = UUID()
    private var values: [String: Data] = [:]

    public init() {}

    public func read(_ key: String) -> Data? { values[key] }

    @discardableResult public func write(_ value: Data, for key: String) -> Bool {
        guard !key.isEmpty, key.utf8.count <= 64,
              value.count <= 65536, values[key] != nil || values.count < 64 else { return false }
        values[key] = value
        return true
    }

    public func clear() { values.removeAll() }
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
}
