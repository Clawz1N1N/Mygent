import ActivityKit
import UIKit
import UserNotifications

/// Device-local status only. Background execution and delivery are controlled
/// by iOS. Never recreate an activity that the owner explicitly dismissed.
@MainActor
final class ActivityPlugin: NSObject, UNUserNotificationCenterDelegate {
    static let shared = ActivityPlugin()
    private static let optIn = "mygent.activity.enabled"
    private static let activeCategory = "mygent.activity.active"
    private static let observerCategory = "mygent.activity.observer"
    private static let stopAction = "mygent.activity.stop"
    private static let prefix = "mygent.activity."
    private let center = UNUserNotificationCenter.current()
    private var enabled = UserDefaults.standard.bool(forKey: ActivityPlugin.optIn)
    private var consentPending = false
    private var generation = 0
    private var tasks = [String: Card]()
    private var stopping = [String]()
    var onStop: ((String) -> Void)?

    private final class Card {
        let token = UUID().uuidString
        let active: Bool
        var text: AgentTaskAttributes.ContentState
        var activity: Activity<AgentTaskAttributes>?
        var queued: Task<Void, Never>?
        var dismissed = false
        var sent = false
        init(active: Bool, text: AgentTaskAttributes.ContentState) {
            self.active = active
            self.text = text
        }
    }

    func install() {
        center.delegate = self
        let stop = UNNotificationAction(identifier: Self.stopAction, title: "Stop on this device",
                                        options: [.authenticationRequired, .foreground, .destructive])
        center.setNotificationCategories([
            UNNotificationCategory(identifier: Self.activeCategory, actions: [stop],
                                   intentIdentifiers: [], options: .customDismissAction),
            UNNotificationCategory(identifier: Self.observerCategory, actions: [],
                                   intentIdentifiers: [], options: .customDismissAction)
        ])
        // A process restart loses the WebView's cancellation handles. Do not
        // target a new task with an old notification, even if its JS ID matches.
        for activity in Activity<AgentTaskAttributes>.activities {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
        center.getDeliveredNotifications { [weak self] notifications in
            let ids = notifications.map { $0.request.identifier }
            Task { @MainActor in
                guard let self else { return }
                let current = Set(self.tasks.values.map { Self.prefix + $0.token })
                self.center.removeDeliveredNotifications(withIdentifiers: ids.filter {
                    $0.hasPrefix(Self.prefix) && !current.contains($0)
                })
            }
        }
    }

    func handle(_ fields: [String: Any], reply: @escaping PluginReply) {
        switch fields["action"] as? String {
        case "activityPermission":
            guard !consentPending, UIApplication.shared.applicationState == .active else {
                reply(["enabled": false, "error": "Return to Mygent to enable notifications."], nil)
                return
            }
            consentPending = true
            let epoch = generation
            Task {
                let granted = (try? await center.requestAuthorization(options: [.alert])) == true
                consentPending = false
                if generation == epoch {
                    enabled = granted
                    UserDefaults.standard.set(enabled, forKey: Self.optIn)
                    if !enabled { clear() }
                }
                reply(["enabled": enabled], nil)
            }
        case "activityDisable":
            enabled = false
            UserDefaults.standard.set(false, forKey: Self.optIn)
            clear()
            reply(["enabled": false], nil)
        case "activity":
            guard let id = fields["id"] as? String, id.utf8.count <= 96,
                  id.range(of: #"\A[A-Za-z0-9:_-]+\z"#, options: .regularExpression) != nil,
                  let role = fields["role"] as? String, ["active", "observer", "end"].contains(role)
            else { reply(["error": "Invalid activity."], nil); return }
            if role == "end" {
                stopping.removeAll { $0 == id }
                remove(id)
            } else if enabled && !stopping.contains(id) {
                guard let title = fields["title"] as? String, let body = fields["body"] as? String,
                      title.utf8.count <= 2048, body.utf8.count <= 16384 else {
                    reply(["error": "Invalid preview."], nil)
                    return
                }
                let titleText = clean(title, limit: 72)
                let detail = clean(body, limit: 240)
                let text = AgentTaskAttributes.ContentState(
                    title: titleText.isEmpty ? "Mygent" : titleText,
                    detail: detail.isEmpty ? "In progress" : detail)
                update(id, active: role == "active", text: text)
            }
            reply(["enabled": enabled], nil)
        default: reply(["error": "Unknown activity action."], nil)
        }
    }

    private func clean(_ value: String, limit: Int) -> String {
        var result = ""
        var count = 0
        for scalar in value.unicodeScalars {
            if CharacterSet.controlCharacters.contains(scalar) || scalar.properties.generalCategory == .format { continue }
            result.unicodeScalars.append(scalar)
            count += 1
            if count >= limit { break }
        }
        return result
    }

    private func update(_ id: String, active: Bool, text: AgentTaskAttributes.ContentState) {
        if let previous = tasks[id], previous.active != active { remove(id) }
        if let card = tasks[id] {
            guard !card.dismissed, card.text != text else { return }
            card.text = text
            schedule(id, card: card)
            return
        }
        if tasks.count >= 16 {
            guard active, let old = tasks.first(where: { !$0.value.active })?.key else { return }
            remove(old)
        }
        let card = Card(active: active, text: text)
        tasks[id] = card
        if active, UIApplication.shared.applicationState == .active,
           ActivityAuthorizationInfo().areActivitiesEnabled {
            let attributes = AgentTaskAttributes(token: card.token)
            let content = ActivityContent(state: text, staleDate: Date().addingTimeInterval(180))
            card.activity = try? Activity.request(attributes: attributes, content: content, pushType: nil)
            if card.activity != nil { card.sent = true; return }
        }
        schedule(id, card: card)
    }

    // Coalesce streaming tokens, use a single notification per task, and
    // never let an older asynchronous submission restore an ended card.
    private func schedule(_ id: String, card: Card) {
        guard card.queued == nil else { return }
        card.queued = Task { [weak self, weak card] in
            guard let self, let card else { return }
            if card.sent {
                let delay: UInt64 = card.activity == nil ? 5 : 2
                try? await Task.sleep(nanoseconds: delay * 1_000_000_000)
            }
            guard !Task.isCancelled, tasks[id] === card, !card.dismissed else { return }
            let text = card.text
            if let activity = card.activity {
                if activity.activityState == .dismissed || activity.activityState == .ended {
                    card.dismissed = true
                } else {
                    await activity.update(ActivityContent(state: text, staleDate: Date().addingTimeInterval(180)))
                }
            } else {
                let identifier = Self.prefix + card.token
                let content = UNMutableNotificationContent()
                content.title = text.title
                content.body = text.detail
                content.categoryIdentifier = card.active ? Self.activeCategory : Self.observerCategory
                content.threadIdentifier = card.active ? "mygent.local" : "mygent.remote"
                content.userInfo = ["token": card.token]
                content.interruptionLevel = card.sent ? .passive : .active
                let request = UNNotificationRequest(identifier: identifier, content: content, trigger: nil)
                try? await center.add(request)
                if tasks[id] !== card || card.dismissed {
                    center.removeDeliveredNotifications(withIdentifiers: [identifier])
                }
            }
            card.queued = nil
            card.sent = true
            if tasks[id] === card, !card.dismissed, card.text != text { schedule(id, card: card) }
        }
    }

    func clear() {
        generation &+= 1
        stopping.removeAll()
        for id in Array(tasks.keys) { remove(id) }
    }

    private func remove(_ id: String) {
        guard let card = tasks.removeValue(forKey: id) else { return }
        card.queued?.cancel()
        let ids = [Self.prefix + card.token]
        center.removePendingNotificationRequests(withIdentifiers: ids)
        center.removeDeliveredNotifications(withIdentifiers: ids)
        if let activity = card.activity {
            Task { await activity.end(nil, dismissalPolicy: .immediate) }
        }
    }

    func stop(_ token: String) {
        guard let (id, card) = tasks.first(where: { $0.value.token == token }),
              card.active, !card.dismissed else { return }
        if stopping.count >= 64 { stopping.removeFirst() }
        stopping.append(id)
        remove(id)
        onStop?(id)
    }

    private func dismissed(_ token: String) {
        guard let card = tasks.values.first(where: { $0.token == token }) else { return }
        card.dismissed = true
        card.queued?.cancel()
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                             willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        notification.request.content.interruptionLevel == .passive ? [.list] : [.banner, .list]
    }

    nonisolated func userNotificationCenter(_ center: UNUserNotificationCenter,
                                             didReceive response: UNNotificationResponse) async {
        guard let token = response.notification.request.content.userInfo["token"] as? String else { return }
        let action = response.actionIdentifier
        if action == "mygent.activity.stop" { await stop(token) }
        if action == UNNotificationDismissActionIdentifier { await dismissed(token) }
    }
}
