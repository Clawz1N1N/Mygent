#if MYGENT_RUNE
import UIKit
import GuestKit

/// Native front-end to the same reviewed WDA operations as the workspace.
/// Targets, typed samples and resulting screenshots never enter a URL or a web view.
@MainActor
final class RuneTestsController: UIViewController {
    private let runner: WebDriverAgentPlugin
    private let linkedGuest: GuestLaunch?
    private let stack = UIStackView()
    private let result = UILabel()
    private let tool = UIButton(configuration: .bordered())
    private let bundle = UITextField()
    private let element = UITextField()
    private let expected = UITextField()
    private let sample = UITextField()
    private let direction = UISegmentedControl(items: ["Up", "Down", "Left", "Right"])
    private let help = UILabel()
    private let script = UITextView()
    private let preview = UIImageView()
    private let addReport = UIButton(configuration: .bordered())
    private let reviewToken: UInt64
    private let originalPlan: String
    private var shareResult: (() -> Bool)?
    private let verifyGuest = UIButton(configuration: .bordered())
    private let guestPreview = UIButton(configuration: .bordered())
    private let run = UIButton(configuration: .filled())
    private let stop = UIButton(configuration: .bordered())
    private let recovery = UIButton(configuration: .bordered())
    private let ping = UIButton(configuration: .bordered())
    private let clear = UIButton(configuration: .bordered())
    private var mode = "find"
    private var pending = false

    init(runner: WebDriverAgentPlugin, testBundle: String? = nil, linkedGuest: GuestLaunch? = nil, suggestedPlan: String = "", reviewToken: UInt64 = 0) {
        self.reviewToken = reviewToken
        originalPlan = suggestedPlan
        self.linkedGuest = linkedGuest
        self.runner = runner
        super.init(nibName: nil, bundle: nil)
        bundle.text = testBundle
        if linkedGuest != nil || !suggestedPlan.isEmpty { mode = "batch" }
        script.text = suggestedPlan
    }

    required init?(coder: NSCoder) { nil }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Device tests"
        view.backgroundColor = .systemBackground
        let scroll = UIScrollView()
        scroll.keyboardDismissMode = .interactive
        scroll.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(scroll)
        stack.axis = .vertical
        stack.spacing = 12
        stack.translatesAutoresizingMaskIntoConstraints = false
        scroll.addSubview(stack)
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: view.safeAreaLayoutGuide.topAnchor),
            scroll.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor),
            scroll.leadingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.leadingAnchor),
            scroll.trailingAnchor.constraint(equalTo: view.safeAreaLayoutGuide.trailingAnchor),
            stack.leadingAnchor.constraint(equalTo: scroll.contentLayoutGuide.leadingAnchor, constant: 16),
            stack.trailingAnchor.constraint(equalTo: scroll.contentLayoutGuide.trailingAnchor, constant: -16),
            stack.topAnchor.constraint(equalTo: scroll.contentLayoutGuide.topAnchor, constant: 14),
            stack.bottomAnchor.constraint(equalTo: scroll.contentLayoutGuide.bottomAnchor, constant: -20),
            stack.widthAnchor.constraint(equalTo: scroll.frameLayoutGuide.widthAnchor, constant: -32)
        ])

        for label in [result, help] {
            label.numberOfLines = 0
            label.font = .preferredFont(forTextStyle: .callout)
            label.adjustsFontForContentSizeCategory = true
        }
        result.text = "Use a dedicated, signed WebDriverAgent runner on 127.0.0.1:8100. Test your own apps only."
        help.text = "At least two lines, 16 KiB and 21 seconds per session. Enter an operation and accessibility ID per line. Follow each tap, swipeLeft, swipeRight, swipeUp or swipeDown with unique, visible, enabled, disabled, selected or absent."
        for (field, hint) in [(bundle, "Test app bundle ID"), (element, "Accessibility ID"),
                              (expected, "Expected enabled control ID (optional)"),
                              (sample, "Sample text only, no secrets")] {
            field.placeholder = hint
            field.accessibilityLabel = hint
            field.autocorrectionType = .no
            field.autocapitalizationType = .none
            field.spellCheckingType = .no
            field.borderStyle = .roundedRect
        }
        if let target = linkedGuest {
            title = "Test LiveContainer guest"
            tool.isHidden = true
            bundle.placeholder = "Signed LiveContainer host bundle ID"
            bundle.accessibilityLabel = bundle.placeholder
            element.placeholder = "Guest-only visible accessibility ID"
            element.accessibilityLabel = element.placeholder
            result.text = "Use a signed WDA runner with your own guest. Enter the host bundle ID from your signing profile, not the guest ID."
            if let previous = runner.guestHistory.target(for: target) {
                bundle.text = previous.host
                element.text = previous.marker
                result.text = "Loaded the last verified host and marker for this guest and data folder. Review both before testing."
            }
            help.text = "\(target.name) · \(target.container.isEmpty ? "Default container" : target.container)\nUse a marker unique to your guest, visible throughout the test, including after navigation.\n" + (help.text ?? "")
        }
        if !script.text.isEmpty {
            let notice = UILabel()
            notice.numberOfLines = 0
            notice.text = "Draft from chat. Verify the target, every gesture and expected state before starting."
            stack.addArrangedSubview(notice)
        }
        script.accessibilityLabel = "Freefall sequence"
        script.font = .preferredFont(forTextStyle: .body)
        script.backgroundColor = .secondarySystemBackground
        script.layer.cornerRadius = 10
        script.autocorrectionType = .no
        script.autocapitalizationType = .none
        script.spellCheckingType = .no
        script.heightAnchor.constraint(equalToConstant: 160).isActive = true
        direction.selectedSegmentIndex = 0
        preview.contentMode = .scaleAspectFit
        preview.heightAnchor.constraint(equalToConstant: 340).isActive = true
        preview.isHidden = true

        let options = [("find","Find control"), ("tap","Tap"), ("type","Enter text"),
                       ("swipe","Swipe"), ("capture","Preview screen"), ("batch","Freefall sequence")]
        tool.menu = UIMenu(children: options.map { code, title in
            UIAction(title: title, state: code == mode ? .on : .off) { [weak self] _ in
                self?.mode = code
                self?.updateFields()
            }
        })
        tool.showsMenuAsPrimaryAction = true
        tool.changesSelectionAsPrimaryAction = true
        command(ping, "Check local runner") { $0.submit("status") }
        command(recovery, "Review interrupted session") { $0.submit("recover") }
        command(addReport, "Add summary to chat draft") { screen in
            guard let send = screen.shareResult else { return }
            screen.shareResult = nil
            screen.addReport.isHidden = true
            let feedback = send() ? "Summary queued for the original draft. Review before sending."
                                  : "The original review is no longer available."
            screen.result.text = (screen.result.text ?? "") + "\n" + feedback
            UIAccessibility.post(notification: .announcement, argument: feedback)
        }
        addReport.isHidden = true
        verifyGuest.isHidden = linkedGuest == nil
        command(verifyGuest, "Launch and verify guest") { $0.submit("verifyGuest") }
        guestPreview.isHidden = linkedGuest == nil
        command(guestPreview, "Review guest preview") { $0.submit("capture") }
        command(run, "Review test") { $0.submit($0.mode) }
        command(stop, "Stop active test") { $0.runner.cancelLocal() }
        command(clear, "Clear preview") { $0.clearPreview() }
        for view in [result, addReport, ping, recovery, bundle, tool, element, expected, direction,
                     sample, help, verifyGuest, guestPreview, script, run, stop, clear, preview] as [UIView] {
            stack.addArrangedSubview(view)
        }
        recovery.isHidden = true
        stop.isHidden = true
        clear.isHidden = true
        updateFields()
        NotificationCenter.default.addObserver(self, selector: #selector(clearPreview),
            name: UIApplication.willResignActiveNotification, object: nil)
    }

    private func command(_ button: UIButton, _ title: String, _ perform: @escaping (RuneTestsController) -> Void) {
        button.setTitle(title, for: .normal)
        button.addAction(UIAction { [weak self] _ in
            if let self { perform(self) }
        }, for: .touchUpInside)
    }

    @objc private func clearPreview() {
        preview.image = nil
        preview.isHidden = true
        clear.isHidden = true
    }

    private func updateFields() {
        view.endEditing(true)
        element.isHidden = mode == "capture" || (mode == "batch" && linkedGuest == nil)
        sample.isHidden = mode != "type"
        expected.isHidden = !["tap", "type", "swipe"].contains(mode)
        direction.isHidden = mode != "swipe"
        help.isHidden = mode != "batch"
        script.isHidden = help.isHidden
    }

    private func submit(_ action: String) {
        guard !pending, viewIfLoaded?.window != nil, presentedViewController == nil else { return }
        view.endEditing(true)
        var fields: [String: Any] = ["action": action]
        if action != "status" && action != "recover" {
            fields["bundleId"] = bundle.text?.trimmingCharacters(in: .whitespacesAndNewlines)
            if !element.isHidden { fields["element"] = element.text }
            if !expected.isHidden { fields["expected"] = expected.text }
            if action == "type" { fields["text"] = sample.text }
            if action == "swipe" { fields["direction"] = direction.titleForSegment(at: direction.selectedSegmentIndex)?.lowercased() }
            if action == "batch" {
                let lines = script.text.trimmingCharacters(in: .whitespacesAndNewlines).components(separatedBy: "\n")
                let checks = lines.map { $0.split(whereSeparator: { $0.isWhitespace }) }
                guard script.text.utf8.count <= 16 * 1024, checks.count >= 2,
                      checks.allSatisfy({ $0.count == 2 }) else {
                    result.text = "Enter at least two lines with an operation and ID per line, up to 16 KiB."
                    return
                }
                fields["checkId"] = UUID().uuidString.lowercased().replacingOccurrences(of: "-", with: "")
                fields["checks"] = checks.map { ["expect": String($0[0]), "element": String($0[1])] }
            }
        }
        clearPreview()
        recovery.isHidden = true
        shareResult = nil
        addReport.isHidden = true
        let planned = (fields["checks"] as? [[String: String]])?.count ?? 0
        let changed = originalPlan.isEmpty || script.text != originalPlan
        setPending(true)
        result.text = "Waiting for local review and runner response…"
        runner.handle(fields, from: self, linkedGuest: ["batch", "capture", "verifyGuest"].contains(action) ? linkedGuest : nil) { [weak self] value, error in
            guard let self else { return }
            setPending(false)
            let data = value as? [String: Any]
            recovery.isHidden = data?["canRecover"] as? Bool != true
            result.text = error ?? (data?["error"] as? String) ?? (data?["message"] as? String)
            if let passed = data?["passed"] as? [Bool], let times = data?["times"] as? [Int] {
                result.text = zip(passed, times).enumerated().map { index, pair in
                    "\(index + 1) · \(pair.0 ? "PASS" : "FAIL") · \(pair.1) ms"
                }.joined(separator: "\n")
            }
            if action == "batch", reviewToken != 0, error == nil, data?["error"] == nil,
               let passed = data?["passed"] as? [Bool], let times = data?["times"] as? [Int],
               let last = passed.last, passed.count == times.count, passed.count <= planned,
               passed.dropLast().allSatisfy({ $0 }), !last || passed.count == planned,
               times.allSatisfy({ (0...Int(UInt32.max)).contains($0) }) {
                let duration = UInt64(times.reduce(0, +))
                let guest = linkedGuest != nil
                shareResult = { [reviewToken] in
                    mygent_wda_result(reviewToken, UInt32(planned), UInt32(passed.count), last ? 0 : 1,
                                      duration, guest ? 1 : 0, changed ? 1 : 0) == 1
                }
                result.text = (result.text ?? "") + "\n\(passed.count) of \(planned) steps · \(duration) ms. Share only counts, failure position, time, app type and plan edit status."
                addReport.isHidden = false
            }
            if let jpeg = data?["jpeg"] as? String, let bytes = Data(base64Encoded: jpeg),
               let image = UIImage(data: bytes) {
                preview.image = image
                preview.isHidden = false
                clear.isHidden = false
                result.text = "Screen captured for local preview only."
            }
            UIAccessibility.post(notification: .announcement, argument: result.text)
        }
    }

    private func setPending(_ busy: Bool) {
        pending = busy
        navigationController?.isModalInPresentation = busy
        for field in [bundle, element, expected, sample] { field.isEnabled = !busy }
        script.isEditable = !busy
        direction.isEnabled = !busy
        run.isEnabled = !busy
        verifyGuest.isEnabled = !busy
        guestPreview.isEnabled = !busy
        ping.isEnabled = !busy
        tool.isEnabled = !busy
        stop.isHidden = !busy
    }

    override func viewWillDisappear(_ animated: Bool) {
        super.viewWillDisappear(animated)
        clearPreview()
        if pending && (isMovingFromParent || isBeingDismissed || navigationController?.isBeingDismissed == true) {
            runner.cancelLocal()
        }
    }
}
#endif
