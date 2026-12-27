import AppKit
import ScreenCaptureKit

// An isolated, local-only process displays the exact frame supplied to the Mac approver.
private struct Preview: Decodable {
    let target: String
    let type: String
    let x, y: Int
    let replacement: String?
    let png: Data
}

@MainActor
private final class MarkedImage: NSView {
    var image: NSImage?
    var location: CGPoint = .zero

    override func draw(_ dirtyRect: NSRect) {
        guard let image else { return }
        NSColor.underPageBackgroundColor.setFill()
        bounds.fill()
        let scale = min(bounds.width / image.size.width, bounds.height / image.size.height)
        let size = NSSize(width: image.size.width * scale, height: image.size.height * scale)
        let dest = NSRect(x: bounds.midX - size.width / 2, y: bounds.midY - size.height / 2,
            width: size.width, height: size.height)
        image.draw(in: dest)
        // Coordinates sent to MCP are top-left PNG pixels. AppKit's y increases upward.
        let p = CGPoint(x: dest.minX + scale * location.x, y: dest.maxY - scale * location.y)
        let ring = NSBezierPath(ovalIn: NSRect(x: p.x - 10, y: p.y - 10, width: 20, height: 20))
        NSColor.white.setStroke()
        ring.lineWidth = 6
        ring.stroke()
        NSColor.systemRed.setStroke()
        ring.lineWidth = 3
        ring.stroke()
        NSColor.systemRed.setFill()
        NSBezierPath(ovalIn: NSRect(x: p.x - 2, y: p.y - 2, width: 4, height: 4)).fill()
    }
}

@MainActor
final class OperatorPanel: NSObject {
    private let panel: NSPanel
    private let remaining = NSTextField(labelWithString: "")
    private let allow = NSButton()
    private let deadline = Date().addingTimeInterval(25)

    private init(_ request: Preview, _ image: NSImage) {
        let screen = NSScreen.main?.visibleFrame.size ?? CGSize(width: 800, height: 700)
        let w = min(672, screen.width - 36)
        let h = min(620, screen.height - 60)
        let writing = request.type == "set_text"
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: w, height: h),
            styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
        super.init()
        panel.title = "SWARM_DESIGN  ·  Mac 单次确认"
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.becomesKeyOnlyIfNeeded = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let root = panel.contentView!
        func label(_ text: String, _ y: CGFloat, _ font: NSFont, _ height: CGFloat = 22) -> NSTextField {
            let field = NSTextField(wrappingLabelWithString: text)
            field.frame = NSRect(x: 22, y: y, width: w - 44, height: height)
            field.font = font
            root.addSubview(field)
            return field
        }
        _ = label(writing ? "允许替换红圈内文本框的全部内容？" : "允许点击红圈标记的控件一次？",
            h - 45, .systemFont(ofSize: 18, weight: .semibold), 26)
        _ = label(request.target, h - 95, .monospacedSystemFont(ofSize: 11, weight: .regular), 44)
        let base: CGFloat = writing ? 189 : 91
        let shot = MarkedImage(frame: NSRect(x: 22, y: base, width: w - 44, height: h - 99 - base))
        shot.image = image
        shot.location = CGPoint(x: Double(request.x) + 0.5, y: Double(request.y) + 0.5)
        root.addSubview(shot)
        if let text = request.replacement {
            _ = label("拟写入内容（双引号内为全文，可滚动核对）", 158, .systemFont(ofSize: 13))
            let scroll = NSScrollView(frame: NSRect(x: 22, y: 89, width: w - 44, height: 66))
            scroll.borderType = .bezelBorder
            scroll.hasVerticalScroller = true
            let view = NSTextView(frame: NSRect(origin: .zero, size: scroll.contentSize))
            view.isEditable = false
            view.isRichText = false
            view.font = .systemFont(ofSize: 14)
            view.textContainerInset = NSSize(width: 5, height: 5)
            view.isVerticallyResizable = true
            view.autoresizingMask = [.width]
            view.string = text
            scroll.documentView = view
            root.addSubview(scroll)
        }
        let note = label("位置  (\(request.x), \(request.y))    ·    请核对目标，保持原窗口在前台。",
            57, .systemFont(ofSize: 12))
        note.textColor = .secondaryLabelColor
        remaining.frame = NSRect(x: 22, y: 22, width: w - 260, height: 19)
        remaining.font = .systemFont(ofSize: 13, weight: .medium)
        root.addSubview(remaining)
        let deny = NSButton(title: "拒绝", target: self, action: #selector(reject))
        deny.frame = NSRect(x: w - 246, y: 14, width: 94, height: 36)
        deny.keyEquivalent = "\u{1b}"
        root.addSubview(deny)
        allow.title = "批准一次"
        allow.target = self
        allow.action = #selector(accept)
        allow.bezelStyle = .rounded
        allow.bezelColor = .systemBlue
        allow.frame = NSRect(x: w - 141, y: 14, width: 126, height: 36)
        allow.isEnabled = false
        root.addSubview(allow)
    }

    @objc private func accept() { finish(true) }
    @objc private func reject() { finish(false) }
    @objc private func tick() {
        let seconds = Int(ceil(deadline.timeIntervalSinceNow))
        if seconds <= 0 { finish(false) }
        remaining.stringValue = "\(seconds) 秒后自动拒绝"
        if seconds < 25 { allow.isEnabled = true }
    }
    private func finish(_ accepted: Bool) -> Never {
        panel.orderOut(nil)
        try? Driver.write(["approved": accepted && deadline.timeIntervalSinceNow > 0])
        exit(0)
    }
    static func present() {
        let data = FileHandle.standardInput.readDataToEndOfFile()
        guard let request = try? JSONDecoder().decode(Preview.self, from: data),
            (request.type == "click" && request.replacement == nil)
                || (request.type == "set_text" && request.replacement != nil),
            let bitmap = NSBitmapImageRep(data: request.png),
            (0..<bitmap.pixelsWide).contains(request.x), (0..<bitmap.pixelsHigh).contains(request.y)
        else {
            try? Driver.write(["approved": false])
            return
        }
        let image = NSImage(size: NSSize(width: bitmap.pixelsWide, height: bitmap.pixelsHigh))
        image.addRepresentation(bitmap)
        let dialog = OperatorPanel(request, image)
        dialog.panel.center()
        dialog.panel.orderFrontRegardless()
        dialog.tick()
        _ = Timer.scheduledTimer(timeInterval: 0.25, target: dialog, selector: #selector(tick),
            userInfo: nil, repeats: true)
        NSApp.run()
    }
}

// Never activate another application or synthesize a click. Only the Mac operator can
// bring the selected window forward, and the driver verifies focus again at capture.
@MainActor
final class FocusPanel: NSObject {
    private let target: MacWindow
    private let panel: NSPanel
    private let remaining = NSTextField(labelWithString: "")
    private let deadline = Date().addingTimeInterval(25)
    private var focusedSince: Date?

    private init(target: MacWindow, appName: String) {
        self.target = target
        let w: CGFloat = 506
        panel = NSPanel(contentRect: NSRect(x: 0, y: 0, width: w, height: 180),
            styleMask: [.titled, .nonactivatingPanel], backing: .buffered, defer: false)
        super.init()
        panel.title = "SWARM_DESIGN  ·  等待窗口回到前台"
        panel.level = .floating
        panel.isFloatingPanel = true
        panel.becomesKeyOnlyIfNeeded = true
        panel.hidesOnDeactivate = false
        panel.collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary]
        let root = panel.contentView!
        let title = NSTextField(labelWithString: "请切回 \(appName)")
        title.frame = NSRect(x: 22, y: 138, width: w - 44, height: 26)
        title.font = .systemFont(ofSize: 18, weight: .semibold)
        title.lineBreakMode = .byTruncatingTail
        root.addSubview(title)
        let identity = NSTextField(labelWithString: "进程 \(target.pid)    ·    窗口 \(target.windowID)")
        identity.frame = NSRect(x: 22, y: 114, width: w - 44, height: 19)
        identity.textColor = .secondaryLabelColor
        root.addSubview(identity)
        let hint = NSTextField(wrappingLabelWithString:
            "按 ⌘ Tab 切换应用，或点一下所选窗口的标题栏。\n切回后会重新截图。写入文字或点击按钮仍需你单独批准。")
        hint.frame = NSRect(x: 22, y: 56, width: w - 44, height: 47)
        hint.font = .systemFont(ofSize: 14)
        root.addSubview(hint)
        remaining.frame = NSRect(x: 22, y: 22, width: w - 174, height: 19)
        remaining.font = .systemFont(ofSize: 13, weight: .medium)
        root.addSubview(remaining)
        let cancel = NSButton(title: "取消等待", target: self, action: #selector(cancelWait))
        cancel.frame = NSRect(x: w - 137, y: 14, width: 120, height: 36)
        root.addSubview(cancel)
    }

    @objc private func cancelWait() { finish(false) }

    @objc private func tick() {
        let seconds = Int(ceil(deadline.timeIntervalSinceNow))
        guard seconds > 0, target.selectedApplication != nil else { finish(false) }
        remaining.stringValue = "\(seconds) 秒后停止等待"
        guard target.selectedWindowHasFocus() else {
            focusedSince = nil
            return
        }
        // Let AppKit finish drawing the key-window appearance.
        if let since = focusedSince {
            if Date().timeIntervalSince(since) >= 0.4 { finish(true) }
        } else {
            focusedSince = Date()
        }
    }

    private func finish(_ ready: Bool) -> Never {
        panel.orderOut(nil)
        try? Driver.write(["ready": ready && deadline.timeIntervalSinceNow > 0])
        exit(0)
    }

    static func present(_ target: MacWindow) {
        guard let app = target.selectedApplication else {
            try? Driver.write(["ready": false])
            return
        }
        let dialog = FocusPanel(target: target, appName: app.localizedName ?? target.bundleID)
        if let screen = NSScreen.main?.visibleFrame {
            dialog.panel.setFrameTopLeftPoint(NSPoint(x: screen.midX - dialog.panel.frame.width / 2,
                y: screen.maxY - 14))
        } else {
            dialog.panel.center()
        }
        dialog.panel.orderFrontRegardless()
        dialog.tick()
        _ = Timer.scheduledTimer(timeInterval: 0.2, target: dialog, selector: #selector(tick),
            userInfo: nil, repeats: true)
        NSApp.run()
    }
}

// Titles are displayed only in this local picker; only the chosen stable identifiers leave it.
@MainActor
func pickWindow(bundleID: String?) async throws -> Record {
    let windows = try await MacWindow.windows(for: bundleID)
    let excluded = ["com.apple.Terminal", "com.googlecode.iterm2", "dev.warp.Warp-Stable",
        "com.mitchellh.ghostty"]
    var candidates: [(String, Record)] = []
    for w in windows {
        guard let app = w.owningApplication, !app.bundleIdentifier.isEmpty,
            !excluded.contains(app.bundleIdentifier),
            NSRunningApplication(processIdentifier: app.processID)?.activationPolicy == .regular
        else { continue }
        let caption = (w.title ?? "").replacingOccurrences(
            of: "[\\p{Cc}\\p{Cf}\\p{Zl}\\p{Zp}]", with: " ", options: .regularExpression)
        let title = "\(app.applicationName) · \(app.processID):\(w.windowID)    \(caption.prefix(44))"
        candidates.append((title, ["bundleId": app.bundleIdentifier,
            "pid": app.processID, "windowId": w.windowID]))
    }
    guard !candidates.isEmpty else { throw DriverError.targetMissing }
    let alert = NSAlert()
    alert.messageText = "选择一个 Mac 窗口"
    alert.informativeText = "窗口标题只在这里显示。请核对应用和编号，避免共享私人信息。选择后回到配对终端设置权限。"
    let picker = NSPopUpButton(frame: NSRect(x: 0, y: 0, width: 496, height: 30), pullsDown: false)
    picker.addItems(withTitles: candidates.map { $0.0 })
    picker.selectItem(at: 0)
    alert.accessoryView = picker
    alert.addButton(withTitle: "取消")
    alert.addButton(withTitle: "选择此窗口")
    alert.window.title = "SWARM_DESIGN · 选择窗口"
    NSApp.activate(ignoringOtherApps: true)
    guard alert.runModal() == .alertSecondButtonReturn,
        candidates.indices.contains(picker.indexOfSelectedItem)
    else { return ["cancelled": true] }
    return candidates[picker.indexOfSelectedItem].1
}
