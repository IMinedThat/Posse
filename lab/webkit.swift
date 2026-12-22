// Exercises the macOS webview used by Tauri without requiring a Rust toolchain.
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1100, height: 860), configuration: config)
let url = URL(fileURLWithPath: "dist/concept.html")
view.loadFileURL(url, allowingReadAccessTo: url)
let deadline = Date().addingTimeInterval(15)
Timer.scheduledTimer(withTimeInterval: 0.3, repeats: true) { _ in
    DispatchQueue.main.async {
        view.evaluateJavaScript("document.body.innerText.includes('Reel Edit') && document.querySelectorAll('button').length > 8") { value, _ in
            if value as? Bool == true {
                print("WKWebView rendered the concept")
                exit(0)
            }
            if Date() > deadline { exit(1) }
        }
    }
}
app.run()
