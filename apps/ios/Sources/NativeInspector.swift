import UIKit
import GuestKit

/// Local UIKit driver. Its scope is explicitly registered controls inside a
/// Mygent-owned view. It cannot access system windows, sheets, or a guest.
@MainActor
final class NativeInspector {
    private weak var scope: UIStackView?
    private let actions = NSHashTable<UIButton>.weakObjects()
    private let script = UITextView()
    private let report = UILabel()
    private let run = UIButton(type: .system)
    private var job: Task<Void, Never>?

    func register(_ control: UIButton) { actions.add(control) }

    func check(_ assertion: LibraryAssertion, in viewport: UIScrollView) -> Bool {
        let matches = controls.filter { $0.accessibilityIdentifier == assertion.id }
        if assertion.expect == "absent" { return matches.isEmpty }
        guard matches.count == 1, let target = matches.first else { return false }
        switch assertion.expect {
        case "unique": return true
        case "visible": return viewport.bounds.intersects(target.convert(target.bounds, to: viewport))
        case "enabled": return target.isEnabled
        case "disabled": return !target.isEnabled
        case "selected": return target.isSelected
        default: return false
        }
    }

    private var controls: [UIButton] {
        (scope?.arrangedSubviews ?? []).compactMap { $0 as? UIButton }
            .filter { !$0.isHidden && $0.alpha > 0 && $0.window != nil && $0.accessibilityIdentifier != nil }
    }

    func panel(in scope: UIStackView) -> UIView {
        self.scope = scope
        let heading = UILabel()
        heading.font = .preferredFont(forTextStyle: .headline)
        heading.text = "Native UI inspector"
        let help = UILabel()
        help.font = .preferredFont(forTextStyle: .footnote)
        help.textColor = .secondaryLabel
        help.numberOfLines = 0
        help.text = "Inspect this library by accessibility ID. One action and ID per line. Only controls marked with • accept taps.\n" +
            NativeStep.Action.allCases.map(\.rawValue).joined(separator: " · ")
        script.font = .monospacedSystemFont(ofSize: 14, weight: .regular)
        script.heightAnchor.constraint(equalToConstant: 110).isActive = true
        script.layer.cornerRadius = 10
        script.autocorrectionType = .no
        script.autocapitalizationType = .none
        script.smartDashesType = .no
        script.spellCheckingType = .no
        script.accessibilityLabel = "Native checks"
        script.text = "find library.import\ntap library.refresh\nenabled library.import"
        let inspect = UIButton(type: .system)
        inspect.setTitle("List controls", for: .normal)
        inspect.addAction(UIAction { [weak self] _ in
            guard let self, self.job == nil else { return }
            self.report.text = self.controls.map { target in
                let marker = self.actions.contains(target) ? "• " : ""
                let state = target.isSelected ? " ✓" : ""
                return marker + (target.accessibilityIdentifier ?? "") + state
            }.joined(separator: "\n")
        }, for: .touchUpInside)
        run.setTitle("Run checks", for: .normal)
        run.addAction(UIAction { [weak self] _ in
            guard let self else { return }
            if let job = self.job { job.cancel() } else { self.execute() }
        }, for: .touchUpInside)
        let buttons = UIStackView(arrangedSubviews: [inspect, run])
        buttons.distribution = .fillEqually
        report.numberOfLines = 0
        report.font = .monospacedSystemFont(ofSize: 13, weight: .regular)
        let panel = UIStackView(arrangedSubviews: [heading, help, script, buttons, report])
        panel.axis = .vertical
        panel.spacing = 10
        return panel
    }

    private func execute() {
        script.resignFirstResponder()
        let plan: [NativeStep]
        do { plan = try NativeStep.parse(script.text) }
        catch { report.text = error.localizedDescription; return }
        report.text = ""
        script.isEditable = false
        run.setTitle("Stop", for: .normal)
        job = Task {
            defer {
                script.isEditable = true
                run.setTitle("Run checks", for: .normal)
                job = nil
            }
            do {
                for step in plan {
                    // Refresh and profile changes temporarily suspend interaction.
                    for _ in 0..<60 where scope?.superview?.isUserInteractionEnabled == false {
                        try await Task.sleep(nanoseconds: 50_000_000)
                    }
                    try Task.checkCancellation()
                    guard let scope, scope.window?.isKeyWindow == true,
                          scope.superview?.isUserInteractionEnabled == true,
                          UIApplication.shared.applicationState == .active else { throw CancellationError() }
                    let matches = controls.filter { $0.accessibilityIdentifier == step.id }
                    let target = matches.first
                    let pass = step.passes(matches: matches.count, enabled: target?.isEnabled == true,
                                           selected: target?.isSelected == true,
                                           approved: target.map { actions.contains($0) } == true)
                    report.text = (report.text ?? "") + "\(pass ? "PASS" : "FAIL") · \(step.action.rawValue) \(step.id)\n"
                    guard pass else { return }
                    if step.action == .tap { target?.sendActions(for: .touchUpInside) }
                    try await Task.sleep(nanoseconds: 150_000_000)
                }
            } catch { report.text = (report.text ?? "") + "Stopped." }
        }
    }
}
