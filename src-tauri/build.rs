fn main() {
    // The page may use these and nothing else of the window's own.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(
        tauri_build::AppManifest::new().commands(&["alerts", "alert", "quiet"]),
    ))
    .expect("Could not prepare the window")
}
