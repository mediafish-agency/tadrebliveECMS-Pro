// Declaring the app's own commands makes them ACL-checked like plugin commands: only a capability that
// lists `allow-<command>` can call them (see capabilities/picker.json, which grants them to the local picker only).
fn main() {
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "startup",
        "check_center",
        "open_center",
        "forget_center",
        "check_tag",
        "tag_done",
        "approve_pc",
        "skip_approval",
        "station_info",
        "set_printer",
        "set_autostart",
        "test_print",
        "update_now",
    ])))
    .expect("failed to run tauri-build");
}
