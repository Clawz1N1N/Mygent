#if MYGENT_RUNE
import UIKit

/// Own the Rust view for the lifetime of this navigation stack. Returning from
/// a lab or the existing workspace never replaces an active Rune conversation.
@MainActor
final class RuneRootController: UIViewController {
    private let runner = WebDriverAgentPlugin()

    override func viewDidLoad() {
        super.viewDidLoad()
        title = "Mygent"
        view.backgroundColor = .systemBackground
        navigationItem.rightBarButtonItem = UIBarButtonItem(
            image: UIImage(systemName: "ellipsis.circle"), menu: UIMenu(children: [
                UIAction(title: "Check local WebDriverAgent") { [weak self] _ in self?.check("status") },
                UIAction(title: "IPA library and LiveContainer") { [weak self] _ in
                    guard let self, presentedViewController == nil else { return }
                    present(UINavigationController(rootViewController: GuestLibraryController()), animated: true)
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

    private func check(_ action: String) {
        runner.handle(["action": action], from: self) { [weak self] value, error in
            guard let self, presentedViewController == nil, viewIfLoaded?.window != nil else { return }
            let fields = value as? [String: Any]
            guard fields?["cancelled"] as? Bool != true else { return }
            let message = error ?? (fields?["error"] as? String) ?? (fields?["message"] as? String)
            let alert = UIAlertController(title: "WebDriverAgent", message: message, preferredStyle: .alert)
            if fields?["canRecover"] as? Bool == true {
                alert.addAction(UIAlertAction(title: "Review interrupted session", style: .default) {
                    [weak self, weak alert] _ in
                    alert?.dismiss(animated: true) { self?.check("recover") }
                })
            }
            alert.addAction(UIAlertAction(title: "Close", style: .cancel))
            present(alert, animated: true)
        }
    }
}
#endif
