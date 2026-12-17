import UIKit

typealias PluginReply = @MainActor @Sendable (Any?, String?) -> Void

/// The only install URL is a specific official release selected by the app.
/// Neither the web client nor a peer can choose an IPA, host or scheme.
@MainActor
enum LiveContainerPlugin {
    static let release = "https://github.com/LiveContainer/LiveContainer/releases/download/3.8.0/LiveContainer.ipa"

    static func handle(_ fields: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        let app = UIApplication.shared
        guard app.applicationState == .active, host.presentedViewController == nil else {
            reply(["error": "Return to Mygent and close other dialogs."], nil)
            return
        }
        let help = fields["op"] as? String == "liveContainerHelp"
        let install = fields["op"] as? String == "liveContainerInstall"
        if fields["op"] as? String == "liveContainerStatus" {
            let found = app.canOpenURL(URL(string: "livecontainer://livecontainer-launch")!)
            let stores = ["sidestore", "altstore"].filter { app.canOpenURL(URL(string: "\($0)://install")!) }
            reply(["available": found, "stores": stores, "message": found
                   ? "A handler for livecontainer:// is available. Verify it is the official app."
                   : (stores.isEmpty ? "No LiveContainer or installer detected. Open the setup guide."
                                     : "LiveContainer is not installed. Choose an installer.")], nil)
            return
        }
        let url: URL
        let message: String
        if install {
            guard fields.count == 2, let store = fields["store"] as? String,
                  ["sidestore", "altstore"].contains(store) else {
                reply(["error": "Choose SideStore or AltStore."], nil)
                return
            }
            var parts = URLComponents()
            parts.scheme = store
            parts.host = "install"
            parts.queryItems = [URLQueryItem(name: "url", value: release)]
            guard let installer = parts.url, app.canOpenURL(installer) else {
                reply(["error": "Installer unavailable. Open the official setup guide."], nil)
                return
            }
            url = installer
            let storeName = store == "sidestore" ? "SideStore" : "AltStore"
            message = "Open \(storeName) to download and sign the official LiveContainer 3.8.0?\n\(release)\nConfirm the installer and source before approving. Installation uses your own signing profile."
        } else if help {
            url = URL(string: "https://livecontainer.github.io/docs/installation")!
            message = "Open the official installation guide at livecontainer.github.io? This does not install an app."
        } else {
            guard let name = fields["name"] as? String, name.utf8.count <= 128,
                  name.range(of: #"\A[A-Za-z0-9_][A-Za-z0-9_ .-]*\.app\z"#,
                             options: .regularExpression) != nil, !name.contains(".."),
                  fields["container"] == nil || fields["container"] is String else {
                reply(["error": "Invalid guest filename."], nil)
                return
            }
            let folder = fields["container"] as? String ?? ""
            var query = [URLQueryItem(name: "bundle-name", value: name)]
            if !folder.isEmpty {
                guard folder.utf8.count <= 128,
                      folder.range(of: #"\A[A-Za-z0-9_][A-Za-z0-9_ .-]*\z"#,
                                   options: .regularExpression) != nil, !folder.contains("..") else {
                    reply(["error": "Invalid data container."], nil)
                    return
                }
                query.append(URLQueryItem(name: "container-folder-name", value: folder))
            }
            var parts = URLComponents()
            parts.scheme = "livecontainer"
            parts.host = "livecontainer-launch"
            parts.queryItems = query
            guard let launch = parts.url, app.canOpenURL(launch) else {
                reply(["error": "LiveContainer is unavailable. Open the official setup guide."], nil)
                return
            }
            url = launch
            message = "Guest \(name)\nData container \(folder.isEmpty ? "default" : folder)\nOnly continue if you trust the installed handler for livecontainer://."
        }
        let prompt = UIAlertController(title: install ? "Install LiveContainer?" : (help ? "Open setup guide?" : "Open LiveContainer?"),
                                       message: message, preferredStyle: .alert)
        prompt.addAction(UIAlertAction(title: "Cancel", style: .cancel) { _ in
            reply(["message": "Cancelled."], nil)
        })
        prompt.addAction(UIAlertAction(title: "Open", style: .default) { _ in
            guard app.applicationState == .active else {
                reply(["error": "Return to Mygent."], nil)
                return
            }
            app.open(url, options: [:]) { accepted in
                if accepted {
                    let next = install ? "Approve signing in the installer. Open LiveContainer to complete setup, then check it here."
                                       : (help ? "Guide opened." : "iOS accepted the link. Check the guest in LiveContainer.")
                    reply(["message": next], nil)
                } else {
                    reply(["error": "iOS could not open the link."], nil)
                }
            }
        })
        host.present(prompt, animated: true)
    }
}
