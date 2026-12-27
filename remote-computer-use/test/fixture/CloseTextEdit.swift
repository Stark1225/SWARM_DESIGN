// Opt-in integration fixture only. Never close a changed, unsaved or unrelated window.
import AppKit
import ApplicationServices

func value(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
    var raw: CFTypeRef?
    guard AXUIElementCopyAttributeValue(element, key as CFString, &raw) == .success else {
        return nil
    }
    return raw
}

let args = CommandLine.arguments
guard args.count == 4, let pid = Int32(args[1]), let id = CGWindowID(args[2]),
    args[3].utf8.count == 22,
    args[3].range(of: #"^SWARM-[A-F0-9]{12}\.txt$"#, options: .regularExpression) != nil
else { exit(1) }
let expected = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
    .resolvingSymlinksInPath().appendingPathComponent(".local/textedit").appendingPathComponent(args[3])
guard let app = NSRunningApplication(processIdentifier: pid),
    app.bundleIdentifier == "com.apple.TextEdit",
    app.bundleURL?.path == "/System/Applications/TextEdit.app",
    let info = CGWindowListCopyWindowInfo(.optionIncludingWindow, id) as? [[String: Any]],
    info.first?[kCGWindowOwnerPID as String] as? pid_t == pid,
    let windows = value(AXUIElementCreateApplication(pid), kAXWindowsAttribute) as? [AXUIElement],
    windows.count == 1, let window = windows.first,
    let doc = value(window, kAXDocumentAttribute) as? String,
    URL(string: doc)?.resolvingSymlinksInPath().path == expected.path,
    value(window, kAXEditedAttribute) as? Bool != true
else { exit(2) }
let children = value(window, kAXChildrenAttribute) as? [AXUIElement] ?? []
let areas = children.filter { value($0, kAXRoleAttribute) as? String == kAXScrollAreaRole }
    .flatMap { value($0, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
    .filter { value($0, kAXRoleAttribute) as? String == kAXTextAreaRole }
guard areas.count == 1, let body = value(areas[0], kAXValueAttribute) as? String,
    body.isEmpty || body == "SWARM 文档测试",
    let bytes = try? Data(contentsOf: expected), bytes == Data(body.utf8),
    app.terminate()
else { exit(3) }
for _ in 0..<60 {
    if app.isTerminated { exit(0) }
    RunLoop.current.run(until: Date().addingTimeInterval(0.05))
}
exit(4)
