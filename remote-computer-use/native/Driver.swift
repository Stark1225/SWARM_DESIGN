import AppKit

enum DriverError: String, Error {
    case locked = "desktop_locked"
    case targetMissing = "target_unavailable"
    case controlPermission = "accessibility_required"
    case notForeground = "not_foreground"
    case targetObstructed = "target_obstructed"
    case windowMismatch = "window_mismatch"
    case focusChanged = "focus_changed"
    case capturePermission = "screen_recording_required"
    case invalidInput = "invalid_input"
    case captureFailed = "capture_failed"
    case unavailable = "driver_unavailable"
    case expired = "lease_gone"
    case stale = "stale_frame"
    case notControl = "unsupported_control"
    case unknown = "outcome_unknown"
    case documentChanged = "document_changed"
    case documentScope = "document_scope"
}

typealias Record = [String: Any]

struct Capture {
    let target: String
    let image: Data
    let width: Int
    let height: Int
    var bounds: CGRect?
    var demo: Record?

    let id = UUID().uuidString.lowercased()

    func response() -> Record {
        var data: Record = [
            "frame_id": id,
            "target": target, "width": width, "height": height,
            "png_base64": image.base64EncodedString(),
        ]
        if let demo { data["demo"] = demo }
        return data
    }
}

@MainActor
protocol Desktop {
    func observe() async throws -> Capture
    func apply(_ action: Action, frame: Capture, expiry: Double) async throws -> Record
}

struct Action: Decodable {
    let text: String?
    let type: String
    let x: Int
    let y: Int
}

struct Command: Decodable {
    let action: Action?
    let frame_id: String?
    let expires_at: Double?
    let op: String
}

@main
struct Driver {
    static func write(_ payload: Record) throws {
        var data = try JSONSerialization.data(withJSONObject: payload)
        data.append(10)
        try FileHandle.standardOutput.write(contentsOf: data)
    }

    @MainActor
    static func main() async {
        // This process only communicates on stdin/stdout. Never use the login desktop as fallback.
        NSApplication.shared.setActivationPolicy(.prohibited)
        let args = Array(CommandLine.arguments.dropFirst())
        let desktop: any Desktop
        if args.count == 2, args[0] == "open-textedit" {
            do {
                let sample = try TextEditSample(args[1])
                try write(try await sample.open())
            } catch let e as DriverError {
                try? write(["error": e.rawValue])
            } catch {
                try? write(["error": DriverError.targetMissing.rawValue])
            }
            return
        } else if args.count == 4, ["check-textedit", "textedit", "task-progress"].contains(args[0]),
            let pid = pid_t(args[2]), pid > 0, let id = CGWindowID(args[3]), id > 0
        {
            do {
                let sample = try TextEditSample(args[1])
                let window = MacWindow(bundleID: TextEditSample.bundle, pid: pid,
                    windowID: id, document: sample)
                if args[0] == "task-progress" {
                    guard try await window.documentState() == "matched",
                        window.selectedApplication?.isActive == true
                    else { throw DriverError.documentChanged }
                    TaskProgress.present(for: window)
                    return
                }
                if args[0] == "check-textedit" {
                    try write(["state": try await window.documentState()])
                    return
                }
                desktop = window
            } catch {
                try? write(["error": DriverError.documentChanged.rawValue])
                return
            }
        } else if args.first == "pick-window", args.count == 1 || args.count == 2 {
            NSApplication.shared.setActivationPolicy(.accessory)
            NSApplication.shared.finishLaunching()
            do {
                let selection = try await pickWindow(bundleID: args.count == 2 ? args[1] : nil)
                try write(selection)
            } catch let e as DriverError {
                try? write(["error": e.rawValue])
            } catch {
                try? write(["error": DriverError.unavailable.rawValue])
            }
            return
        } else if args.count == 4, args[0] == "prepare-input", let pid = pid_t(args[2]), pid > 0,
            let id = CGWindowID(args[3]), id > 0
        {
            NSApplication.shared.setActivationPolicy(.accessory)
            FocusPanel.present(MacWindow(bundleID: args[1], pid: pid, windowID: id))
            return
        } else if args == ["approve"] {
            NSApplication.shared.setActivationPolicy(.accessory)
            OperatorPanel.present()
            return
        } else if args == ["doctor"] {
            try? write(permissions())
            return
        } else if args.count == 2, args[0] == "windows" {
            do {
                let list = try await MacWindow.windows(for: args[1])
                let matches: [Record] = list.compactMap { w in
                    guard let owner = w.owningApplication else { return nil }
                    return [
                        "window_id": w.windowID, "pid": owner.processID,
                        "width": Int(w.frame.width), "height": Int(w.frame.height),
                        "x": Int(w.frame.minX), "y": Int(w.frame.minY),
                    ]
                }
                try write(["bundle_id": args[1], "windows": matches])
            } catch let e as DriverError {
                try? write(["error": e.rawValue])
            } catch {
                try? write(["error": DriverError.unavailable.rawValue])
            }
            return
        } else if args == ["demo"] {
            desktop = DemoWindow()
        } else if args.count == 4, args[0] == "macos", let pid = pid_t(args[2]), pid > 0,
            let id = CGWindowID(args[3]), id > 0
        {
            desktop = MacWindow(bundleID: args[1], pid: pid, windowID: id)
        } else {
            try? write(["error": DriverError.invalidInput.rawValue])
            return
        }
        var current: Capture?
        do {
            for try await line in FileHandle.standardInput.bytes.lines {
                do {
                    let request = try JSONDecoder().decode(Command.self, from: Data(line.utf8))
                    switch request.op {
                    case "observe", "observe-focused":
                        current = nil
                        let capture: Capture
                        if request.op == "observe-focused" {
                            guard let window = desktop as? MacWindow else { throw DriverError.invalidInput }
                            capture = try await window.observe(requireFocus: true)
                        } else {
                            capture = try await desktop.observe()
                        }
                        current = capture
                        try write(capture.response())
                    case "preflight", "act":
                        guard let frame = current, request.frame_id == frame.id else {
                            throw DriverError.stale
                        }
                        current = nil
                        guard let action = request.action, let expiry = request.expires_at,
                            action.x >= 0, action.y >= 0,
                            action.x < frame.width, action.y < frame.height
                        else { throw DriverError.invalidInput }
                        guard Date().timeIntervalSince1970 * 1000 < expiry else {
                            throw DriverError.expired
                        }
                        if request.op == "preflight" {
                            guard let window = desktop as? MacWindow else { throw DriverError.invalidInput }
                            try await window.preflight(action, frame: frame, expiry: expiry)
                            current = frame
                            try write(["ready": true])
                        } else {
                            try write(try await desktop.apply(action, frame: frame, expiry: expiry))
                        }
                    default:
                        throw DriverError.invalidInput
                    }
                } catch let err as DriverError {
                    try write(["error": err.rawValue])
                } catch {
                    try write(["error": DriverError.invalidInput.rawValue])
                }
            }
        } catch {
            return
        }
    }
}
