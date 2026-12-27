// Find on the page: a small bar under the title bar. Return is Next, Escape closes.
import AppKit
import WebKit

final class FindBar: Bar, NSTextFieldDelegate {
    let field = NSTextField()
    private let web: WKWebView
    private let close: () -> Void

    init(_ web: WKWebView, close: @escaping () -> Void) {
        self.web = web
        self.close = close
        super.init("")
        field.delegate = self
        field.setAccessibilityLabel("Find")
        addSubview(field)
        add("Previous") { [weak self] in self?.find(backwards: true) }
        add("Next") { [weak self] in self?.find(backwards: false) }
        add("Done") { [weak self] in self?.done() }
        var last: NSView = field
        for button in buttons { last.nextKeyView = button; last = button }
        last.nextKeyView = field
    }
    required init?(coder: NSCoder) { nil }

    override func height(_ width: CGFloat) -> CGFloat { 40 }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        var x = newSize.width - 8
        for button in buttons.reversed() {
            x -= button.frame.width
            button.setFrameOrigin(NSPoint(x: x, y: (newSize.height - button.frame.height) / 2))
            x -= 4
        }
        let words: CGFloat = label.stringValue.isEmpty ? 0 : 70
        label.frame = NSRect(x: x - words, y: (newSize.height - 17) / 2, width: words, height: 17)
        field.frame = NSRect(x: 8, y: (newSize.height - 22) / 2, width: max(40, min(320, x - words - 16)), height: 22)
    }

    func find(backwards: Bool) {
        let words = field.stringValue
        guard !words.isEmpty else { return said("") }
        let how = WKFindConfiguration()
        how.backwards = backwards
        how.wraps = true
        web.find(words, configuration: how) { [weak self] result in self?.said(result.matchFound ? "" : "Not found") }
    }

    private func said(_ words: String) {
        label.stringValue = words
        setFrameSize(frame.size)
        if !words.isEmpty { Bar.announce(words) }
    }

    func done() { close() }

    func control(_ control: NSControl, textView: NSTextView, doCommandBy command: Selector) -> Bool {
        if command == #selector(NSResponder.insertNewline(_:)) { find(backwards: false) } else if command == #selector(NSResponder.cancelOperation(_:)) { done() } else { return false }
        return true
    }
}

extension MainWindow {
    var findBar: FindBar? { content.top as? FindBar }

    func openFind() {
        if findBar == nil {
            content.top = FindBar(web) { [weak self] in
                guard let self else { return }
                self.content.top = nil
                self.window.makeFirstResponder(self.web)
            }
        }
        window.makeFirstResponder(findBar?.field)
    }

    func findAgain(backwards: Bool) {
        if let findBar { findBar.find(backwards: backwards) } else { openFind() }
    }
}
