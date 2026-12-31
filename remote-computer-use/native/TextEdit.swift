import AppKit
import ApplicationServices
import ScreenCaptureKit

// This path is selected entirely on the Mac. The caller cannot supply a document URL.
@MainActor
struct TextEditSample {
    static let bundle = "com.apple.TextEdit"
    static let application = URL(fileURLWithPath: "/System/Applications/TextEdit.app")
    static let text = "SWARM 文档测试"
    let url: URL

    init(_ name: String) throws {
        guard name.utf8.count == 22,
            name.range(of: #"^SWARM-[A-F0-9]{12}\.txt$"#, options: .regularExpression) != nil
        else { throw DriverError.documentScope }
        let base = URL(fileURLWithPath: CommandLine.arguments[0]).resolvingSymlinksInPath()
            .deletingLastPathComponent().deletingLastPathComponent()
        url = base.appendingPathComponent(".local/textedit").appendingPathComponent(name)
        try verifyFile()
    }

    func verifyFile(blank: Bool = false) throws {
        let folder = url.deletingLastPathComponent()
        for directory in [folder.deletingLastPathComponent(), folder] {
            guard let meta = try? FileManager.default.attributesOfItem(atPath: directory.path),
                meta[.type] as? FileAttributeType == .typeDirectory,
                meta[.ownerAccountID] as? Int == Int(getuid()),
                let mode = meta[.posixPermissions] as? Int, mode & 0o077 == 0
            else { throw DriverError.documentChanged }
        }
        guard url.resolvingSymlinksInPath().path == url.path,
            let meta = try? FileManager.default.attributesOfItem(atPath: url.path),
            meta[.type] as? FileAttributeType == .typeRegular,
            meta[.ownerAccountID] as? Int == Int(getuid()),
            meta[.referenceCount] as? Int == 1,
            let mode = meta[.posixPermissions] as? Int, mode & 0o077 == 0,
            !blank || meta[.size] as? Int == 0
        else { throw DriverError.documentChanged }
    }

    func open() async throws -> Record {
        guard !desktopLocked() else { throw DriverError.locked }
        guard CGPreflightScreenCaptureAccess() else { throw DriverError.capturePermission }
        guard AXIsProcessTrusted() else { throw DriverError.controlPermission }
        try verifyFile(blank: true)
        let previous = NSRunningApplication.runningApplications(withBundleIdentifier: Self.bundle)
            .map(\.processIdentifier)
        let config = NSWorkspace.OpenConfiguration()
        config.createsNewApplicationInstance = true
        config.addsToRecentItems = false
        config.promptsUserIfNeeded = false
        config.arguments = ["-ApplePersistenceIgnoreState", "YES"]
        let app = try await NSWorkspace.shared.open([url], withApplicationAt: Self.application,
            configuration: config)
        let pid = app.processIdentifier
        guard !previous.contains(pid), app.bundleIdentifier == Self.bundle,
            app.bundleURL?.path == Self.application.path else { throw DriverError.targetMissing }
        // A newly opened window can briefly match AX before the opening animation
        // changes its bounds. Do not bind or publish it until two samples agree.
        var previousWindow: (id: CGWindowID, frame: CGRect)?
        for _ in 0..<30 {
            try await Task.sleep(for: .milliseconds(250))
            guard !app.isTerminated else { throw DriverError.targetMissing }
            let candidate = previousWindow
            previousWindow = nil
            guard app.isFinishedLaunching else { continue }
            let windows = try await MacWindow.windows(for: Self.bundle).filter {
                $0.owningApplication?.processID == pid
            }
            guard windows.count == 1, let selected = windows.first else { continue }
            let window = MacWindow(bundleID: Self.bundle, pid: pid, windowID: selected.windowID,
                document: self)
            guard (try? window.documentState(in: selected.frame)) == "empty" else { continue }
            if candidate?.id == selected.windowID, candidate?.frame == selected.frame {
                return ["bundleId": Self.bundle, "pid": pid, "windowId": selected.windowID]
            }
            previousWindow = (selected.windowID, selected.frame)
        }
        throw DriverError.documentChanged
    }
}

extension MacWindow {
    func documentState() async throws -> String {
        try documentState(in: try await target(requireUnique: true).frame)
    }

    // Bind the file, the accessibility window and the one plain-text editor together.
    // This check returns a coarse state. The authorized PNG can show the filename and body.
    func documentState(in rect: CGRect, input: AXUIElement? = nil) throws -> String {
        guard let document, bundleID == TextEditSample.bundle,
            selectedApplication?.bundleURL?.path == TextEditSample.application.path,
            AXIsProcessTrusted(),
            let windows = attribute(AXUIElementCreateApplication(pid), kAXWindowsAttribute)
                as? [AXUIElement], windows.count == 1, let window = windows.first,
            matchesBounds(window, rect: rect),
            let doc = attribute(window, kAXDocumentAttribute) as? String,
            let url = URL(string: doc), url.isFileURL,
            url.standardizedFileURL.path == document.url.path
        else { throw DriverError.documentChanged }
        let children = attribute(window, kAXChildrenAttribute) as? [AXUIElement] ?? []
        let areas = children.filter { attribute($0, kAXRoleAttribute) as? String == kAXScrollAreaRole }
            .flatMap { attribute($0, kAXChildrenAttribute) as? [AXUIElement] ?? [] }
            .filter { attribute($0, kAXRoleAttribute) as? String == kAXTextAreaRole }
        guard areas.count == 1, let area = areas.first,
            let value = attribute(area, kAXValueAttribute) as? String,
            value.isEmpty || value == TextEditSample.text
        else { throw DriverError.documentChanged }
        try document.verifyFile(blank: value.isEmpty)
        if let input {
            guard CFEqual(input, area), value.isEmpty,
                attribute(area, kAXFocusedAttribute) as? Bool == true else {
                throw DriverError.documentChanged
            }
        }
        return value.isEmpty ? "empty" : "matched"
    }
}
