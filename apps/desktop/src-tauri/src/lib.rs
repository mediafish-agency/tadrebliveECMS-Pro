//! ECMS Pro desktop: a thin, locked-down shell around a center's web app.
//!
//! * The window starts on the local center picker (`ui/`). It is the only page with IPC
//!   (`capabilities/picker.json`); remote center pages get no Tauri APIs at all.
//! * `check_center` validates an address against `https://<host>/api/boot`; `open_center` navigates the
//!   window there (a center's staff app at `/admin`, its students' sign-in at `/portal/login`, the console at the
//!   root of its own host). From then on only that origin loads in-app; other links go to the system browser, except
//!   during a card payment (payment mode, nav.rs).
//! * Same-center pop-ups (receipt printing) open as extra in-app windows sharing the session cookie; a pop-up on a
//!   protected path (protect.rs, the Phase 9 player) is capture-protected.
//! * Updates are checked and installed from Rust (update.rs).
pub mod center;
#[cfg(all(windows, feature = "ci-selftest"))]
mod ci_selftest;
mod menu;
pub mod nav;
mod platform;
pub mod protect;
mod recent;
pub mod tag;
mod update;
#[cfg(windows)]
mod win;

use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::Mutex;

use serde::Serialize;
use tauri::utils::config::BackgroundThrottlingPolicy;
use tauri::webview::{DownloadEvent, NewWindowResponse, PageLoadEvent};
use tauri::window::Color;
use tauri::{AppHandle, Manager, RunEvent, Runtime, State, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::StateFlags;

use center::{CenterInfo, CheckError, Entry, ErrorCode};
use nav::{Nav, Payment};
use recent::Recent;

pub(crate) const MAIN: &str = "main";
const POPUP_PREFIX: &str = "page-";
const PICKER_FLAG: &str = "--picker";

/// Browser switches of every shell window (they must be the same, or WebView2 refuses a second environment): what Tauri
/// sets by default, plus what the Chrome shortcut in docs/POS-SETUP.md gives the reception screen.
#[cfg_attr(not(windows), allow(dead_code))]
pub(crate) const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required --disable-pinch --overscroll-history-navigation=0";

pub(crate) const ZOOM_MIN: f64 = 0.5;
pub(crate) const ZOOM_MAX: f64 = 2.0;
const ZOOM_STEP: f64 = 0.1;

/// Matches the picker's light canvas so a pop-up window does not flash white before its first paint
/// (the main window gets the same color from tauri.conf.json).
const CANVAS: Color = Color(0xF7, 0xF6, 0xF3, 0xFF);

struct Shell {
    http: reqwest::Client,
    /// Origin of the bundled picker (`tauri://localhost`, or `http://tauri.localhost` on Windows).
    local: Url,
    /// The center the user opened; the only remote host allowed in-app.
    center: Mutex<Option<String>>,
    /// Hosts that passed `check_center` in this session; `open_center` refuses anything else.
    verified: Mutex<Vec<CenterInfo>>,
    /// Consumed by the first `startup` call: reopen the saved center unless Shift / `--picker`.
    auto_open: AtomicBool,
    popups: AtomicU32,
    zoom: Mutex<f64>,
    /// download URL → destination (macOS does not report the path when a download finishes).
    downloads: Mutex<HashMap<String, PathBuf>>,
    /// window label → its payment mode (nav.rs).
    payments: Mutex<HashMap<String, Payment>>,
}

/// What a shell window is: the main window, a pop-up, or a capture-protected pop-up (protect.rs: fixed title).
#[derive(Clone, Copy, PartialEq, Eq)]
enum Kind {
    Main,
    Popup,
    Protected,
}

fn local_origin() -> Url {
    let origin = if cfg!(any(windows, target_os = "android")) { "http://tauri.localhost/" } else { "tauri://localhost/" };
    Url::parse(origin).expect("static url")
}

fn picker_url(shell: &Shell) -> Url {
    shell.local.join("index.html").expect("static path")
}

/// `tauri dev` may serve `ui/` from a local dev server; never let that leak into release builds.
fn is_dev_server(url: &Url) -> bool {
    cfg!(debug_assertions) && url.scheme() == "http" && matches!(url.host_str(), Some("localhost" | "127.0.0.1"))
}

fn decide<R: Runtime>(app: &AppHandle<R>, url: &Url) -> Nav {
    if is_dev_server(url) {
        return Nav::Allow;
    }
    let shell = app.state::<Shell>();
    let center = shell.center.lock().unwrap().clone();
    nav::decide(url, &shell.local, center.as_deref())
}

/// A top-level navigation of window `label`: [`decide`] plus that window's payment mode.
fn navigate<R: Runtime>(app: &AppHandle<R>, label: &str, url: &Url) -> Nav {
    if is_dev_server(url) {
        return Nav::Allow;
    }
    let shell = app.state::<Shell>();
    let center = shell.center.lock().unwrap().clone();
    let mut payments = shell.payments.lock().unwrap();
    payments.entry(label.to_owned()).or_default().navigate(url, &shell.local, center.as_deref(), std::time::Instant::now())
}

/// The host shown in the title while a window is in payment mode and away from the center (None otherwise).
fn payment_host<R: Runtime>(app: &AppHandle<R>, label: &str, url: &Url) -> Option<String> {
    let shell = app.state::<Shell>();
    let active = shell.payments.lock().unwrap().get(label).is_some_and(|p| p.active(std::time::Instant::now()));
    let center = shell.center.lock().unwrap().clone();
    (active && !nav::is_center(url, center.as_deref())).then(|| url.host_str().unwrap_or_default().to_owned())
}

fn open_external<R: Runtime>(app: &AppHandle<R>, url: &Url) {
    if let Err(e) = app.opener().open_url(url.as_str(), None::<&str>) {
        eprintln!("ecms-pro: could not open {url} externally: {e}");
    }
}

/// Every shell window gets the same navigation, pop-up and download rules. `label` is the window's own label.
fn guarded<'a, R: Runtime, M: Manager<R>>(
    app: &AppHandle<R>,
    builder: WebviewWindowBuilder<'a, R, M>,
    label: &str,
    kind: Kind,
) -> WebviewWindowBuilder<'a, R, M> {
    let nav_app = app.clone();
    let nav_label = label.to_owned();
    let popup_app = app.clone();
    let dl_app = app.clone();
    let load_app = app.clone();
    let title_app = app.clone();
    builder
        .devtools(cfg!(debug_assertions))
        // SSE, timers and the attendance screen keep running while the window is in the background (macOS 14+).
        .background_throttling(BackgroundThrottlingPolicy::Disabled)
        .on_navigation(move |url| match navigate(&nav_app, &nav_label, url) {
            Nav::Allow => true,
            Nav::External => {
                open_external(&nav_app, url);
                false
            }
            Nav::Block => false,
        })
        .on_new_window(move |url, _features| {
            match decide(&popup_app, &url) {
                Nav::Allow if url.scheme() == "https" => open_popup(&popup_app, url),
                Nav::Allow | Nav::Block => {}
                Nav::External => open_external(&popup_app, &url),
            }
            // We never hand a window to the page itself; allowed pop-ups get our own guarded window.
            NewWindowResponse::Deny
        })
        .on_download(move |_webview, event| {
            let shell = dl_app.state::<Shell>();
            match event {
                DownloadEvent::Requested { url, destination } => {
                    let ok = url.scheme() == "data" || decide(&dl_app, &url) == Nav::Allow;
                    if ok {
                        shell.downloads.lock().unwrap().insert(url.to_string(), destination.clone());
                    }
                    ok
                }
                DownloadEvent::Finished { url, path, success } => {
                    let saved = shell.downloads.lock().unwrap().remove(url.as_str());
                    if success {
                        if let Some(file) = path.filter(|p| !p.as_os_str().is_empty()).or(saved) {
                            // Show the exported file; the web app has no other way to say where it went.
                            let _ = dl_app.opener().reveal_item_in_dir(file);
                        }
                    }
                    true
                }
                _ => true,
            }
        })
        .on_page_load(move |window, payload| {
            // payment mode: the bank's page shows its host in the title at once (its own title may never come)
            if kind != Kind::Protected && payload.event() == PageLoadEvent::Started {
                if let Some(host) = payment_host(&load_app, window.label(), payload.url()) {
                    let _ = window.set_title(&host);
                }
            }
        })
        .on_document_title_changed(move |window, title| {
            if kind == Kind::Protected {
                return; // protect.rs: a fixed title
            }
            let title = title.trim();
            let host = window.url().ok().and_then(|url| payment_host(&title_app, window.label(), &url));
            let _ = match (host, title.is_empty()) {
                (Some(host), true) => window.set_title(&host),
                (Some(host), false) => window.set_title(&format!("{host} — {title}")),
                (None, true) => window.set_title("ECMS Pro"),
                (None, false) => window.set_title(title),
            };
        })
}

/// A same-center `window.open` / `target=_blank` (e.g. `/print/receipt/:id`) → a new in-app window. A protected path
/// (protect.rs: the Phase 9 player) gets a capture-protected window with a fixed title.
fn open_popup<R: Runtime>(app: &AppHandle<R>, url: Url) {
    let app = app.clone();
    // Built off the webview callback's stack; window creation must not block the event loop thread.
    tauri::async_runtime::spawn(async move {
        let shell = app.state::<Shell>();
        let label = format!("{POPUP_PREFIX}{}", shell.popups.fetch_add(1, Ordering::Relaxed) + 1);
        let zoom = *shell.zoom.lock().unwrap();
        let kind = if protect::is_protected_path(url.path()) { Kind::Protected } else { Kind::Popup };
        let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
            .title(if kind == Kind::Protected { protect::PROTECTED_TITLE } else { "ECMS Pro" })
            .content_protected(kind == Kind::Protected)
            .inner_size(900.0, 760.0)
            .min_inner_size(480.0, 400.0)
            .background_color(CANVAS);
        match guarded(&app, builder, &label, kind).build() {
            Ok(w) => {
                let _ = w.set_zoom(zoom);
            }
            Err(e) => eprintln!("ecms-pro: could not open a window: {e}"),
        }
    });
}

/// Menu "Switch center" (and a second launch with `--picker`): leave the center, show the picker.
fn show_picker<R: Runtime>(app: &AppHandle<R>) {
    let shell = app.state::<Shell>();
    *shell.center.lock().unwrap() = None;
    shell.payments.lock().unwrap().clear();
    for (label, w) in app.webview_windows() {
        if label.starts_with(POPUP_PREFIX) {
            let _ = w.close();
        }
    }
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.navigate(picker_url(&shell));
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn focused_or_main<R: Runtime>(app: &AppHandle<R>) -> Option<WebviewWindow<R>> {
    app.webview_windows().into_values().find(|w| w.is_focused().unwrap_or(false)).or_else(|| app.get_webview_window(MAIN))
}

fn apply_zoom<R: Runtime>(app: &AppHandle<R>, action: &str) {
    let shell = app.state::<Shell>();
    let mut zoom = shell.zoom.lock().unwrap();
    *zoom = match action {
        menu::ZOOM_IN => *zoom + ZOOM_STEP,
        menu::ZOOM_OUT => *zoom - ZOOM_STEP,
        _ => 1.0,
    };
    // Snap to one decimal so repeated steps do not drift (1.1 + 0.1 ≠ 1.2 in floating point).
    *zoom = ((*zoom * 10.0).round() / 10.0).clamp(ZOOM_MIN, ZOOM_MAX);
    for w in app.webview_windows().values() {
        let _ = w.set_zoom(*zoom);
    }
    recent::set_zoom(app, *zoom);
}

fn on_menu<R: Runtime>(app: &AppHandle<R>, id: &str) {
    match id {
        menu::SWITCH => show_picker(app),
        menu::RELOAD => {
            if let Some(w) = focused_or_main(app) {
                let _ = w.reload();
            }
        }
        menu::ZOOM_IN | menu::ZOOM_OUT | menu::ZOOM_RESET => apply_zoom(app, id),
        menu::CHECK_UPDATES => update::check_from_menu(app),
        menu::WEBSITE => open_external(app, &Url::parse("https://tadreb.live").expect("static url")),
        menu::QUIT => app.exit(0),
        _ => {}
    }
}

// ---------------------------------------------------------------------------------------------- commands
// Granted only to the local picker in window "main" (capabilities/picker.json + app manifest in build.rs).

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Startup {
    version: String,
    os_arabic: bool,
    base_domain: &'static str,
    /// The console's own host: the picker's preview maps the marketing site's address to it, as center.rs does.
    console_host: &'static str,
    /// The saved center to reopen right away, when this is the first picker load of the session.
    auto_open: Option<Recent>,
    recent: Vec<Recent>,
}

#[tauri::command]
fn startup(app: AppHandle, shell: State<'_, Shell>) -> Startup {
    let saved = recent::load(&app);
    let auto_open = if shell.auto_open.swap(false, Ordering::SeqCst) {
        saved.current.as_ref().and_then(|h| saved.recent.iter().find(|r| &r.host == h).cloned())
    } else {
        None
    };
    Startup {
        version: app.package_info().version.to_string(),
        os_arabic: platform::os_is_arabic(),
        base_domain: center::BASE_DOMAIN,
        console_host: center::CONSOLE_HOST,
        auto_open,
        recent: saved.recent,
    }
}

/// `host` is whatever the user typed (slug, domain or URL); it is normalized before the check.
#[tauri::command]
async fn check_center(shell: State<'_, Shell>, host: String) -> Result<CenterInfo, CheckError> {
    let info = center::check(&shell.http, &host).await?;
    let mut verified = shell.verified.lock().unwrap();
    verified.retain(|c| c.host != info.host);
    verified.push(info.clone());
    if verified.len() > 16 {
        verified.remove(0);
    }
    Ok(info)
}

/// Remember `host` and load it in the calling window. Only hosts verified by `check_center` qualify. `entry`: the
/// staff app (default; the console for the platform) or «دخول الطلاب» (`students`: a center's `/portal/login`).
#[tauri::command]
fn open_center(
    app: AppHandle,
    window: WebviewWindow,
    shell: State<'_, Shell>,
    host: String,
    entry: Option<Entry>,
) -> Result<(), CheckError> {
    let info =
        shell.verified.lock().unwrap().iter().find(|c| c.host == host).cloned().ok_or_else(|| CheckError::new(ErrorCode::NotVerified))?;
    let entry = entry.unwrap_or_default();
    let url = center::entry_url(&info, entry)?;
    // Allow the origin before navigating, or the guard would bounce it to the system browser.
    *shell.center.lock().unwrap() = Some(info.host.clone());
    shell.payments.lock().unwrap().clear();
    recent::remember(&app, &info, entry);
    window.navigate(url).map_err(|e| CheckError::new(ErrorCode::Server).detail(e.to_string()))
}

#[tauri::command]
fn forget_center(app: AppHandle, host: String) -> Vec<Recent> {
    recent::forget(&app, &host)
}

// ---------------------------------------------------------------------------------------------- app

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(windows, feature = "ci-selftest"))]
    let context = match ci_selftest::maybe_run(context) {
        Ok(()) => return,
        Err(context) => context,
    };
    let http = center::http_client().expect("TLS client");
    let arabic = platform::os_is_arabic();
    let picker_flag = std::env::args().any(|a| a == PICKER_FLAG);

    let app = tauri::Builder::default()
        // Must be first: a second launch only focuses the running window.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if args.iter().any(|a| a == PICKER_FLAG) {
                show_picker(app);
            } else if let Some(w) = app.get_webview_window(MAIN) {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(
            tauri_plugin_window_state::Builder::new()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED | StateFlags::FULLSCREEN)
                .with_filter(|label| label == MAIN)
                .build(),
        )
        // Links are routed by our navigation guard; no opener script is injected into center pages.
        .plugin(tauri_plugin_opener::Builder::new().open_js_links_on_click(false).build())
        // Driven from Rust only (update.rs); it injects no script and no capability grants its commands.
        .plugin(tauri_plugin_updater::Builder::new().build())
        .manage(Shell {
            http,
            local: local_origin(),
            center: Mutex::new(None),
            verified: Mutex::new(Vec::new()),
            auto_open: AtomicBool::new(false),
            popups: AtomicU32::new(0),
            zoom: Mutex::new(1.0),
            downloads: Mutex::new(HashMap::new()),
            payments: Mutex::new(HashMap::new()),
        })
        .menu(move |app| menu::build(app, arabic))
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![startup, check_center, open_center, forget_center])
        .setup(move |app| {
            let handle = app.handle();
            let shell = app.state::<Shell>();
            // Shift is read here, after GTK/AppKit are up and before the picker asks.
            shell.auto_open.store(!picker_flag && !platform::shift_held(), Ordering::SeqCst);
            let zoom = recent::zoom(handle);
            *shell.zoom.lock().unwrap() = zoom;

            // Geometry lives in tauri.conf.json (`create: false`); the guards can only be attached in code.
            let config =
                app.config().app.windows.iter().find(|w| w.label == MAIN).cloned().ok_or("tauri.conf.json: missing the `main` window")?;
            let window = guarded(handle, WebviewWindowBuilder::from_config(handle, &config)?, MAIN, Kind::Main).build()?;
            let _ = window.set_zoom(zoom);
            window.show()?;
            let _ = window.set_focus();
            update::start(handle);
            Ok(())
        })
        .build(context)
        .expect("error while building ECMS Pro");

    app.run(|app, event| {
        if let RunEvent::WindowEvent { label, event: WindowEvent::Destroyed, .. } = &event {
            // Closing the main window quits, even if receipt windows are still open.
            if label == MAIN {
                app.exit(0);
            }
            app.state::<Shell>().payments.lock().unwrap().remove(label);
        }
    });
}
