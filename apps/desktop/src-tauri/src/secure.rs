//! The device token, by center. Windows: Credential Manager (DPAPI-protected for this Windows user; `win.rs`). Elsewhere
//! (macOS and Linux are not shipped by default): a file only this user can read, in the app's config dir.
use tauri::{AppHandle, Runtime};

const PREFIX: &str = "live.tadreb.ecms/pc/";

fn target(host: &str) -> String {
    format!("{PREFIX}{host}")
}

#[cfg(windows)]
pub fn write<R: Runtime>(_app: &AppHandle<R>, host: &str, token: &str) -> Result<(), String> {
    crate::win::cred_write(&target(host), token.as_bytes())
}

#[cfg(windows)]
pub fn read<R: Runtime>(_app: &AppHandle<R>, host: &str) -> Option<String> {
    crate::win::cred_read(&target(host)).ok().flatten().and_then(|b| String::from_utf8(b).ok())
}

#[cfg(windows)]
pub fn delete<R: Runtime>(_app: &AppHandle<R>, host: &str) {
    let _ = crate::win::cred_delete(&target(host));
}

#[cfg(not(windows))]
fn file<R: Runtime>(app: &AppHandle<R>, host: &str) -> Option<std::path::PathBuf> {
    use tauri::Manager;
    Some(app.path().app_config_dir().ok()?.join("tokens").join(target(host).replace('/', "_")))
}

#[cfg(not(windows))]
pub fn write<R: Runtime>(app: &AppHandle<R>, host: &str, token: &str) -> Result<(), String> {
    use std::io::Write;
    use std::os::unix::fs::OpenOptionsExt;
    let path = file(app, host).ok_or("no config dir")?;
    std::fs::create_dir_all(path.parent().ok_or("no config dir")?).map_err(|e| e.to_string())?;
    let mut f = std::fs::OpenOptions::new().create(true).write(true).truncate(true).mode(0o600).open(path).map_err(|e| e.to_string())?;
    f.write_all(token.as_bytes()).map_err(|e| e.to_string())
}

#[cfg(not(windows))]
pub fn read<R: Runtime>(app: &AppHandle<R>, host: &str) -> Option<String> {
    std::fs::read_to_string(file(app, host)?).ok()
}

#[cfg(not(windows))]
pub fn delete<R: Runtime>(app: &AppHandle<R>, host: &str) {
    if let Some(path) = file(app, host) {
        let _ = std::fs::remove_file(path);
    }
}
