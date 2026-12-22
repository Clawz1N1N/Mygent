import Foundation

/// Only keep the two identifiers needed to open a guest. Never replay an
/// imported URL, which might include a callback, deep link or another action.
public struct GuestLaunch: Equatable, Sendable {
    public let name: String
    public let container: String

    public init?(name: String, container: String = "") {
        func valid(_ value: String) -> Bool {
            value.utf8.count <= 128 && !value.contains("..") &&
                value.range(of: #"\A[A-Za-z0-9_][A-Za-z0-9_ .-]*\z"#, options: .regularExpression) != nil
        }
        guard valid(name), name.hasSuffix(".app"), container.isEmpty || valid(container) else { return nil }
        self.name = name
        self.container = container
    }

    public init?(link: String) {
        guard link.utf8.count <= 1024, let parts = URLComponents(string: link),
              parts.scheme == "livecontainer", parts.host == "livecontainer-launch",
              parts.user == nil, parts.password == nil, parts.port == nil,
              parts.path.isEmpty, parts.fragment == nil, let items = parts.queryItems else { return nil }
        var fields = [String: String]()
        for item in items {
            guard ["bundle-name", "container-folder-name"].contains(item.name),
                  fields[item.name] == nil, let value = item.value, !value.isEmpty else { return nil }
            fields[item.name] = value
        }
        self.init(name: fields["bundle-name"] ?? "", container: fields["container-folder-name"] ?? "")
    }

    public var url: URL? {
        var parts = URLComponents()
        parts.scheme = "livecontainer"
        parts.host = "livecontainer-launch"
        var query = [URLQueryItem(name: "bundle-name", value: name)]
        if !container.isEmpty { query.append(URLQueryItem(name: "container-folder-name", value: container)) }
        parts.queryItems = query
        return parts.url
    }
}
