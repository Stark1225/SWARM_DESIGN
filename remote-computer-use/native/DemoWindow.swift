import AppKit

private final class Panel: NSView {
    override var isFlipped: Bool { true }
}

// A private AppKit window. It is rendered offscreen and never takes the user's focus.
@MainActor
final class DemoWindow: NSObject, Desktop {
    private let panel = Panel(frame: NSRect(x: 0, y: 0, width: 680, height: 406))
    private let window: NSWindow
    private let challenge = String(UUID().uuidString.prefix(8))
    private var count = 0
    private var receipt: String?
    private let increment = NSButton(title: "+1", target: nil, action: nil)
    private let note = NSTextField()
    private let countLabel = NSTextField(labelWithString: "0")
    private let proofLabel = NSTextField(labelWithString: "")

    override init() {
        window = NSWindow(
            contentRect: panel.bounds, styleMask: .borderless,
            backing: .buffered, defer: false)
        super.init()
        window.contentView = panel
        window.appearance = NSAppearance(named: .aqua)
        panel.wantsLayer = true
        panel.layer?.backgroundColor = NSColor(white: 0.98, alpha: 1).cgColor

        let ink = NSColor(srgbRed: 0.07, green: 0.16, blue: 0.24, alpha: 1)
        let accent = NSColor(srgbRed: 0.01, green: 0.42, blue: 0.38, alpha: 1)
        func label(
            _ text: String, _ y: CGFloat, _ size: CGFloat, color: NSColor,
            field: NSTextField? = nil
        ) {
            let l = field ?? NSTextField(labelWithString: "")
            l.stringValue = text
            l.textColor = color
            l.font = .systemFont(ofSize: size, weight: .semibold)
            l.frame = NSRect(x: 38, y: y, width: 600, height: size * 1.5)
            panel.addSubview(l)
        }
        label("SWARM_DESIGN    /    REMOTE COMPUTER USE", 30, 14, color: accent)
        label("单次操作验证", 64, 29, color: ink)
        label("0", 108, 70, color: ink, field: countLabel)
        countLabel.frame.size.width = 250
        label("本轮标识    " + challenge, 217, 19, color: accent, field: proofLabel)
        label("测试输入框", 278, 14, color: ink)
        increment.target = self
        increment.action = #selector(incrementCount)
        increment.frame = NSRect(x: 450, y: 124, width: 190, height: 66)
        increment.bezelStyle = .flexiblePush
        increment.font = .systemFont(ofSize: 26, weight: .semibold)
        increment.contentTintColor = accent
        panel.addSubview(increment)
        note.frame = NSRect(x: 40, y: 310, width: 600, height: 42)
        note.font = .systemFont(ofSize: 18)
        note.placeholderString = "可在本窗口测试文本输入"
        note.isEditable = true
        note.isBordered = true
        panel.addSubview(note)
        panel.layoutSubtreeIfNeeded()
    }

    @objc private func incrementCount() {
        count += 1
        receipt = String(UUID().uuidString.prefix(8))
        countLabel.stringValue = String(count)
        proofLabel.stringValue = "应用回执    " + (receipt ?? "")
    }

    func apply(_ action: Action, frame: Capture, expiry: Double) async throws -> Record {
        let point = NSPoint(x: action.x, y: action.y)
        // NSView.hitTest accepts its superview's coordinate system, not the flipped bitmap's.
        let hit = panel.hitTest(panel.convert(point, to: panel.superview))
        switch action.type {
        case "click" where hit === increment:
            increment.performClick(nil)
            guard let receipt else { throw DriverError.unknown }
            return ["application_receipt": receipt]
        case "set_text" where hit === note:
            guard let text = action.text else { throw DriverError.invalidInput }
            note.stringValue = text
            return [:]
        default:
            throw DriverError.notControl
        }
    }

    func observe() async throws -> Capture {
        let bounds = panel.bounds
        let width = Int(bounds.width)
        let height = Int(bounds.height)
        guard
            let bitmap = NSBitmapImageRep(
                bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0
            )
        else { throw DriverError.captureFailed }
        panel.cacheDisplay(in: bounds, to: bitmap)
        guard let png = bitmap.representation(using: .png, properties: [:]) else {
            throw DriverError.captureFailed
        }
        return Capture(
            target: "demo-counter", image: png, width: width, height: height,
            demo: [
                "count": count, "text": note.stringValue,
                "challenge": count == 0 ? challenge as Any : NSNull(),
                "receipt": (receipt as Any?) ?? NSNull(),
            ])
    }
}
