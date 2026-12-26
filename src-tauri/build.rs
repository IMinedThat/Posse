fn main() {
    // The page may use these and nothing else of the window's own.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&[
            "alerts", "alert", "quiet",
            "point_access", "point_settings", "point_open", "point_room", "point_still", "point_tell", "point_close",
            "point_under", "point_private", "point_icon", "point_exact",
        ]),
    ))
    .expect("Could not prepare the window")
}
