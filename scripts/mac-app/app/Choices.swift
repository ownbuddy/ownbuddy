// What the buttons of the app's own screens do.
import AppKit

extension Life {
    // MARK: - buttons of the screens

    func chose(_ choice: Choice) {
        switch choice {
        case .hidePrivate, .showEverything:
            Prefs.set("beforeYouStart", choice == .hidePrivate ? "hide" : "done")
            if choice == .hidePrivate { main.hideAtFirstPage() }
            start(again: false)
        case .tryAgain: retry()
        case .startAgain: start(again: true)
        case .download: main.openOutside(URL(string: "https://nodejs.org/en/download")!)
        case .systemSettings:
            main.openOutside(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")!)
        case .details:
            main.reveal(FileManager.default.fileExists(atPath: main.config.log.path) ? main.config.log : URL(fileURLWithPath: main.config.folder))
        case .quit: NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
        case .chooseFolder: main.chooseFolder { [weak self] url in self?.chosen(url) }
        }
    }

    // After "did not start", a server of ours that never opened its port is stopped before the next one.
    private func retry() {
        guard shown == .didNotStart, let pid = startedPid, Life.alive(pid), Config.state(of: main.config.folder) == .ok else {
            return start(again: serverRun != nil)
        }
        turn += 1
        phase = .starting
        show(.wait)
        ask(["state"]) { [weak self] answer in
            guard let self else { return }
            guard answer == "coming \(pid)" else { return self.start(again: false) }
            self.ask(["stop", String(pid)]) { [weak self] _ in self?.start(again: false) }
        }
    }

    func chosen(_ url: URL) {
        let folder = Config.real(url.path)
        switch Config.state(of: folder) {
        case .gone:
            shown = nil
            problem(.folderGone(wrong: true))
        default:
            main.config.folder = folder
            main.config.save(folder: true)
            start(again: false)
        }
    }
}
