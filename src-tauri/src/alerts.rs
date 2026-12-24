//! Notifications from macOS itself. The page decides what is worth one, and
//! sends a bot's id and one short line. Checks never reach macOS: they print
//! what would have been shown.
use tauri::{AppHandle, WebviewWindow};

fn checking() -> bool {
    std::env::var("DESKTOP_CHECK").as_deref() == Ok("1")
}
fn valid(id: &str) -> bool {
    (1..=64).contains(&id.len()) && id.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
}

/// "on", "off", "ask" when nobody was asked yet, or "unavailable".
#[tauri::command]
pub async fn alerts(ask: bool) -> &'static str {
    if checking() {
        println!("Would ask macOS about notifications: {ask}");
        return "on";
    }
    mac::permission(ask).await
}

#[tauri::command]
pub fn alert(window: WebviewWindow, id: String, text: String) -> bool {
    let text = text.trim();
    if !valid(&id) || text.is_empty() || text.chars().count() > 120 || text.chars().any(char::is_control) {
        return false;
    }
    if checking() {
        println!("Would notify {id}: {text}");
        let _ = window.eval("document.body.dataset.notified=String(1+Number(document.body.dataset.notified||0))");
        return true;
    }
    // The page asked already. This is the window's own word on it.
    if window.is_focused().unwrap_or(false) {
        return false;
    }
    mac::show(&id, text)
}

#[tauri::command]
pub fn quiet(id: String) {
    if !valid(&id) {
        return;
    }
    if checking() {
        println!("Would withdraw {id}");
    } else {
        mac::withdraw(&id);
    }
}

/// Clicking a notification brings Posse forward and opens that bot.
pub fn listen(app: AppHandle) {
    mac::listen(app);
}

#[cfg(not(target_os = "macos"))]
mod mac {
    pub async fn permission(_: bool) -> &'static str {
        "unavailable"
    }
    pub fn show(_: &str, _: &str) -> bool {
        false
    }
    pub fn withdraw(_: &str) {}
    pub fn listen(_: tauri::AppHandle) {}
}

#[cfg(target_os = "macos")]
mod mac {
    use block2::{DynBlock, RcBlock};
    use objc2::{
        class, define_class, msg_send,
        rc::{Allocated, Retained},
        runtime::{AnyObject, Bool, NSObject},
        AnyThread,
    };
    use objc2_foundation::NSString;
    use std::sync::OnceLock;
    use tauri::{AppHandle, Manager};

    #[link(name = "UserNotifications", kind = "framework")]
    extern "C" {}

    const BADGE_AND_ALERT: usize = 1 | 1 << 2;
    static APP: OnceLock<AppHandle> = OnceLock::new();

    // macOS raises an exception for a program that isn't inside an app, such
    // as the bare development build.
    fn center() -> Option<Retained<AnyObject>> {
        unsafe {
            let bundle: Retained<AnyObject> = msg_send![class!(NSBundle), mainBundle];
            let id: Option<Retained<NSString>> = msg_send![&bundle, bundleIdentifier];
            id?;
            let path: Retained<NSString> = msg_send![&bundle, bundlePath];
            if !path.to_string().ends_with(".app") {
                return None;
            }
            msg_send![class!(UNUserNotificationCenter), currentNotificationCenter]
        }
    }

    fn status(answer: std::sync::mpsc::Sender<isize>) {
        let Some(center) = center() else { return };
        let block = RcBlock::new(move |settings: *mut AnyObject| {
            let state: isize = unsafe { msg_send![settings, authorizationStatus] };
            let _ = answer.send(state);
        });
        unsafe {
            let _: () = msg_send![&center, getNotificationSettingsWithCompletionHandler: &*block];
        }
    }
    fn request(answer: std::sync::mpsc::Sender<isize>) {
        let Some(center) = center() else { return };
        let block = RcBlock::new(move |granted: Bool, _error: *mut AnyObject| {
            let _ = answer.send(if granted.as_bool() { 2 } else { 1 });
        });
        unsafe {
            let _: () = msg_send![&center, requestAuthorizationWithOptions: BADGE_AND_ALERT, completionHandler: &*block];
        }
    }
    pub async fn permission(ask: bool) -> &'static str {
        // The person may take a while to answer, so this waits off to the side.
        tauri::async_runtime::spawn_blocking(move || {
            let (send, hear) = std::sync::mpsc::channel();
            status(send);
            let mut state = hear.recv_timeout(std::time::Duration::from_secs(10)).unwrap_or(-1);
            if state == 0 && ask {
                let (send, hear) = std::sync::mpsc::channel();
                request(send);
                state = hear.recv_timeout(std::time::Duration::from_secs(300)).unwrap_or(-1);
            }
            match state {
                0 => "ask",
                1 => "off",
                2.. => "on",
                _ => "unavailable",
            }
        })
        .await
        .unwrap_or("unavailable")
    }

    pub fn show(id: &str, text: &str) -> bool {
        let Some(center) = center() else { return false };
        unsafe {
            let content: Retained<AnyObject> = msg_send![class!(UNMutableNotificationContent), new];
            let _: () = msg_send![&content, setTitle: &*NSString::from_str("Posse")];
            let _: () = msg_send![&content, setBody: &*NSString::from_str(text)];
            // The same id replaces the one already there.
            let request: Retained<AnyObject> = msg_send![
                class!(UNNotificationRequest),
                requestWithIdentifier: &*NSString::from_str(id),
                content: &*content,
                trigger: std::ptr::null::<AnyObject>()
            ];
            let _: () = msg_send![
                &center,
                addNotificationRequest: &*request,
                withCompletionHandler: std::ptr::null::<DynBlock<dyn Fn(*mut AnyObject)>>()
            ];
        }
        true
    }

    pub fn withdraw(id: &str) {
        let Some(center) = center() else { return };
        unsafe {
            let ids: Retained<AnyObject> =
                msg_send![class!(NSArray), arrayWithObject: &*NSString::from_str(id)];
            let _: () = msg_send![&center, removeDeliveredNotificationsWithIdentifiers: &*ids];
        }
    }

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "PosseNotificationDelegate"]
        struct Delegate;

        impl Delegate {
            #[unsafe(method(userNotificationCenter:didReceiveNotificationResponse:withCompletionHandler:))]
            fn opened(&self, _center: &AnyObject, response: &AnyObject, done: &DynBlock<dyn Fn()>) {
                let id: Retained<NSString> = unsafe {
                    let notification: Retained<AnyObject> = msg_send![response, notification];
                    let request: Retained<AnyObject> = msg_send![&notification, request];
                    msg_send![&request, identifier]
                };
                let id = id.to_string();
                if let (true, Some(app)) = (super::valid(&id), APP.get()) {
                    if let Some(window) = app.get_webview_window("workspace") {
                        let _ = window.unminimize();
                        let _ = window.show();
                        let _ = window.set_focus();
                        let _ = window.eval(format!(
                            "window.dispatchEvent(new CustomEvent('posse-open',{{detail:'{id}'}}))"
                        ));
                    }
                }
                done.call(());
            }
        }
    );
    impl Delegate {
        fn make() -> Retained<Self> {
            let this: Allocated<Self> = Self::alloc();
            unsafe { msg_send![this, init] }
        }
    }

    pub fn listen(app: AppHandle) {
        let _ = APP.set(app);
        if let Some(center) = center() {
            let delegate = Delegate::make();
            unsafe {
                let _: () = msg_send![&center, setDelegate: &*delegate];
            }
            // macOS doesn't keep it alive, and it is needed until Posse closes.
            std::mem::forget(delegate);
        }
    }
}
