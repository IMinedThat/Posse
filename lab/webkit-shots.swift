// Captures the seeded test workspace in the macOS webview used by Tauri.
// Usage: swift lab/webkit-shots.swift <open.html> <output directory>
import AppKit
import WebKit

let link = URL(fileURLWithPath: CommandLine.arguments[1])
let out = CommandLine.arguments[2]
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
config.userContentController.addUserScript(
    WKUserScript(
        source: "document.documentElement.classList.add('desktop','mac-titlebar')",
        injectionTime: .atDocumentEnd, forMainFrameOnly: true))
let start = NSRect(x: 0, y: 0, width: 1440, height: 994)
let window = NSWindow(
    contentRect: start, styleMask: .borderless, backing: .buffered, defer: false)
let view = WKWebView(frame: start, configuration: config)
window.contentView = view
let shots: [(String, CGFloat, CGFloat, String)] = [
    ("activity", 1440, 994, "dark"), ("light", 1440, 900, "light"),
    ("docked", 1220, 800, "dark"), ("compact", 1060, 720, "dark"),
    ("phone", 390, 844, "dark"),
]
let settle = """
    if (innerWidth < 640) document.querySelector('[aria-label="Hide details"]')?.click();
    for (const a of document.getAnimations())
      try { a.finish() } catch { a.cancel() }
    0
    """

@MainActor func run() async throws {
    view.loadFileURL(link, allowingReadAccessTo: link)
    let deadline = Date().addingTimeInterval(20)
    while true {
        let ready =
            try? await view.evaluateJavaScript(
                "document.querySelectorAll('.turn').length > 3") as? Bool
        if ready == true { break }
        if Date() > deadline { throw NSError(domain: "The workspace did not load", code: 1) }
        try await Task.sleep(nanoseconds: 300_000_000)
    }
    for (name, width, height, theme) in shots {
        window.setContentSize(NSSize(width: width, height: height))
        _ = try await view.evaluateJavaScript(
            "document.documentElement.dataset.appearance='\(theme)';0")
        try await Task.sleep(nanoseconds: 1_200_000_000)
        // A hidden window never advances animations, so settle them by hand.
        _ = try await view.evaluateJavaScript(settle)
        try await Task.sleep(nanoseconds: 300_000_000)
        let sideways = try await view.evaluateJavaScript(
            "document.documentElement.scrollWidth > innerWidth") as? Bool
        if sideways == true { throw NSError(domain: name + " scrolls sideways", code: 1) }
        let snapshot = WKSnapshotConfiguration()
        snapshot.snapshotWidth = NSNumber(value: Double(width))
        let image = try await view.takeSnapshot(configuration: snapshot)
        let bitmap = NSBitmapImageRep(data: image.tiffRepresentation!)!
        try bitmap.representation(using: .png, properties: [:])!
            .write(to: URL(fileURLWithPath: "\(out)/webkit-\(name).png"))
    }
    print("Captured \(shots.count) WebKit states")
}
Task { @MainActor in
    do {
        try await run()
        exit(0)
    } catch {
        print(error)
        exit(1)
    }
}
app.run()
