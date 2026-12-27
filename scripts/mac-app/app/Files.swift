// Files in and out: downloads and their bar, the PDF window, and choosing files to upload.
import AppKit
import PDFKit
import WebKit

final class Files: NSObject, WKDownloadDelegate {
    private unowned let main: MainWindow
    private struct Job { let view: Bool; var file: URL? }
    private var jobs: [ObjectIdentifier: (WKDownload, Job)] = [:]
    private(set) var pdf: PdfWindow?
    // What a test can read and set: files saved and opened, file panels asked for and what the person "chooses" there.
    private(set) var saved: [String] = []
    private(set) var opened: [String] = []
    private(set) var panels: [Bool] = [] // may several be chosen?
    var chosen: [URL] = []
    private let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("ownbuddy-pdf-\(getpid())")

    init(_ main: MainWindow) { self.main = main }

    func take(_ download: WKDownload, view: Bool) {
        jobs[ObjectIdentifier(download)] = (download, Job(view: view, file: nil))
        download.delegate = self
    }

    // Taken: there is something by that name, also a broken link, or another download is about to write it.
    private func freeFile(_ folder: URL, _ name: String) -> URL {
        let coming = Set(jobs.values.compactMap { $0.1.file?.path.lowercased() })
        let free = Rules.freeName(name) { next in
            let path = folder.appendingPathComponent(next).path
            var info = stat()
            return lstat(path, &info) == 0 || coming.contains(path.lowercased())
        }
        return folder.appendingPathComponent(free)
    }

    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String,
                  completionHandler: @escaping (URL?) -> Void) {
        guard var job = jobs[ObjectIdentifier(download)]?.1 else { return completionHandler(nil) }
        let name = Rules.safeName(suggestedFilename)
        var folder = Config.downloads
        if job.view { // only to be read: kept until its window closes
            folder = temporary.appendingPathComponent(UUID().uuidString)
            try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        }
        let file = freeFile(folder, name)
        // WebKit says nothing when it may not write there, so that is tried first: an empty file, made and taken away.
        let probe = Darwin.open(file.path, O_CREAT | O_EXCL | O_WRONLY, 0o600)
        guard probe >= 0 else {
            jobs[ObjectIdentifier(download)] = nil
            failedBar()
            return completionHandler(nil)
        }
        Darwin.close(probe)
        unlink(file.path)
        job.file = file
        jobs[ObjectIdentifier(download)] = (download, job)
        completionHandler(job.file)
    }

    func download(_ download: WKDownload, willPerformHTTPRedirection response: HTTPURLResponse, newRequest request: URLRequest,
                  decisionHandler: @escaping (WKDownload.RedirectPolicy) -> Void) {
        let ours = request.url.map { Rules.isOurs(scheme: $0.scheme, host: $0.host, port: $0.port, ourPort: main.config.port) } ?? false
        decisionHandler(ours ? .allow : .cancel)
    }

    func downloadDidFinish(_ download: WKDownload) {
        guard let job = jobs.removeValue(forKey: ObjectIdentifier(download))?.1, let file = job.file else { return }
        if job.view { return showPdf(file) }
        saved.append(file.path)
        savedBar(file)
    }

    func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
        // The name was free when it was chosen, so what is there now is our own half file.
        guard let job = jobs.removeValue(forKey: ObjectIdentifier(download))?.1 else { return } // already said
        if let file = job.file { try? FileManager.default.removeItem(at: file) }
        failedBar()
    }

    // MARK: - the bar at the bottom

    private func savedBar(_ file: URL) {
        let bar = Bar("Saved to Downloads: \(file.lastPathComponent)")
        bar.add("Open") { [weak self] in self?.open(file) }
        bar.add("Show in Finder") { [weak self] in self?.main.reveal(file) }
        show(bar)
    }

    func failedBar() {
        let bar = Bar("The file could not be saved. Allow Ownbuddy to use the Downloads folder in System Settings.")
        bar.add("Open System Settings") { [weak self] in
            self?.main.openOutside(URL(string: "x-apple.systempreferences:com.apple.preference.security?Privacy_FilesAndFolders")!)
        }
        show(bar)
    }

    private func show(_ bar: Bar) {
        bar.add("Close") { [weak self] in self?.main.content.bottom = nil }
        main.content.bottom = bar
        Bar.announce(bar.label.stringValue)
    }

    private func open(_ file: URL) {
        #if OWNBUDDY_TEST
        opened.append(file.path)
        #else
        NSWorkspace.shared.open(file)
        #endif
    }

    // MARK: - reading a PDF

    private func showPdf(_ file: URL) {
        guard let document = PDFDocument(url: file) else { return failedBar() }
        pdf?.window.close()
        pdf = PdfWindow(file, document, files: self)
    }

    func closed(_ window: PdfWindow) {
        try? FileManager.default.removeItem(at: window.file.deletingLastPathComponent())
        if pdf === window { pdf = nil }
    }

    // "Save…": the person chooses where, starting in Downloads. The panel itself asks before it replaces a file.
    func save(_ window: PdfWindow) {
        #if OWNBUDDY_TEST
        let file = freeFile(Config.downloads, window.file.lastPathComponent)
        if (try? FileManager.default.copyItem(at: window.file, to: file)) != nil { saved.append(file.path) }
        #else
        let panel = NSSavePanel()
        panel.directoryURL = Config.downloads
        panel.nameFieldStringValue = window.file.lastPathComponent
        panel.beginSheetModal(for: window.window) { [weak self] result in
            guard result == .OK, let target = panel.url else { return }
            guard let data = try? Data(contentsOf: window.file), (try? data.write(to: target, options: .atomic)) != nil else {
                self?.failedBar()
                return
            }
        }
        #endif
    }

    func forget() { try? FileManager.default.removeItem(at: temporary) }

    // MARK: - choosing files to upload

    func choose(several: Bool, done: @escaping ([URL]?) -> Void) {
        panels.append(several)
        #if OWNBUDDY_TEST
        done(chosen.isEmpty ? nil : several ? chosen : [chosen[0]])
        #else
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = several
        panel.canChooseDirectories = false
        panel.canChooseFiles = true
        panel.beginSheetModal(for: main.window) { result in done(result == .OK ? panel.urls : nil) }
        #endif
    }
}

final class PdfWindow: NSObject, NSWindowDelegate {
    let file: URL
    let window: NSWindow
    let view = PDFView()
    private(set) var buttons: [BarButton] = []
    private unowned let files: Files

    init(_ file: URL, _ document: PDFDocument, files: Files) {
        self.file = file
        self.files = files
        let room = NSScreen.main?.visibleFrame.height ?? 800
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 700, height: min(880, room - 40)),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        super.init()
        window.title = file.lastPathComponent
        window.isReleasedWhenClosed = false
        window.contentMinSize = NSSize(width: 390, height: 400)
        view.document = document
        view.autoScales = true
        window.contentView = view
        buttons = [BarButton("Save…") { [weak self] in self?.saveShownPDF(nil) }, BarButton("Print…") { [weak self] in self?.printShown(nil) }]
        let holder = NSView(frame: NSRect(x: 0, y: 0, width: buttons.reduce(8) { $0 + $1.frame.width + 4 }, height: 28))
        var x: CGFloat = 4
        for button in buttons {
            button.setFrameOrigin(NSPoint(x: x, y: (28 - button.frame.height) / 2))
            x += button.frame.width + 4
            holder.addSubview(button)
        }
        let bar = NSTitlebarAccessoryViewController()
        bar.view = holder
        bar.layoutAttribute = .trailing
        window.addTitlebarAccessoryViewController(bar)
        window.delegate = self
        window.center()
        #if OWNBUDDY_TEST
        window.orderFront(nil)
        #else
        window.makeKeyAndOrderFront(nil)
        #endif
    }

    @objc func saveShownPDF(_ sender: Any?) { files.save(self) }

    @objc func printShown(_ sender: Any?) {
        #if OWNBUDDY_TEST
        files.printed(file)
        #else
        view.document?.printOperation(for: NSPrintInfo.shared, scalingMode: .pageScaleDownToFit, autoRotate: true)?
            .runModal(for: window, delegate: nil, didRun: nil, contextInfo: nil)
        #endif
    }

    func windowWillClose(_ notification: Notification) { files.closed(self) }
}

#if OWNBUDDY_TEST
extension Files {
    func printed(_ file: URL) { main.prints.append(file.path) }
}
#endif
