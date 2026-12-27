// The app's own screens (8.4): native views, so no web page can press their buttons. Colours of route.css.
import AppKit

enum Choice: String {
    case tryAgain = "Try again", startAgain = "Start again", download = "Download Node.js", details = "Show details"
    case quit = "Quit", chooseFolder = "Choose the folder…", systemSettings = "Open System Settings"
    case hidePrivate = "Hide private details", showEverything = "Show everything"
}

enum Screen: Equatable {
    case wait, starting, settingUp, slow, nodeMissing, nodeOld, port, copy(String), didNotStart, noPackages, stopped, restarting
    case noMacApp, folderGone(wrong: Bool), access, beforeStart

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
        case .didNotStart, .noPackages: return "did-not-start"
        case .stopped: return "stopped"
        case .restarting: return "restarting"
        case .noMacApp: return "no-mac-app"
        case .folderGone: return "folder-gone"
        case .access: return "access"
        case .beforeStart: return "before-you-start"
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
        case .didNotStart, .noPackages: return "Ownbuddy did not start"
        case .stopped: return "Ownbuddy stopped"
        case .restarting: return "Ownbuddy is restarting"
        case .noMacApp: return "This version has no Mac app"
        case .folderGone: return "Ownbuddy cannot find its folder"
        case .access: return "Ownbuddy may not open its folder"
        case .beforeStart: return "Before you start"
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
        case .noPackages: return "Check your internet connection, then press Try again. If it happens twice, ask the person who helped you set up Ownbuddy, and show them the details."
        case .stopped: return "Your saved files are still there. Text you typed but did not save may be lost."
        case .restarting: return "This window comes back by itself."
        case .noMacApp: return "Open Ownbuddy with the file Start Ownbuddy in its folder. After the next update this app works again."
        case .folderGone: return "It may have been moved, renamed or deleted. Choose it again. If you deleted it, look in the Bin."
        case .access: return "Open System Settings, then Privacy and Security, then Files and Folders. Switch on the folder under Ownbuddy. Then press Try again."
        case .beforeStart: return "The app does not remember two choices from your browser. It starts light, with private details showing. Should private details be hidden now? You can change this at any time with the eye button. The light or dark button is next to it."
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
        case .didNotStart, .noPackages: return [.details, .tryAgain]
        case .stopped: return [.details, .startAgain]
        case .folderGone: return [.quit, .chooseFolder]
        case .access: return [.systemSettings, .tryAgain]
        case .beforeStart: return [.showEverything, .hidePrivate]
        }
    }

    // Quit answers Return only where it is all there is to do, never while the person is just waiting.
    var primary: Choice? { self == .noMacApp ? .quit : buttons.last == .quit ? nil : buttons.last }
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
