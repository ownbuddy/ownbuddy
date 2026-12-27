// The colours of the default look (route.css) and the buttons of the native screens and bars.
import AppKit

enum Colours {
    private static func pick(_ light: Int, _ dark: Int) -> NSColor {
        NSColor(name: nil) { look in
            let hex = look.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua ? dark : light
            return NSColor(srgbRed: CGFloat(hex >> 16 & 255) / 255, green: CGFloat(hex >> 8 & 255) / 255,
                           blue: CGFloat(hex & 255) / 255, alpha: 1)
        }
    }
    static let bg = pick(0xf3f5fa, 0x0e1424), surface = pick(0xffffff, 0x172036)
    static let text = pick(0x131c33, 0xeef1fb), muted = pick(0x48526e, 0xb3bcd8)
    static let accent = pick(0x2b46d8, 0xa6b6ff), accentInk = pick(0xffffff, 0x0c1233)
    static let strong = pick(0x6f7893, 0x7784a8), danger = pick(0xa8362b, 0xf7a39c)
}

final class PillButton: NSButton {
    let choice: Choice
    private let primary: Bool
    private let press: (Choice) -> Void

    init(_ choice: Choice, primary: Bool, press: @escaping (Choice) -> Void) {
        self.choice = choice
        self.primary = primary
        self.press = press
        super.init(frame: .zero)
        title = choice.rawValue
        isBordered = false
        focusRingType = .exterior
        target = self
        action = #selector(pressed)
        if primary { keyEquivalent = "\r" }
        translatesAutoresizingMaskIntoConstraints = false
        heightAnchor.constraint(equalToConstant: 44).isActive = true
    }
    required init?(coder: NSCoder) { nil }

    @objc private func pressed() { press(choice) }

    // Tab reaches every button, also when the Mac's keyboard navigation setting is off.
    override var acceptsFirstResponder: Bool { true }
    override var canBecomeKeyView: Bool { true }

    private var words: NSAttributedString {
        NSAttributedString(string: title, attributes: [.font: NSFont.systemFont(ofSize: 14, weight: .bold),
                                                       .foregroundColor: primary ? Colours.accentInk : Colours.text])
    }
    override var intrinsicContentSize: NSSize { NSSize(width: ceil(words.size().width) + 44, height: 44) }

    private var shape: NSBezierPath { NSBezierPath(roundedRect: bounds.insetBy(dx: 1, dy: 1), xRadius: 21, yRadius: 21) }
    override func draw(_ dirtyRect: NSRect) {
        let pill = shape
        (primary ? Colours.accent : Colours.surface).setFill()
        pill.fill()
        (primary ? Colours.accent : Colours.strong).setStroke()
        pill.lineWidth = 2
        pill.stroke()
        let size = words.size()
        words.draw(at: NSPoint(x: (bounds.width - size.width) / 2, y: (bounds.height - size.height) / 2))
    }
    override var focusRingMaskBounds: NSRect { bounds }
    override func drawFocusRingMask() { shape.fill() }
}

// A button of a bar. Tab reaches it, also when the Mac's keyboard navigation setting is off.
final class BarButton: NSButton {
    private var press: () -> Void = {}
    convenience init(_ title: String, press: @escaping () -> Void) {
        self.init(frame: .zero)
        self.title = title
        self.press = press
        bezelStyle = .rounded
        target = self
        action = #selector(pressed)
        sizeToFit()
    }
    @objc private func pressed() { press() }
    override var acceptsFirstResponder: Bool { true }
    override var canBecomeKeyView: Bool { true }
}
