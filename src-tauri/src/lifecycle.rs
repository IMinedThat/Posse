//! Locks the personal vault when nobody is sitting here anymore: the Mac goes to
//! sleep, its screen locks, or someone else's session takes over. Only the
//! controller can lock it, so this tells the controller. It says nothing else and
//! can't open anything.
use std::{
    io::{Read, Write},
    net::{Ipv4Addr, SocketAddr, TcpStream},
    time::Duration,
};

const BODY: &str = r#"{"op":"lock","ack":true}"#;

/// True once the controller says that the vault is locked. macOS waits a moment
/// for this before it sleeps, so it never takes long.
pub fn lock(port: u16, key: &str) -> bool {
    (0..2).any(|_| ask(port, key).unwrap_or(false))
}
fn ask(port: u16, key: &str) -> std::io::Result<bool> {
    let address = SocketAddr::from((Ipv4Addr::LOCALHOST, port));
    let mut stream = TcpStream::connect_timeout(&address, Duration::from_millis(500))?;
    stream.set_read_timeout(Some(Duration::from_secs(2)))?;
    stream.set_write_timeout(Some(Duration::from_secs(1)))?;
    stream.write_all(
        format!(
            "POST /personal-vault HTTP/1.1\r\nHost: 127.0.0.1:{port}\r\nAuthorization: Bearer {key}\r\nX-Posse-Protocol: 3\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{BODY}",
            BODY.len()
        )
        .as_bytes(),
    )?;
    // Only the explicit acknowledgement has this status. Never interpret a
    // generic HTTP success or a truncated status line as a confirmed lock.
    const ACK: &[u8] = b"HTTP/1.1 204 No Content\r\n";
    let mut answer = [0; ACK.len()];
    stream.read_exact(&mut answer)?;
    Ok(answer.as_slice() == ACK)
}

/// Calls `away` each time, for as long as the window is open.
#[cfg(target_os = "macos")]
pub use mac::watch;
#[cfg(not(target_os = "macos"))]
pub fn watch(_: impl Fn() + Send + Sync + 'static) {}

#[cfg(target_os = "macos")]
mod mac {
    use objc2::{
        class, define_class, msg_send,
        rc::{Allocated, Retained},
        runtime::{AnyObject, NSObject},
        sel, AnyThread,
    };
    use objc2_foundation::NSString;
    use std::sync::OnceLock;

    #[link(name = "AppKit", kind = "framework")]
    extern "C" {
        static NSWorkspaceWillSleepNotification: &'static NSString;
        static NSWorkspaceSessionDidResignActiveNotification: &'static NSString;
    }
    // Deliver at once, also while Posse is in the background.
    const IMMEDIATELY: usize = 4;
    static AWAY: OnceLock<Box<dyn Fn() + Send + Sync>> = OnceLock::new();

    define_class!(
        #[unsafe(super(NSObject))]
        #[name = "PosseLifecycleObserver"]
        struct Observer;

        impl Observer {
            #[unsafe(method(away:))]
            fn away(&self, _notification: &AnyObject) {
                if let Some(away) = AWAY.get() {
                    away();
                }
            }
        }
    );
    impl Observer {
        fn make() -> Retained<Self> {
            let this: Allocated<Self> = Self::alloc();
            unsafe { msg_send![this, init] }
        }
    }
    pub(super) fn workspace() -> Retained<AnyObject> {
        unsafe {
            let shared: Retained<AnyObject> = msg_send![class!(NSWorkspace), sharedWorkspace];
            msg_send![&shared, notificationCenter]
        }
    }
    /// What this Mac says when it goes to sleep and when another user takes over.
    pub(super) fn leaving() -> [&'static NSString; 2] {
        unsafe {
            [
                NSWorkspaceWillSleepNotification,
                NSWorkspaceSessionDidResignActiveNotification,
            ]
        }
    }
    /// A locked screen as the observer hears it. The real one goes to every
    /// program on this Mac, so a check never posts it.
    #[cfg(test)]
    pub(super) fn screen_locked() {
        let name = NSString::from_str("com.apple.screenIsLocked");
        let observer = Observer::make();
        unsafe {
            let said: Retained<AnyObject> = msg_send![
                class!(NSNotification),
                notificationWithName: &*name,
                object: std::ptr::null::<AnyObject>()
            ];
            let _: () = msg_send![&*observer, away: &*said];
        }
    }
    pub fn watch(away: impl Fn() + Send + Sync + 'static) {
        if AWAY.set(Box::new(away)).is_err() {
            return;
        }
        let observer = Observer::make();
        let none = std::ptr::null::<AnyObject>();
        unsafe {
            let center = workspace();
            for name in leaving() {
                let _: () = msg_send![&center, addObserver: &*observer, selector: sel!(away:), name: name, object: none];
            }
            // macOS has no public name for a locked screen. This one has been the
            // same since 10.7, and the vault's own timer is there without it.
            let everyone: Retained<AnyObject> =
                msg_send![class!(NSDistributedNotificationCenter), defaultCenter];
            let _: () = msg_send![
                &everyone,
                addObserver: &*observer,
                selector: sel!(away:),
                name: &*NSString::from_str("com.apple.screenIsLocked"),
                object: none,
                suspensionBehavior: IMMEDIATELY
            ];
        }
        // It is needed until Posse closes.
        std::mem::forget(observer);
    }
}

// Nothing here reaches macOS outside this process, a real Posse or a window.
#[cfg(test)]
mod tests {
    use super::*;
    use std::{net::TcpListener, sync::mpsc, thread};

    fn answering(status: &'static str) -> (u16, mpsc::Receiver<String>) {
        let listener = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = listener.local_addr().unwrap().port();
        let (send, hear) = mpsc::channel();
        thread::spawn(move || {
            'clients: for stream in listener.incoming() {
                let mut stream = stream.unwrap();
                let mut said = String::new();
                let mut part = [0; 1024];
                let deadline = std::time::Instant::now() + Duration::from_millis(500);
                while !said.ends_with(BODY) {
                    let left = deadline.saturating_duration_since(std::time::Instant::now());
                    if left.is_zero() || stream.set_read_timeout(Some(left)).is_err() {
                        continue 'clients;
                    }
                    match stream.read(&mut part) {
                        Ok(0) | Err(_) => continue 'clients,
                        Ok(n) => said.push_str(&String::from_utf8_lossy(&part[..n])),
                    }
                }
                let _ = stream.write_all(format!("HTTP/1.1 {status}\r\n\r\n").as_bytes());
                if send.send(said).is_err() {
                    break;
                }
            }
        });
        (port, hear)
    }

    #[test]
    fn platform_lock_fixture_skips_closed_and_stalled_clients() {
        let (port, hear) = answering("204 No Content");
        let mut closed = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        closed.write_all(b"POST ").unwrap();
        drop(closed);
        let _stalled = TcpStream::connect((Ipv4Addr::LOCALHOST, port)).unwrap();
        assert!(lock(port, "synthetic"));
        let request = hear.recv_timeout(Duration::from_secs(2)).unwrap();
        assert!(request.starts_with("POST /personal-vault HTTP/1.1\r\n"));
        assert!(hear.try_recv().is_err());
    }
    #[test]
    fn asks_the_controller_to_lock() {
        let (port, hear) = answering("204 No Content");
        assert!(lock(port, "synthetic"));
        let said = hear.recv().unwrap();
        assert!(said.starts_with("POST /personal-vault HTTP/1.1\r\n"));
        assert!(said.contains(&format!("\r\nHost: 127.0.0.1:{port}\r\n")));
        assert!(said.contains("\r\nAuthorization: Bearer synthetic\r\n"));
        assert!(said.contains("\r\nX-Posse-Protocol: 3\r\n"));
        assert_eq!(said.split_once("\r\n\r\n").unwrap().1, r#"{"op":"lock","ack":true}"#);
    }
    #[test]
    fn tries_again_and_never_claims_more() {
        let (port, hear) = answering("200 OK");
        assert!(!lock(port, "synthetic"));
        for _ in 0..2 { assert!(hear.recv_timeout(Duration::from_secs(2)).is_ok()); }
        let (port, hear) = answering("401 Unauthorized");
        assert!(!lock(port, "synthetic"));
        for _ in 0..2 { assert!(hear.recv_timeout(Duration::from_secs(2)).is_ok()); }
        // Nobody listens there.
        let free = TcpListener::bind((Ipv4Addr::LOCALHOST, 0)).unwrap();
        let port = free.local_addr().unwrap().port();
        drop(free);
        assert!(!lock(port, "synthetic"));
    }
    #[cfg(target_os = "macos")]
    #[test]
    fn locks_on_sleep_user_switch_and_a_locked_screen() {
        use objc2::{msg_send, runtime::AnyObject};
        let (port, hear) = answering("204 No Content");
        watch(move || assert!(lock(port, "synthetic")));
        // This center only reaches this process.
        let post = |name| unsafe {
            let _: () = msg_send![&mac::workspace(), postNotificationName: name, object: std::ptr::null::<AnyObject>()];
        };
        // Each of them, and again the next time.
        for _ in 0..2 {
            for name in mac::leaving() {
                post(name);
                assert!(hear.recv_timeout(Duration::from_secs(2)).is_ok());
            }
            mac::screen_locked();
            assert!(hear.recv_timeout(Duration::from_secs(2)).is_ok());
        }
        // One request for each, and nothing else.
        assert!(hear.try_recv().is_err());
    }
}
