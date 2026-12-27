// Quit: stop the server this app started, and no other. One started by somebody else is left, and the app says so.
import AppKit

extension Life {
    func quit(unattended: Bool, reply: @escaping (Bool) -> Void) {
        guard phase != .quitting else { return }
        let before = phase
        turn += 1
        phase = .quitting
        let settle = { [weak self] in
            guard let self else { return reply(true) }
            self.settle(tries: 5, unattended: unattended) { quits in
                reply(quits)
                if !quits { self.stay(before) }
            }
        }
        guard let script, script.running else { return settle() }
        if settingUp && startedPid == nil { script.stop() } // the set-up stops; otherwise wait for what it starts
        script.whenDone(settle)
    }

    private func settle(tries: Int, unattended: Bool, done: @escaping (Bool) -> Void) {
        guard !main.config.folder.isEmpty, main.config.locate() == .ok else { return done(true) }
        ask(["state"]) { [weak self] answer in
            guard let self else { return done(true) }
            let parts = answer.split(separator: " ").map(String.init)
            let pid = parts.count > 1 ? Int32(parts[1]) : nil
            let end = { (mine: Bool) in
                guard mine, let pid else { return self.keepsRunning(unattended: unattended, done: done) }
                self.ask(["stop", String(pid)]) { _ in done(true) }
            }
            switch parts.first {
            case "coming": end(pid == self.startedPid)
            case "ours":
                let now = self.turn
                self.local.state(port: self.main.config.port) { [weak self] reply in
                    guard let self, self.turn == now else { return }
                    if case .state(_, let mine) = reply { return end(mine) }
                    end(pid == self.startedPid)
                }
            case "none" where tries > 0 && self.startedPid.map(Life.alive) == true: // just started, not to be seen yet
                self.later(0.5) { self.settle(tries: tries - 1, unattended: unattended, done: done) }
            default: done(true)
            }
        }
    }

    private func keepsRunning(unattended: Bool, done: @escaping (Bool) -> Void) {
        if unattended || Prefs.string("keepsRunningSeen") == "yes" { return done(true) }
        let alert = NSAlert()
        alert.messageText = "Ownbuddy keeps running"
        alert.informativeText = "This app did not start it, so quitting the app does not stop it. To stop it, double-click Stop Ownbuddy in the Ownbuddy folder."
        alert.addButton(withTitle: "Quit the app")
        alert.addButton(withTitle: "Cancel")
        alert.showsSuppressionButton = true
        alert.suppressionButton?.title = "Do not show this again"
        main.show()
        main.present(alert) { first in
            if first && alert.suppressionButton?.state == .on { Prefs.set("keepsRunningSeen", "yes") }
            done(first)
        }
    }

    private func stay(_ before: Phase) {
        switch before {
        case .up: up()
        case .lost: lost()
        case .starting: start(again: false)
        default: phase = before
        }
    }
}
