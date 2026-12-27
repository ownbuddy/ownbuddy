// Quit: stop the server this app started, and no other. One started by somebody else is left, and the app says so.
import AppKit

extension Life {
    // Asked in this order: a recording, a running task, and whose server it is. Nothing to lose: no question.
    func quit(unattended: Bool, reply: @escaping (Bool) -> Void) {
        guard phase != .quitting else { return }
        let before = phase
        turn += 1
        phase = .quitting
        main.dismissDialog()
        let stay = { [weak self] in
            reply(false)
            self?.stay(before)
        }
        let settle = { [weak self] in
            guard let self else { return reply(true) }
            self.settle(tries: 5, unattended: unattended) { quits in if quits { reply(true) } else { stay() } }
        }
        let go = { [weak self] in
            guard let self, let script = self.script, script.running else { return settle() }
            if self.settingUp && !self.spawned { script.stop() } // the set-up stops; otherwise wait for what it starts
            script.whenDone(settle)
        }
        if before == .asking { return DispatchQueue.main.async { reply(true) } }
        if unattended { return DispatchQueue.main.async(execute: go) }
        main.askPage { [weak self] recording in
            guard let self else { return reply(true) }
            let tasks = { [weak self] in
                guard let self else { return reply(true) }
                self.local.state(port: self.main.config.port) { [weak self] answer in
                    guard let self else { return reply(true) }
                    guard case .state(_, true, let running) = answer, running > 0 else { return go() }
                    self.main.question("A task is still running", "If you quit, it stops before it is finished. To let it finish, close the window instead. Ownbuddy keeps working.",
                                       ["Close window", "Quit anyway", "Cancel"], safe: 2) { [weak self] choice in
                        if choice == 1 { return go() }
                        stay()
                        guard choice == 0, let self else { return }
                        if recording { self.main.drop() }
                        self.main.window.close()
                    }
                }
            }
            guard recording else { return tasks() }
            self.main.question("Your recording is not saved yet", "If you quit, this recording is lost.", ["Keep it", "Quit and lose it"], safe: 0) { choice in
                if choice == 1 { tasks() } else { stay() }
            }
        }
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
            case "coming": end(pid == self.startedPid || self.lastMine)
            case "ours":
                let now = self.turn
                self.local.state(port: self.main.config.port) { [weak self] reply in
                    guard let self, self.turn == now else { return }
                    if case .state(_, let mine, _) = reply { return end(mine) }
                    end(pid == self.startedPid || self.lastMine) // no answer (a restore's waiting page, a busy server)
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
        main.present(alert, safe: 1) { choice in
            let first = choice == 0
            if first && alert.suppressionButton?.state == .on { Prefs.set("keepsRunningSeen", "yes") }
            done(first)
        }
    }

    // The quit was given up. The page stays as it is: nothing is loaded again.
    private func stay(_ before: Phase) {
        switch before {
        case .up:
            phase = .up
            checkNow()
        case .lost: lost()
        case .starting: start(again: false)
        default: phase = before
        }
    }
}
