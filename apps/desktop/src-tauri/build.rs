// Declaring the app's own commands makes them ACL-checked like plugin commands: only a capability that
// lists `allow-<command>` can call them (see capabilities/picker.json, which grants them to the local picker only, and
// capabilities/offline.json, the offline store's, to local pages only; src/offline/ipc.rs also checks that the caller is the reception page).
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
        "offline_status",
        "offline_snapshot",
        "offline_refresh",
        "offline_sign_in",
        "offline_sign_out",
        "offline_append",
        "offline_unsent",
    ])))
    .expect("failed to run tauri-build");
}
