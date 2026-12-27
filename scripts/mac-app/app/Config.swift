// What the maker wrote in mac-app.json, and the stamp of this build.
import Foundation

struct Config {
    let port: Int
    let folder: String
    let stamp: String

    // A test build lives in <test folder>/Applications/Ownbuddy.app and reads only from that folder.
    static var settingsFile: URL {
        #if OWNBUDDY_TEST
        let base = Bundle.main.bundleURL.deletingLastPathComponent().deletingLastPathComponent()
            .appendingPathComponent("Application Support")
        #else
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        #endif
        return base.appendingPathComponent("Ownbuddy/mac-app.json")
    }

    static func load() -> Config? {
        guard let data = try? Data(contentsOf: settingsFile),
              let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any],
              let port = json["port"] as? Int, (1...65535).contains(port),
              let folder = json["folder"] as? String else { return nil }
        let stamp = Bundle.main.object(forInfoDictionaryKey: "OwnbuddyStamp") as? String ?? ""
        return Config(port: port, folder: folder, stamp: stamp)
    }
}
