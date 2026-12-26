//! Point and chat on the whole Mac. Posse gets out of the way, and a clear layer
//! lies over the screen the pointer is on. A press on it takes one picture of
//! that screen, without Posse in it, and hands it to the page on the layer.
//! Nothing is taken before a press, and this never sends anything itself.
//! While someone points, `under.rs` says what lies under the pointer.
mod under;
use std::sync::{
    atomic::{AtomicU8, AtomicUsize, Ordering::SeqCst},
    Mutex,
};
use tauri::{
    webview::{PermissionKind, PermissionResponse},
    AppHandle, Manager, State, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

const LAYER: &str = "point";
const MAIN: &str = "workspace";
// The controller has no page for the layer, only its script. Shown as a document
// that is plain text, and point.js turns it into the page.
const PAGE: &str = "/assets/point-layer.js";
// How the layer lies on the screen.
const HIDDEN: u8 = 0;
const SCREEN: u8 = 1;
const BAR: u8 = 2;
// A picture is shown on it, so it no longer moves to another screen.
const STILL: u8 = 3;

pub struct Point {
    port: u16,
    key: String,
    room: AtomicU8,
    // Tells a layer that follows the pointer that a newer one took over.
    turn: AtomicUsize,
    full_screen: Mutex<bool>,
    // The screen the layer is on, counted from the top left of the first one.
    screen: Mutex<Option<under::Rect>>,
}
pub fn prepare(app: &AppHandle, port: u16, key: &str) {
    app.manage(Point {
        port,
        key: key.into(),
        room: AtomicU8::new(HIDDEN),
        turn: AtomicUsize::new(0),
        full_screen: Mutex::new(false),
        screen: Mutex::new(None),
    });
}
fn say(window: &WebviewWindow, message: &serde_json::Value) {
    let _ = window.eval(format!(
        "window.dispatchEvent(new CustomEvent('posse-point',{{detail:{message}}}))"
    ));
}

/// "on", "off" until the person allows it, or "unavailable". Checks never ask
/// macOS and never look at a screen.
#[tauri::command]
pub async fn point_access(ask: bool) -> &'static str {
    if std::env::var("DESKTOP_CHECK").as_deref() == Ok("1") {
        return "unavailable";
    }
    mac::access(ask)
}
/// The place where macOS keeps that switch.
#[tauri::command]
pub fn point_settings() {
    mac::settings();
}

/// Loads the layer out of sight. It comes up when its page asks for room.
#[tauri::command]
pub async fn point_open(app: AppHandle, point: State<'_, Point>, setup: serde_json::Value) -> Result<(), String> {
    if mac::access(false) != "on" {
        return Err("Posse can’t see the screen yet.".into());
    }
    if let Some(old) = app.get_webview_window(LAYER) {
        let _ = old.destroy();
        return Err("Point and chat was already open. Try again.".into());
    }
    point.room.store(HIDDEN, SeqCst);
    let port = point.port;
    let url = format!("http://127.0.0.1:{port}{PAGE}#{}", point.key).parse().map_err(|_| "No address")?;
    let layer = WebviewWindowBuilder::new(&app, LAYER, WebviewUrl::External(url))
        .title("Point and chat")
        .initialization_script(format!("window.possePoint={setup};{}", include_str!("point.js")))
        .on_permission_request(|_, kind| match kind {
            PermissionKind::Microphone => PermissionResponse::Allow,
            _ => PermissionResponse::Default,
        })
        .on_navigation(move |url| {
            url.scheme() == "http" && url.host_str() == Some("127.0.0.1") && url.port() == Some(port) && url.path() == PAGE
        })
        .visible(false)
        .decorations(false)
        .shadow(false)
        .resizable(false)
        .skip_taskbar(true)
        .always_on_top(true)
        // The first press already points, also when another app is in front.
        .accept_first_mouse(true);
    #[cfg(target_os = "macos")]
    let layer = layer.transparent(true);
    let layer = layer.build().map_err(|e| e.to_string())?;
    // However it closes, Posse comes back.
    let handle = app.clone();
    layer.on_window_event(move |event| {
        if let WindowEvent::Destroyed = event {
            let point = handle.state::<Point>();
            point.turn.fetch_add(1, SeqCst);
            let shown = point.room.swap(HIDDEN, SeqCst) != HIDDEN;
            if let Some(main) = handle.get_webview_window(MAIN) {
                say(&main, &serde_json::json!({"kind":"closed"}));
            }
            if shown {
                restore(&handle);
            }
        }
    });
    Ok(())
}
// Posse the way it was before someone pointed.
fn restore(app: &AppHandle) {
    let Some(main) = app.get_webview_window(MAIN) else { return };
    let _ = main.unminimize();
    let _ = main.show();
    let _ = main.set_focus();
    if std::mem::take(&mut *app.state::<Point>().full_screen.lock().unwrap()) {
        let _ = main.set_fullscreen(true);
    }
}
/// For `on_web_content_process_terminate` in main.rs: a layer whose page died is
/// clear and would still catch every press on the Mac.
#[cfg(target_os = "macos")]
pub fn died(page: &tauri::Webview) {
    if page.label() == LAYER {
        point_close(page.app_handle().clone());
    }
}

/// "screen" to point, "bar" to use the Mac meanwhile, "still" once there is a
/// picture. The first time, Posse gets out of the way.
#[tauri::command]
pub async fn point_room(app: AppHandle, point: State<'_, Point>, room: String) -> Result<(), String> {
    let next = match room.as_str() {
        "screen" => SCREEN,
        "bar" => BAR,
        "still" => STILL,
        _ => return Err("Unknown room".into()),
    };
    let layer = app.get_webview_window(LAYER).ok_or("Closed")?;
    let first = point.room.swap(next, SeqCst) == HIDDEN;
    if first {
        if let Some(main) = app.get_webview_window(MAIN) {
            // A full screen window can't be minimized.
            if main.is_fullscreen().unwrap_or(false) {
                *point.full_screen.lock().unwrap() = true;
                let _ = main.set_fullscreen(false);
                pause(1200).await;
            }
            // Closed while Posse still got out of the way.
            if app.get_webview_window(LAYER).is_some() {
                let _ = main.minimize();
                pause(350).await;
            }
        }
    }
    if app.get_webview_window(LAYER).is_none() {
        // Whoever closed it brought Posse back before it was even gone.
        if first {
            restore(&app);
        }
        return Err("Closed".into());
    }
    if next != STILL {
        place(&layer).await;
    }
    if first {
        layer.show().map_err(|e| e.to_string())?;
        let mine = point.turn.fetch_add(1, SeqCst) + 1;
        tauri::async_runtime::spawn(follow(app.clone(), mine));
    }
    layer.set_focus().map_err(|e| e.to_string())
}
async fn pause(milliseconds: u64) {
    let _ = tauri::async_runtime::spawn_blocking(move || {
        std::thread::sleep(std::time::Duration::from_millis(milliseconds))
    })
    .await;
}
// Waits until the layer is where it belongs, so the page isn't drawn at a size
// it no longer has. The page hears what of the screen is taken.
async fn place(layer: &WebviewWindow) {
    let (send, hear) = std::sync::mpsc::channel();
    let window = layer.clone();
    let _ = layer.run_on_main_thread(move || {
        // Read here: a press may have stopped it on its screen just now.
        let point = window.state::<Point>();
        let room = point.room.load(SeqCst);
        if room != SCREEN && room != BAR {
            return;
        }
        let Some(placed) = window.ns_window_or_none().ok().and_then(|native| mac::place(native, room == BAR)) else { return };
        *point.screen.lock().unwrap() = Some(placed.screen);
        if placed.moved && room == SCREEN {
            let [top, right, bottom, left] = placed.edges;
            let _ = send.send(serde_json::json!({
                "kind": "edges", "edges": {"top": top, "right": right, "bottom": bottom, "left": left}
            }));
        }
    });
    let edges = tauri::async_runtime::spawn_blocking(move || {
        hear.recv_timeout(std::time::Duration::from_secs(2)).ok()
    });
    if let Ok(Some(edges)) = edges.await {
        say(layer, &edges);
    }
}
pub struct Placed {
    screen: under::Rect,
    // Top, right, bottom and left, as wide as the menu bar and the Dock.
    edges: [f64; 4],
    moved: bool,
}
// With several screens the layer goes where the pointer goes.
async fn follow(app: AppHandle, mine: usize) {
    loop {
        pause(200).await;
        let point = app.state::<Point>();
        if point.turn.load(SeqCst) != mine {
            return;
        }
        let Some(layer) = app.get_webview_window(LAYER) else { return };
        let room = point.room.load(SeqCst);
        if room == SCREEN || room == BAR {
            place(&layer).await;
        }
    }
}

/// One picture of the screen the layer is on, as a data address.
#[tauri::command]
pub async fn point_still(window: WebviewWindow, point: State<'_, Point>) -> Result<String, String> {
    // It stays on this screen from now on, wherever the pointer goes.
    point.room.store(STILL, SeqCst);
    let (send, hear) = std::sync::mpsc::channel();
    let layer = window.clone();
    window
        .run_on_main_thread(move || {
            let id = layer.ns_window_or_none().ok().and_then(mac::screen_of);
            let _ = send.send(id);
        })
        .map_err(|e| e.to_string())?;
    tauri::async_runtime::spawn_blocking(move || {
        let id = hear
            .recv_timeout(std::time::Duration::from_secs(3))
            .ok()
            .flatten()
            .ok_or("Posse can’t tell which screen this is.")?;
        mac::still(id)
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Whether macOS lets Posse outline single things and not only windows. It is
/// asked for with `ask`, which only a press does.
#[tauri::command]
pub async fn point_exact(ask: bool) -> bool {
    std::env::var("DESKTOP_CHECK").as_deref() != Ok("1") && under::mac::exact(ask)
}
/// The outline and name of what is at a place on the layer, or nothing.
#[tauri::command]
pub async fn point_under(point: State<'_, Point>, x: f64, y: f64) -> Result<serde_json::Value, String> {
    let Some(screen) = *point.screen.lock().unwrap() else { return Ok(serde_json::Value::Null) };
    let (x, y) = (screen.x + x * screen.w, screen.y + y * screen.h);
    tauri::async_runtime::spawn_blocking(move || under::mac::under(x, y, screen)).await.map_err(|e| e.to_string())
}
/// Password fields in a part of the layer. They are painted over in a picture.
#[tauri::command]
pub async fn point_private(point: State<'_, Point>, x: f64, y: f64, w: f64, h: f64) -> Result<Vec<serde_json::Value>, String> {
    let Some(screen) = *point.screen.lock().unwrap() else { return Ok(vec![]) };
    let area = under::Rect::new(screen.x + x * screen.w, screen.y + y * screen.h, w * screen.w, h * screen.h);
    tauri::async_runtime::spawn_blocking(move || under::mac::private(area, screen)).await.map_err(|e| e.to_string())
}
/// The icon of an app that `point_under` named.
#[tauri::command]
pub async fn point_icon(app: i32) -> Option<String> {
    tauri::async_runtime::spawn_blocking(move || under::mac::icon(app)).await.ok().flatten()
}

/// The layer and Posse's own window tell each other what happens.
#[tauri::command]
pub fn point_tell(app: AppHandle, window: WebviewWindow, message: serde_json::Value) {
    let other = if window.label() == LAYER { MAIN } else { LAYER };
    if let Some(other) = app.get_webview_window(other) {
        say(&other, &message);
    }
}
#[tauri::command]
pub fn point_close(app: AppHandle) {
    if let Some(layer) = app.get_webview_window(LAYER) {
        let _ = layer.destroy();
    }
}

// The same call on every system, so the rest reads the same.
trait Native {
    fn ns_window_or_none(&self) -> Result<*mut std::ffi::c_void, ()>;
}
impl Native for WebviewWindow {
    #[cfg(target_os = "macos")]
    fn ns_window_or_none(&self) -> Result<*mut std::ffi::c_void, ()> {
        self.ns_window().map_err(|_| ())
    }
    #[cfg(not(target_os = "macos"))]
    fn ns_window_or_none(&self) -> Result<*mut std::ffi::c_void, ()> {
        Err(())
    }
}

#[cfg(not(target_os = "macos"))]
mod mac {
    use std::ffi::c_void;
    pub fn access(_: bool) -> &'static str {
        "unavailable"
    }
    pub fn settings() {}
    pub fn place(_: *mut c_void, _: bool) -> Option<super::Placed> {
        None
    }
    pub fn screen_of(_: *mut c_void) -> Option<u32> {
        None
    }
    pub fn still(_: u32) -> Result<String, String> {
        Err("Not on this system".into())
    }
}

#[cfg(target_os = "macos")]
mod mac {
    use super::{under::Rect, Placed};
    use block2::RcBlock;
    use objc2::{
        class, msg_send,
        rc::{autoreleasepool, Retained},
        runtime::{AnyObject, Bool},
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::{ffi::c_void, sync::mpsc, time::Duration};

    #[link(name = "ScreenCaptureKit", kind = "framework")]
    extern "C" {}
    #[link(name = "AppKit", kind = "framework")]
    extern "C" {}
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGPreflightScreenCaptureAccess() -> bool;
        fn CGRequestScreenCaptureAccess() -> bool;
    }
    pub fn access(ask: bool) -> &'static str {
        // Asking again after a no does nothing, so there is no second question.
        let on = unsafe { CGPreflightScreenCaptureAccess() || (ask && CGRequestScreenCaptureAccess()) };
        if on { "on" } else { "off" }
    }
    pub fn settings() {
        let _ = std::process::Command::new("/usr/bin/open")
            .arg("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture")
            .status();
    }

    // Above the menu bar and the Dock, and below what macOS itself asks.
    const LEVEL: isize = 25;
    // On every desktop, still while they slide, and beside full screen apps.
    const EVERYWHERE: usize = 1 | 1 << 4 | 1 << 8;
    pub const PILL: (f64, f64) = (340., 64.);

    pub fn inside(at: NSPoint, frame: NSRect) -> bool {
        at.x >= frame.origin.x
            && at.x < frame.origin.x + frame.size.width
            // The top edge belongs to this screen, the bottom to the one below.
            && at.y > frame.origin.y
            && at.y <= frame.origin.y + frame.size.height
    }
    /// The whole screen, or a small bar at the bottom of what is free of the Dock.
    pub fn frame(screen: NSRect, free: NSRect, bar: bool) -> NSRect {
        if !bar {
            return screen;
        }
        NSRect::new(
            NSPoint::new(free.origin.x + (free.size.width - PILL.0) / 2., free.origin.y + 20.),
            NSSize::new(PILL.0, PILL.1),
        )
    }
    /// What the menu bar and the Dock take of a screen: top, right, bottom, left.
    pub fn edges(whole: NSRect, free: NSRect) -> [f64; 4] {
        let end = |r: NSRect| (r.origin.x + r.size.width, r.origin.y + r.size.height);
        [end(whole).1 - end(free).1, end(whole).0 - end(free).0, free.origin.y - whole.origin.y, free.origin.x - whole.origin.x]
            .map(|x| x.max(0.))
    }
    /// macOS counts windows from the bottom of the first screen, and everything
    /// that is found under the pointer from its top.
    pub fn from_top(screen: NSRect, first: NSRect) -> Rect {
        let top = first.origin.y + first.size.height;
        Rect::new(screen.origin.x, top - screen.origin.y - screen.size.height, screen.size.width, screen.size.height)
    }
    pub fn place(window: *mut c_void, bar: bool) -> Option<Placed> {
        let window = window.cast::<AnyObject>();
        unsafe {
            // Someone who is drawing keeps the screen they started on.
            let pressed: usize = msg_send![class!(NSEvent), pressedMouseButtons];
            let shown: Bool = msg_send![window, isVisible];
            if pressed != 0 && shown.as_bool() && !bar {
                return None;
            }
            let at: NSPoint = msg_send![class!(NSEvent), mouseLocation];
            let screens: Retained<AnyObject> = msg_send![class!(NSScreen), screens];
            let count: usize = msg_send![&screens, count];
            let first: Option<Retained<AnyObject>> = msg_send![&screens, firstObject];
            let first: NSRect = msg_send![&first?, frame];
            for i in 0..count {
                let screen: Retained<AnyObject> = msg_send![&screens, objectAtIndex: i];
                let whole: NSRect = msg_send![&screen, frame];
                if !inside(at, whole) {
                    continue;
                }
                let free: NSRect = msg_send![&screen, visibleFrame];
                let next = frame(whole, free, bar);
                let now: NSRect = msg_send![window, frame];
                if now != next {
                    let _: () = msg_send![window, setLevel: LEVEL];
                    let _: () = msg_send![window, setCollectionBehavior: EVERYWHERE];
                    // Said outright. Otherwise presses fall through where it is clear.
                    let _: () = msg_send![window, setIgnoresMouseEvents: Bool::NO];
                    let _: () = msg_send![window, setFrame: next, display: Bool::YES];
                }
                return Some(Placed { screen: from_top(whole, first), edges: edges(whole, free), moved: now != next });
            }
            None
        }
    }
    pub fn screen_of(window: *mut c_void) -> Option<u32> {
        unsafe {
            let screen: Option<Retained<AnyObject>> = msg_send![window.cast::<AnyObject>(), screen];
            let about: Retained<AnyObject> = msg_send![&screen?, deviceDescription];
            let id: Option<Retained<AnyObject>> =
                msg_send![&about, objectForKey: &*NSString::from_str("NSScreenNumber")];
            Some(msg_send![&id?, unsignedIntValue])
        }
    }

    const REFUSED: &str = "macOS didn’t let Posse see the screen. Check Screen Recording in System Settings, under Privacy & Security.";
    // Something that one block hands to the thread that waits for it.
    struct Handed(Retained<AnyObject>);
    unsafe impl Send for Handed {}

    pub fn still(id: u32) -> Result<String, String> {
        autoreleasepool(|_| {
            let content = content()?;
            let filter = unsafe { filter(&content, id) }.ok_or("This screen is gone. Try again.")?;
            picture(&filter)
        })
    }
    fn content() -> Result<Retained<AnyObject>, String> {
        let (send, hear) = mpsc::channel();
        let block = RcBlock::new(move |content: *mut AnyObject, _error: *mut AnyObject| {
            let _ = send.send(unsafe { Retained::retain(content) }.map(Handed));
        });
        unsafe {
            let _: () = msg_send![
                class!(SCShareableContent),
                getShareableContentExcludingDesktopWindows: Bool::NO,
                onScreenWindowsOnly: Bool::YES,
                completionHandler: &*block
            ];
        }
        hear.recv_timeout(Duration::from_secs(8)).ok().flatten().map(|x| x.0).ok_or(REFUSED.into())
    }
    // Everything on that screen except Posse: neither the layer nor its window.
    unsafe fn filter(content: &AnyObject, id: u32) -> Option<Retained<AnyObject>> {
        let displays: Retained<AnyObject> = msg_send![content, displays];
        let count: usize = msg_send![&displays, count];
        let display = (0..count).find_map(|i| {
            let display: Retained<AnyObject> = msg_send![&displays, objectAtIndex: i];
            let this: u32 = msg_send![&display, displayID];
            (this == id).then_some(display)
        })?;
        let apps: Retained<AnyObject> = msg_send![content, applications];
        let own: Retained<AnyObject> = msg_send![class!(NSMutableArray), array];
        let count: usize = msg_send![&apps, count];
        for i in 0..count {
            let app: Retained<AnyObject> = msg_send![&apps, objectAtIndex: i];
            let process: i32 = msg_send![&app, processID];
            if process == std::process::id() as i32 {
                let _: () = msg_send![&own, addObject: &*app];
            }
        }
        let none: Retained<AnyObject> = msg_send![class!(NSArray), array];
        let made: *mut AnyObject = msg_send![class!(SCContentFilter), alloc];
        let made: *mut AnyObject = msg_send![
            made,
            initWithDisplay: &*display,
            excludingApplications: &*own,
            exceptingWindows: &*none
        ];
        Retained::from_raw(made)
    }
    fn picture(filter: &AnyObject) -> Result<String, String> {
        let (send, hear) = mpsc::channel();
        let block = RcBlock::new(move |image: *mut c_void, _error: *mut AnyObject| {
            // The picture only lives as long as this block.
            let _ = send.send(unsafe { encode(image) });
        });
        unsafe {
            let shape: NSRect = msg_send![filter, contentRect];
            let scale: f32 = msg_send![filter, pointPixelScale];
            let how: Retained<AnyObject> = msg_send![class!(SCStreamConfiguration), new];
            let _: () = msg_send![&how, setWidth: (shape.size.width * f64::from(scale)) as usize];
            let _: () = msg_send![&how, setHeight: (shape.size.height * f64::from(scale)) as usize];
            let _: () = msg_send![&how, setShowsCursor: Bool::NO];
            let _: () = msg_send![
                class!(SCScreenshotManager),
                captureImageWithFilter: filter,
                configuration: &*how,
                completionHandler: &*block
            ];
        }
        hear.recv_timeout(Duration::from_secs(8)).ok().flatten().ok_or(REFUSED.into())
    }
    // JPEG keeps a large screen quick. What is sent is cut out of it and saved anew.
    unsafe fn encode(image: *mut c_void) -> Option<String> {
        if image.is_null() {
            return None;
        }
        let image = image.cast::<Image>();
        let made: *mut AnyObject = msg_send![class!(NSBitmapImageRep), alloc];
        let made: *mut AnyObject = msg_send![made, initWithCGImage: image];
        let bitmap = Retained::from_raw(made)?;
        let quality: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithDouble: 0.92f64];
        let how: Retained<AnyObject> = msg_send![
            class!(NSDictionary),
            dictionaryWithObject: &*quality,
            forKey: &*NSString::from_str("NSImageCompressionFactor")
        ];
        const JPEG: usize = 3;
        let data: Option<Retained<AnyObject>> =
            msg_send![&bitmap, representationUsingType: JPEG, properties: &*how];
        let text: Retained<NSString> = msg_send![&data?, base64EncodedStringWithOptions: 0usize];
        Some(format!("data:image/jpeg;base64,{text}"))
    }
    // A CGImage, so its type is right when it is passed on.
    #[repr(C)]
    struct Image {
        _private: [u8; 0],
    }
    unsafe impl objc2::encode::RefEncode for Image {
        const ENCODING_REF: objc2::encode::Encoding =
            objc2::encode::Encoding::Pointer(&objc2::encode::Encoding::Struct("CGImage", &[]));
    }

    // Pictures here are drawn in memory. Nothing looks at a screen, opens a
    // window or asks macOS for anything.
    #[cfg(test)]
    mod tests {
        use super::*;
        fn rect(x: f64, y: f64, w: f64, h: f64) -> NSRect {
            NSRect::new(NSPoint::new(x, y), NSSize::new(w, h))
        }
        #[test]
        fn finds_the_screen_under_the_pointer() {
            let (left, right) = (rect(-1920., 100., 1920., 1080.), rect(0., 0., 1512., 982.));
            assert!(inside(NSPoint::new(-1., 500.), left) && !inside(NSPoint::new(-1., 500.), right));
            assert!(inside(NSPoint::new(0., 500.), right) && !inside(NSPoint::new(0., 500.), left));
            assert!(inside(NSPoint::new(700., 982.), right));
        }
        #[test]
        fn platform_shared_edge_belongs_to_the_lower_screen() {
            let below = rect(0., 0., 1440., 900.);
            let above = rect(0., 900., 1440., 900.);
            let boundary = NSPoint::new(700., 900.);
            assert!(inside(boundary, below));
            assert!(!inside(boundary, above));
            assert!(inside(NSPoint::new(700., 901.), above));
        }
        #[test]
        fn only_the_layers_own_address_may_use_it() {
            let file: serde_json::Value = serde_json::from_str(include_str!("../capabilities/point.json")).unwrap();
            let allowed: tauri::utils::url::UrlPattern = file["remote"]["urls"][0].as_str().unwrap().parse().unwrap();
            let test = |url: String| allowed.test(&url.parse().unwrap());
            assert!(test(format!("http://127.0.0.1:4317{}#a-key_1", crate::point::PAGE)));
            assert!(!test("http://127.0.0.1:4317/#a-key_1".into()));
            assert!(!test(format!("http://127.0.0.1:4318{}#a-key_1", crate::point::PAGE)));
        }
        #[test]
        fn the_bar_stays_clear_of_the_dock() {
            let screen = rect(-1920., 100., 1920., 1080.);
            let free = rect(-1920., 180., 1920., 975.);
            assert_eq!(frame(screen, free, false), screen);
            let bar = frame(screen, free, true);
            assert_eq!((bar.origin.x, bar.origin.y), (-1130., 200.));
        }
        #[test]
        fn the_page_knows_the_menu_bar_and_the_dock() {
            let screen = rect(-1920., 100., 1920., 1080.);
            assert_eq!(edges(screen, rect(-1850., 100., 1850., 1055.)), [25., 0., 0., 70.]);
            // Another screen, higher than the first and to its left.
            let first = rect(0., 0., 1512., 982.);
            assert_eq!(from_top(first, first), Rect::new(0., 0., 1512., 982.));
            assert_eq!(from_top(screen, first), Rect::new(-1920., -198., 1920., 1080.));
        }
        #[link(name = "CoreGraphics", kind = "framework")]
        extern "C" {
            fn CGColorSpaceCreateDeviceRGB() -> *mut c_void;
            fn CGBitmapContextCreate(data: *mut c_void, w: usize, h: usize, bits: usize, row: usize, space: *mut c_void, info: u32) -> *mut c_void;
            fn CGBitmapContextCreateImage(context: *mut c_void) -> *mut c_void;
        }
        #[test]
        fn a_picture_becomes_an_address_the_page_can_show() {
            let text = autoreleasepool(|_| unsafe {
                assert!(encode(std::ptr::null_mut()).is_none());
                let space = CGColorSpaceCreateDeviceRGB();
                let context = CGBitmapContextCreate(std::ptr::null_mut(), 40, 30, 8, 0, space, 1);
                encode(CGBitmapContextCreateImage(context)).unwrap()
            });
            assert!(text.starts_with("data:image/jpeg;base64,/9j/"));
        }
        // The names used above have to exist on this macOS.
        #[test]
        fn macos_knows_everything_that_is_called() {
            use objc2::sel;
            for (class, method, on_class) in [
                (class!(SCShareableContent), sel!(getShareableContentExcludingDesktopWindows:onScreenWindowsOnly:completionHandler:), true),
                (class!(SCScreenshotManager), sel!(captureImageWithFilter:configuration:completionHandler:), true),
                (class!(SCContentFilter), sel!(initWithDisplay:excludingApplications:exceptingWindows:), false),
                (class!(SCContentFilter), sel!(contentRect), false),
                (class!(SCContentFilter), sel!(pointPixelScale), false),
                (class!(SCStreamConfiguration), sel!(setShowsCursor:), false),
                (class!(SCDisplay), sel!(displayID), false),
                (class!(SCRunningApplication), sel!(processID), false),
            ] {
                let known = if on_class { class.class_method(method) } else { class.instance_method(method) };
                assert!(known.is_some(), "{method:?}");
            }
        }
    }
}
