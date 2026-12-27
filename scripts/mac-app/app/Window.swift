// The window: a web view that shows this copy's own pages and nothing else.
import AppKit
import WebKit

final class MainWindow: NSObject, WKNavigationDelegate, WKUIDelegate {
    var config: Config
    let window: NSWindow
    let web: WKWebView
    // What a test can read: addresses that would open outside, PDF and download answers, open questions.
    private(set) var openedOutside: [String] = []
    private(set) var pdfs: [String] = []
    private(set) var downloads: [String] = []
    private(set) var revealed: [String] = []
    private(set) var choosingFolder = false
    private(set) var dialog: (alert: NSAlert, text: String)?
    private(set) var screen: ScreenView?
    var pageFailed: () -> Void = {}
    private var asked: URL?    // the last page asked for with GET
    private var lastPage: URL? // the last one that arrived: loaded again after a restart of the server

    init(config: Config) {
        self.config = config
        let setup = WKWebViewConfiguration()
        setup.applicationNameForUserAgent = "OwnbuddyApp/1 (\(config.stamp.prefix(8)))"
        web = WKWebView(frame: .zero, configuration: setup)
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1200, height: 800)
        let size = NSSize(width: min(1200, screen.width), height: min(800, screen.height - 28))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        window.title = "Ownbuddy"
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 390, height: 560)
        let content = NSView(frame: NSRect(origin: .zero, size: size))
        web.frame = content.bounds
        web.autoresizingMask = [.width, .height]
        content.addSubview(web)
        window.contentView = content
        window.center()
        #if !OWNBUDDY_TEST
        window.setFrameAutosaveName("Ownbuddy")
        #endif
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
    }

    // A native screen in front of the page, or the page again. The page stays loaded behind it.
    func cover(_ next: ScreenView?) {
        screen?.removeFromSuperview()
        screen = next
        web.isHidden = next != nil
        guard let next, let content = window.contentView else {
            window.makeFirstResponder(web)
            return
        }
        next.frame = content.bounds
        next.autoresizingMask = [.width, .height]
        content.addSubview(next)
        window.initialFirstResponder = next.lastInOrder
        window.makeFirstResponder(nil)
        next.announce()
    }

    func loadPage() {
        let home = Rules.home(port: config.port)
        web.load(URLRequest(url: lastPage?.port == config.port ? lastPage! : home))
    }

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

    func show() {
        #if OWNBUDDY_TEST
        window.orderFront(nil) // a test must not take the keyboard from the person
        #else
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        #endif
    }

    func openOutside(_ url: URL) {
        #if OWNBUDDY_TEST
        openedOutside.append(url.absoluteString)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let port = config.port
        let newTab = action.targetFrame == nil
        switch Rules.place(url, port: port, mainFrame: action.targetFrame?.isMainFrame ?? true) {
        case .inside:
            if !newTab {
                if action.targetFrame?.isMainFrame == true && action.request.httpMethod == "GET" { asked = url }
                return decisionHandler(.allow)
            }
            webView.load(action.request)
        case .rewrite(let ours):
            webView.load(URLRequest(url: ours))
        case .outside:
            if newTab || action.navigationType == .linkActivated { openOutside(url) }
        case .refused:
            break
        }
        decisionHandler(.cancel)
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if let url = webView.url, url.absoluteString == asked?.absoluteString { lastPage = url }
    }

    // A page that could not be fetched: perhaps the server is restarting, so look now.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let failed = error as NSError
        if failed.domain == NSURLErrorDomain && failed.code != NSURLErrorCancelled { pageFailed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }

    // A PDF or a download never replaces the page. Showing and saving them comes with Files.swift.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        let answer = response.response
        let disposition = (answer as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        let attachment = disposition.lowercased().hasPrefix("attachment")
        let address = answer.url?.absoluteString ?? ""
        if answer.mimeType == "application/pdf" && !attachment {
            pdfs.append(address)
        } else if attachment || !response.canShowMIMEType {
            downloads.append(address)
        } else {
            return decisionHandler(.allow)
        }
        decisionHandler(.cancel)
    }

    // The microphone, only for our own pages. macOS then asks its own question once.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = frame.isMainFrame && type == .microphone
            && Rules.isOurs(scheme: origin.protocol, host: origin.host, port: origin.port, ourPort: config.port)
        decisionHandler(ours ? .grant : .deny)
    }

    private func ask(_ text: String, buttons: [String], answer: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Ownbuddy"
        alert.informativeText = text
        buttons.forEach { alert.addButton(withTitle: $0) }
        present(alert, answer: answer)
    }

    // A question as a sheet. The answer is true for the first button.
    func present(_ alert: NSAlert, answer: @escaping (Bool) -> Void) {
        dialog = (alert, alert.informativeText)
        alert.beginSheetModal(for: window) { [weak self] result in
            self?.dialog = nil
            answer(result == .alertFirstButtonReturn)
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        ask(message, buttons: ["OK"]) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        ask(message, buttons: ["OK", "Cancel"], answer: completionHandler)
    }
}
