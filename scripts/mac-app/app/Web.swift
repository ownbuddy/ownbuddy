// What the web view asks of the app: where it may go, what is a file, the microphone, files to upload, the page's own questions.
import AppKit
import WebKit

extension MainWindow: WKNavigationDelegate, WKUIDelegate {
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { return decisionHandler(.cancel) }
        let newTab = action.targetFrame == nil
        switch Rules.place(url, port: config.port, mainFrame: action.targetFrame?.isMainFrame ?? true) {
        case .inside:
            if action.shouldPerformDownload { return decisionHandler(.download) }
            if newTab {
                webView.load(action.request)
                break
            }
            guard action.targetFrame?.isMainFrame == true else { return decisionHandler(.allow) }
            let get = action.request.httpMethod == "GET"
            if get && url.fragment != nil && plain(url) == webView.url.map(plain) { return decisionHandler(.allow) } // a jump in the page
            if get && url.scheme != "about" { asked = url }
            // A GET from a link may turn out to be a file, which leaves the page: it is asked about when the answer is here.
            // The rest changes the page for sure, or sends something, so it is asked about now.
            if get && action.navigationType != .backForward && action.navigationType != .reload { return decisionHandler(.allow) }
            return mayLeave { decisionHandler($0 ? .allow : .cancel) }
        case .rewrite(let ours):
            webView.load(URLRequest(url: ours))
        case .outside:
            if newTab || action.navigationType == .linkActivated { openOutside(url) }
        case .refused:
            break
        }
        decisionHandler(.cancel)
    }

    private func plain(_ url: URL) -> String { String(url.absoluteString.prefix { $0 != "#" }) }

    // A PDF or a download never replaces the page: the answer itself is saved, also the answer to a sent form.
    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse,
                 decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        if kind(response.response, canShow: response.canShowMIMEType) != .page {
            leaving = false
            return decisionHandler(.download)
        }
        guard response.isForMainFrame else { return decisionHandler(.allow) }
        mayLeave { decisionHandler($0 ? .allow : .cancel) }
    }

    func kind(_ answer: URLResponse, canShow: Bool) -> Kind {
        let disposition = (answer as? HTTPURLResponse)?.value(forHTTPHeaderField: "Content-Disposition") ?? ""
        return Rules.kind(mime: answer.mimeType, disposition: disposition, canShow: canShow)
    }

    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
        files.take(download, view: false)
    }

    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) {
        files.take(download, view: kind(navigationResponse.response, canShow: navigationResponse.canShowMIMEType) == .pdf)
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        leaving = false
        pageNumber += 1 // another page: what the last one said does not count for it
        said = nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        guard let url = webView.url, url.scheme == "http" else { return }
        if url.absoluteString == asked?.absoluteString { lastPage = url }
        hidden()
    }

    // "Hide private details" was chosen: set before the first page's own scripts, once.
    func hideAtFirstPage() {
        let script = "try { localStorage.setItem('ownbuddy-ui-mask', 'on') } catch (e) {}"
        web.configuration.userContentController.addUserScript(WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    }

    private func hidden() {
        guard !web.configuration.userContentController.userScripts.isEmpty else { return }
        web.configuration.userContentController.removeAllUserScripts()
        Prefs.set("beforeYouStart", "done")
    }

    // A page that could not be fetched: perhaps the server is restarting, so look now.
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        leaving = false
        let failed = error as NSError
        if failed.domain == NSURLErrorDomain && failed.code != NSURLErrorCancelled { pageFailed() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { loadPage() }

    // The microphone, only for our own pages. macOS then asks its own question once.
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin,
                 initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType,
                 decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        let ours = frame.isMainFrame && type == .microphone && hears(scheme: origin.protocol, host: origin.host, port: origin.port)
        decisionHandler(ours ? .grant : .deny)
    }

    // Our own address, and only while the app knows that our server is the one behind it.
    func hears(scheme: String, host: String, port: Int) -> Bool {
        isUp() && Rules.isOurs(scheme: scheme, host: host, port: port, ourPort: config.port)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        files.choose(several: parameters.allowsMultipleSelection, done: completionHandler)
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        question("Ownbuddy", message, ["OK"], safe: 0) { _ in completionHandler() }
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String,
                 initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        question("Ownbuddy", message, ["OK", "Cancel"], safe: 1) { completionHandler($0 == 0) }
    }
}
