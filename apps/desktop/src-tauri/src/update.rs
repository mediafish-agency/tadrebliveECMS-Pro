//! Auto-update (0.2.0, docs/PHASE8-APPS-PLAN.md §5.2) with `tauri-plugin-updater`, in Rust only: no page gets the
//! updater's commands (the picker's capability is unchanged; center pages have none).
//!
//! * The first check runs 10 s after launch, then every 6 hours (wall-clock time, so a laptop that slept still checks),
//!   and from the menu item «التحقق من التحديثات».
//! * `latest.json` (scripts/desktop-manifest.mjs `--updater`) is read from `plugins.updater.endpoints`; a 204 (nothing
//!   published, deploy/caddy/files.caddy) means "no update". Every artifact is checked against `plugins.updater.pubkey`
//!   (minisign) before anything is installed, and its signature must name the announced version
//!   (`requireSignedVersion`: an older, validly signed release announced as a newer one is refused).
//! * A new version downloads in the background; then a native dialog asks «تم تنزيل الإصدار X. إعادة التشغيل الآن؟».
//!   «إعادة التشغيل الآن» installs and restarts (Windows: the passive NSIS installer closes the app, so it runs only after the
//!   user accepts). «لاحقًا» keeps the download: in memory and, since D1, in the app's cache folder with its checksum, so
//!   the next check asks again without downloading it twice, even after a restart. A kept file is used only while the feed
//!   still announces that very version.
//! * **Staged rollout (D1):** `latest.json` may carry `rollout: N` (1 to 99; scripts/desktop-manifest.mjs --rollout). An automatic
//!   check takes the version only when this PC's install id falls in the first N of 100 ([`in_rollout`]). The menu's check and
//!   an update the server requires (below its minimum version) go ahead regardless.
//! * **Which file:** the plugin looks for `{os}-{arch}-{bundle type}` in the feed, then falls back to `{os}-{arch}`. Windows ships
//!   NSIS only, so both keys name the same file; nothing here pins an installer type.
//! * A build whose pubkey is still [`PUBKEY_PLACEHOLDER`] (until the owner's key exists), debug builds and an MSIX package (the
//!   Store updates it, and its folder is read-only) never check.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};
use sha2::{Digest, Sha256};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::{platform, station};

/// The committed `plugins.updater.pubkey` until the owner generates the updater key (§5.2, owner item 5).
pub const PUBKEY_PLACEHOLDER: &str = "UPDATER_PUBLIC_KEY_NOT_SET";
/// Delay of the first check after launch.
pub const FIRST_CHECK: Duration = Duration::from_secs(10);
/// Interval between automatic checks.
pub const EVERY: Duration = Duration::from_secs(6 * 60 * 60);
/// How often the background thread looks at the clock.
const TICK: Duration = Duration::from_secs(10 * 60);
/// A check or a download that takes longer than this gives up (the next one starts over).
const TIMEOUT: Duration = Duration::from_secs(30 * 60);

#[derive(Default)]
pub struct UpdateState {
    /// A check or a download is running.
    busy: AtomicBool,
    /// Downloaded and verified, the user said «لاحقًا»: asked again on the next check.
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

/// Why updates are off in this build, if they are.
pub fn disabled_reason<R: Runtime>(app: &AppHandle<R>) -> Option<&'static str> {
    if cfg!(debug_assertions) {
        return Some("debug build");
    }
    let pubkey = app.config().plugins.0.get("updater").and_then(|u| u.get("pubkey")).and_then(|v| v.as_str()).unwrap_or("");
    if pubkey.trim().is_empty() || pubkey == PUBKEY_PLACEHOLDER {
        return Some("no updater public key");
    }
    #[cfg(windows)]
    if crate::win::package_full_name().is_some() {
        return Some("an MSIX package: the Store updates it");
    }
    None
}

/// Is this PC in the first `percent` of 100 for `version`? The same PC gets the same answer each time, and the order changes
/// from version to version, so no PC is always first. Anything but 1 to 99 means everyone.
pub fn in_rollout(install_id: &str, version: &str, percent: Option<u64>) -> bool {
    let Some(percent) = percent.filter(|p| (1..100).contains(p)) else { return true };
    let hash = Sha256::digest(format!("{install_id}|{version}").as_bytes());
    u64::from(u32::from_be_bytes([hash[0], hash[1], hash[2], hash[3]])) % 100 < percent
}

fn sha256_hex(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().map(|b| format!("{b:02x}")).collect()
}

/// Where «لاحقًا» keeps a verified download.
fn kept_path<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    Some(app.path().app_cache_dir().ok()?.join("update").join("pending.bin"))
}

fn keep_download<R: Runtime>(app: &AppHandle<R>, version: &str, bytes: &[u8]) {
    let Some(path) = kept_path(app) else { return };
    let written = path.parent().map_or(Ok(()), std::fs::create_dir_all).and_then(|()| std::fs::write(&path, bytes));
    if written.is_ok() {
        let hash = sha256_hex(bytes);
        station::update(app, |s| s.pending_update = Some((version.to_owned(), hash)));
    }
}

/// The kept file, when it is `version`'s and still what was verified. The signature was checked when it was downloaded; the
/// checksum catches a damaged file, not an attacker (anyone who can rewrite it already runs as this user).
fn kept_download<R: Runtime>(app: &AppHandle<R>, version: &str) -> Option<Vec<u8>> {
    let (kept, hash) = station::load(app).pending_update?;
    if kept != version {
        return None;
    }
    let bytes = std::fs::read(kept_path(app)?).ok()?;
    (sha256_hex(&bytes) == hash).then_some(bytes)
}

fn drop_kept<R: Runtime>(app: &AppHandle<R>) {
    if let Some(path) = kept_path(app) {
        let _ = std::fs::remove_file(path);
    }
    if station::load(app).pending_update.is_some() {
        station::update(app, |s| s.pending_update = None);
    }
}

/// `true` when an automatic check is due: never checked, or [`EVERY`] passed (or the clock went backwards).
pub fn due(last: Option<SystemTime>, now: SystemTime) -> bool {
    match last {
        None => true,
        Some(t) => now.duration_since(t).map_or(true, |d| d >= EVERY),
    }
}

/// Start the background checks (10 s after launch, then every 6 hours).
pub fn start<R: Runtime>(app: &AppHandle<R>) {
    app.manage(UpdateState::default());
    if let Some(why) = disabled_reason(app) {
        eprintln!("ecms-pro: automatic updates are off ({why})");
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(FIRST_CHECK);
        let mut last: Option<SystemTime> = None;
        loop {
            let now = SystemTime::now();
            if due(last, now) {
                last = Some(now);
                check(&app, false);
            }
            std::thread::sleep(TICK);
        }
    });
}

/// The menu item «التحقق من التحديثات»: the same check, telling the user when there is nothing new.
pub fn check_from_menu<R: Runtime>(app: &AppHandle<R>) {
    // Only the Store can update a package: its updates page, not a dialog that says updates are off (the «يجب تحديث البرنامج» page
    // comes here too, and would otherwise have a button that does nothing).
    #[cfg(windows)]
    if crate::win::package_full_name().is_some() {
        use tauri_plugin_opener::OpenerExt;
        if let Err(e) = app.opener().open_url("ms-windows-store://downloadsandupdates", None::<&str>) {
            eprintln!("ecms-pro: could not open the Store: {e}");
        }
        return;
    }
    let app = app.clone();
    std::thread::spawn(move || {
        let l = labels();
        if disabled_reason(&app).is_some() {
            tell(&app, l.disabled, MessageLevel::Info);
            return;
        }
        check(&app, true);
    });
}

/// The server's minimum is above this version: ask, never take the window away, since a person may be in the middle of a payment
/// and the minimum may be a typo. `true` = update now. Call it off the main thread.
pub fn ask_required<R: Runtime>(app: &AppHandle<R>) -> bool {
    let l = labels();
    ask(app, l.required, l.update_now, l.later)
}

/// A silent print ended badly after the window moved on (print.rs). Call it off the main thread.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn tell_receipt_not_printed<R: Runtime>(app: &AppHandle<R>) {
    tell(app, labels().not_printed, MessageLevel::Warning);
}

/// The server says this version is below its minimum: the same check, ignoring the rollout, telling the user how it went.
pub fn check_required<R: Runtime>(app: &AppHandle<R>) {
    check_from_menu(app);
}

/// One check (blocking; call it off the main thread). `manual` = started from the menu.
fn check<R: Runtime>(app: &AppHandle<R>, manual: bool) {
    let state = app.state::<UpdateState>();
    let l = labels();
    if state.busy.swap(true, Ordering::SeqCst) {
        if manual {
            tell(app, l.busy, MessageLevel::Info);
        }
        return;
    }
    let result = tauri::async_runtime::block_on(find(app, &state, manual));
    // held until the dialog is answered: a PC left unattended must not stack a second one at the next check
    match result {
        Ok(Some((update, bytes))) => offer(app, &state, update, bytes),
        Ok(None) => {
            if manual {
                tell(app, &l.up_to_date.replace("{v}", &app.package_info().version.to_string()), MessageLevel::Info);
            }
        }
        Err(e) => {
            eprintln!("ecms-pro: update check failed: {e}");
            if manual {
                tell(app, l.check_failed, MessageLevel::Warning);
            }
        }
    }
    state.busy.store(false, Ordering::SeqCst);
}

/// Ask the server; download (and verify) a new version unless that version is already waiting.
async fn find<R: Runtime>(app: &AppHandle<R>, state: &UpdateState, manual: bool) -> Result<Option<(Update, Vec<u8>)>, String> {
    let updater = app.updater_builder().timeout(TIMEOUT).build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        drop_kept(app);
        return Ok(None);
    };
    let percent = update.raw_json.get("rollout").and_then(serde_json::Value::as_u64);
    if !manual && !in_rollout(&station::install_id(app), &update.version, percent) {
        return Ok(None);
    }
    if let Some((waiting, bytes)) = state.ready.lock().unwrap().take() {
        if waiting.version == update.version {
            return Ok(Some((waiting, bytes)));
        }
    }
    if let Some(bytes) = kept_download(app, &update.version) {
        return Ok(Some((update, bytes)));
    }
    // `download` checks the signature against the configured public key before returning the bytes.
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    drop_kept(app);
    Ok(Some((update, bytes)))
}

/// «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» → install and restart, or keep it for later.
fn offer<R: Runtime>(app: &AppHandle<R>, state: &UpdateState, update: Update, bytes: Vec<u8>) {
    let l = labels();
    let text = l.ready.replace("{v}", &update.version);
    if !ask(app, &text, l.restart, l.later) {
        keep_download(app, &update.version, &bytes);
        *state.ready.lock().unwrap() = Some((update, bytes));
        return;
    }
    // Windows: this starts the installer (passive) and exits the app; it restarts the app when done.
    if let Err(e) = update.install(&bytes) {
        eprintln!("ecms-pro: could not install the update: {e}");
        tell(app, l.install_failed, MessageLevel::Error);
        return;
    }
    drop_kept(app);
    app.restart();
}

// ------------------------------------------------------------------------------------------------ dialogs

struct Labels {
    title: &'static str,
    ready: &'static str,
    restart: &'static str,
    later: &'static str,
    up_to_date: &'static str,
    check_failed: &'static str,
    install_failed: &'static str,
    busy: &'static str,
    disabled: &'static str,
    required: &'static str,
    update_now: &'static str,
    not_printed: &'static str,
}

const AR: Labels = Labels {
    title: "ECMS Pro",
    // the version is a left-to-right isolate (U+2068 … U+2069): «0.2.1.» would otherwise show its period on the wrong side
    ready: "تم تنزيل الإصدار \u{2068}{v}\u{2069}. إعادة التشغيل الآن؟",
    restart: "إعادة التشغيل الآن",
    later: "لاحقًا",
    up_to_date: "لديك أحدث إصدار من ECMS Pro (\u{2068}{v}\u{2069}).",
    check_failed: "تعذّر التحقق من التحديثات. تحقّق من الاتصال بالإنترنت وحاول مرة أخرى.",
    install_failed: "تعذّر تثبيت التحديث. حاول مرة أخرى لاحقًا، أو نزّل الإصدار الجديد من صفحة «تطبيق الكمبيوتر».",
    busy: "جارٍ التحقق من التحديثات. ستظهر رسالة عند تنزيل إصدار جديد.",
    disabled: "التحديث التلقائي غير مفعّل في هذه النسخة.",
    required: "هذا الإصدار من ECMS Pro أقدم من أقل إصدار مقبول. هل تريد تحديثه الآن؟",
    update_now: "تحديث الآن",
    not_printed: "لم يُطبع أحد الإيصالات. راجع الطابعة، ثم أعد طباعة الإيصال.",
};

const EN: Labels = Labels {
    title: "ECMS Pro",
    ready: "Version {v} has been downloaded. Restart now?",
    restart: "Restart now",
    later: "Later",
    up_to_date: "ECMS Pro is up to date ({v}).",
    check_failed: "Couldn't check for updates. Check your internet connection and try again.",
    install_failed: "Couldn't install the update. Try again later, or download the new version from the desktop app page.",
    busy: "Already checking for updates. You'll see a message when a new version has been downloaded.",
    disabled: "Automatic updates are not enabled in this build.",
    required: "This version of ECMS Pro is older than the lowest accepted version. Update it now?",
    update_now: "Update now",
    not_printed: "A receipt did not print. Check the printer, then print the receipt again.",
};

fn labels() -> &'static Labels {
    if platform::os_is_arabic() {
        &AR
    } else {
        &EN
    }
}

/// Show a native message box over the main window and wait for the answer (call off the main thread). rfd's dialog is
/// built on the main thread (macOS needs it there) and awaited on a thread of its own, as tauri-plugin-dialog does.
fn dialog<R: Runtime>(app: &AppHandle<R>, text: &str, level: MessageLevel, buttons: MessageButtons) -> MessageDialogResult {
    let (tx, rx) = mpsc::channel();
    let text = text.to_owned();
    let main = app.get_webview_window(crate::MAIN);
    let shown = app.run_on_main_thread(move || {
        let mut d = AsyncMessageDialog::new().set_title(labels().title).set_description(text).set_level(level).set_buttons(buttons);
        if let Some(w) = &main {
            d = d.set_parent(w);
        }
        let pending = d.show();
        std::thread::spawn(move || {
            let _ = tx.send(tauri::async_runtime::block_on(pending));
        });
    });
    if shown.is_err() {
        return MessageDialogResult::Cancel;
    }
    rx.recv().unwrap_or(MessageDialogResult::Cancel)
}

/// `true` when the user picked `ok`. Linux answers Ok / Cancel for custom labels, Windows and macOS the label itself.
fn ask<R: Runtime>(app: &AppHandle<R>, text: &str, ok: &str, cancel: &str) -> bool {
    match dialog(app, text, MessageLevel::Info, MessageButtons::OkCancelCustom(ok.to_owned(), cancel.to_owned())) {
        MessageDialogResult::Ok | MessageDialogResult::Yes => true,
        MessageDialogResult::Custom(label) => label == ok,
        _ => false,
    }
}

fn tell<R: Runtime>(app: &AppHandle<R>, text: &str, level: MessageLevel) {
    let _ = dialog(app, text, level, MessageButtons::Ok);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_rollout_takes_about_its_share_and_keeps_its_answer() {
        let ids: Vec<String> = (0..2000).map(|i| format!("install-{i}")).collect();
        let share = |percent| ids.iter().filter(|id| in_rollout(id, "0.3.1", Some(percent))).count();
        let ten = share(10);
        assert!((120..=280).contains(&ten), "{ten} of 2000 at 10%");
        // widening never drops a PC that was in
        for id in &ids {
            if in_rollout(id, "0.3.1", Some(10)) {
                assert!(in_rollout(id, "0.3.1", Some(50)));
            }
        }
        // the order changes with the version
        assert!(ids.iter().any(|id| in_rollout(id, "0.3.1", Some(10)) != in_rollout(id, "0.3.2", Some(10))));
        assert_eq!(in_rollout("x", "1.0.0", Some(10)), in_rollout("x", "1.0.0", Some(10)));
    }

    #[test]
    fn no_rollout_or_a_nonsense_one_means_everyone() {
        for percent in [None, Some(0), Some(100), Some(1000)] {
            assert!(in_rollout("x", "1.0.0", percent), "{percent:?}");
        }
    }

    #[test]
    fn checks_every_six_hours_of_wall_time() {
        let t0 = SystemTime::UNIX_EPOCH + Duration::from_secs(1_800_000_000);
        assert!(due(None, t0));
        assert!(!due(Some(t0), t0));
        assert!(!due(Some(t0), t0 + EVERY - Duration::from_secs(1)));
        assert!(due(Some(t0), t0 + EVERY));
        // the clock went back (a corrected time): check rather than wait for the old time to come round again
        assert!(due(Some(t0), t0 - Duration::from_secs(60)));
    }

    #[test]
    fn the_plan_timings() {
        assert_eq!(FIRST_CHECK, Duration::from_secs(10));
        assert_eq!(EVERY, Duration::from_secs(21_600));
    }

    #[test]
    fn both_languages_ask_the_same_question() {
        for l in [&AR, &EN] {
            assert!(l.ready.contains("{v}") && l.up_to_date.contains("{v}"));
            assert_ne!(l.restart, l.later);
        }
        assert_eq!(AR.ready, "تم تنزيل الإصدار \u{2068}{v}\u{2069}. إعادة التشغيل الآن؟");
        assert_eq!((AR.restart, AR.later), ("إعادة التشغيل الآن", "لاحقًا"));
    }
}
