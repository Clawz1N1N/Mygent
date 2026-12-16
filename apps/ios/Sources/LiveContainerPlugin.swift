import UIKit

typealias PluginReply = @MainActor @Sendable (Any?, String?) -> Void

/// LiveContainer remains its own signed application. Never pass arbitrary URL
/// schemes, open-url parameters, remote content, credentials or install links.
@MainActor
enum LiveContainerPlugin {
    static func handle(_ fields: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        let app = UIApplication.shared
        guard app.applicationState == .active, host.presentedViewController == nil else {
            reply(["error": "Return to Mygent and close other dialogs."], nil)
            return
        }
        let help = fields["op"] as? String == "liveContainerHelp"
        if fields["op"] as? String == "liveContainerStatus" {
            let found = app.canOpenURL(URL(string: "livecontainer://livecontainer-launch")!)
            reply(["available": found, "message": found
                   ? "A handler for livecontainer:// is available. Verify it is the official app."
                   : "No LiveContainer handler detected. See the official setup guide."], nil)
            return
        }
        let url: URL
        let message: String
        if help {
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
        let prompt = UIAlertController(title: help ? "Open setup guide?" : "Open LiveContainer?",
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
                    reply(["message": help ? "Guide opened." : "iOS accepted the link. Check the guest in LiveContainer."], nil)
                } else {
                    reply(["error": "iOS could not open the link."], nil)
                }
            }
        })
        host.present(prompt, animated: true)
    }
}
