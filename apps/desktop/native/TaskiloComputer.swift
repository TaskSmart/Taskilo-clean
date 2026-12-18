// Taskilo's native computer helper. One bounded JSON request on private stdin/stdout.
// No password store, clipboard reads, network socket, or third-party helper.
import AppKit
import ApplicationServices
import CoreGraphics
import Foundation
import ScreenCaptureKit

struct Failure: Error { let message: String }
func fail(_ message: String) throws -> Never { throw Failure(message: message) }
func number(_ object: [String: Any], _ key: String) throws -> Double {
    guard let n = object[key] as? Double, n.isFinite else { try fail("Invalid coordinate.") }
    return n
}
func sessionLocked() -> Bool {
    guard let session = CGSessionCopyCurrentDictionary() as? [String: Any],
          session[kCGSessionOnConsoleKey as String] as? Bool == true,
          session[kCGSessionLoginDoneKey as String] as? Bool == true else { return true }
    return session["CGSSessionScreenIsLocked"] as? Bool == true
}
func focusedWindow() throws -> [String: Any] {
    guard !sessionLocked(), let app = NSWorkspace.shared.frontmostApplication,
          let bundle = app.bundleIdentifier, bundle != "com.apple.loginwindow",
          let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as? [[String: Any]],
          let window = windows.first(where: { ($0[kCGWindowOwnerPID as String] as? Int32) == app.processIdentifier && ($0[kCGWindowLayer as String] as? Int) == 0 }),
          let id = window[kCGWindowNumber as String] as? Int,
          let bounds = window[kCGWindowBounds as String] as? [String: Any],
          let rect = CGRect(dictionaryRepresentation: bounds as CFDictionary), rect.width > 1, rect.height > 1 else {
        try fail("Unlock this Mac and focus an application window.")
    }
    return ["id": id, "application": bundle, "x": Double(rect.minX), "y": Double(rect.minY), "width": Int(rect.width), "height": Int(rect.height)]
}
func matchingWindow(_ expected: [String: Any]) throws -> [String: Any] {
    let actual = try focusedWindow()
    guard actual["application"] as? String == expected["application"] as? String else { try fail("The application changed. Observe before sending input.") }
    for key in ["id", "x", "y", "width", "height"] {
        guard (actual[key] as? NSNumber)?.doubleValue == (expected[key] as? NSNumber)?.doubleValue else {
            try fail("The application window changed. Observe before sending input.")
        }
    }
    return actual
}
func postKey(_ code: CGKeyCode, flags: CGEventFlags = []) throws {
    guard let down = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: true),
          let up = CGEvent(keyboardEventSource: nil, virtualKey: code, keyDown: false) else { try fail("Keyboard input is unavailable.") }
    down.flags = flags; up.flags = flags
    down.post(tap: .cghidEventTap); up.post(tap: .cghidEventTap)
}

@main struct TaskiloComputer {
    static func main() async {
        do {
            let data = FileHandle.standardInput.readDataToEndOfFile()
            guard data.count <= 131072, let request = try JSONSerialization.jsonObject(with: data) as? [String: Any],
                  let command = request["command"] as? String else { try fail("Invalid Mac request.") }
            var result: [String: Any] = [:]
            if command == "status" {
                result = ["screenCapture": CGPreflightScreenCaptureAccess(), "accessibility": AXIsProcessTrusted(), "locked": sessionLocked()]
                result["window"] = try? focusedWindow()
            } else if command == "releaseInput" {
                guard let buttons = request["buttons"] as? [String], buttons.count <= 3 else { try fail("Invalid input release.") }
                for name in buttons {
                    let button: CGMouseButton = name == "right" ? .right : name == "middle" ? .center : .left
                    let type: CGEventType = name == "right" ? .rightMouseUp : name == "middle" ? .otherMouseUp : .leftMouseUp
                    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: CGEvent(source: nil)?.location ?? .zero, mouseButton: button)?.post(tap: .cghidEventTap)
                }
                result = ["ok": true]
            } else if command == "permissions" {
                // Only called by a native user control, never by an agent tool.
                _ = CGRequestScreenCaptureAccess()
                _ = AXIsProcessTrustedWithOptions([kAXTrustedCheckOptionPrompt.takeUnretainedValue() as String: true] as CFDictionary)
                result = ["ok": true]
            } else {
                guard !sessionLocked() else { try fail("This Mac is locked. Unlock it before continuing.") }
                guard AXIsProcessTrusted() else { try fail("Allow Taskilo in Privacy & Security → Accessibility.") }
                if command == "focus" {
                    guard let bundle = request["application"] as? String,
                          let url = NSWorkspace.shared.urlForApplication(withBundleIdentifier: bundle) else { try fail("Use an installed application's bundle identifier.") }
                    guard request["uri"] == nil else { try fail("Open links within the approved application.") }
                    let config = NSWorkspace.OpenConfiguration(); config.activates = true
                    _ = try await NSWorkspace.shared.openApplication(at: url, configuration: config)
                    result = ["ok": true]
                } else {
                    guard let expected = request["window"] as? [String: Any] else { try fail("Observe before sending input.") }
                    let window = try matchingWindow(expected)
                    if command == "observe" {
                        guard CGPreflightScreenCaptureAccess() else { try fail("Allow Taskilo in Privacy & Security → Screen Recording.") }
                        let content = try await SCShareableContent.excludingDesktopWindows(true, onScreenWindowsOnly: true)
                        guard let target = content.windows.first(where: { $0.windowID == (window["id"] as? Int).map(CGWindowID.init) }) else { try fail("Application window is unavailable.") }
                        let filter = SCContentFilter(desktopIndependentWindow: target)
                        let config = SCStreamConfiguration()
                        config.width = window["width"] as! Int; config.height = window["height"] as! Int
                        config.showsCursor = true
                        config.ignoreShadowsSingleWindow = true
                        config.scalesToFit = true
                        config.preservesAspectRatio = true
                        if #available(macOS 14.0, *) {
                            let image = try await SCScreenshotManager.captureImage(contentFilter: filter, configuration: config)
                            _ = try matchingWindow(window)
                            let bitmap = NSBitmapImageRep(cgImage: image)
                            guard let png = bitmap.representation(using: .png, properties: [:]) else { try fail("Screen capture failed.") }
                            result = ["image": png.base64EncodedString(), "window": window]
                        } else { try fail("Mac control requires macOS 14 or later.") }
                    } else if command == "act" {
                        guard let action = request["action"] as? [String: Any], let kind = action["kind"] as? String else { try fail("Invalid Mac action.") }
                        switch kind {
                        case "pointer":
                            let x = try number(action, "x"), y = try number(action, "y")
                            guard x >= 0, y >= 0, x < Double(window["width"] as! Int), y < Double(window["height"] as! Int) else { try fail("Pointer is outside the observed window.") }
                            let point = CGPoint(x: (window["x"] as! Double) + x, y: (window["y"] as! Double) + y)
                            let buttonName = action["dragButton"] as? String ?? action["button"] as? String
                            let right = buttonName == "right"
                            let middle = buttonName == "middle"
                            let button: CGMouseButton = right ? .right : middle ? .center : .left
                            let type = action["type"] as? String ?? "click"
                            let down: CGEventType = right ? .rightMouseDown : middle ? .otherMouseDown : .leftMouseDown
                            let up: CGEventType = right ? .rightMouseUp : middle ? .otherMouseUp : .leftMouseUp
                            let types: [CGEventType]
                            switch type {
                            case "click": types = [down, up]
                            case "down": types = [down]
                            case "up": types = [up]
                            case "move":
                                switch action["dragButton"] as? String {
                                case "left": types = [.leftMouseDragged]
                                case "right": types = [.rightMouseDragged]
                                case "middle": types = [.otherMouseDragged]
                                default: types = [.mouseMoved]
                                }
                            default: try fail("Invalid pointer action.")
                            }
                            for type in types { CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: button)?.post(tap: .cghidEventTap) }
                        case "clipboard":
                            guard let text = action["text"] as? String, text.utf16.count <= 16384 else { try fail("Text input exceeds its limit.") }
                            // Unicode keyboard events avoid reading or modifying the system clipboard.
                            let units = Array(text.utf16)
                            for start in stride(from: 0, to: units.count, by: 20) {
                                _ = try matchingWindow(window)
                                let chunk = Array(units[start..<min(start + 20, units.count)])
                                guard let event = CGEvent(keyboardEventSource: nil, virtualKey: 0, keyDown: true) else { try fail("Text input failed.") }
                                chunk.withUnsafeBufferPointer { event.keyboardSetUnicodeString(stringLength: chunk.count, unicodeString: $0.baseAddress!) }
                                event.post(tap: .cghidEventTap)
                            }
                        case "key":
                            let keys: [String: CGKeyCode] = ["Enter": 36, "Return": 36, "Tab": 48, "Escape": 53, "Backspace": 51, "Delete": 117, "Space": 49, "ArrowLeft": 123, "ArrowRight": 124, "ArrowDown": 125, "ArrowUp": 126, "Home": 115, "End": 119, "PageUp": 116, "PageDown": 121, "a": 0, "c": 8, "v": 9, "x": 7, "z": 6, "l": 37, "r": 15, "t": 17, "w": 13, "f": 3, "s": 1, "d": 2, "h": 4, "g": 5, "b": 11, "q": 12, "e": 14, "y": 16, "1": 18, "2": 19, "3": 20, "4": 21, "6": 22, "5": 23, "=": 24, "9": 25, "7": 26, "-": 27, "8": 28, "0": 29, "]": 30, "o": 31, "u": 32, "[": 33, "i": 34, "p": 35, "j": 38, "k": 40, ";": 41, ",": 43, "/": 44, "n": 45, "m": 46, ".": 47, "F1": 122, "F2": 120, "F3": 99, "F4": 118, "F5": 96, "F6": 97, "F7": 98, "F8": 100, "F9": 101, "F10": 109, "F11": 103, "F12": 111]
                            guard let rawName = action["key"] as? String else { try fail("Invalid key.") }
                            let parts = rawName.split(separator: "+").map(String.init)
                            var name = parts.last ?? rawName
                            let aliases = ["enter": "Enter", "return": "Return", "tab": "Tab", "escape": "Escape", "esc": "Escape", "backspace": "Backspace", "delete": "Delete", "space": "Space", "left": "ArrowLeft", "right": "ArrowRight", "up": "ArrowUp", "down": "ArrowDown", "home": "Home", "end": "End", "pageup": "PageUp", "pagedown": "PageDown"]
                            name = aliases[name.lowercased()] ?? (name.count == 1 ? name.lowercased() : name)
                            guard let code = keys[name] else { try fail("Unsupported key. Use text input for text.") }
                            var flags: CGEventFlags = []
                            for modifier in (action["modifiers"] as? [String] ?? []) + parts.dropLast() {
                                switch modifier.lowercased() {
                                case "cmd", "command", "meta": flags.insert(.maskCommand)
                                case "ctrl", "control": flags.insert(.maskControl)
                                case "alt", "option": flags.insert(.maskAlternate)
                                case "shift": flags.insert(.maskShift)
                                default: try fail("Unsupported key modifier.")
                                }
                            }
                            try postKey(code, flags: flags)
                        case "scroll":
                            let amount = action["amount"] as? Int ?? 3
                            guard amount > 0, amount <= 100, let direction = action["direction"] as? String, ["up", "down"].contains(direction) else { try fail("Invalid scroll amount.") }
                            let point = CGPoint(x: (window["x"] as! Double) + Double(window["width"] as! Int) / 2, y: (window["y"] as! Double) + Double(window["height"] as! Int) / 2)
                            CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)?.post(tap: .cghidEventTap)
                            CGEvent(scrollWheelEvent2Source: nil, units: .line, wheelCount: 1, wheel1: Int32(direction == "up" ? amount : -amount), wheel2: 0, wheel3: 0)?.post(tap: .cghidEventTap)
                        case "wait":
                            let ms = action["ms"] as? Int ?? 0
                            guard ms >= 0, ms <= 5000 else { try fail("Wait exceeds its limit.") }
                            try await Task.sleep(nanoseconds: UInt64(ms) * 1_000_000)
                        default: try fail("Unsupported Mac action.")
                        }
                        result = ["ok": true]
                    } else { try fail("Unsupported Mac command.") }
                }
            }
            FileHandle.standardOutput.write(try JSONSerialization.data(withJSONObject: result))
        } catch {
            let message = (error as? Failure)?.message ?? "Mac operation failed. Observe before retrying."
            FileHandle.standardOutput.write((try? JSONSerialization.data(withJSONObject: ["error": message])) ?? Data())
        }
    }
}
