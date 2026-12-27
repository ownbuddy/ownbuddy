// The app's own screens (8.4): native views, so no web page can press their buttons. Colours of route.css.
import AppKit

enum Choice: String {
    case tryAgain = "Try again", startAgain = "Start again", download = "Download Node.js", details = "Show details"
    case quit = "Quit", chooseFolder = "Choose the folder…", systemSettings = "Open System Settings"
}

enum Screen: Equatable {
    case wait, starting, settingUp, slow, nodeMissing, nodeOld, port, copy(String), didNotStart, stopped, restarting
    case noMacApp, folderGone(wrong: Bool), access

    var name: String {
        switch self {
        case .wait: return "wait"
        case .starting: return "starting"
        case .settingUp: return "setting-up"
        case .slow: return "slow"
        case .nodeMissing: return "node-missing"
        case .nodeOld: return "node-old"
        case .port: return "port"
        case .copy: return "copy"
        case .didNotStart: return "did-not-start"
        case .stopped: return "stopped"
        case .restarting: return "restarting"
        case .noMacApp: return "no-mac-app"
        case .folderGone: return "folder-gone"
        case .access: return "access"
        }
    }

    var title: String {
        switch self {
        case .wait: return ""
        case .starting: return "Starting Ownbuddy"
        case .settingUp: return "Getting Ownbuddy ready"
        case .slow: return "Still starting"
        case .nodeMissing: return "One program is missing"
        case .nodeOld: return "One program is too old"
        case .port: return "Ownbuddy cannot start yet"
        case .copy: return "Another copy of Ownbuddy is open"
        case .didNotStart: return "Ownbuddy did not start"
        case .stopped: return "Ownbuddy stopped"
        case .restarting: return "Ownbuddy is restarting"
        case .noMacApp: return "This version has no Mac app"
        case .folderGone: return "Ownbuddy cannot find its folder"
        case .access: return "Ownbuddy may not open its folder"
        }
    }

    var text: String {
        switch self {
        case .wait, .starting: return ""
        case .settingUp: return "This takes a few minutes. You can wait here."
        case .slow: return "This is taking longer than usual. You can wait here."
        case .nodeMissing: return "Ownbuddy runs on a free program called Node.js. Download it, install it, then press Try again."
        case .nodeOld: return "Ownbuddy needs a newer Node.js. Download the newest one, install it, then press Try again."
        case .port: return "Another program is using the place Ownbuddy needs. Restart your Mac, then open Ownbuddy again."
        case .copy(let folder): return "That copy is in the folder “\(folder)”. To use this one, stop the other with its Stop Ownbuddy file, then press Try again."
        case .didNotStart: return "Press Try again. If it happens twice, ask the person who helped you set up Ownbuddy, and show them the details."
        case .stopped: return "Your saved files are still there. Text you typed but did not save may be lost."
        case .restarting: return "This window comes back by itself."
        case .noMacApp: return "Open Ownbuddy with the file Start Ownbuddy in its folder. After the next update this app works again."
        case .folderGone: return "It may have been moved, renamed or deleted. Choose it again. If you deleted it, look in the Bin."
        case .access: return "Open System Settings, then Privacy and Security, then Files and Folders. Switch on the folder under Ownbuddy. Then press Try again."
        }
    }

    var red: String {
        self == .folderGone(wrong: true) ? "That is not the Ownbuddy folder. Choose the folder that holds the file Start Ownbuddy." : ""
    }

    var spins: Bool { [.starting, .settingUp, .slow, .restarting].contains(self) }

    // Left to right. The primary button, if any, is the last one.
    var buttons: [Choice] {
        switch self {
        case .wait, .starting, .restarting: return []
        case .settingUp, .slow, .noMacApp: return [.quit]
        case .nodeMissing, .nodeOld: return [.download, .tryAgain]
        case .port, .copy: return [.quit, .tryAgain]
        case .didNotStart: return [.details, .tryAgain]
        case .stopped: return [.details, .startAgain]
        case .folderGone: return [.quit, .chooseFolder]
        case .access: return [.systemSettings, .tryAgain]
        }
    }

    // Quit answers Return only where it is all there is to do, never while the person is just waiting.
    var primary: Choice? { self == .noMacApp ? .quit : buttons.last == .quit ? nil : buttons.last }
}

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

private final class Page: NSView { override var isFlipped: Bool { true } }

// One centred column, 440 points at most. It scrolls when it does not fit.
final class ScreenView: NSView {
    let screen: Screen
    private(set) var buttons: [PillButton] = []
    private let row = NSStackView()
    private var full: [NSLayoutConstraint] = []
    private var heading: NSTextField?
    // AppKit's first Tab goes to the button after this one, so this is the last in the order on screen.
    private(set) var lastInOrder: PillButton?

    init(_ screen: Screen, press: @escaping (Choice) -> Void) {
        self.screen = screen
        super.init(frame: .zero)
        guard screen != .wait else { return }

        let column = NSStackView()
        column.orientation = .vertical
        column.alignment = .centerX
        column.spacing = 12
        let add = { (view: NSView) in column.addArrangedSubview(view) }

        let icon = NSImageView()
        icon.image = Bundle.main.image(forResource: "icon") ?? NSApp.applicationIconImage
        icon.imageScaling = .scaleProportionallyUpOrDown
        icon.setAccessibilityElement(false)
        icon.cell?.setAccessibilityElement(false)
        add(icon)
        icon.widthAnchor.constraint(equalToConstant: 96).isActive = true
        icon.heightAnchor.constraint(equalToConstant: 96).isActive = true

        let label = { (words: String, font: NSFont, colour: NSColor) -> NSTextField in
            let made = NSTextField(wrappingLabelWithString: words)
            made.font = font
            made.textColor = colour
            made.alignment = .center
            made.isSelectable = false
            made.setContentCompressionResistancePriority(.defaultLow, for: .horizontal)
            add(made)
            made.widthAnchor.constraint(equalTo: column.widthAnchor).isActive = true
            return made
        }
        let bold = NSFont.systemFont(ofSize: 26, weight: .bold)
        let round = bold.fontDescriptor.withDesign(.rounded).flatMap { NSFont(descriptor: $0, size: 26) } ?? bold
        heading = label(screen.title, round, Colours.text)
        if screen.spins {
            let spinner = NSProgressIndicator()
            spinner.style = .spinning
            spinner.isDisplayedWhenStopped = true
            spinner.setAccessibilityLabel(screen.title)
            if !NSWorkspace.shared.accessibilityDisplayShouldReduceMotion { spinner.startAnimation(nil) }
            add(spinner)
        }
        if !screen.text.isEmpty { _ = label(screen.text, .systemFont(ofSize: 15), Colours.muted) }
        if !screen.red.isEmpty { _ = label(screen.red, .systemFont(ofSize: 15, weight: .semibold), Colours.danger) }

        buttons = screen.buttons.map { PillButton($0, primary: $0 == screen.primary, press: press) }
        if !buttons.isEmpty {
            row.spacing = 8
            row.setHuggingPriority(.required, for: .horizontal) // as wide as its buttons, so the column centres it
            add(row)
            column.setCustomSpacing(20, after: column.arrangedSubviews[column.arrangedSubviews.count - 2])
            arrange(narrow: false)
        }
        place(column)
    }
    required init?(coder: NSCoder) { nil }

    private func place(_ column: NSStackView) {
        let scroll = NSScrollView()
        scroll.drawsBackground = false
        scroll.hasVerticalScroller = true
        scroll.autohidesScrollers = true
        let page = Page()
        scroll.documentView = page
        addSubview(scroll)
        page.addSubview(column)
        for view in [scroll, page, column] as [NSView] { view.translatesAutoresizingMaskIntoConstraints = false }
        let wide = column.widthAnchor.constraint(equalToConstant: 440)
        let tall = page.heightAnchor.constraint(equalTo: scroll.contentView.heightAnchor)
        wide.priority = NSLayoutConstraint.Priority(490) // below the window's own size, so it never grows the window
        tall.priority = .defaultLow
        NSLayoutConstraint.activate([
            scroll.topAnchor.constraint(equalTo: topAnchor), scroll.bottomAnchor.constraint(equalTo: bottomAnchor),
            scroll.leadingAnchor.constraint(equalTo: leadingAnchor), scroll.trailingAnchor.constraint(equalTo: trailingAnchor),
            page.topAnchor.constraint(equalTo: scroll.contentView.topAnchor),
            page.leadingAnchor.constraint(equalTo: scroll.contentView.leadingAnchor),
            page.widthAnchor.constraint(equalTo: scroll.contentView.widthAnchor),
            page.heightAnchor.constraint(greaterThanOrEqualTo: scroll.contentView.heightAnchor), tall,
            column.centerXAnchor.constraint(equalTo: page.centerXAnchor), column.centerYAnchor.constraint(equalTo: page.centerYAnchor),
            column.topAnchor.constraint(greaterThanOrEqualTo: page.topAnchor, constant: 24),
            column.bottomAnchor.constraint(lessThanOrEqualTo: page.bottomAnchor, constant: -24),
            column.widthAnchor.constraint(lessThanOrEqualToConstant: 440),
            column.widthAnchor.constraint(lessThanOrEqualTo: page.widthAnchor, constant: -48), wide,
        ])
    }

    // Side by side, the primary on the right; stacked and the primary on top when the window is narrow.
    private func arrange(narrow: Bool) {
        NSLayoutConstraint.deactivate(full)
        full = []
        row.arrangedSubviews.forEach { $0.removeFromSuperview() }
        row.orientation = narrow ? .vertical : .horizontal
        let order = narrow ? buttons.reversed() : buttons
        order.forEach { row.addArrangedSubview($0) }
        for (index, button) in order.enumerated() { button.nextKeyView = order[(index + 1) % order.count] }
        lastInOrder = order.last
        window?.initialFirstResponder = lastInOrder
        if narrow { full = buttons.map { $0.widthAnchor.constraint(equalTo: row.widthAnchor) } }
        if narrow, let column = row.superview { full.append(row.widthAnchor.constraint(equalTo: column.widthAnchor)) }
        NSLayoutConstraint.activate(full)
    }

    override func setFrameSize(_ newSize: NSSize) {
        super.setFrameSize(newSize)
        let narrow = newSize.width < 480
        if newSize.width > 0, !buttons.isEmpty, narrow != (row.orientation == .vertical) { arrange(narrow: narrow) }
    }

    override func draw(_ dirtyRect: NSRect) {
        Colours.bg.setFill()
        bounds.fill()
    }

    // How far the buttons are from the middle: a test reads it.
    var buttonsOffCentre: Double {
        guard let first = buttons.first else { return 0 }
        layoutSubtreeIfNeeded()
        let all = buttons.dropFirst().reduce(convert(first.bounds, from: first)) { $0.union(convert($1.bounds, from: $1)) }
        return Double(all.midX - bounds.midX)
    }

    // A new screen moves VoiceOver to its title; the wrong folder line is read out.
    func announce() {
        guard let heading else { return }
        NSAccessibility.post(element: heading, notification: .focusedUIElementChanged)
        if !screen.red.isEmpty {
            NSAccessibility.post(element: NSApp as Any, notification: .announcementRequested,
                                 userInfo: [.announcement: screen.red, .priority: NSAccessibilityPriorityLevel.high.rawValue])
        }
    }
}
