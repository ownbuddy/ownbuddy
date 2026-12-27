// The window's content with its bars: the page, a strip above or below it, and a native screen over all.
import AppKit
import WebKit

// The page in the middle, the find bar above it and the download bar below it. A native screen covers all.
final class Content: NSView {
    let web: WKWebView
    var top: Bar? { didSet { swap(oldValue, top) } }
    var bottom: Bar? { didSet { swap(oldValue, bottom) } }
    var screen: ScreenView? { didSet { oldValue?.removeFromSuperview(); screen.map { addSubview($0) }; arrange() } }

    init(_ web: WKWebView, size: NSSize) {
        self.web = web
        super.init(frame: NSRect(origin: .zero, size: size))
        addSubview(web)
        arrange()
    }
    required init?(coder: NSCoder) { nil }

    private func swap(_ old: Bar?, _ new: Bar?) {
        if old !== new { old?.removeFromSuperview() }
        if let new, new.superview == nil { addSubview(new, positioned: .below, relativeTo: screen) }
        arrange()
    }

    func arrange() {
        let width = bounds.width, height = bounds.height
        let above = top?.height(width) ?? 0, below = bottom?.height(width) ?? 0
        top?.frame = NSRect(x: 0, y: height - above, width: width, height: above)
        bottom?.frame = NSRect(x: 0, y: 0, width: width, height: below)
        web.frame = NSRect(x: 0, y: below, width: width, height: max(0, height - above - below))
        screen?.frame = bounds
    }

    override func resizeSubviews(withOldSize oldSize: NSSize) { arrange() }
}

// A strip above or below the page: words on the left, buttons on the right, or below the words when narrow.
class Bar: NSView {
    var buttons: [BarButton] = []
    let label = NSTextField(wrappingLabelWithString: "")

    init(_ text: String) {
        super.init(frame: .zero)
        label.stringValue = text
        label.textColor = Colours.text
        label.isSelectable = false
        addSubview(label)
    }
    required init?(coder: NSCoder) { nil }

    func add(_ title: String, _ press: @escaping () -> Void) {
        let button = BarButton(title, press: press)
        buttons.append(button)
        addSubview(button)
    }

    private var buttonsWide: CGFloat { buttons.reduce(0) { $0 + $1.frame.width + 8 } }
    private func narrow(_ width: CGFloat) -> Bool { width < max(560, buttonsWide + 300) }
    private func textHeight(_ width: CGFloat) -> CGFloat {
        let room = NSRect(x: 0, y: 0, width: max(60, narrow(width) ? width - 24 : width - 32 - buttonsWide), height: 200)
        return ceil(label.cell?.cellSize(forBounds: room).height ?? 17)
    }
    func height(_ width: CGFloat) -> CGFloat { narrow(width) ? textHeight(width) + 56 : max(44, textHeight(width) + 16) }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        guard newSize.width > 0 else { return }
        let stacked = narrow(newSize.width)
        let text = textHeight(newSize.width)
        var x = stacked ? 8 : newSize.width - buttonsWide - 4
        label.frame = NSRect(x: 12, y: stacked ? newSize.height - text - 8 : (newSize.height - text) / 2,
                             width: max(60, stacked ? newSize.width - 24 : x - 20), height: text)
        for button in buttons {
            button.setFrameOrigin(NSPoint(x: x, y: stacked ? 8 : (newSize.height - button.frame.height) / 2))
            x += button.frame.width + 8
        }
    }

    override func draw(_ dirtyRect: NSRect) {
        Colours.surface.setFill()
        bounds.fill()
        Colours.strong.setFill()
        NSRect(x: 0, y: frame.minY > 0 ? 0 : bounds.height - 1, width: bounds.width, height: 1).fill()
    }

    static func announce(_ words: String) {
        NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested,
                             userInfo: [.announcement: words, .priority: NSAccessibilityPriorityLevel.high.rawValue])
    }
}
