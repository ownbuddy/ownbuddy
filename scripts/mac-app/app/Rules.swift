// Pure rules: which addresses the window may show, what an answer is, and how a saved file is named. No AppKit here.
import Foundation

enum Place: Equatable {
    case inside            // our own Ownbuddy: show it in the window
    case rewrite(URL)      // "localhost" with our port: show 127.0.0.1 instead
    case outside           // opens in the person's usual app, only after a click
    case refused
}

enum Kind: Equatable { case page, pdf, download }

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

    // A PDF to read is shown in its own window; a download is saved; everything else is a page.
    static func kind(mime: String?, disposition: String, canShow: Bool) -> Kind {
        if disposition.trimmingCharacters(in: .whitespaces).lowercased().hasPrefix("attachment") { return .download }
        if mime?.lowercased() == "application/pdf" { return .pdf }
        return canShow ? .page : .download
    }

    // The last part of the name only, no leading dot, no control or direction characters, not too long.
    static func safeName(_ suggested: String) -> String {
        let last = suggested.split(whereSeparator: { $0 == "/" || $0 == "\\" }).last.map(String.init) ?? ""
        let clean = last.unicodeScalars.filter { !CharacterSet.controlCharacters.contains($0) && !$0.properties.isBidiControl }
        var name = String(String.UnicodeScalarView(clean)).replacingOccurrences(of: ":", with: "-")
        name = String(name.drop(while: { $0 == "." || $0 == " " })).trimmingCharacters(in: .whitespaces)
        let ext = (name as NSString).pathExtension
        var base = ext.isEmpty || ext.utf8.count > 20 ? name : (name as NSString).deletingPathExtension
        let tail = base == name ? "" : "." + ext
        while base.utf8.count > 200 { base.removeLast() }
        return base.isEmpty ? "download" : base + tail
    }

    // "name 2.ext" when taken, so a file is never written over.
    static func freeName(_ name: String, taken: (String) -> Bool) -> String {
        if !taken(name) { return name }
        let ext = (name as NSString).pathExtension
        let base = ext.isEmpty ? name : (name as NSString).deletingPathExtension
        var number = 2
        while true {
            let next = base + " \(number)" + (ext.isEmpty ? "" : "." + ext)
            if !taken(next) { return next }
            number += 1
        }
    }

    // What an "open this address" call from outside may ask for: Tasks on our own address, and nothing else.
    static func deepLink(_ url: URL, port: Int) -> URL? {
        let tasks = "http://127.0.0.1:\(port)/tasks"
        return url.absoluteString == tasks ? URL(string: tasks) : nil
    }
}
