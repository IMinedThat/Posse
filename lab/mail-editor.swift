// The macOS webview that Tauri uses, driven with real key presses and clicks.
// Its window is never put on screen. Reads one JSON command per line and
// answers each with one line. See mail-editor.mjs.
import AppKit
import WebKit

final class Hidden: NSWindow {
    override var isKeyWindow: Bool { true }
    override var isMainWindow: Bool { true }
    override var canBecomeKey: Bool { true }
    override var isVisible: Bool { true }
    override var occlusionState: NSWindow.OcclusionState { [.visible] }
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
// The way Tauri sets it up, so Tab also goes to buttons.
config.preferences.tabFocusesLinks = true
let size = NSRect(x: 0, y: 0, width: 760, height: 900)
let window = Hidden(
    contentRect: size, styleMask: .borderless, backing: .buffered, defer: false)
let view = WKWebView(frame: size, configuration: config)
window.contentView = view
let url = URL(fileURLWithPath: CommandLine.arguments[1])
view.loadFileURL(url, allowingReadAccessTo: url.deletingLastPathComponent())
window.makeFirstResponder(view)

func answer(_ value: Any?, _ error: Error? = nil) {
    let body: [String: Any] =
        error.map { ["error": "\($0)"] } ?? ["value": value ?? NSNull()]
    let data = try! JSONSerialization.data(withJSONObject: body)
    print(String(data: data, encoding: .utf8)!)
    fflush(stdout)
}
@MainActor func press(_ command: [String: Any]) {
    let names = command["mods"] as? [String] ?? []
    var flags: NSEvent.ModifierFlags = []
    if names.contains("Meta") { flags.insert(.command) }
    if names.contains("Shift") { flags.insert(.shift) }
    let code = UInt16(command["code"] as! Int)
    let text = command["text"] as! String
    for type in [NSEvent.EventType.keyDown, .keyUp] {
        let event = NSEvent.keyEvent(
            with: type, location: .zero, modifierFlags: flags,
            timestamp: ProcessInfo.processInfo.systemUptime,
            windowNumber: window.windowNumber, context: nil, characters: text,
            charactersIgnoringModifiers: text, isARepeat: false, keyCode: code)!
        // The way NSApplication hands them out.
        if type == .keyDown, flags.contains(.command) {
            _ = window.performKeyEquivalent(with: event)
        } else {
            window.sendEvent(event)
        }
    }
}
@MainActor func mouse(_ command: [String: Any]) {
    let at = NSPoint(
        x: command["x"] as! Double, y: size.height - (command["y"] as! Double))
    let type: NSEvent.EventType =
        command["mouse"] as! String == "down" ? .leftMouseDown : .leftMouseUp
    let event = NSEvent.mouseEvent(
        with: type, location: at, modifierFlags: [],
        timestamp: ProcessInfo.processInfo.systemUptime,
        windowNumber: window.windowNumber, context: nil, eventNumber: 0,
        clickCount: command["count"] as? Int ?? 1, pressure: 1)!
    if type == .leftMouseDown { view.mouseDown(with: event) } else { view.mouseUp(with: event) }
}
Thread.detachNewThread {
    while let line = readLine() {
        let command =
            try! JSONSerialization.jsonObject(with: line.data(using: .utf8)!)
            as! [String: Any]
        DispatchQueue.main.async {
            if let js = command["js"] as? String {
                view.callAsyncJavaScript(
                    js, arguments: [:], in: nil, in: .page
                ) { result in
                    switch result {
                    case .success(let value): answer(value is NSNull ? nil : value)
                    case .failure(let error): answer(nil, error)
                    }
                }
                return
            }
            if let path = command["shot"] as? String {
                view.takeSnapshot(with: nil) { image, error in
                    if let data = image?.tiffRepresentation {
                        try? NSBitmapImageRep(data: data)?
                            .representation(using: .png, properties: [:])?
                            .write(to: URL(fileURLWithPath: path))
                    }
                    answer(nil, error)
                }
                return
            }
            // What the Edit menu of the app does.
            switch command["menu"] as? String {
            case "Undo": view.undoManager?.undo()
            case "Select All": view.perform(#selector(NSResponder.selectAll(_:)), with: nil)
            default:
                if command["mouse"] != nil { mouse(command) } else { press(command) }
            }
            answer(nil)
        }
    }
    exit(0)
}
app.run()
