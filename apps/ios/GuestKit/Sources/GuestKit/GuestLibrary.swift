import Foundation
import ZIPFoundation

public enum GuestError: LocalizedError {
    case package, manifest, file, missing, staleShortcut, duplicateShortcut

    public var errorDescription: String? {
        switch self {
        case .package: return "Choose a single-app IPA up to 2 GiB with a readable executable entry."
        case .manifest: return "The package has an invalid or oversized Info.plist."
        case .file: return "Choose a regular test file up to 128 MiB."
        case .missing: return "The selected profile no longer exists."
        case .staleShortcut: return "This shortcut changed or was removed. Reopen the library and review the current guest."
        case .duplicateShortcut: return "This guest and data folder already have a shortcut. The original link is unchanged."
        }
    }
}

public struct GuestProfile: Codable, Sendable {
    public let id: UUID
    public let title: String
    public let bundle: String
    public let version: String
    public let build: String
    public let minimumOS: String
    public let executable: String
    public let appFilename: String?
    public let hasCodeResources: Bool
    public let hasProvisioningFile: Bool
    public let created: Date

    /// LiveContainer 3.8 names first installs after the bundle identifier.
    /// Existing guests and additional copies can have a different name.
    public var suggestedGuestName: String? {
        GuestLaunch(name: bundle + ".app")?.name
    }

    // No untrusted archive path is ever joined to a filesystem path. Only the root
    // app's metadata is decompressed, with a bound independent of the ZIP headers.
    static func inspect(_ ipa: URL, id: UUID) throws -> Self {
        let archive = try Archive(url: ipa, accessMode: .read)
        var manifest: Entry?
        var entries = Set<String>()
        for (index, entry) in archive.enumerated() {
            guard index < 100_000 else { throw GuestError.package }
            let path = entry.path
            let parts = path.components(separatedBy: "/")
            guard parts.count >= 3, parts[0] == "Payload", parts[1].hasSuffix(".app"),
                  parts.count == 3 || (parts.count == 4 && parts[2] == "_CodeSignature") else { continue }
            guard path.utf8.count <= 1024, entries.count < 16_384,
                  entries.insert(path).inserted else { throw GuestError.package }
            if entry.type != .file || entry.uncompressedSize == 0 {
                entries.remove(path)
                continue
            }
            if parts.count == 3 && parts[2] == "Info.plist" {
                guard manifest == nil else { throw GuestError.package }
                manifest = entry
            }
        }
        let limit = 1_048_576
        guard let manifest, manifest.uncompressedSize <= UInt64(limit),
              manifest.compressedSize <= UInt64(2 * limit) else { throw GuestError.manifest }
        var data = Data()
        let crc = try archive.extract(manifest, bufferSize: Int(16_384)) { chunk in
            guard chunk.count <= limit - data.count else { throw GuestError.manifest }
            data.append(chunk)
        }
        guard UInt64(data.count) == manifest.uncompressedSize, crc == manifest.checksum,
              let info = try PropertyListSerialization.propertyList(from: data, options: [], format: nil)
                as? [String: Any], info["CFBundlePackageType"] as? String == "APPL"
        else { throw GuestError.manifest }
        func field(_ key: String) -> String? {
            guard let value = info[key] as? String, !value.isEmpty, value.utf8.count <= 256,
                  value.rangeOfCharacter(from: .controlCharacters) == nil else { return nil }
            return value
        }
        guard let bundle = field("CFBundleIdentifier"),
              bundle.range(of: #"^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+$"#, options: .regularExpression) != nil,
              let executable = field("CFBundleExecutable"), !executable.contains("/"),
              !executable.contains("\\"), ![".", "..", "Info.plist"].contains(executable)
        else { throw GuestError.manifest }
        let prefix = String(manifest.path.dropLast("Info.plist".count))
        guard entries.contains(prefix + executable) else { throw GuestError.package }
        return Self(id: id, title: field("CFBundleDisplayName") ?? field("CFBundleName") ?? bundle,
                    bundle: bundle, version: field("CFBundleShortVersionString") ?? "—",
                    build: field("CFBundleVersion") ?? "—", minimumOS: field("MinimumOSVersion") ?? "—",
                    executable: executable, appFilename: GuestLaunch(name: manifest.path.components(separatedBy: "/")[1])?.name,
                    hasCodeResources: entries.contains(prefix + "_CodeSignature/CodeResources"),
                    hasProvisioningFile: entries.contains(prefix + "embedded.mobileprovision"),
                    created: Date())
    }
}

/// One private directory per import, even for two versions of the same app.
/// These are Mygent test fixtures, never the installed app's sandbox.
public actor GuestLibrary {
    private let root: URL
    private let fm = FileManager.default
    public init(root: URL) { self.root = root }
    private func directory(_ id: UUID) -> URL { root.appendingPathComponent(id.uuidString) }

    public func profiles() throws -> [GuestProfile] {
        if !fm.fileExists(atPath: root.path) { return [] }
        return try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .compactMap { url -> GuestProfile? in
                guard let id = UUID(uuidString: url.lastPathComponent),
                      let data = try? Data(contentsOf: url.appendingPathComponent("profile.json")),
                      let item = try? JSONDecoder().decode(GuestProfile.self, from: data), item.id == id
                else { return nil }
                return item
            }.sorted { $0.created > $1.created }
    }

    private func validate(_ pickerURL: URL, ipa: Bool) throws {
        guard pickerURL.isFileURL else { throw GuestError.file }
        let values = try pickerURL.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, size <= (ipa ? 2048 : 128) * 1024 * 1024
        else { throw ipa ? GuestError.package : GuestError.file }
    }

    /// Inspect the document picker's private temporary copy. No persistent
    /// profile, launch link or file permission is created by this operation.
    public func inspectForHandoff(_ selected: URL) throws -> GuestProfile {
        guard selected.pathExtension.lowercased() == "ipa" else { throw GuestError.package }
        try validate(selected, ipa: true)
        return try GuestProfile.inspect(selected, id: UUID())
    }

    private func copy(_ pickerURL: URL, to destination: URL, ipa: Bool) throws {
        let access = pickerURL.startAccessingSecurityScopedResource()
        defer { if access { pickerURL.stopAccessingSecurityScopedResource() } }
        try validate(pickerURL, ipa: ipa)
        try fm.copyItem(at: pickerURL, to: destination)
    }

    private func prepareRoot() throws {
        var privateRoot = root
        try fm.createDirectory(at: root, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try privateRoot.setResourceValues(values)
    }

    // A shortcut is independent of an IPA profile. Only persist canonical,
    // validated app and container names, never a pasted callback or test plan.
    public struct Shortcut: Sendable {
        public let id: UUID
        public let target: GuestLaunch
    }

    private func shortcutURL(_ id: UUID) -> URL {
        root.appendingPathComponent(id.uuidString + ".url")
    }

    public func shortcuts() throws -> [Shortcut] {
        guard fm.fileExists(atPath: root.path) else { return [] }
        return try fm.contentsOfDirectory(at: root, includingPropertiesForKeys: nil)
            .compactMap { url -> Shortcut? in
                guard url.pathExtension == "url",
                      let id = UUID(uuidString: url.deletingPathExtension().lastPathComponent),
                      url.lastPathComponent == id.uuidString + ".url",
                      let target = try? readLink(url) else { return nil }
                return Shortcut(id: id, target: target)
            }.sorted { ($0.target.name, $0.target.container) < ($1.target.name, $1.target.container) }
    }

    @discardableResult
    public func linkInstalled(_ guest: GuestLaunch) throws -> UUID {
        try prepareRoot()
        if let existing = try shortcuts().first(where: { $0.target == guest }) { return existing.id }
        let id = UUID()
        guard let link = guest.url else { throw GuestError.file }
        try link.absoluteString.write(to: shortcutURL(id), atomically: true, encoding: .utf8)
        return id
    }

    /// Edit the reviewed link in place. Never recreate a deleted link or merge
    /// two test environments if another scene changed the library meanwhile.
    public func updateShortcut(_ original: Shortcut, to guest: GuestLaunch) throws {
        let url = shortcutURL(original.id)
        guard try readLink(url) == original.target else { throw GuestError.staleShortcut }
        guard guest != original.target else { return }
        guard !(try shortcuts()).contains(where: { $0.target == guest }) else { throw GuestError.duplicateShortcut }
        guard let link = guest.url else { throw GuestError.file }
        try link.absoluteString.write(to: url, atomically: true, encoding: .utf8)
    }

    public func forgetShortcut(_ id: UUID, expected: GuestLaunch? = nil) throws {
        let url = shortcutURL(id)
        guard let target = try readLink(url) else { return }
        if let expected, target != expected { throw GuestError.staleShortcut }
        try fm.removeItem(at: url)
    }

    public func importPackage(_ selected: URL) throws -> GuestProfile {
        guard selected.pathExtension.lowercased() == "ipa" else { throw GuestError.package }
        try prepareRoot()
        let id = UUID()
        let stage = root.appendingPathComponent(".import-\(id.uuidString)")
        try fm.createDirectory(at: stage, withIntermediateDirectories: false)
        defer { try? fm.removeItem(at: stage) }
        let ipa = stage.appendingPathComponent("Guest.ipa")
        try copy(selected, to: ipa, ipa: true)
        let item = try GuestProfile.inspect(ipa, id: id)
        try JSONEncoder().encode(item).write(to: stage.appendingPathComponent("profile.json"))
        try fm.createDirectory(at: stage.appendingPathComponent("Files"), withIntermediateDirectories: false)
        try fm.moveItem(at: stage, to: directory(id))
        return item
    }

    public func package(_ id: UUID) -> URL { directory(id).appendingPathComponent("Guest.ipa") }
    // Only a linked target can address this data. IPA files and user-managed
    // fixtures are separate and never supply an executable or snapshot path.
    private func stateFile(_ id: UUID, scene: String) throws -> URL {
        guard fm.fileExists(atPath: package(id).path) else { throw GuestError.missing }
        guard scene.range(of: #"\A[a-z0-9-]{1,64}\z"#, options: .regularExpression) != nil
        else { throw GuestError.file }
        return directory(id).appendingPathComponent("state-\(scene).json")
    }
    public func session(_ id: UUID, scene: String) throws -> Data? {
        let url = try stateFile(id, scene: scene)
        guard fm.fileExists(atPath: url.path) else { return nil }
        let values = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard values.isRegularFile == true, values.isSymbolicLink != true,
              let size = values.fileSize, size <= 6 * 1024 * 1024 else { throw GuestError.file }
        return try Data(contentsOf: url)
    }
    public func saveSession(_ data: Data, profile id: UUID, scene: String) throws {
        let url = try stateFile(id, scene: scene)
        _ = try GuestSession(restoring: data)
        try data.write(to: url, options: .atomic)
    }
    public func files(_ id: UUID) throws -> [URL] {
        try fm.contentsOfDirectory(at: directory(id).appendingPathComponent("Files"),
                                   includingPropertiesForKeys: nil).sorted { $0.lastPathComponent < $1.lastPathComponent }
    }
    public func addFile(_ selected: URL, to id: UUID) throws {
        guard fm.fileExists(atPath: package(id).path) else { throw GuestError.missing }
        let name = selected.lastPathComponent
        guard !name.isEmpty, ![".", ".."].contains(name), !name.contains("/"),
              name.rangeOfCharacter(from: .controlCharacters) == nil else { throw GuestError.file }
        let destination = directory(id).appendingPathComponent("Files").appendingPathComponent(name)
        try copy(selected, to: destination, ipa: false)
    }
    public func launchTarget(_ id: UUID) throws -> GuestLaunch? {
        guard fm.fileExists(atPath: package(id).path) else { throw GuestError.missing }
        return try readLink(directory(id).appendingPathComponent("livecontainer.url"))
    }

    private func readLink(_ url: URL) throws -> GuestLaunch? {
        guard fm.fileExists(atPath: url.path) else { return nil }
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink != true,
              let size = info.fileSize, size <= 1024,
              let target = GuestLaunch(link: try String(contentsOf: url, encoding: .utf8)) else { throw GuestError.file }
        return target
    }

    // A document handoff only proves the user selected a destination. Never
    // infer installation, create a launch link or replay a test on return.
    private func handoff(_ id: UUID) -> URL {
        directory(id).appendingPathComponent("pending-handoff")
    }

    public func setHandoffPending(_ pending: Bool, for id: UUID) throws {
        guard fm.fileExists(atPath: package(id).path) else { throw GuestError.missing }
        let marker = handoff(id)
        if pending { try Data().write(to: marker, options: .atomic) }
        else if fm.fileExists(atPath: marker.path) { try fm.removeItem(at: marker) }
    }

    public func pendingHandoffs(in profiles: [GuestProfile]) -> Set<UUID> {
        Set(profiles.map(\.id).filter { fm.fileExists(atPath: handoff($0).path) })
    }

    public func setLaunchTarget(_ target: GuestLaunch?, for id: UUID) throws {
        guard fm.fileExists(atPath: package(id).path) else { throw GuestError.missing }
        let url = directory(id).appendingPathComponent("livecontainer.url")
        if let target {
            guard let link = target.url else { throw GuestError.file }
            try link.absoluteString.write(to: url, atomically: true, encoding: .utf8)
            try setHandoffPending(false, for: id)
        } else if fm.fileExists(atPath: url.path) {
            try fm.removeItem(at: url)
        }
    }

    /// Storage-saving conversion after external installation. Never remove
    /// the package unless its canonical launch link was saved successfully.
    public func keepShortcutAndRemove(_ id: UUID) throws {
        guard let target = try launchTarget(id) else { throw GuestError.missing }
        try linkInstalled(target)
        try remove(id)
    }

    public func remove(_ id: UUID) throws { try fm.removeItem(at: directory(id)) }
}
