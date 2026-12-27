import AppKit

// Standalone app for practice and integration tests. It has no control socket.
@main @MainActor
final class WindowTest: NSObject, NSApplicationDelegate {
    private let practice = CommandLine.arguments.dropFirst().elementsEqual(["--practice"])
    private let window = NSWindow(
        contentRect: NSRect(x: 0, y: 0, width: 480, height: 240),
        styleMask: [.titled], backing: .buffered, defer: false)
    private let value = NSTextField(labelWithString: "0")
    private let note = NSTextField()
    private var count = 0
    private var cover: NSWindow?

    static func main() {
        let app = NSApplication.shared
        app.setActivationPolicy(.regular)
        let delegate = WindowTest()
        app.delegate = delegate
        withExtendedLifetime(delegate) { app.run() }
    }

    func emit(_ event: [String: Any]) {
        guard var encoded = try? JSONSerialization.data(withJSONObject: event) else { return }
        encoded.append(10)
        FileHandle.standardOutput.write(encoded)
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if practice {
            window.styleMask.insert(.closable)
            // EOF ends the practice app even after an unexpected launcher exit.
            FileHandle.standardInput.readabilityHandler = { handle in
                if handle.availableData.isEmpty {
                    handle.readabilityHandler = nil
                    Task { @MainActor in NSApp.terminate(nil) }
                }
            }
        }
        window.title = practice ? "SWARM_DESIGN · 独立测试窗口" : "SWARM_DESIGN · 独立窗口联调"
        window.collectionBehavior = [.canJoinAllApplications, .fullScreenAuxiliary]
        window.center()
        let challenge = String(UUID().uuidString.prefix(8))
        value.stringValue = "0    ·    " + challenge
        value.alignment = .center
        value.font = .monospacedDigitSystemFont(ofSize: 32, weight: .medium)
        value.frame = NSRect(x: 12, y: 164, width: 456, height: 57)
        let button = NSButton(title: "+1", target: self, action: #selector(didClick))
        button.frame = NSRect(x: 150, y: 95, width: 180, height: 60)
        button.bezelStyle = .flexiblePush
        button.font = .systemFont(ofSize: 22, weight: .medium)
        note.frame = NSRect(x: 45, y: 30, width: 390, height: 36)
        note.placeholderString = "隔离测试输入框"
        note.font = .systemFont(ofSize: 16)
        window.contentView?.addSubview(value)
        window.contentView?.addSubview(button)
        window.contentView?.addSubview(note)
        window.initialFirstResponder = button
        window.makeKeyAndOrderFront(nil)
        Task { @MainActor in
            NSApp.activate(ignoringOtherApps: true)
            window.makeKeyAndOrderFront(nil)
            for _ in 0..<12 {
                if NSApp.isActive && window.isKeyWindow { break }
                try? await Task.sleep(for: .milliseconds(100))
            }
            try? await Task.sleep(for: .milliseconds(550))
            if practice {
                emit(["ready": true, "pid": ProcessInfo.processInfo.processIdentifier,
                    "window_id": window.windowNumber])
                return
            }
            emit([
                "pid": ProcessInfo.processInfo.processIdentifier, "window_id": window.windowNumber,
                "ready": true, "challenge": challenge, "key": window.isKeyWindow,
                "active": NSApp.isActive,
            ])
            var changed = false
            for _ in 0..<200 {
                if CommandLine.arguments.count == 2 {
                    let flag = CommandLine.arguments[1]
                    if FileManager.default.fileExists(atPath: flag) { break }
                    if !changed && FileManager.default.fileExists(atPath: flag + ".refresh") {
                        changed = true
                        let next = String(UUID().uuidString.prefix(8))
                        value.stringValue = "0    ·    " + next
                        emit(["changed": true, "challenge": next])
                    }
                    if cover == nil && FileManager.default.fileExists(atPath: flag + ".cover") {
                        // A second window of this same app deliberately covers the original.
                        let other = NSWindow(
                            contentRect: window.contentRect(forFrameRect: window.frame),
                            styleMask: [.titled], backing: .buffered, defer: false)
                        other.title = "SWARM_DESIGN · 非目标窗口"
                        let unrelated = NSButton(
                            title: "另一个窗口", target: self, action: #selector(didClick))
                        unrelated.frame = button.frame
                        unrelated.bezelStyle = button.bezelStyle
                        other.contentView?.addSubview(unrelated)
                        other.setFrame(window.frame, display: true)
                        other.makeKeyAndOrderFront(nil)
                        cover = other
                        try? await Task.sleep(for: .milliseconds(350))
                        emit(["covered": other.isKeyWindow && other.frame == window.frame])
                    }
                }
                try? await Task.sleep(for: .milliseconds(100))
            }
            emit(["final_count": count])
            NSApp.terminate(nil)
        }
    }

    @objc func didClick() {
        count += 1
        let code = String(UUID().uuidString.prefix(8))
        value.stringValue = "\(count)    ·    \(code)"
        if !practice { emit(["count": count, "code": code, "note": note.stringValue]) }
    }
}
