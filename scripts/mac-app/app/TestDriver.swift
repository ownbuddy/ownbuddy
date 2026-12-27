// Only in a test build: commands as JSON lines on standard input, one answer line for each. Ends when the input ends.
#if OWNBUDDY_TEST
import AppKit
import WebKit

final class TestDriver {
    private let app: AppDelegate
    private var main: MainWindow { app.main }
    init(_ app: AppDelegate) { self.app = app }

    func start() {
        Thread.detachNewThread { [self] in
            while let line = readLine() {
                let command = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] ?? [:]
                let wait = DispatchSemaphore(value: 0)
                onMain {
                    self.run(command) { answer in
                        self.say(answer)
                        wait.signal()
                    }
                }
                if wait.wait(timeout: .now() + 20) == .timedOut { say(["ownbuddyTestDriver": true, "ok": false, "error": "no answer"]) }
            }
            onMain {
                self.app.unattended = true
                NSApp.terminate(nil)
            }
        }
    }

    // Not the main dispatch queue: a quit that waits would hold it, and no answer could arrive.
    private func onMain(_ work: @escaping () -> Void) {
        CFRunLoopPerformBlock(CFRunLoopGetMain(), CFRunLoopMode.commonModes.rawValue, work)
        CFRunLoopWakeUp(CFRunLoopGetMain())
    }

    private func picture(of view: NSView) -> Data? {
        view.layoutSubtreeIfNeeded()
        guard let image = view.bitmapImageRepForCachingDisplay(in: view.bounds) else { return nil }
        view.cacheDisplay(in: view.bounds, to: image)
        return image.representation(using: .png, properties: [:])
    }

    private var state: [String: Any] {
        let buttons = main.dialog?.alert.buttons.map(\.title) ?? []
        var shown: [String: Any] = [:]
        if let view = main.screen {
            shown = ["title": view.screen.title, "text": view.screen.text, "red": view.screen.red, "spinner": view.screen.spins,
                     "buttons": view.buttons.map(\.title), "primary": view.screen.primary?.rawValue ?? "",
                     "offCentre": view.buttonsOffCentre,
                     "focus": (main.window.firstResponder as? PillButton)?.title ?? ""]
        }
        return ["ok": true, "screen": !main.window.isVisible ? "closed" : main.screen?.screen.name ?? "page",
                "phase": app.life.phase.rawValue, "shown": shown, "started": Int(app.life.startedPid ?? 0),
                "address": main.web.url?.absoluteString ?? "", "title": main.web.title ?? "", "loading": main.web.isLoading,
                "outside": main.openedOutside, "revealed": main.revealed, "choosing": main.choosingFolder,
                "pdfs": main.pdfs, "downloads": main.downloads,
                "dialog": main.dialog.map { ["title": $0.alert.messageText, "text": $0.text, "buttons": buttons] } ?? [:]]
    }

    private func say(_ answer: [String: Any]) {
        var line = answer
        line["ownbuddyTestDriver"] = true
        guard let data = try? JSONSerialization.data(withJSONObject: line, options: [.sortedKeys, .fragmentsAllowed]) else { return }
        FileHandle.standardOutput.write(data + Data("\n".utf8))
    }

    private func run(_ command: [String: Any], reply: @escaping ([String: Any]) -> Void) {
        let text = { (key: String) in command[key] as? String ?? "" }
        switch command["cmd"] as? String {
        case "state":
            reply(state)
        case "js": // the code is the body of an async function: "return 1"
            main.web.callAsyncJavaScript(text("code"), arguments: [:], in: nil, in: .page) { result in
                switch result {
                case .success(let value): reply(["ok": true, "value": value is NSNull ? NSNull() : value])
                case .failure(let error): reply(["ok": false, "error": (error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? "\(error)"])
                }
            }
        case "load":
            guard let url = URL(string: text("url")) else { return reply(["ok": false]) }
            main.web.load(URLRequest(url: url))
            reply(["ok": true])
        case "press":
            var buttons: [NSButton] = main.dialog?.alert.buttons ?? main.screen?.buttons ?? []
            if let tick = main.dialog?.alert.suppressionButton { buttons.append(tick) }
            let button = buttons.first { $0.title == text("button") }
            reply(["ok": button != nil])
            button?.performClick(nil)
        case "menu":
            for top in NSApp.mainMenu?.items ?? [] {
                if let menu = top.submenu, let index = menu.items.firstIndex(where: { $0.title == text("item") }) {
                    reply(["ok": true])
                    return menu.performActionForItem(at: index)
                }
            }
            reply(["ok": false])
        case "close":
            main.window.close()
            reply(["ok": true])
        case "reopen":
            app.reopen()
            reply(["ok": true])
        case "quit":
            reply(["ok": true])
            NSApp.perform(#selector(NSApplication.terminate(_:)), with: nil, afterDelay: 0)
        case "choose": // what the folder picker would give
            app.life.chosen(URL(fileURLWithPath: text("path")))
            reply(["ok": true])
        case "tab":
            main.window.selectNextKeyView(nil)
            reply(["ok": true])
        case "look": // "light" or "dark"
            NSApp.appearance = NSAppearance(named: text("name") == "dark" ? .darkAqua : .aqua)
            reply(["ok": true])
        case "size":
            main.window.setContentSize(NSSize(width: command["width"] as? Int ?? 1200, height: command["height"] as? Int ?? 800))
            reply(["ok": true, "width": Double(main.window.contentView?.bounds.width ?? 0)])
        case "picture": // the window's own content, or the question: never the screen
            let file = URL(fileURLWithPath: text("file"))
            let save = { (png: Data?) in reply(["ok": (try? png?.write(to: file)) != nil && png != nil]) }
            if text("of") == "dialog" { return save(main.dialog?.alert.window.contentView.flatMap(picture)) }
            if main.screen != nil { return save(main.window.contentView.flatMap(picture)) }
            main.web.takeSnapshot(with: nil) { image, _ in
                save(image?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) })
            }
        default:
            reply(["ok": false, "error": "unknown command"])
        }
    }
}
#endif
