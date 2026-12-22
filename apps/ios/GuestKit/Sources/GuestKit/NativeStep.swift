import Foundation

/// Peer-assisted reviews can only reference fixed control names. File names,
/// profile identifiers and every mutating action are excluded.
public struct LibraryAssertion {
    public let id: String
    public let expect: String

    public init?(_ value: [String: String]) {
        guard value.count == 2, let id = value["element"], let expect = value["expect"],
              ["library.import", "library.refresh", "library.details", "library.addFile",
               "library.export", "library.delete"].contains(id),
              ["unique", "visible", "enabled", "disabled", "selected", "absent"].contains(expect)
        else { return nil }
        self.id = id
        self.expect = expect
    }
}

/// Assertions use WDA-style exact, single-element semantics. The UI resolves
/// each ID again after an action so stale UIKit objects cannot receive a tap.
public struct NativeStep: Equatable {
    public enum Action: String, CaseIterable { case find, enabled, disabled, selected, absent, tap }
    public let action: Action
    public let id: String

    public struct InvalidPlan: LocalizedError {
        public var errorDescription: String? {
            "Use a script of up to 16 KiB. Each line needs an action and one exact ID."
        }
    }

    public static func parse(_ text: String) throws -> [Self] {
        guard text.utf8.count <= 16 * 1024 else { throw InvalidPlan() }
        let lines = text.split(whereSeparator: { $0.isNewline })
        guard !lines.isEmpty else { throw InvalidPlan() }
        return try lines.map { line in
            let parts = line.split(whereSeparator: { $0.isWhitespace })
            guard parts.count == 2, let action = Action(rawValue: String(parts[0])),
                  parts[1].utf8.count <= 128,
                  parts[1].utf8.allSatisfy({ (48...57).contains($0) || (65...90).contains($0) ||
                      (97...122).contains($0) || $0 == 45 || $0 == 46 }) else { throw InvalidPlan() }
            return Self(action: action, id: String(parts[1]))
        }
    }

    public func passes(matches: Int, enabled: Bool, selected: Bool, approved: Bool) -> Bool {
        if action == .absent { return matches == 0 }
        guard matches == 1 else { return false }
        switch action {
        case .enabled: return enabled
        case .disabled: return !enabled
        case .selected: return selected
        case .tap: return enabled && approved
        case .find: return true
        case .absent: return false
        }
    }
}
