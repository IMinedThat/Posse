// The web view that the Mac app uses, for perf-mac.mjs. Its window is never put
// on screen, but the page is told that it is, so it draws as usual. Reads one
// JSON command per line and answers each with one line.
//   {"js": "return 1"}        runs in the page
//   {"open": "http://…"}      loads a page
//   {"visible": false}        what macOS says about a window behind others
//   {"usage": [pid, …]}       this web view's processes and the ones asked for
import AppKit
import WebKit

final class Hidden: NSWindow {
    var shown = true
    override var isKeyWindow: Bool { shown }
    override var isMainWindow: Bool { shown }
    override var canBecomeKey: Bool { true }
    override var isVisible: Bool { true }
    override var occlusionState: NSWindow.OcclusionState { shown ? [.visible] : [] }
}
let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
// Before the page's own scripts.
if CommandLine.arguments.count > 1 {
    let source = try! String(contentsOfFile: CommandLine.arguments[1], encoding: .utf8)
    config.userContentController.addUserScript(
        WKUserScript(source: source, injectionTime: .atDocumentStart, forMainFrameOnly: true))
}
// The size Posse opens with.
let size = NSRect(x: 0, y: 0, width: 1220, height: 860)
let window = Hidden(
    contentRect: size, styleMask: .borderless, backing: .buffered, defer: false)
let view = WKWebView(frame: size, configuration: config)
window.contentView = view
window.makeFirstResponder(view)

var base = mach_timebase_info_data_t()
mach_timebase_info(&base)
// What the kernel counted for one process since it started.
func usage(_ pid: pid_t) -> [String: Any]? {
    var info = rusage_info_v6()
    let result = withUnsafeMutablePointer(to: &info) {
        $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) {
            proc_pid_rusage(pid, RUSAGE_INFO_V6, $0)
        }
    }
    if result != 0 { return nil }
    let ticks = Double(info.ri_user_time + info.ri_system_time)
    return [
        "pid": Int(pid),
        "cpu": ticks * Double(base.numer) / Double(base.denom) / 1e9,
        "instructions": Double(info.ri_instructions),
        "wakeups": Double(info.ri_pkg_idle_wkups),
        "interrupts": Double(info.ri_interrupt_wkups),
        "energy": Double(info.ri_energy_nj) / 1e9,
        "mb": Double(info.ri_phys_footprint) / 1_048_576,
    ]
}
func answer(_ value: Any?, _ error: Error? = nil) {
    let body: [String: Any] =
        error.map { ["error": "\(($0 as NSError).userInfo)"] } ?? ["value": value ?? NSNull()]
    let data = try! JSONSerialization.data(withJSONObject: body)
    print(String(data: data, encoding: .utf8)!)
    fflush(stdout)
}
func pid(_ key: String) -> pid_t {
    view.responds(to: Selector(key)) ? (view.value(forKey: key) as? pid_t ?? 0) : 0
}
Thread.detachNewThread {
    while let line = readLine() {
        let command =
            try! JSONSerialization.jsonObject(with: line.data(using: .utf8)!)
            as! [String: Any]
        DispatchQueue.main.async {
            if let js = command["js"] as? String {
                view.callAsyncJavaScript(js, arguments: [:], in: nil, in: .page) { result in
                    switch result {
                    case .success(let value): answer(value)
                    case .failure(let error): answer(nil, error)
                    }
                }
                return
            }
            if let link = command["open"] as? String {
                view.load(URLRequest(url: URL(string: link)!))
            }
            if let shown = command["visible"] as? Bool {
                window.shown = shown
                NotificationCenter.default.post(
                    name: NSWindow.didChangeOcclusionStateNotification, object: window)
            }
            if let more = command["usage"] as? [Int] {
                var all: [String: Any] = ["at": ProcessInfo.processInfo.systemUptime]
                all["page"] = usage(pid("_webProcessIdentifier"))
                all["drawing"] = usage(pid("_gpuProcessIdentifier"))
                all["network"] = usage(pid("_networkProcessIdentifier"))
                all["host"] = usage(getpid())
                for one in more { all[String(one)] = usage(pid_t(one)) }
                answer(all)
                return
            }
            answer(nil)
        }
    }
    exit(0)
}
app.run()
