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
                UIAction(title: "Device tests · WebDriverAgent") { [weak self] _ in
                    guard let self else { return }
                    navigationController?.pushViewController(RuneTestsController(runner: runner), animated: true)
                },
                UIAction(title: "IPA library and LiveContainer") { [weak self] _ in
                    guard let self, presentedViewController == nil else { return }
                    let library = GuestLibraryController()
                    library.testRunner = runner
                    present(UINavigationController(rootViewController: library), animated: true)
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
