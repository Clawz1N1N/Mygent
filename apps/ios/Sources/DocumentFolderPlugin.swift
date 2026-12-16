import UIKit
import UniformTypeIdentifiers
import Darwin

/// One folder grant per web view. There is no bookmark, URL or raw path in
/// browser state. Changing folders invalidates the preceding selection.
@MainActor
final class DocumentFolderPlugin: NSObject, UIDocumentPickerDelegate {
    private var selected: URL?
    private var token: String?
    private var pendingPicker: PluginReply?
    private var busy = false

    func revoke() {
        selected = nil
        token = nil
    }

    func handle(_ fields: [String: Any], from host: UIViewController, reply: @escaping PluginReply) {
        guard let action = fields["action"] as? String else { reply(["error": "Missing file operation."], nil); return }
        if action == "close" {
            if let id = fields["token"] as? String, id == token { revoke() }
            reply([String: Any](), nil)
            return
        }
        guard UIApplication.shared.applicationState == .active,
              action != "select" || host.presentedViewController == nil,
              !busy, pendingPicker == nil else { reply(["error": "Return to Mygent and wait for other file actions."], nil); return }
        if action == "select" {
            pendingPicker = reply
            let picker = UIDocumentPickerViewController(forOpeningContentTypes: [.folder], asCopy: false)
            picker.allowsMultipleSelection = false
            picker.delegate = self
            host.present(picker, animated: true)
            return
        }
        guard let root = selected, let id = fields["token"] as? String, id == token,
              let path = fields["path"] as? String else { reply(["error": "Choose the folder again."], nil); return }
        let operation = FolderOperation(action: action, path: path, text: fields["text"] as? String,
                                        prior: fields["expected"] as? String, create: fields["expected"] is NSNull)
        busy = true
        Task {
            let result = await Task.detached(priority: .userInitiated) { operation.run(in: root) }.value
            busy = false
            guard token == id else { reply(["error": "Folder grant changed. Check the file before retrying."], nil); return }
            reply(result.payload, nil)
        }
    }

    func documentPickerWasCancelled(_ controller: UIDocumentPickerViewController) {
        let reply = pendingPicker
        pendingPicker = nil
        reply?(["cancelled": true], nil)
    }

    func documentPicker(_ controller: UIDocumentPickerViewController, didPickDocumentsAt urls: [URL]) {
        guard let reply = pendingPicker else { return }
        pendingPicker = nil
        guard urls.count == 1, let root = urls.first, root.isFileURL,
              root.startAccessingSecurityScopedResource() else {
            reply(["error": "This provider did not grant folder access. Choose a folder in Files."], nil)
            return
        }
        root.stopAccessingSecurityScopedResource()
        let id = UUID().uuidString
        selected = root
        token = id
        reply(["token": id, "name": root.lastPathComponent], nil)
    }
}

private enum FolderResponse: Sendable {
    case ok, missing, failed(String), listing([String]), content(String), saved(Int)
    var payload: [String: Any] {
        switch self {
        case .ok: return ["ok": true]
        case .missing: return ["missing": true]
        case .failed(let error): return ["error": error]
        case .listing(let entries): return ["entries": entries]
        case .content(let text): return ["text": text]
        case .saved(let bytes): return ["bytes": bytes]
        }
    }
}

private enum FolderProblem: Error {
    case unsafe, missing, changed, text, tooMany
}

private struct FolderOperation: Sendable {
    let action: String
    let path: String
    let text: String?
    let prior: String?
    let create: Bool
    static let max = 1_048_576

    private func valid(_ part: String) -> Bool {
        !part.isEmpty && part.utf8.count <= 255 && !part.hasSuffix(".") && !part.hasSuffix(" ") &&
        part.rangeOfCharacter(from: CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))) == nil
    }

    func run(in root: URL) -> FolderResponse {
        let parts = path == "/" ? [] : path.dropFirst().split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        let directory = ["list","folder","mkdir"].contains(action)
        guard path.hasPrefix("/"), path.utf8.count <= 4096, parts.count <= 64, parts.allSatisfy(valid),
              directory || (!parts.isEmpty && ["read","write","remove"].contains(action)) else {
            return .failed("Invalid folder operation or path.")
        }
        guard root.startAccessingSecurityScopedResource() else { return .failed("Folder access ended. Select it again.") }
        defer { root.stopAccessingSecurityScopedResource() }
        let coordinator = NSFileCoordinator()
        var result: FolderResponse = .failed("File provider unavailable. Download the folder locally and try again.")
        var error: NSError?
        func access(_ location: URL) {
            do { result = try perform(root: location, parts: parts, directory: directory) }
            catch FolderProblem.unsafe { result = .failed("Only regular files and folders in this location are supported.") }
            catch FolderProblem.missing { result = .missing }
            catch FolderProblem.changed { result = .failed("File changed or already exists. Reopen it before writing.") }
            catch FolderProblem.text { result = .failed("Expected a UTF-8 text file up to 1 MiB.") }
            catch FolderProblem.tooMany { result = .failed("Directory has over 2,000 entries.") }
            catch { result = .failed("Could not complete the file operation. Check Files and the folder permissions.") }
        }
        if ["write","remove","mkdir"].contains(action) {
            coordinator.coordinate(writingItemAt: root, options: [], error: &error, byAccessor: access)
        } else {
            coordinator.coordinate(readingItemAt: root, options: [], error: &error, byAccessor: access)
        }
        return result
    }

    private func kind(_ url: URL) throws -> FileAttributeType? {
        var info = stat()
        if lstat(url.path, &info) != 0 {
            if errno == ENOENT { return nil }
            throw FolderProblem.unsafe
        }
        let type = info.st_mode & mode_t(S_IFMT)
        if type == mode_t(S_IFDIR) { return .typeDirectory }
        if type == mode_t(S_IFREG), info.st_nlink == 1 { return .typeRegular }
        throw FolderProblem.unsafe
    }

    private func contents(_ url: URL) throws -> Data {
        let fd = open(url.path, O_RDONLY | O_NOFOLLOW | O_NONBLOCK | O_CLOEXEC)
        guard fd >= 0 else { throw FolderProblem.unsafe }
        let handle = FileHandle(fileDescriptor: fd, closeOnDealloc: true)
        defer { try? handle.close() }
        var info = stat()
        guard fstat(fd, &info) == 0, info.st_mode & mode_t(S_IFMT) == mode_t(S_IFREG),
              info.st_nlink == 1, info.st_size <= Self.max else { throw FolderProblem.text }
        let data = try handle.read(upToCount: Self.max + 1) ?? Data()
        guard data.count == info.st_size, data.count <= Self.max, !data.contains(0) else { throw FolderProblem.text }
        return data
    }

    private func perform(root: URL, parts: [String], directory: Bool) throws -> FolderResponse {
        let fm = FileManager.default
        var folder = root
        guard try kind(folder) == .typeDirectory else { throw FolderProblem.unsafe }
        for component in parts.prefix(directory ? parts.count : parts.count - 1) {
            folder.appendPathComponent(component, isDirectory: true)
            if try kind(folder) == nil, action == "mkdir" {
                try fm.createDirectory(at: folder, withIntermediateDirectories: false)
            }
            guard try kind(folder) == .typeDirectory else { throw FolderProblem.unsafe }
        }
        if action == "list" {
            var entries: [String] = []
            guard let files = fm.enumerator(at: folder, includingPropertiesForKeys: [],
                                            options: [.skipsSubdirectoryDescendants]) else { throw FolderProblem.unsafe }
            for case let item as URL in files {
                let name = item.lastPathComponent
                guard valid(name), let type = try? kind(item) else { continue }
                guard entries.count < 2000 else { throw FolderProblem.tooMany }
                entries.append(name + (type == .typeDirectory ? "/" : ""))
            }
            return .listing(entries)
        }
        guard !directory, let name = parts.last else { return .ok }
        let file = folder.appendingPathComponent(name, isDirectory: false)
        let type = try kind(file)
        if action == "remove" {
            guard let type else { throw FolderProblem.missing }
            // Never recursively delete a directory, even if it changes after review.
            let result = type == .typeDirectory ? rmdir(file.path) : unlink(file.path)
            return result == 0 ? .ok : .failed("Could not remove the item. A folder must be empty.")
        }
        if action == "read" {
            guard type != nil else { throw FolderProblem.missing }
            guard type == .typeRegular, let value = String(data: try contents(file), encoding: .utf8)
            else { throw FolderProblem.text }
            return .content(value)
        }
        guard let text, text.utf8.count <= Self.max, !text.utf8.contains(0) else { throw FolderProblem.text }
        let data = Data(text.utf8)
        if create {
            guard type == nil else { throw FolderProblem.changed }
            try data.write(to: file, options: .withoutOverwriting)
        } else {
            guard type == .typeRegular, let prior, try contents(file) == Data(prior.utf8) else { throw FolderProblem.changed }
            try data.write(to: file, options: .atomic)
        }
        guard try contents(file) == data else { throw FolderProblem.changed }
        return .saved(data.count)
    }
}
