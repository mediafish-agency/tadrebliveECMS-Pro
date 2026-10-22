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
//!   «إعادة التشغيل الآن» installs and restarts (Windows: the passive NSIS / MSI installer closes the app, so it runs only
//!   after the user accepts). «لاحقًا» keeps the download; the next check asks again without downloading it twice.
//! * A build whose pubkey is still [`PUBKEY_PLACEHOLDER`] (until the owner's key exists) and debug builds never check.
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{mpsc, Mutex};
use std::time::{Duration, SystemTime};

use rfd::{AsyncMessageDialog, MessageButtons, MessageDialogResult, MessageLevel};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_updater::{Update, UpdaterExt};

use crate::platform;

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
    None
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
    let result = tauri::async_runtime::block_on(find(app, &state));
    state.busy.store(false, Ordering::SeqCst);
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
}

/// Ask the server; download (and verify) a new version unless that version is already waiting.
async fn find<R: Runtime>(app: &AppHandle<R>, state: &UpdateState) -> Result<Option<(Update, Vec<u8>)>, String> {
    let updater = app.updater_builder().timeout(TIMEOUT).build().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else { return Ok(None) };
    if let Some((waiting, bytes)) = state.ready.lock().unwrap().take() {
        if waiting.version == update.version {
            return Ok(Some((waiting, bytes)));
        }
    }
    // `download` checks the signature against the configured public key before returning the bytes.
    let bytes = update.download(|_, _| {}, || {}).await.map_err(|e| e.to_string())?;
    Ok(Some((update, bytes)))
}

/// «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» → install and restart, or keep it for later.
fn offer<R: Runtime>(app: &AppHandle<R>, state: &UpdateState, update: Update, bytes: Vec<u8>) {
    let l = labels();
    let text = l.ready.replace("{v}", &update.version);
    if !ask(app, &text, l.restart, l.later) {
        *state.ready.lock().unwrap() = Some((update, bytes));
        return;
    }
    // Windows: this starts the installer (passive) and exits the app; it restarts the app when done.
    if let Err(e) = update.install(&bytes) {
        eprintln!("ecms-pro: could not install the update: {e}");
        tell(app, l.install_failed, MessageLevel::Error);
        return;
    }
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
