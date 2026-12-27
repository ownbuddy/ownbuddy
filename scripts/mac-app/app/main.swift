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
        Files.removeLeftOver()
        NSApp.mainMenu = menus()
        main.show()
        life.begin()
        #if OWNBUDDY_TEST
        // A test that opens the app as the Finder does gives it no commands: then it just runs.
        var input = stat()
        if fstat(0, &input) == 0, input.st_mode & S_IFMT != S_IFCHR {
            driver = TestDriver(self)
            driver?.start()
        }
        #endif
    }

    // "open -a" with an address, as a clicked Mac alert does, also when the app was not running yet.
    func application(_ application: NSApplication, open urls: [URL]) {
        urls.forEach { life.open($0) }
    }

    func applicationWillTerminate(_ notification: Notification) { main.files.forget() }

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
