// The life of the app: start or join Ownbuddy, watch it, and show what happens. app.sh decides whose a server is.
import AppKit

final class Life {
    enum Phase: String { case asking, starting, up, lost, problem, quitting }

    let main: MainWindow
    let local = Local()
    var phase = Phase.starting
    var turn = 0                    // answers of an earlier turn are not listened to
    var script: Script?             // the running "app.sh start"
    var startedPid: Int32?          // only a server this app started
    var spawned = false             // the script of this start has started a server
    var lastMine = false            // the server's last word on whether this app started it
    var settingUp = false           // npm install is running
    var serverRun: String?          // changes with every start of the server
    var shown: Screen?
    private var since = Date()

    init(_ main: MainWindow) {
        self.main = main
        main.pageFailed = { [weak self] in self?.checkNow() }
        main.isUp = { [weak self] in self?.phase == .up }
    }

    func later(_ seconds: Double, _ work: @escaping () -> Void) {
        let now = turn
        DispatchQueue.main.asyncAfter(deadline: .now() + seconds) { [weak self] in
            if self?.turn == now { work() }
        }
    }

    // One app.sh call, not listened to when the turn has passed.
    func ask(_ words: [String], done: @escaping (String) -> Void) {
        let now = turn
        _ = Script(main.config, words, most: 20) { [weak self] lines in
            if self?.turn == now { done(lines.last ?? "") }
        }
    }

    static func alive(_ pid: Int32) -> Bool { kill(pid, 0) == 0 }

    func show(_ screen: Screen?) {
        guard screen != shown else { return }
        shown = screen
        guard let screen else { return main.cover(nil) }
        main.cover(ScreenView(screen) { [weak self] choice in self?.chose(choice) })
    }

    var screenName: String? { phase == .up ? nil : shown?.name }

    func problem(_ screen: Screen) {
        turn += 1
        phase = .problem
        show(screen)
    }

    // MARK: - start

    // The first opening of somebody who used the browser before: a question before any page, so a shared
    // screen shows nothing private first.
    func begin() {
        let before = Prefs.string("beforeYouStart")
        if before == "hide" { main.hideAtFirstPage() } // chosen, but no page was shown yet
        guard main.config.earlierUse, before == nil else { return start(again: false) }
        phase = .asking
        show(.beforeStart)
    }

    // An address from outside. Only Tasks on our own address counts; it waits until Ownbuddy is up.
    func open(_ url: URL) {
        guard let tasks = Rules.deepLink(url, port: main.config.port) else { return }
        main.show()
        guard phase == .up else { return main.pending = tasks }
        main.go(tasks)
    }

    // again: the app has just lost a server, so app.sh looks twice before it starts one.
    func start(again: Bool) {
        turn += 1
        phase = .starting
        // An older script still setting up is stopped first, so there are never two.
        if let old = script, old.running, !spawned {
            show(.wait)
            let now = turn
            old.whenDone { [weak self] in if self?.turn == now { self?.start(again: again) } }
            return old.stop()
        }
        main.config.reload() // Settings may have pointed the app at another copy
        switch main.config.locate() {
        case .gone: return problem(.folderGone(wrong: false))
        case .refused: return problem(.access)
        case .noApp: return problem(.noMacApp)
        case .ok: break
        }
        show(.wait) // only the background for the first second, so nothing flashes
        since = Date()
        settingUp = false
        spawned = false
        lastMine = false
        var server: Int32?
        var failed: String?
        let now = turn
        script = Script(main.config, again ? ["start", "again"] : ["start"], line: { [weak self] line in
            guard let self else { return }
            let parts = line.split(separator: " ", maxSplits: 1).map(String.init)
            let rest = parts.count > 1 ? parts[1] : ""
            switch parts.first {
            case "node":
                self.main.config.node = rest
                self.main.config.save()
            case "packages":
                self.settingUp = true
                if self.turn == now { self.show(.settingUp) }
                // A quit is waiting: not for a whole install. A moment later, when app.sh knows what to stop.
                if self.phase == .quitting { DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { [weak self] in self?.script?.stop() } }
            case "started":
                self.startedPid = Int32(rest)
                self.spawned = true
                server = self.startedPid
                self.since = Date()
            case "ours": server = Int32(rest)
            case "fail": failed = rest
            default: break
            }
        }, done: { [weak self] _ in
            guard let self, self.turn == now else { return }
            if let failed { return self.startFailed(failed) }
            guard let server else { return self.problem(.didNotStart) }
            self.waitFor(server)
        })
        tick()
    }

    private func startFailed(_ code: String) {
        if code == "node-missing" { return problem(.nodeMissing) }
        if code == "node-old" { return problem(.nodeOld) }
        if code == "packages" { return problem(.noPackages) }
        if !portProblem(code) { problem(.didNotStart) }
    }

    private func portProblem(_ answer: String) -> Bool {
        let screen: Screen
        if answer.hasPrefix("copy ") { screen = .copy(String(answer.dropFirst(5))) } else if answer == "other" { screen = .port } else { return false }
        main.empty() // the address may now be answered by another program: the page must not talk to it
        problem(screen)
        return true
    }

    // What the person sees while waiting: nothing, then "Starting", then "Still starting"; after 60 seconds it gave up.
    private func tick() {
        later(0.25) { [weak self] in
            guard let self, self.phase == .starting else { return }
            let waited = Date().timeIntervalSince(self.since)
            if !self.settingUp || self.spawned {
                if waited >= 60 { return self.problem(.didNotStart) }
                if !self.settingUp && waited >= 1 { self.show(waited >= 10 ? .slow : .starting) }
            }
            self.tick()
        }
    }

    private func waitFor(_ server: Int32) {
        ask(["state"]) { [weak self] answer in
            guard let self else { return }
            if answer.hasPrefix("ours ") { return self.up() }
            if self.portProblem(answer) { return }
            if answer == "none" && !Life.alive(server) { return self.problem(.didNotStart) }
            self.later(1) { self.waitFor(server) }
        }
    }

    // MARK: - up, watched by a heartbeat

    // The page comes back untouched from the same run of the server; after another start it is loaded again.
    func up() {
        turn += 1
        phase = .up
        main.config.saveBookmark()
        let now = turn
        local.state(port: main.config.port) { [weak self] answer in
            guard let self, self.turn == now else { return }
            var same = false
            if case .state(let run, let mine, _) = answer {
                self.lastMine = mine
                same = run == self.serverRun
                self.serverRun = run
            }
            if let asked = self.main.pending {
                self.main.pending = nil
                self.main.go(asked)
            } else if self.main.emptied {
                self.main.loadPage()
            } else if !same {
                self.main.refresh()
            }
            self.show(nil)
            self.scheduleBeat()
        }
    }

    private func scheduleBeat() { later(main.window.isVisible ? 5 : 30) { [weak self] in self?.beat() } }

    func checkNow() {
        guard phase == .up else { return }
        turn += 1
        beat()
    }

    private func beat() {
        let now = turn
        local.state(port: main.config.port) { [weak self] answer in
            guard let self, self.turn == now else { return }
            switch answer {
            case .silent: self.lost()
            case .state(let run, let mine, _) where run == self.serverRun || self.serverRun == nil:
                self.serverRun = run
                self.lastMine = mine
                self.scheduleBeat()
            case .state, .other: // another run, or no such address: whose is it?
                guard Config.state(of: self.main.config.folder) == .ok else { return self.scheduleBeat() }
                self.ask(["state"]) { [weak self] whose in
                    guard let self else { return }
                    guard whose.hasPrefix("ours ") else { return self.lost() }
                    if case .state(let run, let mine, _) = answer {
                        self.serverRun = run
                        self.lastMine = mine
                        self.main.refresh()
                    }
                    self.scheduleBeat()
                }
            }
        }
    }

    // MARK: - lost: a restart (Update now, Undo, a restore) or an end

    func lost() {
        turn += 1
        phase = .lost
        shown = nil // the page stays in view for the first second
        later(1) { [weak self] in self?.show(.restarting) }
        poll(since: Date(), noneSince: nil)
    }

    private func poll(since: Date, noneSince: Date?) {
        if Date().timeIntervalSince(since) >= 90 { return problem(.didNotStart) }
        let again = { [weak self] (none: Date?) in
            guard let self else { return }
            self.later(1) { self.poll(since: since, noneSince: none) }
        }
        switch main.config.locate() {
        case .gone: return problem(.folderGone(wrong: false))
        case .refused: return problem(.access)
        case .noApp: // an undo to a version without app.sh: an open window goes on working
            let now = turn
            return local.ownPage(port: main.config.port) { [weak self] ours in
                guard let self, self.turn == now else { return }
                if ours { return self.up() }
                if Date().timeIntervalSince(since) >= 8 { return self.problem(.noMacApp) }
                again(nil)
            }
        case .ok: break
        }
        ask(["state"]) { [weak self] answer in
            guard let self else { return }
            if answer.hasPrefix("ours ") {
                let now = self.turn
                return self.local.state(port: self.main.config.port) { [weak self] reply in
                    guard let self, self.turn == now else { return }
                    if case .silent = reply { return again(nil) }
                    self.up()
                }
            }
            if self.portProblem(answer) { return }
            guard answer == "none" else { return again(nil) }
            let gone = noneSince ?? Date()
            if Date().timeIntervalSince(gone) >= 8 {
                self.lastMine = false // that server has ended
                return self.problem(.stopped)
            }
            again(gone)
        }
    }
}
