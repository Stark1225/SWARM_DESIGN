import AppKit
import ApplicationServices
import ScreenCaptureKit

// The login screen and a background user session are not an operator desktop.
func desktopLocked() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
        session["kCGSSessionOnConsoleKey"] as? Bool == true else { return true }
    return session["CGSSessionScreenIsLocked"] as? Bool == true
}

// TCC checks are passive. Never trigger a system-wide permission prompt from a remote request.
func permissions() -> Record {
    ["screen_recording": CGPreflightScreenCaptureAccess(), "accessibility": AXIsProcessTrusted(),
        "desktop_locked": desktopLocked()]
}

@MainActor
final class MacWindow: Desktop {
    let bundleID: String
    let pid: pid_t
    let windowID: CGWindowID
    let document: TextEditSample?
    private var wroteDocument = false
    // Keep the original process instance for the lifetime of this window. A fresh lookup
    // by PID can briefly fail when another instance of the same app exits.
    private let application: NSRunningApplication?

    init(bundleID: String, pid: pid_t, windowID: CGWindowID, document: TextEditSample? = nil) {
        self.document = document
        self.bundleID = bundleID
        self.pid = pid
        self.windowID = windowID
        self.application = NSRunningApplication(processIdentifier: pid)
    }

    static func windows(for bundleID: String?, includePanels: Bool = false) async throws -> [SCWindow] {
        guard CGPreflightScreenCaptureAccess() else { throw DriverError.capturePermission }
        let contents: SCShareableContent
        do {
            contents = try await SCShareableContent.excludingDesktopWindows(
                true, onScreenWindowsOnly: true)
        } catch { throw DriverError.captureFailed }
        return contents.windows.filter {
            (bundleID == nil || $0.owningApplication?.bundleIdentifier == bundleID) && $0.isOnScreen
                && (includePanels || $0.windowLayer == 0)
                && $0.frame.width > 1 && $0.frame.height > 1
        }
    }

    var selectedApplication: NSRunningApplication? {
        guard let app = application, app.processIdentifier == pid,
            !app.isTerminated, app.bundleIdentifier == bundleID
        else { return nil }
        return app
    }

    func target(requireUnique: Bool = false) async throws -> SCWindow {
        guard selectedApplication != nil else { throw DriverError.targetMissing }
        guard !desktopLocked() else { throw DriverError.locked }
        let windows = try await Self.windows(for: bundleID, includePanels: requireUnique)
        guard
            let window = windows.first(where: {
                $0.owningApplication?.processID == pid && $0.windowID == windowID && $0.windowLayer == 0
            })
        else { throw DriverError.targetMissing }
        // AX identifies a window by its UI element and bounds, not its ScreenCaptureKit ID.
        // The 2-point margin covers the two possible subpixel rounding errors in sameWindow.
        if requireUnique
            && windows.contains(where: {
                $0.owningApplication?.processID == pid && $0.windowID != windowID
                    && abs($0.frame.minX - window.frame.minX) < 2
                    && abs($0.frame.minY - window.frame.minY) < 2
                    && abs($0.frame.width - window.frame.width) < 2
                    && abs($0.frame.height - window.frame.height) < 2
            })
        {
            throw DriverError.windowMismatch
        }
        return window
    }

    func observe() async throws -> Capture {
        try await observe(requireFocus: false)
    }

    func observe(requireFocus: Bool) async throws -> Capture {
        var image = try await capture(requireFocus: requireFocus)
        guard document != nil && requireFocus else { return image }
        // Choose a stable frame, not one sampled during the insertion point's fade.
        for _ in 0..<9 {
            try await Task.sleep(for: .milliseconds(85))
            let next = try await capture(requireFocus: true)
            if next.bounds == image.bounds && next.image == image.image { return next }
            image = next
        }
        throw DriverError.stale
    }

    private func capture(requireFocus: Bool) async throws -> Capture {
        let window = try await target(requireUnique: requireFocus || document != nil)
        let rect = window.frame
        let state = document != nil ? try documentState(in: rect) : nil
        if requireFocus {
            guard AXIsProcessTrusted() else { throw DriverError.controlPermission }
            guard focused(rect: rect) else { throw DriverError.notForeground }
        }
        let scale = min(1.0, 1600 / max(rect.width, rect.height))
        let filter = SCContentFilter(desktopIndependentWindow: window)
        let config = SCStreamConfiguration()
        config.width = Int((rect.width * scale).rounded())
        config.height = Int((rect.height * scale).rounded())
        config.showsCursor = false
        config.ignoreShadowsSingleWindow = true
        config.scalesToFit = true
        let image: CGImage
        do {
            image = try await SCScreenshotManager.captureImage(
                contentFilter: filter, configuration: config)
        } catch { throw DriverError.captureFailed }
        guard image.width == config.width, image.height == config.height,
            let png = NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])
        else { throw DriverError.captureFailed }
        if requireFocus && !focused(rect: rect) { throw DriverError.notForeground }
        if let state, try documentState(in: rect) != state { throw DriverError.documentChanged }
        return Capture(
            target: "\(bundleID):\(pid):\(windowID)", image: png,
            width: image.width, height: image.height, bounds: rect)
    }

    // The OS receives actions on a verified UI element, never global mouse or keyboard events.
    func attribute(_ element: AXUIElement, _ key: String) -> CFTypeRef? {
        var value: CFTypeRef?
        guard AXUIElementCopyAttributeValue(element, key as CFString, &value) == .success else {
            return nil
        }
        return value
    }

    private func sameWindow(_ element: AXUIElement, rect: CGRect) -> Bool {
        guard let window = attribute(element, kAXWindowAttribute),
            let focused = attribute(AXUIElementCreateApplication(pid), kAXFocusedWindowAttribute),
            CFGetTypeID(window) == AXUIElementGetTypeID(), CFEqual(window, focused)
        else { return false }
        return matchesBounds(window as! AXUIElement, rect: rect)
    }

    func matchesBounds(_ axWindow: AXUIElement, rect: CGRect) -> Bool {
        guard let p = attribute(axWindow, kAXPositionAttribute),
            let s = attribute(axWindow, kAXSizeAttribute),
            CFGetTypeID(p) == AXValueGetTypeID(), CFGetTypeID(s) == AXValueGetTypeID()
        else { return false }
        var origin = CGPoint.zero
        var size = CGSize.zero
        guard AXValueGetValue(p as! AXValue, .cgPoint, &origin),
            AXValueGetValue(s as! AXValue, .cgSize, &size)
        else { return false }
        return abs(rect.minX - origin.x) < 1 && abs(rect.minY - origin.y) < 1
            && abs(rect.width - size.width) < 1 && abs(rect.height - size.height) < 1
    }

    private func focused(rect: CGRect) -> Bool {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
            let window = attribute(AXUIElementCreateApplication(pid), kAXFocusedWindowAttribute),
            CFGetTypeID(window) == AXUIElementGetTypeID()
        else { return false }
        return matchesBounds(window as! AXUIElement, rect: rect)
    }

    // The notice polls only the selected window's metadata. Repeated requests for all
    // SCShareableContent during an app switch can stall the subsequent screenshot.
    func selectedWindowHasFocus() -> Bool {
        guard AXIsProcessTrusted(),
            NSWorkspace.shared.frontmostApplication?.processIdentifier == pid,
            let info = CGWindowListCopyWindowInfo(.optionIncludingWindow, windowID) as? [[String: Any]],
            let window = info.first,
            window[kCGWindowOwnerPID as String] as? pid_t == pid,
            window[kCGWindowNumber as String] as? CGWindowID == windowID,
            window[kCGWindowIsOnscreen as String] as? Bool == true,
            window[kCGWindowLayer as String] as? Int == 0,
            let geometry = window[kCGWindowBounds as String] as? [String: Any],
            let rect = CGRect(dictionaryRepresentation: geometry as CFDictionary)
        else { return false }
        return focused(rect: rect)
    }

    private func control(at point: CGPoint, rect: CGRect) throws -> AXUIElement {
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
            throw DriverError.notForeground
        }
        var raw: AXUIElement?
        let status = AXUIElementCopyElementAtPosition(
            AXUIElementCreateSystemWide(),
            Float(point.x), Float(point.y), &raw)
        var actual: pid_t = 0
        guard status == .success, let element = raw,
            AXUIElementGetPid(element, &actual) == .success, actual == pid
        else { throw DriverError.targetObstructed }
        guard sameWindow(element, rect: rect) else { throw DriverError.windowMismatch }
        return element
    }

    private func verifiedAction(_ action: Action, frame: Capture, expiry: Double) async throws -> () -> AXError {
        guard AXIsProcessTrusted() else { throw DriverError.controlPermission }
        guard NSWorkspace.shared.frontmostApplication?.processIdentifier == pid else {
            throw DriverError.notForeground
        }
        if document != nil {
            guard action.type == "set_text", action.text == TextEditSample.text, !wroteDocument
            else { throw DriverError.documentScope }
        }
        var fresh = try await capture(requireFocus: document != nil)
        // The caret blinks even in an empty TextEdit document. We can wait for the exact
        // original PNG. Never mask pixels, change the approved frame or replay input.
        if document != nil {
            for _ in 0..<12 {
                guard let bounds = fresh.bounds, frame.bounds == bounds,
                    try documentState(in: bounds) == "empty" else { throw DriverError.documentChanged }
                if fresh.image == frame.image { break }
                try await Task.sleep(for: .milliseconds(90))
                fresh = try await capture(requireFocus: true)
            }
        }
        guard let rect = fresh.bounds, frame.bounds == rect, frame.target == fresh.target,
            frame.width == fresh.width, frame.height == fresh.height, frame.image == fresh.image
        else { throw DriverError.stale }
        let point = CGPoint(
            x: rect.minX + (Double(action.x) + 0.5) * rect.width / Double(frame.width),
            y: rect.minY + (Double(action.y) + 0.5) * rect.height / Double(frame.height))
        let element = try control(at: point, rect: rect)
        guard let role = attribute(element, kAXRoleAttribute) as? String else {
            throw DriverError.notControl
        }
        var enabled: CFTypeRef?
        let status = AXUIElementCopyAttributeValue(element, kAXEnabledAttribute as CFString, &enabled)
        if document != nil {
            guard role == kAXTextAreaRole else { throw DriverError.notControl }
            _ = try documentState(in: rect, input: element)
        }
        // TextEdit omits AXEnabled on its standard editor. An explicit false, an AX
        // failure, or a missing attribute on any ordinary window must still fail.
        guard (status == .success && enabled as? Bool == true)
            || (document != nil && status == .attributeUnsupported)
        else { throw DriverError.notControl }
        let subrole = attribute(element, kAXSubroleAttribute) as? String
        guard subrole != kAXSecureTextFieldSubrole else { throw DriverError.notControl }

        let invoke: () -> AXError
        switch action.type {
        case "click" where [kAXButtonRole, kAXCheckBoxRole, kAXRadioButtonRole].contains(role):
            invoke = { AXUIElementPerformAction(element, kAXPressAction as CFString) }
        case "set_text" where [kAXTextFieldRole, kAXTextAreaRole].contains(role):
            guard let text = action.text else { throw DriverError.invalidInput }
            var settable = DarwinBoolean(false)
            guard
                AXUIElementIsAttributeSettable(element, kAXValueAttribute as CFString, &settable)
                    == .success,
                settable.boolValue
            else { throw DriverError.notControl }
            invoke = {
                AXUIElementSetAttributeValue(element, kAXValueAttribute as CFString, text as CFString)
            }
        default:
            throw DriverError.notControl
        }
        guard try await target(requireUnique: true).frame == rect else {
            throw DriverError.windowMismatch
        }
        guard CFEqual(element, try control(at: point, rect: rect)) else {
            throw DriverError.focusChanged
        }
        if document != nil { _ = try documentState(in: rect, input: element) }
        guard Date().timeIntervalSince1970 * 1000 < expiry else { throw DriverError.expired }
        guard !desktopLocked() else { throw DriverError.locked }
        return invoke
    }

    func preflight(_ action: Action, frame: Capture, expiry: Double) async throws {
        // Drop the closure. Execution must find and verify the control again after approval.
        _ = try await verifiedAction(action, frame: frame, expiry: expiry)
    }

    func apply(_ action: Action, frame: Capture, expiry: Double) async throws -> Record {
        let invoke = try await verifiedAction(action, frame: frame, expiry: expiry)
        // A transport/AX timeout can occur after a side effect. The caller must reconcile, never replay.
        guard invoke() == .success else { throw DriverError.unknown }
        if document != nil {
            wroteDocument = true
            guard (try? await documentState()) == "matched" else { throw DriverError.unknown }
        }
        return [:]
    }
}
