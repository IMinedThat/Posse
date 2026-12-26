use std::io::{self, Read};
use tauri::{webview::{DownloadEvent, PermissionKind, PermissionResponse}, Manager, WebviewUrl, WebviewWindowBuilder};

mod alerts;
mod lifecycle;
mod point;

fn main() {
    // The local launcher passes the workspace key by pipe, never in argv.
    let mut key = String::new();
    io::stdin().take(65).read_to_string(&mut key).unwrap();
    // The launcher closes the pipe without a key when the workspace cannot start.
    if let (true, Some(log)) = (key.is_empty(), std::env::var_os("POSSE_LAUNCH_LOG")) {
        let _ = std::process::Command::new("/usr/bin/osascript")
            .args(["-e", include_str!("failed.applescript")])
            .arg(log)
            .status();
        std::process::exit(1);
    }
    assert!(
        key.len() == 64 && key.bytes().all(|c| c.is_ascii_hexdigit()),
        "Use the desktop launcher"
    );
    let smoke = std::env::var("DESKTOP_CHECK").as_deref() == Ok("1");
    let port = if smoke { 4328 } else { 4317 };
    let url = format!("http://127.0.0.1:{port}/#{key}").parse().unwrap();
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder.on_web_content_process_terminate(point::died);
    #[cfg_attr(not(target_os = "macos"), allow(unused_mut))]
    let mut app = builder
        .invoke_handler(tauri::generate_handler![alerts::alerts, alerts::alert, alerts::quiet, point::point_access, point::point_settings, point::point_open, point::point_room, point::point_still, point::point_under, point::point_private, point::point_icon, point::point_exact, point::point_tell, point::point_close])
        .setup(move |app| {
            point::prepare(app.handle(), port, &key);
            let mut window = WebviewWindowBuilder::new(app,"workspace",WebviewUrl::External(url))
                .title("Posse")
                .on_download(move |view,event| {
                    match event {
                        DownloadEvent::Requested{url,destination} => {
                            if !url.as_str().starts_with(&format!("blob:http://127.0.0.1:{port}/")) {return false;}
                            if smoke {
                                let Some(path)=std::env::var_os("CHECK_EXPORT") else{return false};
                                *destination=path.into();
                                if destination.exists(){return false;}
                            }
                        },
                        DownloadEvent::Finished{success,..} => {
                            if smoke {
                                view.app_handle().exit(if success{0}else{1});
                            } else {
                                let message=if success{"Saved to Downloads"}else{"Download failed"};
                                let _=view.eval(format!("window.dispatchEvent(new CustomEvent('desktop-download',{{detail:'{message}'}}))"));
                            }
                        },
                        _=>()
                    }
                    true
                })
                // macOS still asks the person once before any sound is heard.
                .on_permission_request(|_, kind| match kind {
                    PermissionKind::Microphone => PermissionResponse::Allow,
                    _ => PermissionResponse::Default,
                })
                .inner_size(1220., 860.)
                .min_inner_size(370., 540.)
                .on_navigation(move |url| url.scheme()=="http" && url.host_str()==Some("127.0.0.1") && url.port()==Some(port) && url.path()=="/");
            // The local developer command uses a debug binary. Keep its menu
            // consistent with the production webview, including in edit fields.
            #[cfg(debug_assertions)]
            { window = window.devtools(false); }
            window=window.initialization_script("window.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.add('desktop'))");
            #[cfg(target_os = "macos")]
            {
                window = window.title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true)
                    .initialization_script("document.addEventListener('DOMContentLoaded',()=>document.documentElement.classList.add('mac-titlebar'))");
            }
            if smoke && std::env::var("CHECK_COMPUTERS").as_deref()==Ok("1") {
                window = window.initialization_script("window.checkDesktopComputer=true");
            }
            if smoke {
                window = window.visible(false)
                    .background_throttling(tauri::utils::config::BackgroundThrottlingPolicy::Disabled);
                // Measuring wants the window as it is, with nothing driving it.
                if std::env::var_os("DESKTOP_MEASURE").is_none() {
                    window = window.initialization_script(include_str!("check.js"));
                }
            }
            window = window.on_document_title_changed(move |view,title| {
                #[cfg(target_os = "macos")]
                let count = title.strip_prefix('(').and_then(|s| s.strip_suffix(") Posse"))
                    .filter(|n| (1..=3).contains(&n.len()) && n.bytes().all(|c| c.is_ascii_digit())).map(str::to_owned);
                #[cfg(target_os = "macos")]
                if title == "Posse" || count.is_some() {
                    if view.set_badge_label(count.clone()).is_ok() && smoke && count.is_some() {
                        println!("Desktop accepted the unread badge");
                        let _ = view.eval("document.body.dataset.badge='seen'");
                    }
                }
                if smoke {
                    if title.starts_with("Checking ") || title.starts_with("Typing ") || title.starts_with("Waiting for ") {println!("{title}");}
                    if title=="Checking native integration complete" {
                        let _ = view.eval("document.body.dataset.integrationChecked='yes'");
                    }
                    if title=="Checking complete Linux takeover" {
                        let _ = view.eval("document.body.dataset.computerChecked='yes'");
                    }
                    if title=="Workspace ready" {
                        println!("Desktop authenticated and received replies from both bots");
                    } else if title=="Workspace failed" {
                        view.app_handle().exit(1);
                    }
                }
            });
            window.build()?;
            if !smoke {
                alerts::listen(app.handle().clone());
                let handle = app.handle().clone();
                use std::sync::{Arc, atomic::{AtomicU64, Ordering}};
                let latest = Arc::new(AtomicU64::new(0));
                lifecycle::watch(move || {
                    let generation = latest.fetch_add(1, Ordering::SeqCst) + 1;
                    let script = |locked: bool| format!(
                        "({})({generation}, {locked})", include_str!("vault-lock.js")
                    );
                    let pending = script(false);
                    let confirmed = script(true);
                    if let Some(window) = handle.get_webview_window("workspace") {
                        let _ = window.eval(pending.as_str());
                    }
                    // Make the first attempts before sleep. A later event owns
                    // its own acknowledgement and supersedes these retries.
                    let mut locked = lifecycle::lock(port, &key);
                    if locked {
                        if let Some(window) = handle.get_webview_window("workspace") {
                            if window.eval(confirmed.as_str()).is_ok() { return; }
                        }
                    }
                    let (latest, handle, key) = (latest.clone(), handle.clone(), key.clone());
                    std::thread::spawn(move || {
                        loop {
                            std::thread::sleep(std::time::Duration::from_secs(2));
                            if latest.load(Ordering::SeqCst) != generation { return; }
                            let Some(window) = handle.get_webview_window("workspace") else { return };
                            if !locked {
                                let _ = window.eval(pending.as_str());
                                locked = lifecycle::lock(port, &key);
                            }
                            if locked && window.eval(confirmed.as_str()).is_ok() { return; }
                        }
                    });
                });
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Desktop failed to start");
    // Checks run beside someone's work. Keep them out of the Dock and never
    // take focus.
    #[cfg(target_os = "macos")]
    if smoke {
        app.set_activation_policy(tauri::ActivationPolicy::Prohibited);
    }
    app.run(|_, _| {});
}
