import UIKit
import WebKit

/// Each tab owns a private WebKit store. Only the native Ask button grants
/// access to an origin. The guest never receives Mygent's handlers or assets.
@MainActor
final class GuestBrowserPlugin {
    private var tab: GuestTab?
    private let onTask: () -> Void

    init(onTask: @escaping () -> Void) { self.onTask = onTask }

    func discard() {
        tab?.discard()
        tab = nil
    }

    func handle(_ command: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        let action = command["action"] as? String
        if action == "ping" { reply(["version": 1], nil); return }
        if action == "status" { reply(tab?.status ?? ["open": false], nil); return }
        if action == "stop" {
            discard()
            reply(["open": false], nil)
            return
        }
        guard UIApplication.shared.applicationState == .active else {
            reply(nil, "Open Mygent to use this tab.")
            return
        }
        if action == "launch" && tab == nil {
            tab = GuestTab(host: host, onTask: onTask, close: { [weak self] in
                self?.discard()
            })
        }
        guard let tab else { reply(nil, "Open the browser first."); return }
        switch action {
        case "launch", "show": tab.show()
        case "hide": tab.hide()
        case "pause", "resume":
            // A remote request to resume only reveals the grant UI.
            tab.pause()
            tab.show()
        case "navigate":
            guard let raw = command["url"] as? String, let url = URL(string: raw),
                  GuestTab.origin(url) != nil else { reply(nil, "Enter an HTTPS address."); return }
            tab.visit(url)
        case "snapshot", "click", "type", "scroll":
            tab.observe(command, reply: reply)
            return
        default: reply(nil, "Unsupported browser command."); return
        }
        reply(tab.status, nil)
    }
}

@MainActor
private final class GuestTab: NSObject, WKNavigationDelegate, UITextFieldDelegate {
    private let surface = UIView()
    private let address = UITextField()
    private let control = UIButton(type: .system)
    private let hint = UILabel()
    private let web: WKWebView
    private let onTask: () -> Void
    private let world = WKContentWorld.world(name: "MygentGuest")
    private var grant: String?
    private var snapshot = ""
    private var revision = 0
    private var busy = false

    static func origin(_ url: URL?) -> String? {
        guard let url, url.scheme?.lowercased() == "https", let host = url.host, !host.isEmpty,
              url.user == nil, url.password == nil else { return nil }
        let port = url.port.flatMap { $0 == 443 ? nil : ":\($0)" } ?? ""
        return "https://" + host.lowercased() + port
    }

    var status: [String: Any] {
        let current = Self.origin(web.url)
        return ["open": true, "origin": current ?? "", "visible": !surface.isHidden,
                "granted": grant != nil && grant == current, "paused": grant == nil]
    }

    init(host: UIViewController, onTask: @escaping () -> Void, close: @escaping () -> Void) {
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .nonPersistent()
        config.preferences.javaScriptCanOpenWindowsAutomatically = false
        web = WKWebView(frame: .zero, configuration: config)
        self.onTask = onTask
        super.init()
        web.navigationDelegate = self
        surface.backgroundColor = .systemBackground
        surface.translatesAutoresizingMaskIntoConstraints = false
        surface.accessibilityViewIsModal = true
        host.view.addSubview(surface)
        address.placeholder = "https://"
        address.borderStyle = .roundedRect
        address.keyboardType = .URL
        address.autocapitalizationType = .none
        address.autocorrectionType = .no
        address.returnKeyType = .go
        address.clearButtonMode = .whileEditing
        address.delegate = self
        hint.font = .preferredFont(forTextStyle: .footnote)
        hint.textColor = .secondaryLabel
        hint.numberOfLines = 2
        let back = button("chevron.backward", "Back") { [weak self] in self?.pause(); self?.web.goBack() }
        let forward = button("chevron.forward", "Forward") { [weak self] in self?.pause(); self?.web.goForward() }
        let reload = button("arrow.clockwise", "Reload") { [weak self] in self?.pause(); self?.web.reload() }
        let hide = button("chevron.down", "Back to Mygent") { [weak self] in self?.hide() }
        let end = button("trash", "Close and clear tab", close)
        control.addAction(UIAction { [weak self] _ in self?.handoff() }, for: .touchUpInside)
        let toolbar = UIStackView(arrangedSubviews: [hide, back, forward, reload, control, end])
        toolbar.distribution = .equalSpacing
        let stack = UIStackView(arrangedSubviews: [toolbar, address, hint, web])
        stack.axis = .vertical
        stack.spacing = 6
        stack.translatesAutoresizingMaskIntoConstraints = false
        surface.addSubview(stack)
        let safe = surface.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            surface.topAnchor.constraint(equalTo: host.view.topAnchor),
            surface.bottomAnchor.constraint(equalTo: host.view.bottomAnchor),
            surface.leadingAnchor.constraint(equalTo: host.view.leadingAnchor),
            surface.trailingAnchor.constraint(equalTo: host.view.trailingAnchor),
            stack.topAnchor.constraint(equalTo: safe.topAnchor),
            stack.leadingAnchor.constraint(equalTo: safe.leadingAnchor, constant: 8),
            stack.trailingAnchor.constraint(equalTo: safe.trailingAnchor, constant: -8),
            stack.bottomAnchor.constraint(equalTo: surface.keyboardLayoutGuide.topAnchor),
            toolbar.heightAnchor.constraint(equalToConstant: 44)
        ])
        NotificationCenter.default.addObserver(self, selector: #selector(pause),
            name: UIApplication.didEnterBackgroundNotification, object: nil)
        pause()
    }

    private func button(_ symbol: String, _ label: String, _ action: @escaping () -> Void) -> UIButton {
        let button = UIButton(type: .system)
        button.setImage(UIImage(systemName: symbol), for: .normal)
        button.accessibilityLabel = label
        button.addAction(UIAction { _ in action() }, for: .touchUpInside)
        button.widthAnchor.constraint(greaterThanOrEqualToConstant: 32).isActive = true
        return button
    }

    func show() {
        surface.superview?.endEditing(true)
        surface.isHidden = false
        if web.url == nil { address.becomeFirstResponder() }
    }
    func hide() { surface.endEditing(true); surface.isHidden = true }
    func discard() {
        pause()
        web.navigationDelegate = nil
        web.stopLoading()
        surface.removeFromSuperview()
    }
    @objc func pause() {
        revision += 1
        snapshot = ""
        grant = nil
        control.setTitle("Ask Mygent", for: .normal)
        hint.text = "Private tab · Sign in manually. Closing clears its data."
        web.isUserInteractionEnabled = true
        address.isEnabled = true
    }
    private func handoff() {
        if grant != nil { pause(); return }
        guard !web.isLoading, let site = Self.origin(web.url) else {
            hint.text = "Load an HTTPS site before starting a task."
            return
        }
        grant = site
        web.isUserInteractionEnabled = false
        address.isEnabled = false
        control.setTitle("Take control", for: .normal)
        hint.text = "Agent · View only · " + site
        hide()
        onTask()
    }
    func textFieldShouldReturn(_ textField: UITextField) -> Bool {
        let raw = (textField.text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        guard let url = URL(string: raw.contains("://") ? raw : "https://" + raw),
              Self.origin(url) != nil else { hint.text = "Enter an HTTPS address."; return false }
        visit(url)
        return true
    }
    func visit(_ url: URL) {
        pause()
        show()
        surface.endEditing(true)
        web.load(URLRequest(url: url))
    }
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let frame = action.targetFrame, let site = Self.origin(action.request.url) else {
            decisionHandler(.cancel)
            return
        }
        if frame.isMainFrame {
            revision += 1
            snapshot = ""
            if grant != site { pause() }
        }
        decisionHandler(.allow)
    }
    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        address.text = webView.url?.absoluteString
        if grant != Self.origin(webView.url) { pause() }
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!,
                 withError error: Error) {
        pause()
        hint.text = "Could not load this site."
    }
    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { pause() }

    func observe(_ command: [String: Any], reply: @escaping PluginReply) {
        guard !busy, !web.isLoading, let site = grant, site == Self.origin(web.url),
              let action = command["action"] as? String else {
            reply(nil, "Review the page and choose Ask Mygent.")
            return
        }
        if action == "click" || action == "type" {
            guard !snapshot.isEmpty, let target = command["target"] as? String,
                  target.hasPrefix(snapshot + "-") else { reply(nil, "Observe the page again."); return }
            if action == "type" {
                guard let text = command["text"] as? String, text.utf16.count <= 2000 else {
                    reply(nil, "Invalid text."); return
                }
            }
        } else if action == "scroll" {
            guard let direction = command["direction"] as? String, ["up","down"].contains(direction)
            else { reply(nil, "Invalid direction."); return }
        }
        guard let file = Bundle.main.url(forResource: "page", withExtension: "js"),
              let source = try? String(contentsOf: file, encoding: .utf8) else {
            reply(nil, "Browser tool unavailable."); return
        }
        let version = revision
        busy = true
        snapshot = action == "snapshot" ? UUID().uuidString : ""
        web.callAsyncJavaScript(source + "\nreturn mygentPage(site, snapshot, command);",
            arguments: ["site": site, "snapshot": snapshot, "command": command],
            in: nil, in: world) { [weak self] result in
            guard let self else { reply(nil, "Tab closed."); return }
            self.busy = false
            guard self.grant == site, self.revision == version, Self.origin(self.web.url) == site,
                  case .success(let raw) = result, let value = raw as? [String: Any] else {
                reply(nil, "The page changed."); return
            }
            if let error = value["error"] as? String { reply(nil, error); return }
            var state = self.status
            if action == "snapshot" {
                for key in ["controls", "text", "title"] { state[key] = value[key] }
            }
            reply(state, nil)
        }
    }
}
