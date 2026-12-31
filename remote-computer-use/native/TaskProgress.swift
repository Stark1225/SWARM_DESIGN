import AppKit

// Only after the lease has been released. TextEdit can defer its normal autosave
// while it stays active. Present our own local status and never issue a Save command.
@MainActor
final class TaskProgress: NSObject, NSWindowDelegate {
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 430, height: 136),
        styleMask: [.titled, .closable], backing: .buffered, defer: false)

    func windowWillClose(_ notification: Notification) { exit(0) }

    static func present(for target: MacWindow) {
        NSApplication.shared.setActivationPolicy(.accessory)
        NSApplication.shared.finishLaunching()
        let dialog = TaskProgress()
        let window = dialog.window
        window.isReleasedWhenClosed = false
        window.delegate = dialog
        window.title = "SWARM_DESIGN  ·  文档任务"
        let root = window.contentView!
        let spinner = NSProgressIndicator(frame: NSRect(x: 22, y: 81, width: 24, height: 24))
        spinner.style = .spinning
        spinner.startAnimation(nil)
        root.addSubview(spinner)
        let heading = NSTextField(labelWithString: "正文已核对，正在等待自动保存")
        heading.font = .systemFont(ofSize: 17, weight: .semibold)
        heading.frame = NSRect(x: 58, y: 80, width: 350, height: 26)
        root.addSubview(heading)
        let hint = NSTextField(wrappingLabelWithString:
            "已释放操作权限，无需再输入或手动保存。\n关闭此窗口不影响核对，可在配对终端查看结果。")
        hint.frame = NSRect(x: 22, y: 20, width: 388, height: 44)
        hint.font = .systemFont(ofSize: 14)
        root.addSubview(hint)
        window.center()
        // If the user has moved elsewhere, never take focus from that app.
        guard !desktopLocked(), target.selectedApplication?.isActive == true else { return }
        FileHandle.standardInput.readabilityHandler = { handle in
            if handle.availableData.isEmpty { exit(0) }
        }
        NSApp.activate(ignoringOtherApps: true)
        window.makeKeyAndOrderFront(nil)
        withExtendedLifetime(dialog) { NSApp.run() }
    }
}
