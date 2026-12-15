import UIKit
import WebKit

@main
final class AppDelegate: UIResponder, UIApplicationDelegate {
    var window: UIWindow?

    func application(_ application: UIApplication,
                     didFinishLaunchingWithOptions options: [UIApplication.LaunchOptionsKey: Any]?) -> Bool {
        let window = UIWindow(frame: UIScreen.main.bounds)
        window.rootViewController = MygentController()
        window.makeKeyAndVisible()
        self.window = window
        return true
    }
}

private final class ExportHandler: NSObject, WKScriptMessageHandler {
    weak var controller: MygentController?

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage) {
        guard message.name == "mygentSave", message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, LocalAssets.local(url),
              url.path == LocalAssets.start.path,
              let fields = message.body as? [String: String],
              let name = fields["filename"], let text = fields["text"] else { return }
        controller?.save(name, text)
    }
}

private final class DeviceHandler: NSObject, WKScriptMessageHandlerWithReply {
    weak var controller: MygentController?

    func userContentController(_ userContentController: WKUserContentController,
                               didReceive message: WKScriptMessage,
                               replyHandler: @escaping @MainActor @Sendable (Any?, String?) -> Void) {
        guard let controller, message.name == "mygentDevice", message.frameInfo.isMainFrame,
              let url = message.frameInfo.request.url, LocalAssets.local(url),
              url.path == LocalAssets.start.path, let fields = message.body as? [String: Any]
        else { replyHandler(nil, "Невідоме джерело"); return }
        replyHandler(controller.device(fields), nil)
    }
}

final class MygentController: UIViewController, WKNavigationDelegate, WKUIDelegate, UIDocumentPickerDelegate {
    private var web: WKWebView!
    private var exportDirectory: URL?
    private let models = ModelTransfer()

    override func viewDidLoad() {
        super.viewDidLoad()
        view.backgroundColor = .systemBackground
        let config = WKWebViewConfiguration()
        config.websiteDataStore = .default()
        config.applicationNameForUserAgent = "MygentIOS/1"
        config.setURLSchemeHandler(LocalAssets(), forURLScheme: "mygent")
        let handler = ExportHandler()
        handler.controller = self
        config.userContentController.add(handler, name: "mygentSave")
        let device = DeviceHandler()
        device.controller = self
        config.userContentController.addScriptMessageHandler(device, contentWorld: .page, name: "mygentDevice")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        web.translatesAutoresizingMaskIntoConstraints = false
        web.scrollView.contentInsetAdjustmentBehavior = .never
        view.addSubview(web)
        let safe = view.safeAreaLayoutGuide
        NSLayoutConstraint.activate([
            web.leadingAnchor.constraint(equalTo: safe.leadingAnchor),
            web.trailingAnchor.constraint(equalTo: safe.trailingAnchor),
            web.topAnchor.constraint(equalTo: safe.topAnchor),
            web.bottomAnchor.constraint(equalTo: safe.bottomAnchor)
        ])
        web.load(URLRequest(url: LocalAssets.start))
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard action.targetFrame?.isMainFrame == true, let url = action.request.url,
              LocalAssets.local(url), url.path == LocalAssets.start.path else {
            decisionHandler(.cancel)
            return
        }
        decisionHandler(.allow)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        webView.load(URLRequest(url: LocalAssets.start))
    }

    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard type == .microphone, frame.isMainFrame, let page = frame.request.url,
              LocalAssets.local(page), page.path == LocalAssets.start.path,
              UIApplication.shared.applicationState == .active else {
            decisionHandler(.deny)
            return
        }
        decisionHandler(.prompt)
    }

    fileprivate func device(_ fields: [String: Any]) -> [String: Any] {
        guard let op = fields["op"] as? String, UIApplication.shared.applicationState == .active
        else { return ["error": "Поверніться до Mygent"] }
        switch op {
        case "probe":
            let device = UIDevice.current
            let previous = device.isBatteryMonitoringEnabled
            device.isBatteryMonitoringEnabled = true
            let battery = Int((device.batteryLevel * 100).rounded())
            device.isBatteryMonitoringEnabled = previous
            let folder = FileManager.default.temporaryDirectory
            let free = try? folder.resourceValues(forKeys: [.volumeAvailableCapacityKey])
            return ["system": "\(device.systemName) \(device.systemVersion)",
                    "uid": Int(geteuid()), "environment": Self.environment(),
                    "ram": ProcessInfo.processInfo.physicalMemory, "free": free?.volumeAvailableCapacity ?? 0,
                    "battery": battery, "active": models.active, "status": models.progress]
        case "download":
            if let error = models.start(fields) { return ["error": error] }
            return ["message": "Завантажую у Файли → На пристрої → Mygent. Тримайте застосунок відкритим."]
        case "cancel":
            models.cancel()
        case "settings":
            if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
        case "share":
            guard presentedViewController == nil, let text = fields["text"] as? String,
                  !text.isEmpty, text.utf8.count <= 16000 else { return ["error": "Перевірте текст"] }
            let sheet = UIActivityViewController(activityItems: [text], applicationActivities: nil)
            sheet.popoverPresentationController?.sourceView = web
            sheet.popoverPresentationController?.sourceRect = CGRect(x: web.bounds.midX, y: web.bounds.midY,
                                                                     width: 1, height: 1)
            present(sheet, animated: true)
        case "capture":
            guard presentedViewController == nil else { return ["error": "Закрийте діалог"] }
            web.takeSnapshot(with: nil) { [weak self] image, _ in
                guard let self, let image, self.presentedViewController == nil,
                      UIApplication.shared.applicationState == .active else {
                    self?.notice("Знімок недоступний")
                    return
                }
                self.preview(image)
            }
        default: return ["error": "Невідома дія"]
        }
        return [:]
    }

    private static func environment() -> String {
        #if targetEnvironment(simulator)
        return "Симулятор"
        #else
        let files = FileManager.default
        var markers = [String]()
        if files.isReadableFile(atPath: "/var/jb/usr/bin/dpkg") { markers.append("rootless") }
        if files.isReadableFile(atPath: "/usr/bin/dpkg") { markers.append("rootful") }
        if markers.isEmpty { return "Стандартні API · ознак rootless/rootful не видно" }
        return "Видимі ознаки " + markers.joined(separator: ", ") + " · права не підтверджено"
        #endif
    }

    private func preview(_ image: UIImage) {
        let viewer = UIViewController()
        let picture = UIImageView(image: image)
        picture.contentMode = .scaleAspectFit
        picture.backgroundColor = .systemBackground
        viewer.view = picture
        viewer.title = "Знімок Mygent"
        viewer.navigationItem.leftBarButtonItem = UIBarButtonItem(systemItem: .cancel,
            primaryAction: UIAction { [weak viewer] _ in viewer?.dismiss(animated: true) })
        viewer.navigationItem.rightBarButtonItem = UIBarButtonItem(systemItem: .save,
            primaryAction: UIAction { [weak self, weak viewer] _ in
                viewer?.dismiss(animated: true) {
                    guard let data = image.pngData() else { self?.notice("Знімок недоступний"); return }
                    self?.exportFile("mygent.png", data)
                }
            })
        let open = UIBarButtonItem(title: "Відкрити в Mygent",
            primaryAction: UIAction { [weak self, weak viewer] _ in
                viewer?.dismiss(animated: true) { self?.openFrame(image) }
            })
        viewer.toolbarItems = [.flexibleSpace(), open, .flexibleSpace()]
        let navigation = UINavigationController(rootViewController: viewer)
        navigation.setToolbarHidden(false, animated: false)
        present(navigation, animated: true)
    }

    private func openFrame(_ image: UIImage) {
        guard UIApplication.shared.applicationState == .active, let page = web.url,
              LocalAssets.local(page), page.path == LocalAssets.start.path else { return }
        let scale = min(image.scale, 1600 / max(image.size.width, image.size.height))
        let size = CGSize(width: image.size.width * scale, height: image.size.height * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let rendered = UIGraphicsImageRenderer(size: size, format: format).image { _ in
            image.draw(in: CGRect(origin: .zero, size: size))
        }
        guard let data = rendered.jpegData(compressionQuality: 0.85), data.count <= 3_700_000
        else { notice("Не вдалося підготувати знімок"); return }
        let url = "data:image/jpeg;base64," + data.base64EncodedString()
        web.callAsyncJavaScript("window.dispatchEvent(new CustomEvent('mygent:screen', {detail: {url}}))",
                                arguments: ["url": url], in: nil, in: .page) { [weak self] result in
            if case .failure = result { self?.notice("Знімок недоступний") }
        }
    }

    func save(_ filename: String, _ text: String) {
        guard presentedViewController == nil, exportDirectory == nil else { return }
        guard text.utf8.count <= 16 * 1024 * 1024 else {
            notice("Експорт перевищує 16 МіБ")
            return
        }
        let name = String(filename.prefix(120))
        guard name.range(of: #"^[\p{L}\p{N}_][\p{L}\p{N}_ .-]*$"#, options: .regularExpression) != nil
        else { notice("Некоректна назва файлу"); return }
        exportFile(name, Data(text.utf8))
    }

    private func exportFile(_ name: String, _ data: Data) {
        guard presentedViewController == nil, exportDirectory == nil else { return }
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        do {
            try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
            exportDirectory = folder
            let file = folder.appendingPathComponent(name)
            try data.write(to: file, options: [.atomic, .completeFileProtection])
            let picker = UIDocumentPickerViewController(forExporting: [file], asCopy: true)
            picker.delegate = self
            present(picker, animated: true)
        } catch {
            cleanExport()
            notice("Не вдалося підготувати файл")
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) { cleanExport() }
    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        cleanExport()
    }

    private func cleanExport() {
        if let folder = exportDirectory { try? FileManager.default.removeItem(at: folder) }
        exportDirectory = nil
    }

    private func notice(_ text: String, done: @escaping () -> Void = {}) {
        guard presentedViewController == nil else { done(); return }
        let alert = UIAlertController(title: "Mygent", message: text, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in done() })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        notice(message, done: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        guard presentedViewController == nil else { completionHandler(false); return }
        let alert = UIAlertController(title: "Mygent", message: message, preferredStyle: .alert)
        alert.addAction(UIAlertAction(title: "Скасувати", style: .cancel) { _ in completionHandler(false) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { _ in completionHandler(true) })
        present(alert, animated: true)
    }

    func webView(_ webView: WKWebView, runJavaScriptTextInputPanelWithPrompt prompt: String,
                 defaultText: String?, initiatedByFrame frame: WKFrameInfo,
                 completionHandler: @escaping (String?) -> Void) {
        guard presentedViewController == nil else { completionHandler(nil); return }
        let alert = UIAlertController(title: "Mygent", message: prompt, preferredStyle: .alert)
        alert.addTextField { $0.text = defaultText }
        alert.addAction(UIAlertAction(title: "Скасувати", style: .cancel) { _ in completionHandler(nil) })
        alert.addAction(UIAlertAction(title: "OK", style: .default) { [weak alert] _ in
            completionHandler(alert?.textFields?.first?.text)
        })
        present(alert, animated: true)
    }
}
