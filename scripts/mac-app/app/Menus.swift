// The menus (8.5) and what they do. Page actions are greyed while a native screen is in front.
import AppKit

extension AppDelegate: NSMenuItemValidation {
    func menus() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) -> NSMenu {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            items.forEach { menu.addItem($0) }
            holder.submenu = menu
            bar.addItem(holder)
            return menu
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ mask: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let made = NSMenuItem(title: title, action: action, keyEquivalent: key)
            made.keyEquivalentModifierMask = mask
            return made
        }
        _ = add("Ownbuddy", [item("About Ownbuddy", #selector(NSApplication.orderFrontStandardAboutPanel(_:))),
                             item("Settings…", #selector(showSettings(_:)), ","), .separator(),
                             item("Hide Ownbuddy", #selector(NSApplication.hide(_:)), "h"),
                             item("Hide Others", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
                             item("Show All", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
                             item("Quit Ownbuddy", #selector(NSApplication.terminate(_:)), "q")])
        _ = add("File", [item("Save…", #selector(PdfWindow.saveShownPDF(_:)), "s"), item("Print…", #selector(printShown(_:)), "p"),
                         item("Close Window", #selector(NSWindow.performClose(_:)), "w")])
        _ = add("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]),
                         .separator(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
                         item("Paste", #selector(NSText.paste(_:)), "v"),
                         item("Paste and Match Style", #selector(NSTextView.pasteAsPlainText(_:)), "v", [.command, .option, .shift]),
                         item("Select All", #selector(NSText.selectAll(_:)), "a"), .separator(),
                         item("Find…", #selector(findOnPage(_:)), "f"), item("Find Next", #selector(findNext(_:)), "g"),
                         item("Find Previous", #selector(findPrevious(_:)), "g", [.command, .shift])])
        let equals = item("Zoom In", #selector(zoomIn(_:)), "=") // the same key without Shift
        equals.isHidden = true
        equals.allowsKeyEquivalentWhenHidden = true
        _ = add("View", [item("Reload", #selector(reload(_:)), "r"), .separator(), item("Zoom In", #selector(zoomIn(_:)), "+"), equals,
                         item("Zoom Out", #selector(zoomOut(_:)), "-"), item("Actual Size", #selector(actualSize(_:)), "0"), .separator(),
                         item("Enter Full Screen", #selector(NSWindow.toggleFullScreen(_:)), "f", [.command, .control])])
        _ = add("Go", [item("Back", #selector(goBack(_:)), "["), item("Forward", #selector(goForward(_:)), "]"),
                       item("Home", #selector(showHome(_:)), "h", [.command, .shift]),
                       item("Tasks", #selector(showTasks(_:)), "t", [.command, .shift]), .separator(),
                       item("Open in Browser", #selector(openInBrowser(_:)))])
        _ = add("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
                           item("Zoom", #selector(NSWindow.performZoom(_:))), .separator(),
                           item("Ownbuddy", #selector(showMain(_:)), "1"),
                           item("Bring All to Front", #selector(NSApplication.arrangeInFront(_:)))])
        NSApp.helpMenu = add("Help", [item("Keyboard Shortcuts", #selector(showKeys(_:))),
                                      item("Report a Problem", #selector(showReport(_:)))])
        return bar
    }

    private func page(_ path: String) {
        main.show()
        if let url = URL(string: path, relativeTo: Rules.home(port: main.config.port)) { main.go(url.absoluteURL) }
    }

    @objc func showSettings(_ sender: Any?) { page("/settings") }
    @objc func showHome(_ sender: Any?) { page("/") }
    @objc func showTasks(_ sender: Any?) { page("/tasks") }
    @objc func showReport(_ sender: Any?) { page("/report") }
    @objc func showKeys(_ sender: Any?) {
        main.show()
        main.web.evaluateJavaScript("document.getElementById('keys-open')?.click()")
    }
    @objc func showMain(_ sender: Any?) { main.show() }
    @objc func reload(_ sender: Any?) { main.mayLeave { [main] in if $0 { main.web.reload() } } }
    @objc func goBack(_ sender: Any?) { main.back() }
    @objc func goForward(_ sender: Any?) { main.forward() }
    @objc func openInBrowser(_ sender: Any?) {
        main.openOutside(main.emptied ? Rules.home(port: main.config.port) : main.web.url!)
    }
    @objc func printShown(_ sender: Any?) { main.print() }
    @objc func findOnPage(_ sender: Any?) { main.openFind() }
    @objc func findNext(_ sender: Any?) { main.findAgain(backwards: false) }
    @objc func findPrevious(_ sender: Any?) { main.findAgain(backwards: true) }
    @objc func zoomIn(_ sender: Any?) { main.zoom = Self.zoomSteps.first { $0 > main.zoom + 0.001 } ?? 3 }
    @objc func zoomOut(_ sender: Any?) { main.zoom = Self.zoomSteps.last { $0 < main.zoom - 0.001 } ?? 0.5 }
    @objc func actualSize(_ sender: Any?) { main.zoom = 1 }
    private static let zoomSteps = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        let ofPage = [#selector(showSettings(_:)), #selector(showHome(_:)), #selector(showTasks(_:)), #selector(showReport(_:)),
                      #selector(showKeys(_:)), #selector(reload(_:)), #selector(goBack(_:)), #selector(goForward(_:)),
                      #selector(printShown(_:)), #selector(findOnPage(_:)), #selector(findNext(_:)), #selector(findPrevious(_:))]
        guard let action = item.action, ofPage.contains(action) else { return true }
        if main.screen != nil { return false }
        if action == #selector(goBack(_:)) { return main.web.canGoBack }
        if action == #selector(goForward(_:)) { return main.web.canGoForward }
        return true
    }
}
