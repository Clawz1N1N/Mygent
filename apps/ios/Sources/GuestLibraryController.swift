import UIKit
import UniformTypeIdentifiers
import GuestKit

/// All paths and picker grants stay native. The page can only request presentation.
@MainActor
final class GuestLibraryController: UIViewController, UIDocumentPickerDelegate, UIDocumentInteractionControllerDelegate {
    private static let library = GuestLibrary(root: URL.applicationSupportDirectory
        .appendingPathComponent("GuestLibrary", isDirectory: true))
    private let stack = UIStackView()
    private let content = UIStackView()
    private let status = UILabel()
    private let scroll = UIScrollView()
    private let inspector = NativeInspector()
    private var handoff: UIDocumentInteractionController?
    private var handoffProfile: UUID?
    private enum Pick { case temporary, profile, file(UUID) }
    private weak var activePicker: UIDocumentPickerViewController?
    private var destination: Pick?
    private var direct: (profile: GuestProfile, url: URL?)?
    private var pendingHandoffs = Set<UUID>()
    private var selected: UUID?
    private var launchTarget: GuestLaunch?
    private var shortcuts: [GuestLibrary.Shortcut] = []
#if MYGENT_RUNE
    var testRunner: WebDriverAgentPlugin?
    var suggestedPlan = ""
    var reviewToken: UInt64 = 0
#endif
    private var expanded = false
    private var busy = false
    private var job: (id: String, checks: [LibraryAssertion], reply: PluginReply)?

    static func check(_ fields: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        guard let id = fields["checkId"] as? String,
              id.range(of: #"\A[a-f0-9]{32}\z"#, options: .regularExpression) != nil else {
            reply(nil, "Invalid check ID.")
            return
        }
        if fields["action"] as? String == "cancelCheck" {
            let navigation = host.presentedViewController as? UINavigationController
            if let active = navigation?.topViewController as? GuestLibraryController, active.job?.id == id {
                active.finish(nil)
            }
            reply(["ok": true], nil)
            return
        }
        guard fields["action"] as? String == "check", fields.count == 4,
              let values = fields["checks"] as? [[String: String]], (1...4).contains(values.count),
              UIApplication.shared.applicationState == .active, host.presentedViewController == nil else {
            reply(nil, "Close other dialogs and choose up to four library checks.")
            return
        }
        let plan = values.compactMap { LibraryAssertion($0) }
        guard plan.count == values.count else {
            reply(nil, "Unsupported library assertion.")
            return
        }
        let lab = GuestLibraryController()
        lab.job = (id, plan, reply)
        let navigation = UINavigationController(rootViewController: lab)
        navigation.isModalInPresentation = true
        host.present(navigation, animated: true)
    }

    private func finish(_ outcome: [Bool]?) {
        guard let pending = job else { return }
        job = nil
        navigationController?.dismiss(animated: true)
        if let outcome { pending.reply(["passed": outcome], nil) }
        else { pending.reply(["cancelled": true], nil) }
    }

    private func prepareReview() {
        guard let pending = job else { return }
        stack.isUserInteractionEnabled = false
        status.text = "Read-only checks · Share only PASS or FAIL?\n" +
            pending.checks.map { "\($0.expect) · \($0.id)" }.joined(separator: "\n")
        navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel, primaryAction: UIAction {
            [weak self] _ in self?.finish(nil)
        })
        navigationItem.rightBarButtonItem = UIBarButtonItem(title: "Run & share", primaryAction: UIAction {
            [weak self] _ in
            guard let self, let task = self.job else { return }
            guard UIApplication.shared.applicationState == .active, self.view.window?.isKeyWindow == true,
                  self.presentedViewController == nil else { self.finish(nil); return }
            self.view.layoutIfNeeded()
            self.finish(task.checks.map { self.inspector.check($0, in: self.scroll) })
        })
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "IPA library"
        navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .done, primaryAction: UIAction {
            [weak self] _ in self?.dismiss(animated: true)
        })
        view.backgroundColor = .systemGroupedBackground
        scroll.translatesAutoresizingMaskIntoConstraints = false
        scroll.keyboardDismissMode = .interactive
        view.addSubview(scroll)
        stack.translatesAutoresizingMaskIntoConstraints = false
        stack.axis = .vertical
        stack.spacing = 16
        scroll.addSubview(stack)
        let guide = scroll.contentLayoutGuide
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.trailingAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            stack.topAnchor.constraint(equalTo: guide.topAnchor, constant: 20),
            stack.leadingAnchor.constraint(equalTo: guide.leadingAnchor, constant: 20),
            stack.trailingAnchor.constraint(equalTo: guide.trailingAnchor, constant: -20),
            stack.bottomAnchor.constraint(equalTo: guide.bottomAnchor, constant: -24),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -40)
        ])
        status.numberOfLines = 0
        status.font = .preferredFont(forTextStyle: .footnote)
        status.textColor = .secondaryLabel
        content.axis = .vertical
        content.spacing = 12
        stack.addArrangedSubview(status)
        stack.addArrangedSubview(content)
        stack.addArrangedSubview(inspector.panel(in: content))
        NotificationCenter.default.addObserver(self, selector: #selector(resumeLibrary),
            name: UIApplication.didBecomeActiveNotification, object: nil)
        reload()
    }

    private func label(_ text: String, heading: Bool = false) {
        let label = UILabel()
        label.numberOfLines = 0
        label.font = .preferredFont(forTextStyle: heading ? .headline : .subheadline)
        label.text = text
        label.adjustsFontForContentSizeCategory = true
        content.addArrangedSubview(label)
    }

    private func button(_ title: String, _ id: String, testable: Bool = false,
                        action: @escaping (GuestLibraryController) -> Void) -> UIButton {
        var config = UIButton.Configuration.tinted()
        config.title = title
        config.titleLineBreakMode = .byTruncatingMiddle
        config.cornerStyle = .medium
        let control = UIButton(configuration: config)
        control.heightAnchor.constraint(greaterThanOrEqualToConstant: 44).isActive = true
        control.accessibilityIdentifier = id
        control.addAction(UIAction { [weak self] _ in
            guard let self, !self.busy else { return }
            action(self)
        }, for: .touchUpInside)
        if testable { inspector.register(control) }
        content.addArrangedSubview(control)
        return control
    }

    @objc private func resumeLibrary() {
        guard job == nil, !busy, activePicker == nil, presentedViewController == nil,
              navigationController?.topViewController === self, viewIfLoaded?.window != nil else { return }
        reload(afterSave: { [weak self] in
            guard let self, direct != nil || selected.map({ pendingHandoffs.contains($0) }) == true else { return }
            scroll.setContentOffset(.zero, animated: false)
        }) { _ in nil }
    }

    private func reload(_ mutation: @escaping (GuestLibrary) async throws -> UUID? = { _ in nil }) {
        reload(afterSave: nil, mutation)
    }

    private func reload(afterSave: (() -> Void)?, _ mutation: @escaping (GuestLibrary) async throws -> UUID?) {
        guard !busy else { return }
        busy = true
        stack.isUserInteractionEnabled = false
        isModalInPresentation = true
        navigationController?.isModalInPresentation = true
        navigationItem.rightBarButtonItem?.isEnabled = false
        status.text = "Loading profiles…"
        Task {
            defer {
                busy = false
                stack.isUserInteractionEnabled = job == nil
                isModalInPresentation = false
                navigationController?.isModalInPresentation = job != nil
                navigationItem.rightBarButtonItem?.isEnabled = true
            }
            do {
                if let id = try await mutation(Self.library) { selected = id }
                let profiles = try await Self.library.profiles()
                shortcuts = try await Self.library.shortcuts()
                pendingHandoffs = await Self.library.pendingHandoffs(in: profiles)
                let item = profiles.first(where: { $0.id == selected })
                    ?? profiles.first(where: { pendingHandoffs.contains($0.id) }) ?? profiles.first
                selected = item?.id
                var files = [URL]()
                var ipa: URL?
                launchTarget = nil
                if let item {
                    files = try await Self.library.files(item.id)
                    ipa = await Self.library.package(item.id)
                    launchTarget = try? await Self.library.launchTarget(item.id)
                }
                status.text = "On this device · \(profiles.count) profiles. Packages are stored as data. Mygent cannot execute imported apps."
                draw(profiles, current: item, ipa: ipa, files: files)
                prepareReview()
                if job == nil, let afterSave, UIApplication.shared.applicationState == .active,
                   navigationController?.topViewController === self { afterSave() }
            } catch {
                status.text = error.localizedDescription
                finish(nil)
            }
        }
    }

    private func draw(_ profiles: [GuestProfile], current: GuestProfile?, ipa: URL?, files: [URL]) {
        content.arrangedSubviews.forEach { $0.removeFromSuperview() }
        _ = button("Import IPA as a new profile", "library.import") { $0.pick(.profile) }
        _ = button("Refresh", "library.refresh", testable: true) { $0.reload() }
        if job == nil {
            if let direct {
                let item = direct.profile
                label("LiveContainer · " + item.title, heading: true)
                label("\(item.bundle)\nVersion \(item.version) (\(item.build)) · iOS \(item.minimumOS)")
                if let url = direct.url {
                    label("Temporary copy from Files. Only send an IPA you trust. Mygent checked package structure, not the signature. Choose LiveContainer in the iOS menu and confirm installation there.")
                    _ = button("Open temporary IPA in…", "library.directSend") { host in
                        guard host.direct?.profile.id == item.id else { return }
                        host.openIn(url, profile: nil)
                    }
                } else {
                    label("Sharing does not prove installation. Confirm the installed guest in LiveContainer, then check its filename and data folder here. Only the shortcut will be saved.")
                    _ = button("Review installed guest", "library.directLink") { host in
                        host.editTarget(nil, suggested: item)
                    }
                }
                _ = button("Dismiss temporary review", "library.directCancel") { host in
                    host.direct = nil
                    host.reload()
                }
            } else {
                _ = button("Send IPA without saving a profile", "library.direct") { $0.pick(.temporary) }
            }
            if let item = current, pendingHandoffs.contains(item.id) {
                label("Continue setup · " + item.title, heading: true)
                label("You selected a destination for this IPA. Confirm installation in LiveContainer, then check the installed filename and data folder here. Sharing alone does not confirm installation.")
                _ = button("Review installed guest", "library.resume") { $0.editTarget(item) }
                _ = button("Dismiss reminder", "library.dismissReminder") { host in
                    host.reload { library in
                        try await library.setHandoffPending(false, for: item.id)
                        return item.id
                    }
                }
            }
            label("LiveContainer · installed guests", heading: true)
            label("Link an existing guest without copying its IPA. Shortcuts stay on this device.")
            _ = button("Link guest without IPA", "library.shortcut") { $0.editTarget(nil) }
            let available = UIApplication.shared.canOpenURL(URL(string: "livecontainer://livecontainer-launch")!)
            if !available { setupHost() }
            for shortcut in shortcuts {
                let guest = shortcut.target
                let prefix = "shortcut." + shortcut.id.uuidString
                label("\(guest.name) · \(guest.container.isEmpty ? "Default container" : guest.container)")
                if available { guestActions(guest, prefix: prefix) }
                _ = button("Edit or copy shortcut", prefix + ".edit") { $0.editTarget(nil, shortcut: shortcut) }
                _ = button("Forget shortcut", prefix + ".forget") { host in
                    host.reload { library in
                        try await library.forgetShortcut(shortcut.id, expected: guest)
                        return nil
                    }
                }
            }
        }
        guard let item = current, let ipa else {
            label("For a separate package profile with local test files, import an IPA from Files.")
            return
        }
        for profile in profiles {
            let id = profile.id
            let title = "\(profile.title) · \(profile.version) · \(id.uuidString.prefix(8))"
            let select = button((pendingHandoffs.contains(id) ? "Continue setup · " : "") + title, "profile." + id.uuidString, testable: true) {
                $0.selected = id
                $0.reload()
            }
            select.isSelected = item.id == id
            select.configuration?.image = UIImage(systemName: select.isSelected ? "checkmark.circle.fill" : "circle")
            select.configuration?.imagePadding = 8
        }
        label(item.title, heading: true)
        label("\(item.bundle)\nVersion \(item.version) (\(item.build)) · iOS \(item.minimumOS)\nImported \(item.created.formatted())")
        if let linked = LinkedGuest.available.first(where: { $0.bundle == item.bundle }) {
            label("This bundle ID has a linked scene. Only the version signed with Mygent runs. Its saved test state belongs to this profile.")
            _ = button("Open linked build · " + linked.name, "library.linked") { host in
                Task {
                    do { try await LinkedGuestController.open(item, library: Self.library, from: host) }
                    catch { host.status.text = error.localizedDescription }
                }
            }
        }
        let toggle = button(expanded ? "Hide package details" : "Show package details", "library.details", testable: true) {
            $0.expanded.toggle()
            $0.draw(profiles, current: item, ipa: ipa, files: files)
        }
        toggle.isSelected = expanded
        if expanded {
            label("Executable entry · \(item.executable)\nCodeResources · \(item.hasCodeResources ? "present" : "absent")\nProvisioning profile · \(item.hasProvisioningFile ? "present" : "absent")\nMetadata only. Signature validity has not been checked.")
        }
        label("Test files · \(files.count)", heading: true)
        _ = button("Add a file to this profile", "library.addFile") { $0.pick(.file(item.id)) }
        for (index, file) in files.enumerated() {
            _ = button("Export · " + file.lastPathComponent, "file.\(index)") { $0.export(file) }
        }
        label("To install this profile in LiveContainer, send a copy and choose LiveContainer in the iOS menu. Review the package there before installing. Only the original IPA is shared.")
        _ = button("Open IPA in…", "library.handoff") { host in
            host.openIn(ipa, profile: item.id)
        }
        _ = button("Export original IPA", "library.export") { $0.export(ipa) }
        if job == nil {
            liveContainer(item)
#if MYGENT_RUNE
            if let runner = testRunner {
                label("WebDriverAgent tests a separately installed app with this bundle ID. Verify the target before starting.")
                _ = button("Test installed build", "library.wda") { host in
                    let tests = RuneTestsController(runner: runner, testBundle: item.bundle, suggestedPlan: host.suggestedPlan, reviewToken: host.reviewToken)
                    host.navigationController?.pushViewController(tests, animated: true)
                }
            }
#endif
        }
        let remove = button("Delete this profile", "library.delete") { $0.confirmRemoval(item) }
        remove.tintColor = .systemRed
    }

    private func setupHost() {
        label("No launch handler detected. After setup, return here and refresh.")
        _ = button("Open setup guide", "library.guide") { $0.send(["op": "liveContainerHelp"]) }
        for store in ["SideStore", "AltStore"] where UIApplication.shared.canOpenURL(URL(string: "\(store.lowercased())://install")!) {
            _ = button("Install via " + store, "library." + store) {
                $0.send(["op": "liveContainerInstall", "store": store.lowercased()])
            }
        }
    }

    private func guestActions(_ guest: GuestLaunch, prefix: String) {
        _ = button("Launch in LiveContainer", prefix + ".launch") {
            $0.send(["op": "liveContainer", "name": guest.name, "container": guest.container])
        }
#if MYGENT_RUNE
        if let runner = testRunner {
            _ = button("Test guest in LiveContainer", prefix + ".testGuest") { host in
                let tests = RuneTestsController(runner: runner, linkedGuest: guest, suggestedPlan: host.suggestedPlan, reviewToken: host.reviewToken)
                host.navigationController?.pushViewController(tests, animated: true)
            }
        }
#endif
    }

    private func liveContainer(_ item: GuestProfile) {
        label("LiveContainer · this IPA profile", heading: true)
        if let guest = launchTarget {
            label("\(guest.name) · \(guest.container.isEmpty ? "Default container" : guest.container)")
            if UIApplication.shared.canOpenURL(URL(string: "livecontainer://livecontainer-launch")!) {
                guestActions(guest, prefix: "library")
            }
        }
        _ = button(launchTarget == nil ? "Link installed guest" : "Edit guest link", "library.configure") {
            $0.editTarget(item)
        }
    }

    private func send(_ fields: [String: Any]) {
        guard job == nil else { return }
        LiveContainerPlugin.handle(fields, from: self) { [weak self] value, error in
            let result = value as? [String: String]
            self?.status.text = error ?? result?["error"] ?? result?["message"]
        }
    }

    private func editTarget(_ item: GuestProfile?, shortcut: GuestLibrary.Shortcut? = nil, suggested: GuestProfile? = nil) {
        guard presentedViewController == nil, job == nil else { return }
        let id = item?.id
        let current = id == nil ? shortcut?.target : launchTarget
        let hint = shortcut != nil
            ? "Change the folder and save as a new shortcut to keep both links. This does not copy or modify app data. "
            : ((item ?? suggested) == nil ? "" : "Verify the installed filename. A second copy can have a suffix. ")
        let form = UIAlertController(title: shortcut == nil ? "Link LiveContainer guest" : "Edit guest shortcut",
            message: hint + "Paste a launch link or enter the installed .app filename and optional data folder. A pasted link supplies its own data folder.",
            preferredStyle: .alert)
        form.addTextField { field in
            field.placeholder = "Guest.app or launch link"
            field.text = current?.name ?? (item ?? suggested)?.suggestedGuestName
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
        }
        form.addTextField { field in
            field.placeholder = "Data folder (optional)"
            field.text = current?.container
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
        }
        func save(_ title: String, test: Bool, copy: Bool = false) -> UIAlertAction {
            UIAlertAction(title: title, style: .default) { [weak self, weak form] _ in
                guard let self, let fields = form?.textFields, fields.count == 2 else { return }
                let name = (fields[0].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                let folder = (fields[1].text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
                guard let guest = GuestLaunch(link: name) ?? GuestLaunch(name: name, container: folder) else {
                    status.text = "Invalid guest. Check the .app filename, folder or LiveContainer launch link."
                    return
                }
                var next: (() -> Void)?
#if MYGENT_RUNE
                if test, let runner = testRunner {
                    next = { [weak self] in
                        guard let self else { return }
                        let tests = RuneTestsController(runner: runner, linkedGuest: guest,
                            suggestedPlan: suggestedPlan, reviewToken: reviewToken)
                        navigationController?.pushViewController(tests, animated: true)
                    }
                }
#endif
                reload(afterSave: next) { library in
                    if let id { try await library.setLaunchTarget(guest, for: id) }
                    else if let shortcut, !copy { try await library.updateShortcut(shortcut, to: guest) }
                    else {
                        try await library.linkInstalled(guest)
                        if let suggested, self.direct?.profile.id == suggested.id { self.direct = nil }
                    }
                    return id
                }
            }
        }
        form.addAction(save("Save", test: false))
        if shortcut != nil {
            form.addAction(save("Save as new shortcut", test: false, copy: true))
        }
#if MYGENT_RUNE
        if testRunner != nil, UIApplication.shared.canOpenURL(URL(string: "livecontainer://livecontainer-launch")!) {
            form.addAction(save("Save and review test", test: true))
        }
#endif
        if let id, current != nil {
            form.addAction(UIAlertAction(title: "Unlink", style: .destructive) { [weak self] _ in
                self?.reload { library in try await library.setLaunchTarget(nil, for: id); return id }
            })
        }
        form.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        present(form, animated: true)
    }

    func documentInteractionController(_ controller: UIDocumentInteractionController,
                                       willBeginSendingToApplication application: String?) {
        guard controller === handoff, job == nil else { return }
        guard let id = handoffProfile else {
            guard let url = direct?.url, controller.url == url else { return }
            direct?.url = nil
            reload()
            return
        }
        handoffProfile = nil
        reload(afterSave: { [weak self] in
            self?.scroll.setContentOffset(.zero, animated: false)
        }) { library in
            try await library.setHandoffPending(true, for: id)
            return id
        }
    }

    private func openIn(_ ipa: URL, profile: UUID?) {
        let anchorID = profile == nil ? "library.directSend" : "library.handoff"
        guard job == nil, !busy, presentedViewController == nil,
              UIApplication.shared.applicationState == .active,
              let anchor = content.arrangedSubviews.first(where: { $0.accessibilityIdentifier == anchorID }) else { return }
        guard ipa.isFileURL, ipa.pathExtension.lowercased() == "ipa",
              FileManager.default.isReadableFile(atPath: ipa.path) else {
            status.text = "The IPA is no longer available. Choose it again from Files."
            return
        }
        // LiveContainer 3.8 declares public.item. Hand off a copy through the
        // system document picker, never via a network URL or a loopback file server.
        let menu = UIDocumentInteractionController(url: ipa)
        handoff = menu
        handoffProfile = profile
        menu.delegate = self
        if !menu.presentOpenInMenu(from: anchor.bounds, in: anchor, animated: true) {
            handoff = nil
            handoffProfile = nil
            status.text = "No compatible app appeared. Export the IPA to Files and choose it from LiveContainer’s import menu."
        }
    }

    private func export(_ file: URL) {
        present(UIDocumentPickerViewController(forExporting: [file], asCopy: true), animated: true)
    }

    private func pick(_ target: Pick) {
        guard job == nil, presentedViewController == nil else { return }
        destination = target
        let type: UTType
        if case .file = target { type = .data }
        else { type = UTType(filenameExtension: "ipa") ?? .data }
        let picker = UIDocumentPickerViewController(forOpeningContentTypes: [type], asCopy: true)
        activePicker = picker
        picker.delegate = self
        present(picker, animated: true)
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        guard controller === activePicker else { return }
        activePicker = nil
        destination = nil
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard controller === activePicker, let target = destination else { return }
        activePicker = nil
        destination = nil
        guard job == nil, urls.count == 1, let url = urls.first else { return }
        switch target {
        case .temporary:
            guard direct == nil else { return }
            reload(afterSave: { [weak self] in
                self?.scroll.setContentOffset(.zero, animated: false)
            }) { library in
                let item = try await library.inspectForHandoff(url)
                self.direct = (item, url)
                return nil
            }
        case .file(let id):
            reload { library in
                try await library.addFile(url, to: id)
                return id
            }
        case .profile:
            reload { library in try await library.importPackage(url).id }
        }
    }

    private func confirmRemoval(_ profile: GuestProfile) {
        let alert = UIAlertController(title: "Delete this local profile?",
            message: "\(profile.bundle) · \(profile.id.uuidString.prefix(8))\nThe imported package and all test files in this profile will be removed.",
            preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Cancel", style: .cancel))
        if launchTarget != nil {
            alert.addAction(UIAlertAction(title: "Delete profile and keep guest shortcut", style: .destructive) { [weak self] _ in
                self?.reload { library in
                    try await library.keepShortcutAndRemove(profile.id)
                    return nil
                }
            })
        }
        alert.addAction(UIAlertAction(title: "Delete", style: .destructive) { [weak self] _ in
            self?.reload { library in
                try await library.remove(profile.id)
                return nil
            }
        })
        present(alert, animated: true)
    }
}
