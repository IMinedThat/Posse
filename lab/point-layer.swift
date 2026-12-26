// The point and chat layer in the web view that Posse uses on a Mac. No window,
// no Dock icon, and nothing looks at a screen: the page draws its own.
import AppKit
import WebKit

let app = NSApplication.shared
app.setActivationPolicy(.prohibited)
let config = WKWebViewConfiguration()
config.websiteDataStore = .nonPersistent()
let before = try! String(contentsOfFile: CommandLine.arguments[2], encoding: .utf8)
config.userContentController.addUserScript(
    WKUserScript(source: before, injectionTime: .atDocumentStart, forMainFrameOnly: true))
let view = WKWebView(frame: NSRect(x: 0, y: 0, width: 1200, height: 800), configuration: config)
view.setValue(false, forKey: "drawsBackground")
view.load(URLRequest(url: URL(string: CommandLine.arguments[1])!))
let steps = [
    "document.querySelector('.point-pick[data-up]') && location.hash==='' && sessionStorage.workspace==='synthetic-key'",
    // An outline lies exactly on the thing, tinted and with its name.
    "(document.querySelector('.point-aim').dispatchEvent(new PointerEvent('pointermove',{clientX:600,clientY:240,bubbles:true})), true)",
    "(()=>{const r=document.querySelector('.point-hit')?.getBoundingClientRect();return !!r&&r.x===300&&r.y===200&&r.width===600&&r.height===100&&document.querySelector('.point-tag').innerText.startsWith('Made up · Row')&&getComputedStyle(document.querySelector('.point-hit')).backgroundColor!=='rgba(0, 0, 0, 0)'})()",
    "([...document.querySelectorAll('.point-bar button')].find(b=>b.innerText==='Ask here').click(), true)",
    "!!document.querySelector('.point-screen[data-up] .point-ask[data-placed=true]')",
    "clear",
    "(document.querySelector('.point-stage').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true,cancelable:true})), true)",
    "document.querySelector('.point-stage img')?.clientWidth===1200 && !document.querySelector('.point-send').disabled",
    // The question grows with its words.
    "(()=>{const f=document.querySelector('.point-question textarea');const h=f.offsetHeight;Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(f,'one\\ntwo\\nthree');f.dispatchEvent(new Event('input',{bubbles:true}));return f.offsetHeight>h+20})()",
]
var step = 0, busy = false
let deadline = Date().addingTimeInterval(20)
Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
    if Date() > deadline { print("Stuck at step \(step): \(steps[step])"); view.evaluateJavaScript("[...document.querySelectorAll('.point-layer,.point-screen,.point-clear,.point-ask')].map(e=>e.className+' '+getComputedStyle(e).opacity+' '+getComputedStyle(e).backgroundColor).join()+document.visibilityState") { v, _ in print(v ?? ""); exit(1) }; step = 0; busy = true; return }
    if busy { return }
    busy = true
    let next = { (ok: Bool) in
        busy = false
        if ok { step += 1 }
        if step == steps.count { print("WKWebView passed"); exit(0) }
    }
    if steps[step] == "clear" {
        view.takeSnapshot(with: nil) { image, _ in
            guard let image, let data = image.tiffRepresentation, let map = NSBitmapImageRep(data: data),
                  let color = map.colorAt(x: map.pixelsWide / 2, y: map.pixelsHigh / 3) else { return next(false) }
            next(color.alphaComponent > 0.02 && color.alphaComponent < 0.3)
        }
    } else {
        view.evaluateJavaScript(steps[step]) { value, _ in next(value as? Bool == true) }
    }
}
app.run()
