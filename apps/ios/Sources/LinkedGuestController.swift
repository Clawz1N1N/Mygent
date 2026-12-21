import UIKit
import GuestKit

/// Register developer-owned app scenes in this target at build time. A guest
/// is linked and signed with Mygent. A supplied IPA is never used as code.
@MainActor
struct LinkedGuest {
    let id: String
    let bundle: String
    let name: String
    let ids: Set<String>
    let tappable: Set<String>
    let initialPlan: String
    let minimumHeight: CGFloat
    let makeController: @MainActor (GuestSession) -> UIViewController

    static var available: [LinkedGuest] {
        [LinkedGuest(id: "task-board", bundle: "local.mygent.taskboard", name: "Task board", ids: ["board.add", "board.complete", "board.clear"],
                     tappable: ["board.add", "board.complete", "board.clear"],
                     initialPlan: "disabled board.complete\ntap board.add\nenabled board.complete\ntap board.complete\nselected board.complete",
                     minimumHeight: 220, makeController: { session in
                         let host = UIViewController()
                         host.view = TaskBoard.makeView(session)
                         return host
                     })]
    }
}

@MainActor
private enum TaskBoard {
    static func makeView(_ session: GuestSession) -> UIView {
        let count = UILabel()
        count.textAlignment = .center
        count.font = .preferredFont(forTextStyle: .headline)
        let add = UIButton(configuration: .filled())
        let complete = UIButton(configuration: .tinted())
        let clear = UIButton(configuration: .gray())
        add.accessibilityIdentifier = "board.add"
        complete.accessibilityIdentifier = "board.complete"
        clear.accessibilityIdentifier = "board.clear"
        add.setTitle("Add task", for: .normal)
        clear.setTitle("Clear tasks", for: .normal)
        let refresh = { [weak add, weak count, weak complete, weak clear] in
            let total = session.read("total")?.first ?? 0
            let done = session.read("done")?.first ?? 0
            count?.text = "\(done) of \(total) completed"
            add?.isEnabled = total < 50
            complete?.isSelected = total > 0 && done == total
            complete?.isEnabled = done < total
            complete?.setTitle(done == total && total > 0 ? "All done" : "Complete next", for: .normal)
            clear?.isEnabled = total > 0
        }
        for (control, key) in [(add, "total"), (complete, "done")] {
            control.addAction(UIAction { _ in
                let value = session.read(key)?.first ?? 0
                guard value < 50 else { return }
                session.write(Data([value + 1]), for: key)
                refresh()
            }, for: .touchUpInside)
        }
        clear.addAction(UIAction { _ in session.clear(); refresh() }, for: .touchUpInside)
        refresh()
        let panel = UIStackView(arrangedSubviews: [count, add, complete, clear])
        panel.axis = .vertical
        panel.spacing = 10
        panel.backgroundColor = .secondarySystemGroupedBackground
        panel.layer.cornerRadius = 16
        panel.isLayoutMarginsRelativeArrangement = true
        panel.directionalLayoutMargins = .init(top: 16, leading: 16, bottom: 16, trailing: 16)
        return panel
    }
}

@MainActor
final class LinkedGuestController: UIViewController {
    private let stack = UIStackView()
    private let controls = UISegmentedControl(items: LinkedGuest.available.map(\.name))
    private let script = UITextView()
    private let report = UILabel()
    private let frame = UIImageView()
    private let run = UIButton(configuration: .filled())
    private let reset = UIButton(configuration: .tinted())
    private let capture = UIButton(configuration: .tinted())
    private var sceneHost: UIViewController?
    private var scene: UIView? { sceneHost?.viewIfLoaded }
    private var session = GuestSession()
    private var task: Task<Void, Never>?
    private var peer: (id: String, plan: GuestTestPlan, reply: PluginReply)?
    private var statuses = [[String: Any]]()
    private var localBatch: Int?
    private var profile: (index: Int, id: UUID, library: GuestLibrary)?
    private var guest: LinkedGuest { LinkedGuest.available[controls.selectedSegmentIndex] }

    static func open(_ profile: GuestProfile, library: GuestLibrary, from host: UIViewController) async throws {
        let scenes = LinkedGuest.available
        guard let index = scenes.firstIndex(where: { $0.bundle == profile.bundle }),
              scenes.filter({ $0.bundle == profile.bundle }).count == 1 else { throw GuestError.missing }
        let data = try await library.session(profile.id, scene: scenes[index].id)
        guard host.viewIfLoaded?.window?.isKeyWindow == true, host.presentedViewController == nil,
              UIApplication.shared.applicationState == .active else { return }
        let lab = LinkedGuestController()
        lab.profile = (index, profile.id, library)
        lab.session = try GuestSession(restoring: data)
        host.present(UINavigationController(rootViewController: lab), animated: true)
    }

    private func saveProfile(_ sender: UIButton) {
        guard let profile, task == nil, sender.isEnabled else { return }
        let sceneID = guest.id
        sender.isEnabled = false
        Task {
            defer { sender.isEnabled = true }
            do {
                let data = try session.snapshot()
                try await profile.library.saveSession(data, profile: profile.id, scene: sceneID)
                report.text = "Saved linked state · " + String(profile.id.uuidString.prefix(8))
            } catch { report.text = error.localizedDescription }
        }
    }

    static func present(_ fields: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        let action = fields["action"] as? String
        let id = fields["checkId"] as? String
        if action == "cancelCheck" {
            let nav = host.presentedViewController as? UINavigationController
            if let lab = nav?.topViewController as? LinkedGuestController, let id, lab.peer?.id == id {
                if let index = lab.localBatch {
                    if fields["op"] as? String == "wda", fields["scene"] as? String == LinkedGuest.available[index].id {
                        lab.exit(nil)
                    }
                } else if fields["op"] as? String == "linkedGuest" { lab.exit(nil) }
            }
            reply(["ok": true], nil)
            return
        }
        guard UIApplication.shared.applicationState == .active, host.presentedViewController == nil else {
            reply(nil, "Close other dialogs and open Mygent first.")
            return
        }
        if fields.count == 2 && action == "catalog" {
            let scenes: [[String: Any]] = LinkedGuest.available.map {
                ["id": $0.id, "name": $0.name, "controls": $0.ids.sorted(), "tappable": $0.tappable.sorted()]
            }
            reply(["scenes": scenes], nil)
            return
        }
        let lab = LinkedGuestController()
        let nav = UINavigationController(rootViewController: lab)
        if action == "batch" {
            let targets = LinkedGuest.available
            guard fields.count == 5, fields["op"] as? String == "wda", let id,
                  id.range(of: #"\A[a-f0-9]{32}\z"#, options: .regularExpression) != nil,
                  let scene = fields["scene"] as? String, let index = targets.firstIndex(where: { $0.id == scene }),
                  targets.filter({ $0.id == scene }).count == 1,
                  let checks = fields["checks"] as? [[String: String]],
                  let plan = try? GuestTestPlan(batch: checks, controls: targets[index].ids, tappable: targets[index].tappable)
            else { reply(nil, "Invalid linked batch."); return }
            lab.localBatch = index
            lab.peer = (id, plan, reply)
            nav.isModalInPresentation = true
            host.present(nav, animated: true)
        } else if action == "check" {
            let first = LinkedGuest.available[0]
            guard fields.count == 4, let id, id.range(of: #"\A[a-f0-9]{32}\z"#, options: .regularExpression) != nil,
                  let checks = fields["checks"] as? [[String: String]],
                  let plan = try? GuestTestPlan(checks: checks, controls: first.ids, tappable: first.tappable)
            else { reply(nil, "Invalid signed scene test."); return }
            lab.peer = (id, plan, reply)
            nav.isModalInPresentation = true
            host.present(nav, animated: true)
        } else if fields.count == 1 {
            host.present(nav, animated: true) { reply(["opened": true], nil) }
        } else { reply(nil, "Invalid scene request.") }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Linked apps"
        view.backgroundColor = .systemGroupedBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction {
            [weak self] _ in self?.exit(nil)
        })
        let scroll = UIScrollView()
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        let previewHeight = frame.heightAnchor.constraint(equalToConstant: 190)
        previewHeight.priority = .defaultHigh
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 16),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -16),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -16),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32),
            script.heightAnchor.constraint(equalToConstant: 106),
            previewHeight
        ])
        controls.selectedSegmentIndex = profile?.index ?? localBatch ?? 0
        controls.addAction(UIAction { [weak self] _ in self?.restart() }, for: .valueChanged)
        script.isEditable = peer == nil
        script.autocorrectionType = .no
        script.autocapitalizationType = .none
        script.smartDashesType = .no
        script.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        script.accessibilityLabel = "Test plan"
        frame.contentMode = .scaleAspectFit
        frame.accessibilityLabel = "Most recent local frame"
        report.font = .preferredFont(forTextStyle: .footnote)
        report.numberOfLines = 0
        reset.setTitle("New instance", for: .normal)
        reset.addAction(UIAction { [weak self] _ in self?.restart() }, for: .touchUpInside)
        capture.setTitle("Snapshot", for: .normal)
        capture.addAction(UIAction { [weak self] _ in self?.snapshot() }, for: .touchUpInside)
        run.addAction(UIAction { [weak self] _ in self?.execute() }, for: .touchUpInside)
        let row = UIStackView(arrangedSubviews: [reset, capture])
        row.spacing = 8
        row.distribution = .fillEqually
        let sections: [UIView] = [controls, row, script, run, report, frame]
        for child in sections { stack.addArrangedSubview(child) }
        if let profile {
            title = "Linked · " + String(profile.id.uuidString.prefix(8))
            let save = UIButton(configuration: .tinted())
            save.setTitle("Save linked state to profile", for: .normal)
            save.addAction(UIAction { [weak self, weak save] _ in
                if let save { self?.saveProfile(save) }
            }, for: .touchUpInside)
            stack.insertArrangedSubview(save, at: 2)
        }
        restart(keepState: profile != nil)
    }

    override func viewDidDisappear(_ animated: Bool) {
        super.viewDidDisappear(animated)
        task?.cancel()
        if peer != nil { exit(nil) }
    }

    private func exit(_ passed: [Bool]?, times: [Int] = []) {
        task?.cancel()
        let pending = peer
        peer = nil
        defer { navigationController?.dismiss(animated: true) }
        guard let pending else { return }
        if let passed, localBatch != nil {
            pending.reply(["passed": passed, "times": times, "commands": statuses, "source": sourceXML()], nil)
        }
        else if let passed { pending.reply(["passed": passed], nil) }
        else { pending.reply(["cancelled": true], nil) }
    }

    private func restart(keepState: Bool = false) {
        guard task == nil else { return }
        if !keepState {
            session.clear()
            session = GuestSession()
        }
        sceneHost?.willMove(toParent: nil)
        scene?.removeFromSuperview()
        sceneHost?.removeFromParent()
        let child = guest.makeController(session)
        sceneHost = child
        addChild(child)
        let root = child.view!
        root.heightAnchor.constraint(greaterThanOrEqualToConstant: guest.minimumHeight).isActive = true
        stack.insertArrangedSubview(root, at: 1)
        child.didMove(toParent: self)
        frame.image = nil
        frame.isHidden = true
        controls.isEnabled = peer == nil && profile == nil
        reset.isEnabled = peer == nil
        if let peer {
            script.text = peer.plan.steps.map { $0.action.rawValue + " " + $0.id }.joined(separator: "\n")
            report.text = localBatch == nil
                ? "Run these steps in a new session? Taps may change this scene. Only pass or fail is shared."
                : "Review the full script before starting. Taps may change this instance. Timings stay in Mygent."
            run.setTitle(localBatch == nil ? "Run and share outcomes" : "Run local batch", for: .normal)
            root.isUserInteractionEnabled = false
        } else {
            script.text = guest.initialPlan
            report.text = "Local instance · \(session.id.uuidString.prefix(8))\n" + guest.ids.sorted().joined(separator: " · ")
            run.setTitle("Run checks", for: .normal)
        }
    }

    private func snapshot() {
        guard let scene, scene.window?.isKeyWindow == true, !scene.bounds.isEmpty,
              UIApplication.shared.applicationState == .active else { return }
        let format = UIGraphicsImageRendererFormat()
        format.scale = min(1, 1024 / max(scene.bounds.width, scene.bounds.height))
        frame.image = UIGraphicsImageRenderer(bounds: scene.bounds, format: format).image { ctx in
            scene.layer.render(in: ctx.cgContext)
        }
        frame.isHidden = false
    }

    private func matches(_ id: String, in root: UIView) -> [UIControl] {
        guard !root.isHidden, root.alpha > 0.01, root.window != nil else { return [] }
        var results = [UIControl]()
        if let control = root as? UIControl, control.accessibilityIdentifier == id, !control.bounds.isEmpty {
            results.append(control)
        }
        for child in root.subviews {
            results.append(contentsOf: matches(id, in: child))
            if results.count > 1 { break }
        }
        return results
    }

    // Never include dynamic text, keyboard state, other windows or unregistered IDs.
    private func sourceXML() -> String {
        guard let scene else { return "" }
        var xml = "<AppiumAUT><XCUIElementTypeApplication name=\"\(MGWDAAttribute(guest.id))\">"
        for id in guest.ids.sorted() {
            let found = matches(id, in: scene)
            guard found.count == 1, let control = found.first else { continue }
            let kind = control is UIButton ? "XCUIElementTypeButton" : "XCUIElementTypeOther"
            let rect = control.convert(control.bounds, to: scene).integral
            guard !rect.isNull, !rect.isInfinite else { continue }
            xml += "<\(kind) name=\"\(MGWDAAttribute(id))\" enabled=\"\(control.isEnabled)\" selected=\"\(control.isSelected)\""
            xml += " x=\"\(rect.minX)\" y=\"\(rect.minY)\" width=\"\(rect.width)\" height=\"\(rect.height)\"/>"
        }
        return xml + "</XCUIElementTypeApplication></AppiumAUT>"
    }

    private func execute() {
        if let task { task.cancel(); return }
        script.resignFirstResponder()
        guard let scene else { return }
        let plan: GuestTestPlan
        do {
            if let peer { plan = peer.plan }
            else { plan = try GuestTestPlan(script: script.text, controls: guest.ids, tappable: guest.tappable) }
        } catch { report.text = "Use 1–16 commands with a registered ID.\n" + guest.ids.sorted().joined(separator: " · "); return }
        scene.isUserInteractionEnabled = false
        script.isEditable = false
        controls.isEnabled = false
        reset.isEnabled = false
        report.text = ""
        run.setTitle("Stop", for: .normal)
        task = Task { [weak self] in
            guard let self else { return }
            defer {
                self.task = nil
                if self.peer == nil {
                    self.script.isEditable = true
                    self.controls.isEnabled = self.profile == nil
                    self.reset.isEnabled = true
                    scene.isUserInteractionEnabled = true
                    self.run.setTitle("Run checks", for: .normal)
                }
            }
            var outcomes: [Bool] = []
            var times: [Int] = []
            var gate = GuestPreviewGate()
            let clock = ProcessInfo.processInfo
            let original = self.session.id
            let began = clock.systemUptime
            self.statuses.removeAll(keepingCapacity: true)
            for step in plan.steps {
                let start = clock.systemUptime
                var interval: UInt64 = 16
                var matchCount = 0
                var ok = false
                while true {
                    guard self.ready, self.session.id == original, self.scene === scene,
                          scene.window === self.view.window, clock.systemUptime - began < 15 else {
                        self.stop()
                        return
                    }
                    self.view.layoutIfNeeded()
                    let found = self.matches(step.id, in: scene)
                    matchCount = found.count
                    let target = found.first
                    ok = step.passes(matches: found.count, enabled: target?.isEnabled == true,
                                     selected: target?.isSelected == true, approved: self.guest.tappable.contains(step.id))
                    if step.action == .tap {
                        if ok {
                            guard let button = target as? UIButton else { ok = false; break }
                            button.sendActions(for: .touchUpInside)
                            // Let UIKit process the mutation before resolving the next ID.
                            try? await Task.sleep(nanoseconds: 16_000_000)
                        }
                        break
                    }
                    if ok || found.count > 1 || clock.systemUptime - start >= 2 { break }
                    if gate.shouldCapture(revision: self.session.revision, now: clock.systemUptime) { self.snapshot() }
                    try? await Task.sleep(nanoseconds: interval * 1_000_000)
                    interval = min(interval * 2, 128)
                }
                guard self.ready, self.session.id == original, self.scene === scene else { self.stop(); return }
                if self.localBatch != nil { self.statuses.append(MGWDAStatus(ok, matchCount)) }
                outcomes.append(ok)
                let elapsed = Int((clock.systemUptime - start) * 1000)
                times.append(elapsed)
                self.report.text = (self.report.text ?? "") + "\(ok ? "PASS" : "FAIL") · \(step.action.rawValue) \(step.id) · \(elapsed) ms\n"
                let force = !ok || step.action == .tap || outcomes.count == plan.steps.count
                if gate.shouldCapture(revision: self.session.revision, now: clock.systemUptime, force: force) {
                    self.view.layoutIfNeeded()
                    self.snapshot()
                }
                await Task.yield()
                // A failed precondition must never trigger a follow-up mutation.
                if !ok {
                    if self.peer == nil || self.localBatch != nil { break }
                    if outcomes.count < plan.steps.count { self.stop(); return }
                }
            }
            if self.peer != nil { self.exit(outcomes, times: times) }
        }
    }

    private var ready: Bool {
        !Task.isCancelled && view.window?.isKeyWindow == true && presentedViewController == nil &&
        UIApplication.shared.applicationState == .active
    }

    private func stop() {
        if peer != nil { exit(nil) }
        else { report.text = (report.text ?? "") + "Stopped." }
    }
}
