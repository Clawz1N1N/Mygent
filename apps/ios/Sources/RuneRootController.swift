#if MYGENT_RUNE
import UIKit

// Called by Rune. Copy the borrowed buffer before returning to Rust.
@_cdecl("mygent_review_device")
public func mygentReviewDevice(_ token: UInt64, _ library: Int32, _ bytes: UnsafePointer<UInt8>?, _ length: UInt) {
    guard library == 0 || library == 1, length <= 16384 else { return }
    var text = ""
    if length > 0 {
        guard let bytes, let value = String(bytes: UnsafeBufferPointer(start: bytes, count: Int(length)), encoding: .utf8) else { return }
        text = value
    }
    DispatchQueue.main.async { [text] in
        RuneRootController.visible?.review(library: library == 1, plan: text, token: token)
    }
}

/// Own the Rust view for the lifetime of this navigation stack. Returning from
/// a lab or the existing workspace never replaces an active Rune conversation.
@MainActor
final class RuneRootController: UIViewController {
    private let runner = WebDriverAgentPlugin()

    fileprivate static weak var visible: RuneRootController?

    override func viewDidAppear(_ animated: Bool) {
        super.viewDidAppear(animated)
        Self.visible = self
    }

    override func viewWillDisappear(_ animated: Bool) {
        if Self.visible === self { Self.visible = nil }
        super.viewWillDisappear(animated)
    }

    fileprivate func review(library: Bool, plan: String, token: UInt64 = 0) {
        guard viewIfLoaded?.window != nil, presentedViewController == nil,
              navigationController?.topViewController === self else { return }
        if library {
            let host = GuestLibraryController()
            host.testRunner = runner
            host.suggestedPlan = plan
            host.reviewToken = token
            present(UINavigationController(rootViewController: host), animated: true)
        } else {
            navigationController?.pushViewController(RuneTestsController(runner: runner, suggestedPlan: plan, reviewToken: token), animated: true)
        }
    }

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Mygent"
        view.backgroundColor = .systemBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            image: UIImage(systemName: "ellipsis.circle"), menu: UIMenu(children: [
                UIAction(title: "Device tests · WebDriverAgent") { [weak self] _ in
                    self?.review(library: false, plan: "")
                },
                UIAction(title: "IPA library and LiveContainer") { [weak self] _ in
                    self?.review(library: true, plan: "")
                },
                UIAction(title: "Workspace and device tests") { [weak self] _ in self?.openWorkspace() }
            ]))
        navigationItem.rightBarButtonItem?.accessibilityLabel = "Device tools"
        guard let raw = mygent_create_view() else {
            let button = UIButton(type: .system)
            button.setTitle("Open workspace", for: .normal)
            button.addAction(UIAction { [weak self] _ in self?.openWorkspace() }, for: .touchUpInside)
            attach(button)
            return
        }
        attach(Unmanaged<UIView>.fromOpaque(raw).takeRetainedValue())
    }

    private func attach(_ child: UIView) {
        child.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(child)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            child.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            child.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            child.topAnchor.constraint(equalTo: safe.topAnchor),
            child.bottomAnchor.constraint(equalTo: view.keyboardLayoutGuide.topAnchor)
        ])
    }

    private func openWorkspace() {
        guard presentedViewController == nil else { return }
        navigationController?.pushViewController(MygentController(), animated: true)
    }
}
#endif
