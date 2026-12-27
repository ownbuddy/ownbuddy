// Only in a test build: commands as JSON lines on standard input, one answer line for each. Ends when the input ends.
#if OWNBUDDY_TEST
import AppKit
import PDFKit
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

    // The PDF window with its title bar. PDFView draws in layers that a view picture misses, so its layers are drawn on top.
    private func paper(_ pdf: PdfWindow) -> Data? {
        guard let frame = pdf.window.contentView?.superview, let image = frame.bitmapImageRepForCachingDisplay(in: frame.bounds),
              let context = NSGraphicsContext(bitmapImageRep: image), let layer = pdf.view.layer else { return nil }
        frame.cacheDisplay(in: frame.bounds, to: image)
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.cgContext.translateBy(x: pdf.view.frame.minX, y: pdf.view.frame.minY)
        layer.render(in: context.cgContext)
        NSGraphicsContext.restoreGraphicsState()
        return image.representation(using: .png, properties: [:])
    }

    // Does the file name end before the title bar's buttons begin?
    private func clear(_ pdf: PdfWindow) -> Bool {
        guard let first = pdf.buttons.first, pdf.name.superview != nil else { return false }
        pdf.window.layoutIfNeeded()
        let name = pdf.name.convert(pdf.name.bounds, to: nil)
        return name.width > 40 && name.maxX <= first.convert(first.bounds, to: nil).minX
    }

    // What a click on the link with this address runs (PDFKit ignores made-up mouse events). Never without the app's
    // own handling, so macOS opens nothing.
    private func click(link address: String) -> Bool {
        guard let pdf = main.files.pdf, pdf.view.delegate != nil, let page = pdf.view.document?.page(at: 0),
              let action = page.annotations.compactMap({ $0.action as? PDFActionURL }).first(where: { $0.url?.absoluteString == address }) else { return false }
        pdf.view.perform(action)
        return true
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
        let bar = main.content.bottom.map { ["text": $0.label.stringValue, "buttons": $0.buttons.map(\.title)] as [String: Any] }
        let pdf = main.files.pdf.map { [ "tip": $0.name.toolTip ?? "", "cut": $0.name.lineBreakMode == .byTruncatingMiddle ? "middle" : "",
                                        "clear": clear($0), "title": $0.window.title, "pages": $0.view.document?.pageCount ?? 0,
                                        "words": $0.view.document?.string ?? "", "buttons": $0.buttons.map(\.title),
                                        "file": $0.file.path] as [String: Any] }
        let find = main.findBar.map { ["words": $0.field.stringValue, "said": $0.label.stringValue, "buttons": $0.buttons.map(\.title)] as [String: Any] }
        return ["ok": true, "screen": !main.window.isVisible ? "closed" : main.screen?.screen.name ?? "page",
                "phase": app.life.phase.rawValue, "shown": shown, "started": Int(app.life.startedPid ?? 0),
                "address": main.web.url?.absoluteString ?? "", "title": main.web.title ?? "", "loading": main.web.isLoading,
                "outside": main.openedOutside, "microphone": main.hears(scheme: "http", host: "127.0.0.1", port: main.config.port), "revealed": main.revealed, "choosing": main.choosingFolder,
                "bar": bar ?? [:], "pdf": pdf ?? [:], "find": find ?? [:], "zoom": main.zoom, "prints": main.prints,
                "saved": main.files.saved, "opened": main.files.opened, "panels": main.files.panels,
                "history": [main.history.isEnabled(forSegment: 0), main.history.isEnabled(forSegment: 1)],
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
            if main.dialog == nil && main.screen == nil {
                buttons = (main.content.bottom?.buttons ?? []) + (main.findBar?.buttons ?? []) + (main.files.pdf?.buttons ?? [])
            }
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
            main.window.performClose(nil)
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
            main.files.pdf?.window.setContentSize(NSSize(width: command["width"] as? Int ?? 700, height: command["height"] as? Int ?? 800))
            reply(["ok": true, "width": Double(main.window.contentView?.bounds.width ?? 0)])
        case "escape": // to the open question, or to the find field
            if let alert = main.dialog?.alert.window,
               let key = NSEvent.keyEvent(with: .keyDown, location: .zero, modifierFlags: [], timestamp: 0, windowNumber: alert.windowNumber,
                                          context: nil, characters: "\u{1b}", charactersIgnoringModifiers: "\u{1b}", isARepeat: false, keyCode: 53) {
                return reply(["ok": alert.performKeyEquivalent(with: key)])
            }
            main.findBar?.done()
            reply(["ok": true])
        case "find": // what typing in the field and Return would do
            main.findBar?.field.stringValue = text("words")
            main.findBar?.find(backwards: false)
            reply(["ok": main.findBar != nil])
        case "files": // what the person would choose in the next file panels
            main.files.chosen = (command["paths"] as? [String] ?? []).map { URL(fileURLWithPath: $0) }
            reply(["ok": true])
        case "history": // the two buttons beside the window controls
            if text("name") == "forward" { main.forward() } else { main.back() }
            reply(["ok": true])
        case "pdfLink":
            reply(["ok": click(link: text("url"))])
        case "closePdf":
            main.files.pdf?.window.performClose(nil)
            reply(["ok": true])
        case "menus":
            let shortcut = { (item: NSMenuItem) -> String in
                let mask = item.keyEquivalentModifierMask
                if item.keyEquivalent.isEmpty { return "" }
                if mask.contains(.function) { return "fn" + item.keyEquivalent.uppercased() }
                return (mask.contains(.control) ? "⌃" : "") + (mask.contains(.option) ? "⌥" : "")
                    + (mask.contains(.shift) ? "⇧" : "") + "⌘" + item.keyEquivalent.uppercased()
            }
            reply(["ok": true, "menus": (NSApp.mainMenu?.items ?? []).compactMap(\.submenu).map { menu in
                [menu.title] + menu.items.filter { !$0.isSeparatorItem && !$0.isHidden && !$0.isAlternate }.map { "\($0.title) \(shortcut($0))".trimmingCharacters(in: .whitespaces) }
            }])
        case "picture": // the window's own content, or the question: never the screen
            let file = URL(fileURLWithPath: text("file"))
            let save = { (png: Data?) in reply(["ok": (try? png?.write(to: file)) != nil && png != nil]) }
            if text("of") == "dialog" { return save(main.dialog?.alert.window.contentView.flatMap(picture)) }
            if text("of") == "pdf" { return save(main.files.pdf.flatMap(paper)) }
            if text("of") == "frame" { return save(main.window.contentView?.superview.flatMap(picture)) }
            if text("of") == "window" || main.screen != nil { return save(main.window.contentView.flatMap(picture)) }
            main.web.takeSnapshot(with: nil) { image, _ in
                save(image?.tiffRepresentation.flatMap { NSBitmapImageRep(data: $0)?.representation(using: .png, properties: [:]) })
            }
        default:
            reply(["ok": false, "error": "unknown command"])
        }
    }
}
#endif
