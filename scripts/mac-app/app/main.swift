// Start of the app and its menus.
import AppKit

final class AppDelegate: NSObject, NSApplicationDelegate {
    let main = MainWindow(config: Config.load())
    lazy var life = Life(main)
    var unattended = false // a test whose commands ended: no question at quit
    #if OWNBUDDY_TEST
    var driver: TestDriver?
    #endif

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.mainMenu = menus()
        main.show()
        life.start(again: false)
        #if OWNBUDDY_TEST
        driver = TestDriver(self)
        driver?.start()
        #endif
    }

    // Closing the window keeps the app in the Dock; a click on the icon opens it again.
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { false }
    func applicationSupportsSecureRestorableState(_ app: NSApplication) -> Bool { true }

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows flag: Bool) -> Bool {
        reopen()
        return false
    }

    func reopen() {
        main.show()
        life.checkNow()
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        life.quit(unattended: unattended) { NSApp.reply(toApplicationShouldTerminate: $0) }
        return .terminateLater
    }

    @objc func reload(_ sender: Any?) { main.web.reload() }
    @objc func showMain(_ sender: Any?) { main.show() }

    private func menus() -> NSMenu {
        let bar = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            items.forEach { menu.addItem($0) }
            holder.submenu = menu
            bar.addItem(holder)
        }
        func item(_ title: String, _ action: Selector, _ key: String = "", _ mask: NSEvent.ModifierFlags = .command) -> NSMenuItem {
            let made = NSMenuItem(title: title, action: action, keyEquivalent: key)
            made.keyEquivalentModifierMask = mask
            return made
        }
        add("Ownbuddy", [item("Hide Ownbuddy", #selector(NSApplication.hide(_:)), "h"),
                         item("Quit Ownbuddy", #selector(NSApplication.terminate(_:)), "q")])
        add("Edit", [item("Undo", Selector(("undo:")), "z"), item("Redo", Selector(("redo:")), "z", [.command, .shift]),
                     .separator(), item("Cut", #selector(NSText.cut(_:)), "x"), item("Copy", #selector(NSText.copy(_:)), "c"),
                     item("Paste", #selector(NSText.paste(_:)), "v"), item("Select All", #selector(NSText.selectAll(_:)), "a")])
        add("View", [item("Reload", #selector(reload(_:)), "r")])
        add("Window", [item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
                       item("Close Window", #selector(NSWindow.performClose(_:)), "w"),
                       item("Ownbuddy", #selector(showMain(_:)), "1")])
        return bar
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
#if OWNBUDDY_TEST
app.setActivationPolicy(.accessory)
#else
app.setActivationPolicy(.regular)
#endif
app.run()
