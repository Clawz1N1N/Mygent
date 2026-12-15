import Foundation
import CryptoKit

// One foreground URLSession transfer. No response bytes or cookies pass through WebKit.
final class ModelTransfer: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
    private var task: URLSessionDownloadTask?
    private var status = ""
    private var name = ""
    private var checking = false

    var active: Bool { task != nil }
    var progress: String {
        guard let task else { return status }
        if checking { return "Checking GGUF and SHA-256…" }
        return "\(name) · \(task.countOfBytesReceived / 1048576) MiB"
    }

    func start(_ fields: [String: Any]) -> String? {
        guard !active else { return "Wait for the current download to finish" }
        let pattern = #"\Ahttps://huggingface\.co/[A-Za-z0-9_-][A-Za-z0-9_.+-]*/[A-Za-z0-9_-][A-Za-z0-9_.+-]*/resolve/[a-f0-9]{40}/([A-Za-z0-9_-](?:[A-Za-z0-9_.-]|%2B)*/)*[A-Za-z0-9_-](?:[A-Za-z0-9_.-]|%2B)*\.(?i:gguf)\z"#
        guard let raw = fields["url"] as? String, raw.utf8.count <= 1024,
              raw.range(of: pattern, options: .regularExpression) != nil,
              !raw.contains("/../"), !raw.contains("/./"),
              let url = URL(string: raw), url.lastPathComponent.count <= 200,
              let sha = fields["sha256"] as? String,
              sha.range(of: #"\A[a-f0-9]{64}\z"#, options: .regularExpression) != nil,
              let size = fields["bytes"] as? NSNumber, size.int64Value >= 24
        else { return "Invalid GGUF metadata" }
        let filename = url.lastPathComponent
        name = filename
        let config = URLSessionConfiguration.ephemeral
        config.httpShouldSetCookies = false
        config.urlCredentialStorage = nil
        config.urlCache = nil
        let session = URLSession(configuration: config, delegate: self, delegateQueue: nil)
        let job = session.downloadTask(with: url) { [weak self] path, response, error in
            guard let self else { return }
            var result = "File not saved. Check storage, connection, GGUF size and SHA-256."
            if (error as? URLError)?.code == .cancelled {
                result = "Download canceled"
            } else if error == nil, let path, (response as? HTTPURLResponse)?.statusCode == 200 {
                DispatchQueue.main.async { self.checking = true }
                do {
                    try Self.verify(path, sha: sha, size: size.int64Value)
                    let manager = FileManager.default
                    let folder = try manager.url(for: .documentDirectory, in: .userDomainMask,
                                                 appropriateFor: nil, create: true)
                    var target = folder.appendingPathComponent(filename)
                    // Never replace a user's existing document.
                    if manager.fileExists(atPath: target.path) {
                        result = "File already exists in Files: \(filename)"
                    } else {
                        try manager.moveItem(at: path, to: target)
                        var values = URLResourceValues()
                        values.isExcludedFromBackup = true
                        try? target.setResourceValues(values)
                        result = "Files → On My Device → Mygent → \(filename)"
                    }
                } catch { /* present a local failure without exposing the signed CDN URL */ }
            }
            let message = result
            DispatchQueue.main.async {
                self.status = message
                self.checking = false
                self.task = nil
            }
        }
        task = job
        job.resume()
        session.finishTasksAndInvalidate()
        return nil
    }

    func cancel() {
        if !checking { task?.cancel() }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                    completionHandler: @escaping (URLRequest?) -> Void) {
        guard let url = request.url, url.scheme == "https", url.port == nil,
              url.user == nil, url.password == nil, let host = url.host?.lowercased(),
              host == "huggingface.co" || host.hasSuffix(".huggingface.co") || host.hasSuffix(".hf.co")
        else { completionHandler(nil); return }
        completionHandler(request)
    }

    private static func verify(_ path: URL, sha: String, size: Int64) throws {
        let file = try FileHandle(forReadingFrom: path)
        defer { try? file.close() }
        var digest = SHA256()
        var count: Int64 = 0
        while let chunk = try autoreleasepool(invoking: { try file.read(upToCount: 262144) }),
              !chunk.isEmpty {
            if count == 0 && !chunk.starts(with: "GGUF".utf8) { throw URLError(.cannotDecodeContentData) }
            count += Int64(chunk.count)
            digest.update(data: chunk)
        }
        let actual = digest.finalize().map { String(format: "%02x", $0) }.joined()
        guard count >= 24, count == size, sha == actual
        else { throw URLError(.cannotDecodeContentData) }
    }
}
