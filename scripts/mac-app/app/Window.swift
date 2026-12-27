// The window: a web view that shows this copy's own pages and nothing else.
import AppKit
import WebKit

final class MainWindow: NSObject, WKNavigationDelegate, WKUIDelegate {
    let config: Config?
    let window: NSWindow
    let web: WKWebView
    // What a test can read: addresses that would open outside, PDF and download answers, open questions.
    private(set) var openedOutside: [String] = []
    private(set) var pdfs: [String] = []
    private(set) var downloads: [String] = []
    private(set) var dialog: (alert: NSAlert, text: String)?

    init(config: Config?) {
        self.config = config
        let setup = WKWebViewConfiguration()
        setup.applicationNameForUserAgent = "OwnbuddyApp/1 (\(config?.stamp.prefix(8) ?? ""))"
        web = WKWebView(frame: .zero, configuration: setup)
        let screen = NSScreen.main?.visibleFrame.size ?? NSSize(width: 1200, height: 800)
        let size = NSSize(width: min(1200, screen.width), height: min(800, screen.height - 28))
        window = NSWindow(contentRect: NSRect(origin: .zero, size: size),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        window.title = "Ownbuddy"
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 390, height: 560)
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("Ownbuddy")
        web.navigationDelegate = self
        web.uiDelegate = self
        web.allowsBackForwardNavigationGestures = true
    }

    func start() {
        if let port = config?.port { web.load(URLRequest(url: Rules.home(port: port))) }
        show()
    }

    func show() {
        #if OWNBUDDY_TEST
        window.orderFront(nil) // a test must not take the keyboard from the person
        #else
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        #endif
    }

    private func openOutside(_ url: URL) {
        #if OWNBUDDY_TEST
        openedOutside.append(url.absoluteString)
        #else
        NSWorkspace.shared.open(url)
        #endif
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, let port = config?.port else { return decisionHandler(.cancel) }
        let newTab = action.targetFrame == nil
        switch Rules.place(url, port: port, mainFrame: action.targetFrame?.isMainFrame ?? true) {
        case .inside:
            if !newTab { return decisionHandler(.allow) }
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
        let ours = frame.isMainFrame && type == .microphone && config != nil
            && Rules.isOurs(scheme: origin.protocol, host: origin.host, port: origin.port, ourPort: config!.port)
        decisionHandler(ours ? .grant : .deny)
    }

    private func ask(_ text: String, buttons: [String], answer: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = "Ownbuddy"
        alert.informativeText = text
        buttons.forEach { alert.addButton(withTitle: $0) }
        dialog = (alert, text)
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
