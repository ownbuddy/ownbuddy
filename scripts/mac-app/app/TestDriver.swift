// Only in a test build: commands as JSON lines on standard input, one answer line for each. Ends when the input ends.
#if OWNBUDDY_TEST
import AppKit
import WebKit

final class TestDriver {
    private let main: MainWindow
    init(_ main: MainWindow) { self.main = main }

    func start() {
        Thread.detachNewThread { [self] in
            while let line = readLine() {
                let command = (try? JSONSerialization.jsonObject(with: Data(line.utf8))) as? [String: Any] ?? [:]
                let wait = DispatchSemaphore(value: 0)
                DispatchQueue.main.async {
                    self.run(command) { answer in
                        self.say(answer)
                        wait.signal()
                    }
                }
                if wait.wait(timeout: .now() + 20) == .timedOut { say(["ownbuddyTestDriver": true, "ok": false, "error": "no answer"]) }
            }
            DispatchQueue.main.async { NSApp.terminate(nil) }
        }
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
            let buttons = main.dialog?.alert.buttons.map(\.title) ?? []
            reply(["ok": true, "screen": main.window.isVisible ? "page" : "closed", "address": main.web.url?.absoluteString ?? "",
                   "title": main.web.title ?? "", "loading": main.web.isLoading, "outside": main.openedOutside, "pdfs": main.pdfs,
                   "downloads": main.downloads, "dialog": main.dialog.map { ["text": $0.text, "buttons": buttons] } ?? [:]])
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
            let button = main.dialog?.alert.buttons.first { $0.title == text("button") }
            button?.performClick(nil)
            reply(["ok": button != nil])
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
            main.show()
            reply(["ok": true])
        case "quit":
            reply(["ok": true])
            NSApp.terminate(nil)
        case "picture": // the page only, not the screen
            main.web.takeSnapshot(with: nil) { image, _ in
                let png = image?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) }
                reply(["ok": (try? png?.write(to: URL(fileURLWithPath: text("file")))) != nil && png != nil])
            }
        default:
            reply(["ok": false, "error": "unknown command"])
        }
    }
}
#endif
