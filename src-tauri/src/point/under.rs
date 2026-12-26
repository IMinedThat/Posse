//! What lies under the pointer: the outline and the name of one thing in
//! another app, through macOS Accessibility, or else the window it is in.
//!
//! Only roles, names and outlines are ever read, and only where someone points.
//! What stands in a field (AXValue) is never asked for, and password fields are
//! only looked for to keep them out. Nothing is written down.
use std::time::Instant;

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Rect {
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}
impl Rect {
    pub fn new(x: f64, y: f64, w: f64, h: f64) -> Self {
        Rect { x, y, w, h }
    }
    pub fn holds(self, x: f64, y: f64) -> bool {
        x >= self.x && x < self.x + self.w && y >= self.y && y < self.y + self.h
    }
    /// What both have in common, if that can be seen at all.
    pub fn both(self, other: Rect) -> Option<Rect> {
        let (x, y) = (self.x.max(other.x), self.y.max(other.y));
        let w = (self.x + self.w).min(other.x + other.w) - x;
        let h = (self.y + self.h).min(other.y + other.h) - y;
        (w >= 2. && h >= 2.).then_some(Rect { x, y, w, h })
    }
    /// As shares of a screen, which is how the page sees it.
    pub fn share(self, screen: Rect) -> serde_json::Value {
        serde_json::json!({
            "x": (self.x - screen.x) / screen.w, "y": (self.y - screen.y) / screen.h,
            "w": self.w / screen.w, "h": self.h / screen.h,
        })
    }
}

/// One thing on the screen, as Accessibility describes it. A trait, so the
/// choice below can be checked without looking at a real app.
pub trait Item: Sized {
    fn role(&self) -> String;
    fn subrole(&self) -> String;
    /// Its title or description. Never its contents.
    fn name(&self) -> String;
    /// The word macOS has for its kind, in the language of the Mac.
    fn kind(&self) -> String;
    fn frame(&self) -> Option<Rect>;
    fn parent(&self) -> Option<Self>;
    fn children(&self) -> Vec<Self>;
}
pub struct Found {
    pub name: String,
    pub kind: String,
    pub role: String,
    pub secure: bool,
    pub frame: Rect,
}
const SECURE: &str = "AXSecureTextField";
// Text and pictures inside one of these belong to it, such as the words on a
// button or in a row of a list.
const WHOLE: [&str; 13] = [
    "AXRow", "AXCell", "AXButton", "AXLink", "AXMenuItem", "AXMenuButton", "AXPopUpButton",
    "AXRadioButton", "AXCheckBox", "AXTextField", "AXTextArea", "AXComboBox", "AXDockItem",
];
/// The thing someone means when they point at `hit`, within its window. Nothing
/// means that only the window can be named.
pub fn choose<I: Item>(hit: I, window: Rect) -> Option<Found> {
    let seen = |item: &I| item.frame().and_then(|f| f.both(window));
    // Something without a size of its own is part of what it is in.
    let mut item = hit;
    let mut frame = seen(&item);
    for _ in 0..4 {
        if frame.is_some() {
            break;
        }
        item = item.parent()?;
        frame = seen(&item);
    }
    let mut frame = frame?;
    let mut role = item.role();
    if ["AXStaticText", "AXImage", "AXUnknown", "AXGroup"].contains(&role.as_str()) {
        let mut above = item.parent();
        for _ in 0..3 {
            let Some(next) = above else { break };
            let kind = next.role();
            if ["AXWindow", "AXSheet", "AXApplication", "AXWebArea"].contains(&kind.as_str()) {
                break;
            }
            if WHOLE.contains(&kind.as_str()) {
                // Pages are sometimes laid out in one huge cell.
                if let Some(big) = seen(&next).filter(|big| big.h <= (frame.h * 4.).max(72.)) {
                    (item, frame, role) = (next, big, kind);
                }
                break;
            }
            above = next.parent();
        }
    }
    let secure = item.subrole() == SECURE || item.parent().is_some_and(|p| p.subrole() == SECURE);
    if !secure && (["AXWindow", "AXApplication"].contains(&role.as_str()) || frame.w * frame.h >= window.w * window.h * 0.9) {
        return None;
    }
    // A password field may be named after what is in it.
    let name = if secure { String::new() } else { short(&item.name()) };
    Some(Found { name, kind: short(&item.kind()), role, secure, frame })
}
/// One line, and never more than a name.
pub fn short(text: &str) -> String {
    let line = text
        .chars()
        .map(|c| if c.is_control() || c.is_whitespace() { ' ' } else { c })
        .filter(|c| !matches!(*c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2060}'..='\u{206f}' | '\u{feff}'))
        .collect::<String>();
    let line = line.split(' ').filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ");
    if line.chars().count() <= 80 {
        return line;
    }
    line.chars().take(79).collect::<String>().trim_end().to_owned() + "…"
}
/// Password fields inside an area. It looks for as long as there is time.
pub fn secrets<I: Item>(roots: Vec<I>, area: Rect, until: Instant, mut left: usize) -> Vec<Rect> {
    let mut found = Vec::new();
    let mut next = std::collections::VecDeque::from(roots);
    while let Some(item) = next.pop_front() {
        if left == 0 || Instant::now() >= until {
            break;
        }
        left -= 1;
        let frame = item.frame();
        // Without an outline of its own, what is inside may still have one.
        if frame.is_some_and(|f| f.w > 0. && f.h > 0. && f.both(area).is_none()) {
            continue;
        }
        if item.subrole() == SECURE {
            found.extend(frame.and_then(|f| f.both(area)));
            continue;
        }
        next.extend(item.children());
    }
    found
}

pub struct Window {
    pub app: i32,
    pub name: String,
    pub layer: i64,
    pub alpha: f64,
    pub frame: Rect,
}
pub const DOCK: i64 = 20;
/// Whether something can be pointed at in this window. macOS lays large clear
/// windows of its own over everything.
pub fn counts(window: &Window, own: i32) -> bool {
    window.app != own
        && window.alpha > 0.05
        && match window.layer {
            0..=8 | 101 => true,
            DOCK => true,
            // Icons in the menu bar.
            25 => window.frame.h <= 44.,
            _ => false,
        }
}

#[cfg(target_os = "macos")]
pub mod mac {
    use super::*;
    use objc2::{
        class, msg_send,
        rc::{autoreleasepool, Retained},
        runtime::{AnyObject, Bool},
    };
    use objc2_foundation::{NSPoint, NSRect, NSSize, NSString};
    use std::{ffi::c_void, time::Duration};

    type Ref = *mut c_void;
    #[link(name = "ApplicationServices", kind = "framework")]
    extern "C" {
        fn AXIsProcessTrustedWithOptions(options: *const c_void) -> u8;
        fn AXUIElementCreateApplication(pid: i32) -> Ref;
        fn AXUIElementCopyElementAtPosition(app: Ref, x: f32, y: f32, element: *mut Ref) -> i32;
        fn AXUIElementCopyAttributeValue(element: Ref, name: *const c_void, value: *mut Ref) -> i32;
        fn AXUIElementSetMessagingTimeout(element: Ref, seconds: f32) -> i32;
        fn AXUIElementGetTypeID() -> usize;
        fn AXValueGetTypeID() -> usize;
        fn AXValueGetValue(value: Ref, kind: u32, into: *mut c_void) -> u8;
        fn CFGetTypeID(value: Ref) -> usize;
        fn CGWindowListCopyWindowInfo(option: u32, relative: u32) -> Ref;
    }
    const POINT: u32 = 1;
    const SIZE: u32 = 2;

    /// Whether single things can be outlined. macOS only asks when `ask` is set.
    pub fn exact(ask: bool) -> bool {
        autoreleasepool(|_| unsafe {
            if !ask {
                return AXIsProcessTrustedWithOptions(std::ptr::null()) != 0;
            }
            let yes: Retained<AnyObject> = msg_send![class!(NSNumber), numberWithBool: Bool::YES];
            let options: Retained<AnyObject> = msg_send![
                class!(NSDictionary), dictionaryWithObject: &*yes,
                forKey: &*NSString::from_str("AXTrustedCheckOptionPrompt")
            ];
            AXIsProcessTrustedWithOptions(Retained::as_ptr(&options).cast()) != 0
        })
    }

    // Accessibility objects count their owners like any other object.
    #[derive(Clone)]
    pub struct Thing(Retained<AnyObject>);
    impl Thing {
        unsafe fn own(value: Ref) -> Option<Thing> {
            let value = Retained::from_raw(value.cast::<AnyObject>())?;
            let is = CFGetTypeID(Retained::as_ptr(&value) as Ref) == AXUIElementGetTypeID();
            is.then_some(Thing(value))
        }
        fn raw(&self) -> Ref {
            Retained::as_ptr(&self.0) as Ref
        }
        pub fn app(pid: i32) -> Option<Thing> {
            unsafe {
                let app = Thing::own(AXUIElementCreateApplication(pid))?;
                // An app that hangs must not hold up the pointer.
                AXUIElementSetMessagingTimeout(app.raw(), 0.2);
                Some(app)
            }
        }
        fn at(&self, x: f64, y: f64) -> Option<Thing> {
            let mut found = std::ptr::null_mut();
            unsafe {
                (AXUIElementCopyElementAtPosition(self.raw(), x as f32, y as f32, &mut found) == 0)
                    .then(|| Thing::own(found))?
            }
        }
        fn get(&self, name: &str) -> Option<Retained<AnyObject>> {
            debug_assert!(name != "AXValue");
            let name = NSString::from_str(name);
            let mut value = std::ptr::null_mut();
            unsafe {
                (AXUIElementCopyAttributeValue(self.raw(), Retained::as_ptr(&name).cast(), &mut value) == 0)
                    .then(|| Retained::from_raw(value.cast()))?
            }
        }
        fn text(&self, name: &str) -> String {
            self.get(name).and_then(|v| text(&v)).unwrap_or_default()
        }
        fn list(&self, name: &str) -> Vec<Thing> {
            let Some(all) = self.get(name) else { return vec![] };
            unsafe {
                let is: Bool = msg_send![&all, isKindOfClass: class!(NSArray)];
                if !is.as_bool() {
                    return vec![];
                }
                let count: usize = msg_send![&all, count];
                (0..count.min(400))
                    .filter_map(|i| {
                        let one: Retained<AnyObject> = msg_send![&all, objectAtIndex: i];
                        Thing::own(Retained::into_raw(one).cast())
                    })
                    .collect()
            }
        }
    }
    fn text(value: &AnyObject) -> Option<String> {
        unsafe {
            let is: Bool = msg_send![value, isKindOfClass: class!(NSString)];
            is.as_bool().then(|| (*(value as *const AnyObject).cast::<NSString>()).to_string())
        }
    }
    // Two numbers out of a point or a size.
    pub fn pair(value: &AnyObject, kind: u32) -> Option<(f64, f64)> {
        let raw = value as *const AnyObject as Ref;
        let mut two = [0f64; 2];
        unsafe {
            (CFGetTypeID(raw) == AXValueGetTypeID() && AXValueGetValue(raw, kind, two.as_mut_ptr().cast()) != 0)
                .then_some((two[0], two[1]))
        }
    }
    impl Item for Thing {
        fn role(&self) -> String {
            self.text("AXRole")
        }
        fn subrole(&self) -> String {
            self.text("AXSubrole")
        }
        fn name(&self) -> String {
            ["AXTitle", "AXDescription"]
                .iter()
                .map(|n| self.text(n))
                .find(|t| !t.trim().is_empty())
                .unwrap_or_default()
        }
        fn kind(&self) -> String {
            self.text("AXRoleDescription")
        }
        fn frame(&self) -> Option<Rect> {
            let (x, y) = pair(&*self.get("AXPosition")?, POINT)?;
            let (w, h) = pair(&*self.get("AXSize")?, SIZE)?;
            Some(Rect { x, y, w, h })
        }
        fn parent(&self) -> Option<Thing> {
            unsafe { Thing::own(Retained::into_raw(self.get("AXParent")?).cast()) }
        }
        fn children(&self) -> Vec<Thing> {
            self.list("AXChildren")
        }
    }

    /// Windows from front to back. Their titles are not asked for.
    fn windows() -> Vec<Window> {
        const ON_SCREEN: u32 = 1;
        const NO_DESKTOP: u32 = 16;
        unsafe {
            let Some(all) = Retained::from_raw(CGWindowListCopyWindowInfo(ON_SCREEN | NO_DESKTOP, 0).cast::<AnyObject>()) else {
                return vec![];
            };
            let count: usize = msg_send![&all, count];
            (0..count)
                .filter_map(|i| {
                    let one: Retained<AnyObject> = msg_send![&all, objectAtIndex: i];
                    window(&one)
                })
                .collect()
        }
    }
    pub fn window(about: &AnyObject) -> Option<Window> {
        let get = |from: &AnyObject, key: &str| -> Option<Retained<AnyObject>> {
            unsafe { msg_send![from, objectForKey: &*NSString::from_str(key)] }
        };
        let number = |from: &AnyObject, key: &str| -> Option<f64> {
            let value = get(from, key)?;
            unsafe { Some(msg_send![&value, doubleValue]) }
        };
        let bounds = get(about, "kCGWindowBounds")?;
        Some(Window {
            app: number(about, "kCGWindowOwnerPID")? as i32,
            name: get(about, "kCGWindowOwnerName").and_then(|v| text(&v)).unwrap_or_default(),
            layer: number(about, "kCGWindowLayer")? as i64,
            alpha: number(about, "kCGWindowAlpha").unwrap_or(1.),
            frame: Rect::new(
                number(&bounds, "X")?,
                number(&bounds, "Y")?,
                number(&bounds, "Width")?,
                number(&bounds, "Height")?,
            ),
        })
    }

    /// What is at this place of the screen, below Posse's own layer.
    pub fn under(x: f64, y: f64, screen: Rect) -> serde_json::Value {
        autoreleasepool(|_| {
            let own = std::process::id() as i32;
            let exact = exact(false);
            for window in windows().iter().filter(|w| counts(w, own) && w.frame.holds(x, y)) {
                let Some(seen) = window.frame.both(screen) else { continue };
                let hit = exact
                    .then(|| Thing::app(window.app)?.at(x, y))
                    .flatten()
                    .and_then(|hit| choose(hit, seen));
                if window.layer == DOCK && hit.as_ref().is_none_or(|h| h.role != "AXDockItem") {
                    continue;
                }
                // The app can have answered for another of its windows.
                let hit = hit.filter(|h| h.frame.holds(x, y));
                let (frame, name, kind, secure) = match &hit {
                    Some(h) => (h.frame, h.name.as_str(), h.kind.as_str(), h.secure),
                    None => (seen, "", "", false),
                };
                return serde_json::json!({
                    "app": window.app, "owner": short(&window.name), "name": name, "kind": kind,
                    "secure": secure, "window": hit.is_none(), "exact": exact, "area": frame.share(screen),
                });
            }
            serde_json::Value::Null
        })
    }
    /// Password fields in a part of the screen, so a picture can leave them out.
    pub fn private(area: Rect, screen: Rect) -> Vec<serde_json::Value> {
        autoreleasepool(|_| {
            if !exact(false) {
                return vec![];
            }
            let own = std::process::id() as i32;
            let mut apps = Vec::new();
            for window in windows() {
                if counts(&window, own) && window.layer != DOCK && window.frame.both(area).is_some() && !apps.contains(&window.app) {
                    apps.push(window.app);
                }
            }
            let until = Instant::now() + Duration::from_millis(700);
            let roots = apps.into_iter().filter_map(Thing::app).flat_map(|app| app.list("AXWindows")).collect();
            secrets(roots, area, until, 3000).into_iter().map(|r| r.share(screen)).collect()
        })
    }
    /// The icon of an app that is open, as a small picture.
    pub fn icon(app: i32) -> Option<String> {
        autoreleasepool(|_| unsafe {
            let app: Option<Retained<AnyObject>> =
                msg_send![class!(NSRunningApplication), runningApplicationWithProcessIdentifier: app];
            let image: Option<Retained<AnyObject>> = msg_send![&app?, icon];
            png(&*image?)
        })
    }
    pub unsafe fn png(image: &AnyObject) -> Option<String> {
        const PNG: usize = 4;
        const SIDE: f64 = 40.;
        let space = NSString::from_str("NSCalibratedRGBColorSpace");
        let none: *mut *mut u8 = std::ptr::null_mut();
        let made: *mut AnyObject = msg_send![class!(NSBitmapImageRep), alloc];
        let made: *mut AnyObject = msg_send![
            made, initWithBitmapDataPlanes: none, pixelsWide: SIDE as isize, pixelsHigh: SIDE as isize,
            bitsPerSample: 8isize, samplesPerPixel: 4isize, hasAlpha: Bool::YES, isPlanar: Bool::NO,
            colorSpaceName: &*space, bytesPerRow: 0isize, bitsPerPixel: 0isize
        ];
        let bitmap = Retained::from_raw(made)?;
        let to: Option<Retained<AnyObject>> =
            msg_send![class!(NSGraphicsContext), graphicsContextWithBitmapImageRep: &*bitmap];
        let to = to?;
        let _: () = msg_send![class!(NSGraphicsContext), saveGraphicsState];
        let _: () = msg_send![class!(NSGraphicsContext), setCurrentContext: &*to];
        let _: () = msg_send![image, drawInRect: NSRect::new(NSPoint::new(0., 0.), NSSize::new(SIDE, SIDE))];
        let _: () = msg_send![class!(NSGraphicsContext), restoreGraphicsState];
        let how: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionary];
        let data: Option<Retained<AnyObject>> = msg_send![&bitmap, representationUsingType: PNG, properties: &*how];
        let text: Retained<NSString> = msg_send![&data?, base64EncodedStringWithOptions: 0usize];
        Some(format!("data:image/png;base64,{text}"))
    }
    #[cfg(test)]
    extern "C" {
        fn AXValueCreate(kind: u32, value: *const c_void) -> Ref;
    }
    #[cfg(test)]
    pub fn point(x: f64, y: f64) -> Retained<AnyObject> {
        unsafe { Retained::from_raw(AXValueCreate(POINT, [x, y].as_ptr().cast()).cast()).unwrap() }
    }
}
#[cfg(not(target_os = "macos"))]
pub mod mac {
    use super::Rect;
    pub fn exact(_: bool) -> bool {
        false
    }
    pub fn under(_: f64, _: f64, _: Rect) -> serde_json::Value {
        serde_json::Value::Null
    }
    pub fn private(_: Rect, _: Rect) -> Vec<serde_json::Value> {
        vec![]
    }
    pub fn icon(_: i32) -> Option<String> {
        None
    }
}

// Made-up apps only. Nothing here asks macOS what is on the screen.
#[cfg(test)]
mod tests {
    use super::*;
    use std::{cell::Cell, rc::Rc, time::Duration};

    struct Node {
        role: &'static str,
        subrole: &'static str,
        name: &'static str,
        frame: Option<Rect>,
        parent: Option<usize>,
    }
    #[derive(Clone)]
    struct Made(Rc<Vec<Node>>, usize, Rc<Cell<usize>>);
    impl Item for Made {
        fn role(&self) -> String {
            self.0[self.1].role.into()
        }
        fn subrole(&self) -> String {
            self.0[self.1].subrole.into()
        }
        fn name(&self) -> String {
            self.0[self.1].name.into()
        }
        fn kind(&self) -> String {
            self.role().trim_start_matches("AX").to_lowercase()
        }
        fn frame(&self) -> Option<Rect> {
            self.2.set(self.2.get() + 1);
            self.0[self.1].frame
        }
        fn parent(&self) -> Option<Self> {
            self.0[self.1].parent.map(|p| Made(self.0.clone(), p, self.2.clone()))
        }
        fn children(&self) -> Vec<Self> {
            (0..self.0.len())
                .filter(|i| self.0[*i].parent == Some(self.1))
                .map(|i| Made(self.0.clone(), i, self.2.clone()))
                .collect()
        }
    }
    fn node(role: &'static str, name: &'static str, frame: (f64, f64, f64, f64), parent: usize) -> Node {
        let (x, y, w, h) = frame;
        Node { role, subrole: "", name, frame: Some(Rect::new(x, y, w, h)), parent: (role != "AXWindow").then_some(parent) }
    }
    const WINDOW: Rect = Rect { x: 100., y: 50., w: 1000., h: 700. };
    fn calendar() -> Rc<Vec<Node>> {
        Rc::new(vec![
            node("AXWindow", "Calendar", (100., 50., 1000., 700.), 0),
            node("AXGroup", "Wednesday", (300., 100., 150., 650.), 0),
            node("AXGroup", "Dentist,\n10:00 to 11:00", (302., 300., 146., 60.), 1),
            node("AXStaticText", "", (306., 304., 90., 16.), 2),
            node("AXRow", "Home", (100., 200., 180., 24.), 0),
            node("AXCell", "", (100., 200., 180., 24.), 4),
            node("AXStaticText", "", (120., 204., 60., 16.), 5),
            node("AXImage", "", (0., 0., 0., 0.), 5),
            node("AXTextField", "Search", (800., 60., 200., 30.), 0),
            Node { subrole: SECURE, ..node("AXTextField", "hunter2", (800., 100., 200., 30.), 0) },
            node("AXScrollArea", "", (100., 60., 1000., 690.), 0),
            node("AXStaticText", "", (500., 400., 80., 18.), 12),
            node("AXCell", "Layout", (460., 90., 600., 600.), 0),
            node("AXButton", "Half gone", (1050., 500., 200., 40.), 0),
        ])
    }
    fn at(i: usize) -> Option<Found> {
        choose(Made(calendar(), i, Rc::default()), WINDOW)
    }
    #[test]
    fn narrows_to_what_is_pointed_at() {
        // The day, and then the one event in it.
        let day = at(1).unwrap();
        assert_eq!((day.name.as_str(), day.frame), ("Wednesday", Rect::new(300., 100., 150., 650.)));
        let event = at(2).unwrap();
        assert_eq!((event.name.as_str(), event.frame), ("Dentist, 10:00 to 11:00", Rect::new(302., 300., 146., 60.)));
        // Words in a list mean their row's cell, also without a size.
        for i in [6, 7] {
            assert_eq!(at(i).unwrap().frame, Rect::new(100., 200., 180., 24.));
        }
        assert_eq!(at(8).unwrap().name, "Search");
        // One huge cell around a page is not what someone means.
        assert_eq!(at(11).unwrap().frame, Rect::new(500., 400., 80., 18.));
        // Only what can be seen of it.
        assert_eq!(at(13).unwrap().frame, Rect::new(1050., 500., 50., 40.));
        // Then the window itself is the better answer.
        assert!(at(0).is_none() && at(10).is_none());
    }
    #[test]
    fn a_password_field_is_never_named() {
        let field = at(9).unwrap();
        assert!(field.secure && field.name.is_empty());
    }
    #[test]
    fn finds_password_fields_in_an_area_and_stops_in_time() {
        let count = Rc::new(Cell::new(0));
        let root = || vec![Made(calendar(), 0, count.clone())];
        let later = Instant::now() + Duration::from_secs(5);
        assert_eq!(secrets(root(), WINDOW, later, 100), [Rect::new(800., 100., 200., 30.)]);
        // Only the part inside, and nothing when it lies elsewhere.
        assert_eq!(secrets(root(), Rect::new(900., 0., 900., 900.), later, 100), [Rect::new(900., 100., 100., 30.)]);
        assert!(secrets(root(), Rect::new(100., 200., 180., 24.), later, 100).is_empty());
        count.set(0);
        assert!(secrets(root(), WINDOW, later, 3).is_empty() && count.get() == 3);
        count.set(0);
        assert!(secrets(root(), WINDOW, Instant::now(), 100).is_empty() && count.get() == 0);
    }
    #[test]
    fn leaves_out_posse_and_what_macos_lays_over_everything() {
        let window = |app, layer, alpha, h| Window { app, name: String::new(), layer, alpha, frame: Rect::new(0., 0., 900., h) };
        assert!(counts(&window(7, 0, 1., 700.), 1) && counts(&window(7, 101, 1., 300.), 1));
        assert!(counts(&window(7, 25, 1., 24.), 1));
        assert!(!counts(&window(1, 0, 1., 700.), 1), "Posse itself");
        assert!(!counts(&window(7, 0, 0., 700.), 1), "invisible");
        assert!(!counts(&window(7, 25, 1., 900.), 1) && !counts(&window(7, 24, 1., 30.), 1));
        assert!(!counts(&window(7, -2147483623, 1., 900.), 1), "the desktop");
    }
    #[test]
    fn names_are_one_short_line() {
        assert_eq!(short(" Lunch\n\twith\u{202e}  Ana "), "Lunch with Ana");
        let long = short(&"ä".repeat(300));
        assert!(long.chars().count() == 80 && long.ends_with('…'));
    }
    #[test]
    fn shares_hold_on_every_display() {
        let screen = Rect::new(-1920., -80., 1920., 1080.);
        assert_eq!(
            Rect::new(-1440., 190., 960., 540.).share(screen),
            serde_json::json!({"x":0.25,"y":0.25,"w":0.5,"h":0.5})
        );
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn reads_what_macos_would_say() {
        use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
        use objc2_foundation::NSString;
        assert_eq!(mac::pair(&mac::point(12.5, -3.), 1), Some((12.5, -3.)));
        assert_eq!(mac::pair(&mac::point(12.5, -3.), 2), None);
        assert_eq!(mac::pair(&NSString::from_str("no"), 1), None);
        let json = r#"{"kCGWindowOwnerPID":42,"kCGWindowOwnerName":"Made up","kCGWindowLayer":0,"kCGWindowAlpha":1,"kCGWindowBounds":{"X":-10,"Y":20.5,"Width":300,"Height":200}}"#;
        unsafe {
            let text = NSString::from_str(json);
            let data: Retained<AnyObject> = msg_send![&text, dataUsingEncoding: 4usize];
            let none: *mut *mut AnyObject = std::ptr::null_mut();
            let about: Retained<AnyObject> = msg_send![class!(NSJSONSerialization), JSONObjectWithData: &*data, options: 0usize, error: none];
            let window = mac::window(&about).unwrap();
            assert_eq!((window.app, window.name.as_str(), window.frame), (42, "Made up", Rect::new(-10., 20.5, 300., 200.)));
            let empty: Retained<AnyObject> = msg_send![class!(NSDictionary), dictionary];
            assert!(mac::window(&empty).is_none());
            // A picture that was drawn here, not an icon of an app.
            let image: *mut AnyObject = msg_send![class!(NSImage), alloc];
            let image: *mut AnyObject = msg_send![image, initWithSize: objc2_foundation::NSSize::new(16., 16.)];
            let image = Retained::from_raw(image).unwrap();
            assert!(mac::png(&image).unwrap().starts_with("data:image/png;base64,iVBOR"));
        }
    }
}
