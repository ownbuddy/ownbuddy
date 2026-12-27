// Pure rules: which addresses the window may show. No AppKit here.
import Foundation

enum Place: Equatable {
    case inside            // our own Ownbuddy: show it in the window
    case rewrite(URL)      // "localhost" with our port: show 127.0.0.1 instead
    case outside           // opens in the person's usual app, only after a click
    case refused
}

enum Rules {
    static func home(port: Int) -> URL { URL(string: "http://127.0.0.1:\(port)/")! }

    static func isOurs(scheme: String?, host: String?, port: Int?, ourPort: Int) -> Bool {
        scheme?.lowercased() == "http" && host == "127.0.0.1" && (port ?? 80) == ourPort
    }

    static func place(_ url: URL, port: Int, mainFrame: Bool) -> Place {
        let scheme = url.scheme?.lowercased() ?? ""
        if scheme == "mailto" || scheme == "tel" { return .outside }
        if url.absoluteString == "about:blank" { return mainFrame ? .inside : .refused }
        guard scheme == "http" || scheme == "https" else { return .refused }
        if isOurs(scheme: scheme, host: url.host, port: url.port, ourPort: port) {
            return mainFrame ? .inside : .refused
        }
        if scheme == "http", url.host?.lowercased() == "localhost", (url.port ?? 80) == port {
            guard mainFrame, var parts = URLComponents(url: url, resolvingAgainstBaseURL: true) else { return .refused }
            parts.host = "127.0.0.1"
            return parts.url.map { Place.rewrite($0) } ?? .refused
        }
        return .outside
    }
}
