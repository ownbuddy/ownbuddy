// The window: a web view that shows this copy's own pages, with the app's own screens and bars around it.
// What the web view asks of the app is in Web.swift.
import AppKit
import WebKit

final class MainWindow: NSObject, NSWindowDelegate {
    var config: Config
    let window: NSWindow
    let web: WKWebView
    let content: Content
    lazy var files = Files(self)
    // What a test can read: addresses that would open outside, folders shown, prints asked for.
    private(set) var openedOutside: [String] = []
    var revealed: [String] = []
    var prints: [String] = []
    private(set) var choosingFolder = false
    private(set) var dialog: (alert: NSAlert, text: String)?
    private var safeAnswer = 0
    var pageFailed: () -> Void = {}
    var isUp: () -> Bool = { false }
    var said: Bool?  // the page's last answer to "is there a recording?"
    var pageNumber = 0
    var asked: URL?    // the last page asked for with GET
    var lastPage: URL? // the last one that arrived: loaded again after a restart of the server
    var leaving = false // the person chose to leave a recording: this page change is not asked about again
    var pending: URL?   // asked for from outside before Ownbuddy was up
    private var dropped = false // the page was emptied, to end a recording
    let history = NSSegmentedControl()
    private var watched: [NSKeyValueObservation] = []

    var screen: ScreenView? { content.screen }

    init(config: Config) {
        self.config = config
        let setup = WKWebViewConfiguration()
        setup.applicationNameForUserAgent = "OwnbuddyApp/1 (\(config.stamp.prefix(8)))"
        web = WKWebView(frame: .zero, configuration: setup)
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1200, height: 800)
        let size = NSSize(width: min(1200, screen.width), height: min(800, screen.height - 28))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        content = Content(web, size: size)
        super.init()
        window.title = "Ownbuddy"
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 390, height: 560)
        window.contentView = content
        window.delegate = self
        addHistoryButtons()
        window.center()
        #if !OWNBUDDY_TEST
        window.setFrameAutosaveName("Ownbuddy")
        #endif
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
        zoom = Prefs.string("zoom").flatMap(Double.init) ?? 1
    }

    // MARK: - Back and Forward, beside the window's own buttons

    private func addHistoryButtons() {
        history.segmentCount = 2
        history.trackingMode = .momentary
        history.segmentStyle = .separated
        for (index, name) in ["Back", "Forward"].enumerated() {
            history.setImage(NSImage(systemSymbolName: index == 0 ? "arrow.left" : "arrow.right", accessibilityDescription: name), forSegment: index)
            history.setToolTip(name, forSegment: index)
            history.setEnabled(false, forSegment: index)
        }
        history.target = self
        history.action = #selector(historyPressed)
        history.sizeToFit()
        let holder = NSView(frame: NSRect(x: 0, y: 0, width: history.frame.width + 12, height: 28))
        history.setFrameOrigin(NSPoint(x: 6, y: (28 - history.frame.height) / 2))
        holder.addSubview(history)
        let bar = NSTitlebarAccessoryViewController()
        bar.view = holder
        bar.layoutAttribute = .leading
        window.addTitlebarAccessoryViewController(bar)
        watched = [web.observe(\.canGoBack) { [weak self] web, _ in self?.history.setEnabled(web.canGoBack, forSegment: 0) },
                   web.observe(\.canGoForward) { [weak self] web, _ in self?.history.setEnabled(web.canGoForward, forSegment: 1) }]
    }

    @objc private func historyPressed() { if history.selectedSegment == 0 { back() } else { forward() } }
    func back() { if web.canGoBack { leave { [web] in web.goBack() } } }
    func forward() { if web.canGoForward { leave { [web] in web.goForward() } } }

    // MARK: - what is shown

    // A native screen in front of the page, or the page again. The page stays loaded behind it.
    func cover(_ next: ScreenView?) {
        content.screen = next
        web.isHidden = next != nil
        guard let next else {
            window.makeFirstResponder(web)
            return
        }
        window.initialFirstResponder = next.lastInOrder
        window.makeFirstResponder(nil)
        next.announce()
    }

    func loadPage() {
        dropped = false
        let home = Rules.home(port: config.port)
        web.load(URLRequest(url: lastPage?.port == config.port ? lastPage! : home))
    }

    var emptied: Bool { web.url == nil || web.url?.scheme == "about" }

    // Nothing of the old page goes on running. Its address is kept, for when Ownbuddy is up again.
    func empty() {
        dropped = false // opening the window must not put the page back by itself
        guard !emptied else { return }
        leaving = true
        web.load(URLRequest(url: URL(string: "about:blank")!))
    }

    // After the server started again. A page with a recording is left as it is.
    func refresh() {
        askPage { [weak self] recording in if !recording { self?.loadPage() } }
    }

    // A page the app itself asks for: a menu item or an alert that was clicked.
    func go(_ url: URL) {
        dropped = false
        leave { [web] in web.load(URLRequest(url: url)) }
    }

    var zoom: Double {
        get { Double(web.pageZoom) }
        set {
            web.pageZoom = CGFloat(min(3, max(0.5, newValue)))
            Prefs.set("zoom", String(Double(web.pageZoom)))
        }
    }

    // MARK: - a recording

    // The page's own rule (speak.js, notes-record.js): a listener that stops "beforeunload" has something to lose.
    // A busy page is waited for 3 seconds. Then what it said last counts, and a page that never said is taken to record.
    func askPage(_ done: @escaping (Bool) -> Void) {
        guard !emptied else { return DispatchQueue.main.async { done(false) } }
        var answered = false
        let page = pageNumber
        let say = { (recording: Bool) in
            if answered { return }
            answered = true
            done(recording)
        }
        web.callAsyncJavaScript("return !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))",
                                arguments: [:], in: nil, in: .page) { [weak self] result in
            let answer = (try? result.get()) as? Bool
            if let answer, self?.pageNumber == page { self?.said = answer } // also a late one
            say(answer ?? false)
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in say(self?.said ?? true) }
    }

    // Before the page changes. answer is true when it may.
    func mayLeave(_ answer: @escaping (Bool) -> Void) {
        if leaving { return answer(true) }
        if dialog != nil { return answer(false) } // a question is open already: the page stays
        askPage { [weak self] recording in
            guard let self, recording else { return answer(true) }
            self.question("Leave this page?", "The recording on this page is lost if you leave.", ["Stay", "Leave"], safe: 0) { choice in
                self.leaving = choice == 1
                answer(choice == 1)
            }
        }
    }

    private func leave(_ work: @escaping () -> Void) {
        mayLeave { if $0 { work() } }
    }

    // An empty page in place of the recording one, so the microphone goes off. It replaces it in the history too.
    func drop() {
        dropped = true
        leaving = true
        web.evaluateJavaScript("location.replace('about:blank')")
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool {
        guard dialog == nil else { return false }
        askPage { [weak self] recording in
            guard let self else { return }
            guard recording else { return self.window.close() }
            self.question("Your recording is not saved yet", "If you close the window, this recording is lost.", ["Keep it", "Close and lose it"], safe: 0) { choice in
                guard choice == 1 else { return }
                self.drop()
                self.window.close()
            }
        }
        return false
    }

    func show() {
        #if OWNBUDDY_TEST
        window.orderFront(nil) // a test must not take the keyboard from the person
        #else
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        #endif
        if dropped, let page = lastPage {
            dropped = false
            web.callAsyncJavaScript("location.replace(address)", arguments: ["address": page.absoluteString], in: nil, in: .page)
        }
    }

    // MARK: - outside the window

    func reveal(_ file: URL) {
        #if OWNBUDDY_TEST
        revealed.append(file.path)
        #else
        NSWorkspace.shared.activateFileViewerSelecting([file])
        #endif
    }

    func chooseFolder(_ chosen: @escaping (URL) -> Void) {
        #if OWNBUDDY_TEST
        choosingFolder = true // the test driver gives the folder
        #else
        let panel = NSOpenPanel()
        panel.canChooseDirectories = true
        panel.canChooseFiles = false
        panel.beginSheetModal(for: window) { result in
            if result == .OK, let url = panel.url { chosen(url) }
        }
        #endif
    }

    func openOutside(_ url: URL) {
        #if OWNBUDDY_TEST
        openedOutside.append(url.absoluteString)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    func print() {
        #if OWNBUDDY_TEST
        prints.append(web.url?.absoluteString ?? "")
        #else
        let job = web.printOperation(with: NSPrintInfo.shared)
        job.view?.frame = web.bounds
        job.runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        #endif
    }

    // MARK: - questions, as sheets

    // The first button is the default. safe is the one Escape presses. The answer is the number of the button.
    func question(_ title: String, _ text: String, _ buttons: [String], safe: Int, answer: @escaping (Int) -> Void) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        buttons.forEach { alert.addButton(withTitle: $0) }
        show()
        present(alert, safe: safe, answer: answer)
    }

    func present(_ alert: NSAlert, safe: Int, answer: @escaping (Int) -> Void) {
        // AppKit gives Escape to a button named "Cancel" only. For another safe button, an unseen one passes it on.
        if alert.buttons.indices.contains(safe), alert.buttons[safe].title != "Cancel", alert.buttons.count > 1 {
            let escape = BarButton("") { [weak self] in self?.dismissDialog() }
            escape.keyEquivalent = "\u{1b}"
            escape.isTransparent = true
            escape.refusesFirstResponder = true
            escape.setAccessibilityElement(false)
            escape.cell?.setAccessibilityElement(false)
            escape.frame = NSRect(x: 0, y: 0, width: 1, height: 1)
            alert.accessoryView = escape
        }
        safeAnswer = safe
        dialog = (alert, alert.informativeText)
        alert.beginSheetModal(for: window) { [weak self] result in
            self?.dialog = nil
            answer(result.rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue)
        }
    }

    // Ends an open question with its safe answer.
    func dismissDialog() {
        guard let dialog else { return }
        window.endSheet(dialog.alert.window, returnCode: NSApplication.ModalResponse(NSApplication.ModalResponse.alertFirstButtonReturn.rawValue + safeAnswer))
    }
}
