import Foundation
import WebKit

// The scheme never falls through to a network request or a filesystem URL.
final class LocalAssets: NSObject, WKURLSchemeHandler {
    static let start = URL(string: "mygent://localhost/index.html")!
    private let types = [
        "html": "text/html; charset=utf-8", "css": "text/css; charset=utf-8",
        "js": "text/javascript; charset=utf-8", "mjs": "text/javascript; charset=utf-8",
        "wasm": "application/wasm", "json": "application/json", "svg": "image/svg+xml",
        "webmanifest": "application/manifest+json", "png": "image/png",
        "woff2": "font/woff2", "txt": "text/plain; charset=utf-8"
    ]

    static func local(_ url: URL) -> Bool {
        url.scheme == start.scheme && url.host == start.host && url.port == nil
            && url.user == nil && url.password == nil
    }

    func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
        guard let url = task.request.url, Self.local(url), task.request.httpMethod == "GET",
              let mime = types[url.pathExtension],
              let root = Bundle.main.resourceURL?.appendingPathComponent("web", isDirectory: true)
        else {
            task.didFailWithError(URLError(.unsupportedURL))
            return
        }
        let path = url.path(percentEncoded: false)
        guard path.range(of: #"^/[A-Za-z0-9_./-]+$"#, options: .regularExpression) != nil,
              !path.contains("..") else {
            task.didFailWithError(URLError(.badURL))
            return
        }
        let file = root.appendingPathComponent(String(path.dropFirst())).resolvingSymlinksInPath()
        guard file.path.hasPrefix(root.resolvingSymlinksInPath().path + "/"),
              let bytes = try? Data(contentsOf: file, options: .mappedIfSafe),
              let response = HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
                  headerFields: [
                      "Content-Type": mime, "Content-Length": String(bytes.count),
                      "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff",
                      "Content-Security-Policy": "frame-src 'none'; frame-ancestors 'none'"
                  ]) else {
            task.didFailWithError(URLError(.fileDoesNotExist))
            return
        }
        task.didReceive(response)
        task.didReceive(bytes)
        task.didFinish()
    }

    // Each small bundled asset completes synchronously on WebKit's callback queue.
    func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}
