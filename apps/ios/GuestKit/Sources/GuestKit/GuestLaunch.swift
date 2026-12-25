import Foundation

/// Bound a cooperative runner request, even if the transport keeps delivering
/// bytes often enough to reset its idle timeout. Never retry a timed-out action.
@available(macOS 13, iOS 16, *)
public enum RunnerDeadline: Error {
    case expired

    public static func run<T: Sendable>(until deadline: ContinuousClock.Instant,
                                        operation: @escaping @Sendable () async throws -> T) async throws -> T {
        try Task.checkCancellation()
        guard ContinuousClock.now < deadline else { throw RunnerDeadline.expired }
        return try await withThrowingTaskGroup(of: T.self) { group in
            defer { group.cancelAll() }
            group.addTask {
                try Task.checkCancellation()
                guard ContinuousClock.now < deadline else { throw RunnerDeadline.expired }
                let result = try await operation()
                try Task.checkCancellation()
                guard ContinuousClock.now < deadline else { throw RunnerDeadline.expired }
                return result
            }
            group.addTask {
                try await Task.sleep(until: deadline, clock: .continuous)
                throw RunnerDeadline.expired
            }
            guard let first = try await group.next() else { throw CancellationError() }
            try Task.checkCancellation()
            return first
        }
    }
}

/// Only keep the two identifiers needed to open a guest. Never replay an
/// imported URL, which might include a callback, deep link or another action.
public struct GuestLaunch: Equatable, Sendable {
    public let name: String
    public let container: String

    public init?(name: String, container: String = "") {
        func valid(_ value: String) -> Bool {
            value.utf8.count <= 128 && !value.contains("..") &&
                value.range(of: #"\A[\p{L}\p{Nd}_][\p{L}\p{M}\p{Nd}_ .-]*\z"#, options: .regularExpression) != nil
        }
        guard valid(name), name.hasSuffix(".app"), container.isEmpty || valid(container) else { return nil }
        self.name = name
        self.container = container
    }

    public init?(link: String) {
        guard link.utf8.count <= 1024, !link.contains("+"),
              link.hasPrefix("livecontainer://livecontainer-launch?"),
              link.rangeOfCharacter(from: .controlCharacters) == nil,
              let parts = URLComponents(string: link),
              parts.scheme == "livecontainer", parts.host == "livecontainer-launch",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.path.isEmpty, parts.fragment == nil, let items = parts.queryItems else { return nil }
        var fields = [String: String]()
        for item in items {
            guard ["bundle-name", "container-folder-name"].contains(item.name),
                  fields[item.name] == nil, let value = item.value, !value.isEmpty else { return nil }
            fields[item.name] = value
        }
        self.init(name: fields["bundle-name"] ?? "", container: fields["container-folder-name"] ?? "")
    }

    public var url: URL? {
        var parts = URLComponents()
        parts.scheme = "livecontainer"
        parts.host = "livecontainer-launch"
        var query = [URLQueryItem(name: "bundle-name", value: name)]
        if !container.isEmpty { query.append(URLQueryItem(name: "container-folder-name", value: container)) }
        parts.queryItems = query
        return parts.url
    }
}

/// Require independent WDA observations rather than a fixed sleep before input.
/// A hidden, disabled, missing or moved target restarts the settling interval.
@available(macOS 13, iOS 16, *)
public struct RunnerStability {
    private var previous: (id: String, rect: CGRect, since: ContinuousClock.Instant)?

    public init() {}

    public func matches(id: String, rect: CGRect) -> Bool {
        guard let old = previous else { return false }
        return old.id == id && old.rect == rect
    }

    public mutating func observe(id: String, rect: CGRect, at now: ContinuousClock.Instant = .now) -> Bool {
        guard !id.isEmpty, rect.size.width > 0, rect.size.height > 0, !rect.isInfinite,
              rect.origin.x.isFinite, rect.origin.y.isFinite, rect.width.isFinite, rect.height.isFinite else {
            previous = nil
            return false
        }
        guard let old = previous, old.id == id, old.rect == rect else {
            previous = (id, rect, now)
            return false
        }
        return old.since.duration(to: now) >= .milliseconds(96)
    }
}

/// Element-scoped actions can only run once, followed by an observation.
public enum RunnerGesture: String, Sendable, CaseIterable {
    case tap, doubleTap, twoFingerTap, longPress
    case swipeUp, swipeDown, swipeLeft, swipeRight, select, deselect, turnOn, turnOff

    public var selection: Bool? {
        switch self {
        case .select: return true
        case .deselect: return false
        default: return nil
        }
    }

    public var requiredState: String? {
        switch self {
        case .select: return "selected"
        case .deselect: return "unselected"
        case .turnOn: return "on"
        case .turnOff: return "off"
        default: return nil
        }
    }

    public var direction: String? {
        rawValue.hasPrefix("swipe") ? String(rawValue.dropFirst(5)).lowercased() : nil
    }

    // One WDA request per gesture. A double tap must never be split into two
    // clicks, as the first click may already have navigated to another view.
    public var nativeGesture: (route: String, seconds: Double?)? {
        switch self {
        case .doubleTap, .twoFingerTap: return (rawValue, nil)
        case .longPress: return ("touchAndHold", 0.8)
        default: return nil
        }
    }

    public static func allowed(_ operation: String, next: String?, batch: Bool, element: String? = nil, nextElement: String? = nil) -> Bool {
        if let required = Self(rawValue: operation)?.requiredState {
            return batch && element != nil && element == nextElement && next == required
        }
        let states = ["unique", "visible", "enabled", "disabled", "selected", "absent"]
        if states.contains(operation) { return true }
        if batch && ["ready", "unselected", "hidden", "gone", "on", "off"].contains(operation) { return true }
        guard batch, Self(rawValue: operation) != nil, let next else { return false }
        return states.contains(next) || ["ready", "unselected", "hidden", "gone", "on", "off"].contains(next)
    }
}

/// Native WDA tests always launch a linked guest in a named, signed host.
/// The marker is an accessibility ID chosen by the tester, not proof of identity.
public struct GuestRunnerTarget: Sendable {
    public let host: String
    public let marker: String
    public let launchURL: URL

    /// A gesture has its own preflight and mandatory postcondition. Only a visible
    /// assertion on this exact marker already proved continued guest presence.
    public func needsConfirmation(element: String, expect: String) -> Bool {
        RunnerGesture(rawValue: expect) == nil && !(element == marker && expect == "visible")
    }

    public init?(guest: GuestLaunch, host: String, marker: String) {
        guard host.utf8.count <= 200, !host.lowercased().hasPrefix("com.apple."),
              host.range(of: #"\A[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+\z"#, options: .regularExpression) != nil,
              marker.range(of: #"\A[A-Za-z0-9_.-]{1,128}\z"#, options: .regularExpression) != nil,
              let link = guest.url else { return nil }
        self.host = host
        self.marker = marker
        self.launchURL = link
    }
}

/// Remember only successful preflights, scoped to the exact guest and data folder.
/// This cache never authorizes an action or replaces live marker checks.
public struct GuestTestHistory {
    private var targets = [URL: GuestRunnerTarget]()
    private var plans = [URL: String]()
    private var measurements = [URL: GuestRunReport]()

    public func ambiguousMarker(for target: GuestRunnerTarget) -> Bool {
        targets.values.contains {
            $0.host == target.host && $0.marker == target.marker && $0.launchURL != target.launchURL
        }
    }

    public init() {}

    public mutating func record(_ target: GuestRunnerTarget) {
        if let old = targets[target.launchURL], old.host != target.host || old.marker != target.marker {
            plans[target.launchURL] = nil
            measurements[target.launchURL] = nil
        }
        targets[target.launchURL] = target
    }

    /// Retain only a reviewed, fully successful sequence. No permissions or
    /// screenshots are carried forward. A retry always requires a fresh review.
    /// Return a timing baseline only for consecutive passes of the same plan and target.
    @discardableResult
    public mutating func remember(_ steps: [(element: String, expect: String)], for target: GuestRunnerTarget,
                                  report: GuestRunReport, sessionClosed: Bool) -> GuestRunReport? {
        guard sessionClosed, report.outcome == .passed, steps.count == Int(report.total) else { return nil }
        var lines = [String]()
        for (i, step) in steps.enumerated() {
            let next = i + 1 < steps.count ? steps[i + 1].expect : nil
            guard RunnerGesture.allowed(step.expect, next: next, batch: true, element: step.element, nextElement: i + 1 < steps.count ? steps[i+1].element : nil),
                  step.element.range(of: #"\A[A-Za-z0-9_.-]{1,128}\z"#, options: .regularExpression) != nil else { return nil }
            lines.append(step.expect + " " + step.element)
        }
        let plan = lines.joined(separator: "\n")
        guard plan.utf8.count <= 16 * 1024 else { return nil }
        record(target)
        let previous = plans[target.launchURL] == plan ? measurements[target.launchURL] : nil
        plans[target.launchURL] = plan
        measurements[target.launchURL] = report
        return previous
    }

    public func plan(for guest: GuestLaunch, host: String, marker: String) -> String? {
        guard let previous = target(for: guest), previous.host == host, previous.marker == marker else { return nil }
        return plans[previous.launchURL]
    }

    public mutating func forget(_ guest: GuestLaunch) {
        guard let url = guest.url else { return }
        targets[url] = nil
        plans[url] = nil
        measurements[url] = nil
    }

    public func target(for guest: GuestLaunch) -> GuestRunnerTarget? {
        guard let url = guest.url else { return nil }
        return targets[url]
    }
}

/// Numeric chat reports never carry screen contents, identifiers or failure text.
public struct GuestRunReport: Sendable {
    public enum Outcome: UInt32, Sendable { case passed, failed, interrupted }
    public let outcome: Outcome
    public let total: UInt32
    public let completed: UInt32
    public let elapsed: UInt64
    public let slowestStep: UInt32
    public let peakMilliseconds: UInt32

    public init?(planned: Int, passed: [Bool], times: [Int], interrupted: Bool) {
        guard let total = UInt32(exactly: planned), total >= 2,
              passed.count <= planned, passed.count == times.count,
              times.allSatisfy({ UInt32(exactly: $0) != nil }) else { return nil }
        if interrupted {
            guard passed.count < planned, passed.allSatisfy({ $0 }) else { return nil }
            outcome = .interrupted
        } else {
            guard let last = passed.last, passed.dropLast().allSatisfy({ $0 }),
                  !last || passed.count == planned else { return nil }
            outcome = last ? .passed : .failed
        }
        self.total = total
        completed = UInt32(passed.count)
        elapsed = times.reduce(UInt64(0)) { $0 + UInt64($1) }
        // One-based like the review UI. A stop before any result has no step.
        let peak = times.max() ?? 0
        peakMilliseconds = UInt32(peak)
        slowestStep = times.firstIndex(of: peak).map { UInt32($0 + 1) } ?? 0
    }
}
