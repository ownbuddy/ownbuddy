// The two ways the app asks about Ownbuddy: scripts/launcher/app.sh (never on the main thread) and one local address.
import Foundation

final class Script {
    private let process = Process()
    private(set) var running = true
    private var waiting: [() -> Void] = []

    // The environment of the server, built new: nothing else from the person's shell comes along.
    static func environment(_ config: Config) -> [String: String] {
        let own = ProcessInfo.processInfo.environment
        var env = ["HOME": own["HOME"] ?? NSHomeDirectory(), "USER": own["USER"] ?? NSUserName(),
                   "LOGNAME": own["LOGNAME"] ?? NSUserName(), "SHELL": own["SHELL"] ?? "/bin/zsh",
                   "TMPDIR": own["TMPDIR"] ?? NSTemporaryDirectory(), "LANG": "en_US.UTF-8",
                   "PATH": "/usr/bin:/bin:/usr/sbin:/sbin", "PORT": String(config.port), "OWNBUDDY_APP_TOKEN": Prefs.token]
        if let data = config.dataDir { env["OWNBUDDY_DATA_DIR"] = data }
        if let node = config.node { env["OWNBUDDY_APP_NODE"] = node }
        #if OWNBUDDY_TEST
        for name in ["OWNBUDDY_ALERTS", "OWNBUDDY_UPDATE_CHECK", "LAUNCHER_NODE_PLACES", "LAUNCHER_SHELL_SECONDS"] {
            if let value = own[name] { env[name] = value }
        }
        env["OWNBUDDY_MAC_APP_DIR"] = Config.support.deletingLastPathComponent().deletingLastPathComponent().path
        #endif
        return env
    }

    // line and done arrive on the main thread, in order. most: seconds before the script is given up on.
    init(_ config: Config, _ words: [String], most: Double? = nil,
         line: @escaping (String) -> Void = { _ in }, done: @escaping ([String]) -> Void) {
        let output = Pipe()
        process.executableURL = URL(fileURLWithPath: "/bin/bash")
        process.arguments = [config.folder + "/scripts/launcher/app.sh"] + words
        process.currentDirectoryURL = URL(fileURLWithPath: config.folder)
        process.environment = Script.environment(config)
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = output
        process.standardError = FileHandle.nullDevice
        DispatchQueue.global(qos: .userInitiated).async { [self] in
            var lines: [String] = []
            var rest = Data()
            if (try? process.run()) != nil {
                if let most {
                    DispatchQueue.global().asyncAfter(deadline: .now() + most) { [process] in
                        if process.isRunning { process.terminate() }
                    }
                }
                while true {
                    let more = output.fileHandleForReading.availableData
                    if more.isEmpty { break }
                    rest.append(more)
                    while let end = rest.firstIndex(of: 10) {
                        let text = String(decoding: rest[rest.startIndex..<end], as: UTF8.self)
                        rest.removeSubrange(rest.startIndex...end)
                        lines.append(text)
                        DispatchQueue.main.async { line(text) }
                    }
                }
                process.waitUntilExit()
            }
            DispatchQueue.main.async {
                self.running = false
                done(lines)
                self.waiting.forEach { $0() }
                self.waiting = []
            }
        }
    }

    func stop() { if process.isRunning { process.terminate() } } // app.sh then stops its npm group
    func whenDone(_ work: @escaping () -> Void) { if running { waiting.append(work) } else { work() } }
}

enum Answer {
    case state(run: String, mine: Bool, tasks: Int) // GET /mac-app/state answered
    case other                          // something answered, but not that (an older version, a restore's waiting page)
    case silent
}

final class Local: NSObject, URLSessionTaskDelegate {
    private lazy var session = URLSession(configuration: .ephemeral, delegate: self, delegateQueue: nil)

    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }

    private func get(_ path: String, port: Int, headers: [String: String], done: @escaping (Int?, Data) -> Void) {
        var request = URLRequest(url: URL(string: "http://127.0.0.1:\(port)\(path)")!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 4)
        headers.forEach { request.setValue($0.value, forHTTPHeaderField: $0.key) }
        session.dataTask(with: request) { data, response, _ in
            let code = (response as? HTTPURLResponse)?.statusCode
            DispatchQueue.main.async { done(code, data ?? Data()) }
        }.resume()
    }

    func state(port: Int, done: @escaping (Answer) -> Void) {
        get("/mac-app/state", port: port, headers: ["X-Ownbuddy-App": Prefs.token]) { code, data in
            guard let code else { return done(.silent) }
            let json = (try? JSONSerialization.jsonObject(with: data)) as? [String: Any]
            guard code == 200, let run = json?["run"], let mine = json?["mine"] as? Bool else { return done(.other) }
            done(.state(run: "\(run)", mine: mine, tasks: json?["tasks"] as? Int ?? 0))
        }
    }

    // Only for a version without app.sh: is it an Ownbuddy page that answers? The same test as start.sh.
    func ownPage(port: Int, done: @escaping (Bool) -> Void) {
        get("/?probe=1", port: port, headers: [:]) { _, data in
            done(String(decoding: data, as: UTF8.self).contains("- Ownbuddy</title>"))
        }
    }
}
