// What the maker wrote in mac-app.json, the few things the app keeps for itself, and where this copy's folder is.
import Foundation

enum FolderState { case ok, gone, refused, noApp }

struct Config {
    var port = 3100
    var folder = ""
    var node: String?
    var dataDir: String?
    var earlierUse = false // used in a browser before: decides about "Before you start"
    let stamp = Bundle.main.object(forInfoDictionaryKey: "OwnbuddyStamp") as? String ?? ""

    // A test build lives in <test folder>/Applications/Ownbuddy.app and reads only from that folder.
    static var support: URL {
        #if OWNBUDDY_TEST
        let base = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Application Support")
        #else
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        #endif
        return base.appendingPathComponent("Ownbuddy")
    }
    static var settingsFile: URL { support.appendingPathComponent("mac-app.json") }

    static func load() -> Config {
        var config = Config()
        let json = readJSON(settingsFile)
        if let port = json["port"] as? Int, (1...65535).contains(port) { config.port = port }
        config.folder = json["folder"] as? String ?? ""
        config.node = json["node"] as? String
        config.dataDir = json["dataDir"] as? String
        config.earlierUse = json["earlierUse"] as? Bool ?? false
        return config
    }

    // The file as it is now: "Make it open this copy" may have changed it while the app is open.
    mutating func reload() {
        if !Config.readJSON(Config.settingsFile).isEmpty { self = Config.load() }
    }

    // Only what the app may change. Everything else the maker wrote stays, also the folder, unless it has moved
    // or the person chose it.
    func save(folder changed: Bool = false) {
        var json = Config.readJSON(Config.settingsFile)
        if json.isEmpty { json = ["v": 1, "port": port, "earlierUse": true, "folder": folder] }
        if changed { json["folder"] = folder }
        if let node { json["node"] = node }
        Config.writeJSON(json, to: Config.settingsFile)
    }

    static func readJSON(_ file: URL) -> [String: Any] {
        guard let data = try? Data(contentsOf: file) else { return [:] }
        return (try? JSONSerialization.jsonObject(with: data)) as? [String: Any] ?? [:]
    }

    static func writeJSON(_ json: [String: Any], to file: URL) {
        guard let data = try? JSONSerialization.data(withJSONObject: json, options: [.prettyPrinted, .sortedKeys, .withoutEscapingSlashes]) else { return }
        try? FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
        let draft = file.path + ".app-\(getpid())"
        guard FileManager.default.createFile(atPath: draft, contents: data, attributes: [.posixPermissions: 0o600]) else { return }
        if rename(draft, file.path) != 0 { unlink(draft) }
    }

    // Where downloads go. A test build keeps them in its test folder, never in the person's own.
    static var downloads: URL {
        #if OWNBUDDY_TEST
        let folder = support.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Downloads")
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
        #else
        return FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask)[0]
        #endif
    }

    var log: URL {
        URL(fileURLWithPath: dataDir ?? folder + "/data").appendingPathComponent("ui-state/launcher.log")
    }

    static func state(of folder: String) -> FolderState {
        guard folder.hasPrefix("/") else { return .gone }
        for name in ["/Start Ownbuddy.command", "/ui/server.mjs"] {
            let file = open(folder + name, O_RDONLY)
            if file < 0 { return errno == EPERM || errno == EACCES ? .refused : .gone }
            close(file)
        }
        return FileManager.default.fileExists(atPath: folder + "/scripts/launcher/app.sh") ? .ok : .noApp
    }

    static func real(_ path: String) -> String {
        guard let found = realpath(path, nil) else { return path }
        defer { free(found) }
        return String(cString: found)
    }

    // The saved folder, or where the bookmark says it went. A folder in the Bin does not count.
    mutating func locate() -> FolderState {
        let found = Config.state(of: folder)
        guard found == .gone, Prefs.string("bookmarkFolder") == folder, let data = Prefs.data("bookmark") else { return found }
        var stale = false
        guard let url = try? URL(resolvingBookmarkData: data, options: [.withoutUI, .withoutMounting], relativeTo: nil,
                                 bookmarkDataIsStale: &stale) else { return found }
        let moved = Config.real(url.path)
        let there = Config.state(of: moved)
        guard there != .gone, !moved.contains("/.Trash/"), !moved.contains("/.Trashes/") else { return found }
        folder = moved
        save(folder: true)
        saveBookmark()
        return there
    }

    func saveBookmark() {
        guard let data = try? URL(fileURLWithPath: folder).bookmarkData() else { return }
        Prefs.set("bookmark", data.base64EncodedString())
        Prefs.set("bookmarkFolder", folder)
    }
}

// The app's own preferences. A test build keeps them in its test folder, so one test never sees another's.
enum Prefs {
    #if OWNBUDDY_TEST
    private static var file: URL { Config.support.appendingPathComponent("test-preferences.json") }
    static func string(_ key: String) -> String? { Config.readJSON(file)[key] as? String }
    static func set(_ key: String, _ value: String) {
        var all = Config.readJSON(file)
        all[key] = value
        Config.writeJSON(all, to: file)
    }
    #else
    static func string(_ key: String) -> String? { UserDefaults.standard.string(forKey: key) }
    static func set(_ key: String, _ value: String) { UserDefaults.standard.set(value, forKey: key) }
    #endif

    static func data(_ key: String) -> Data? { string(key).flatMap { Data(base64Encoded: $0) } }

    // One random word, kept: the server the app started knows the app by it, also after the app was opened again.
    static var token: String {
        if let saved = string("token"), !saved.isEmpty { return saved }
        let made = UUID().uuidString + UUID().uuidString
        set("token", made)
        return made
    }
}
