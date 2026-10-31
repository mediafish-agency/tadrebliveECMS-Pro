//! ECMS Pro desktop: a thin, locked-down shell around a center's web app.
//!
//! * The window starts on the app's own bundled pages (`ui/`: the center picker, the first-run approval, the load-failure screen,
//!   this PC's settings). They are the only pages with IPC (`capabilities/picker.json`); remote center pages get no Tauri APIs.
//! * A copy downloaded from a center's address opens that center with no picker: tag.rs reads the installer's name and
//!   `check_tag` verifies the slug against `/api/boot`. No name, or a failed check: the picker.
//! * The PC's approval (pc.rs, secure.rs) gates nothing online in this release: it is the identity later offline releases need.
//! * `check_center` validates an address against `https://<host>/api/boot`; `open_center` navigates the
//!   window there (a center's staff app at `/admin`, its students' sign-in at `/portal/login`, the console at the
//!   root of its own host). From then on only that origin loads in-app; other links go to the system browser, except
//!   during a card payment (payment mode, nav.rs).
//! * Same-center pop-ups (receipt printing) open as extra in-app windows sharing the session cookie; a pop-up on a
//!   protected path (protect.rs, the Phase 9 player) is capture-protected.
//! * Updates are checked and installed from Rust (update.rs). The server can set a minimum version (`background`).
//! * Silent printing (print.rs) and the load-failure signal (win.rs) are Windows only; other systems behave as before.
//! * The offline store (offline/): nothing in the app calls it yet, and only the bundled reception page can (docs/DESKTOP-OFFLINE-PLAN.md).
pub mod center;
#[cfg(all(windows, feature = "ci-selftest"))]
mod ci_selftest;
mod menu;
pub mod nav;
pub mod offline;
pub mod pc;
mod platform;
mod print;
pub mod protect;
mod recent;
mod secure;
mod station;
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
/// This PC's settings: a bundled page in a window of its own, so opening it never leaves the center's session.
pub(crate) const STATION_WINDOW: &str = "station";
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
    /// The webview's own user agent, read from the main window, before the shell's suffix (print.rs).
    #[cfg_attr(not(windows), allow(dead_code))]
    base_ua: Mutex<Option<String>>,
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
    let popup_label = label.to_owned();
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
            // the page asks to be printed (nav.rs PRINT_PATH): never a window, and only for the center's own page
            let center = popup_app.state::<Shell>().center.lock().unwrap().clone();
            if nav::is_print_request(&url, center.as_deref()) {
                let asker = popup_app.get_webview_window(&popup_label);
                if asker.and_then(|w| w.url().ok()).is_some_and(|page| nav::is_center(&page, center.as_deref())) {
                    print::request(&popup_app, &popup_label);
                }
                return NewWindowResponse::Deny;
            }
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
        #[cfg(windows)]
        let ua = full_user_agent(&app);
        let builder = WebviewWindowBuilder::new(&app, &label, WebviewUrl::External(url))
            .additional_browser_args(BROWSER_ARGS)
            .title(if kind == Kind::Protected { protect::PROTECTED_TITLE } else { "ECMS Pro" })
            .content_protected(kind == Kind::Protected)
            .inner_size(900.0, 760.0)
            .min_inner_size(480.0, 400.0)
            .background_color(CANVAS);
        #[cfg(windows)]
        let builder = match &ua {
            Some(ua) => builder.user_agent(ua),
            None => builder,
        };
        match guarded(&app, builder, &label, kind).build() {
            Ok(w) => {
                let _ = w.set_zoom(zoom);
                #[cfg(windows)]
                attach_windows_signals(&app, &w);
            }
            Err(e) => eprintln!("ecms-pro: could not open a window: {e}"),
        }
    });
}

// ---------------------------------------------------------------------------------------------- Windows signals

/// The user agent a center page sees: the webview's own, plus the shell's suffix (print.rs).
#[cfg(windows)]
fn full_user_agent<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let base = app.state::<Shell>().base_ua.lock().unwrap().clone()?;
    let suffix = print::ua_suffix(&app.package_info().version.to_string(), station::load(app).native_print_on());
    Some(format!("{base}{suffix}"))
}

/// Silent printing was switched: every open window's next page load sees the new user agent.
#[cfg(windows)]
fn apply_user_agent<R: Runtime>(app: &AppHandle<R>) {
    let Some(ua) = full_user_agent(app) else { return };
    for w in app.webview_windows().values() {
        let ua = ua.clone();
        let _ = w.with_webview(move |pv| unsafe {
            if let Ok(core) = pv.controller().CoreWebView2() {
                let _ = win::set_user_agent(&core, &ua);
            }
        });
    }
}

/// A center page that failed to load shows the app's own screen instead of WebView2's error page or a white one. The page gets
/// no script: the window is sent to the bundled page, which retries by navigating back (the guard still decides).
#[cfg(windows)]
fn show_load_failure<R: Runtime>(app: &AppHandle<R>, label: &str, url: &str) {
    let Some(window) = app.get_webview_window(label) else { return };
    let shell = app.state::<Shell>();
    let mut target = shell.local.join("index.html").expect("static path");
    target.query_pairs_mut().append_pair("view", "failed").append_pair("u", url);
    let _ = window.navigate(target);
}

/// Attach what Tauri does not expose: how a load ended, and a dead renderer. Also records the base user agent once.
#[cfg(windows)]
fn attach_windows_signals<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let label = window.label().to_owned();
    let app_nav = app.clone();
    let app_crash = app.clone();
    let app_ua = app.clone();
    let (label_nav, label_crash) = (label.clone(), label);
    let attached = window.with_webview(move |pv| unsafe {
        let Ok(core) = pv.controller().CoreWebView2() else { return };
        // the first window tells us the webview's own user agent; set it at once, before the first center page
        if app_ua.state::<Shell>().base_ua.lock().unwrap().is_none() {
            if let Ok(base) = win::user_agent(&core) {
                *app_ua.state::<Shell>().base_ua.lock().unwrap() = Some(base);
            }
            if let Some(ua) = full_user_agent(&app_ua) {
                let _ = win::set_user_agent(&core, &ua);
            }
        }
        let watched = win::on_navigation_ended(&core, move |ended| {
            let Ok(url) = Url::parse(&ended.url) else { return };
            let center = app_nav.state::<Shell>().center.lock().unwrap().clone();
            if nav::load_failed(ended.success, ended.web_error, ended.http_status) && nav::is_center(&url, center.as_deref()) {
                eprintln!("ecms-pro: {url} failed to load: web error {}, HTTP {}", ended.web_error, ended.http_status);
                show_load_failure(&app_nav, &label_nav, url.as_str());
            }
        });
        if let Err(e) = watched {
            eprintln!("ecms-pro: could not watch page loads: {e}");
        }
        let watched = win::on_process_failed(&core, move |kind| {
            // COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED: the page is gone and the window would stay white
            if kind == 1 {
                let window = app_crash.get_webview_window(&label_crash);
                let url = window.and_then(|w| w.url().ok()).map(|u| u.to_string()).unwrap_or_default();
                show_load_failure(&app_crash, &label_crash, &url);
            }
        });
        if let Err(e) = watched {
            eprintln!("ecms-pro: could not watch the renderer: {e}");
        }
    });
    if let Err(e) = attached {
        eprintln!("ecms-pro: could not reach the webview: {e}");
    }
}

/// WebView2 is part of Windows 11 and nearly every Windows 10, and the installer adds it where it is missing. If it was removed
/// later there is nothing to draw a window with: say so, in a native box, instead of quitting silently.
#[cfg(windows)]
fn webview2_or_explain() -> bool {
    if win::webview2_version().is_some() {
        return true;
    }
    let (title, text) = if platform::os_is_arabic() {
        ("ECMS Pro", "لا يمكن فتح البرنامج لأن مكوّن Microsoft Edge WebView2 غير مثبّت على هذا الكمبيوتر. ثبّت البرنامج من جديد وهو متصل بالإنترنت، أو ثبّت المكوّن من موقع Microsoft.")
    } else {
        ("ECMS Pro", "ECMS Pro can't open because Microsoft Edge WebView2 isn't installed on this PC. Install the app again while connected to the internet, or install the component from Microsoft's website.")
    };
    let _ = rfd::MessageDialog::new().set_title(title).set_description(text).set_level(rfd::MessageLevel::Error).show();
    false
}

// ---------------------------------------------------------------------------------------------- windows and entries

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

/// Menu «شاشة الاستقبال» / «نظام الموظفين»: the same center, another entry. The console and the picker have neither.
fn open_entry<R: Runtime>(app: &AppHandle<R>, entry: Entry) {
    let shell = app.state::<Shell>();
    let Some(host) = shell.center.lock().unwrap().clone() else { return };
    let Some(info) = recent::load(app).recent.into_iter().find(|r| r.host == host) else { return };
    if info.kind != center::CenterKind::Tenant {
        return;
    }
    let Ok(url) = Url::parse(&format!("https://{host}{}", if entry == Entry::Reception { "/pos" } else { "/admin" })) else { return };
    recent::set_entry(app, &host, entry);
    if let Some(w) = app.get_webview_window(MAIN) {
        let _ = w.navigate(url);
        let _ = w.set_focus();
    }
}

/// Menu «إعدادات هذا الجهاز»: its own window, so a center page stays as it was.
fn show_station<R: Runtime>(app: &AppHandle<R>) {
    if let Some(w) = app.get_webview_window(STATION_WINDOW) {
        let _ = w.unminimize();
        let _ = w.set_focus();
        return;
    }
    let builder = WebviewWindowBuilder::new(app, STATION_WINDOW, WebviewUrl::App("index.html?view=station".into()))
        .additional_browser_args(BROWSER_ARGS)
        .title("ECMS Pro")
        .inner_size(760.0, 720.0)
        .min_inner_size(520.0, 480.0)
        .background_color(CANVAS);
    if let Err(e) = guarded(app, builder, STATION_WINDOW, Kind::Popup).build() {
        eprintln!("ecms-pro: could not open this PC's settings: {e}");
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
        menu::ENTRY_RECEPTION => open_entry(app, Entry::Reception),
        menu::ENTRY_STAFF => open_entry(app, Entry::Staff),
        menu::STATION => show_station(app),
        // the reception's full screen (Chrome's --kiosk in docs/POS-SETUP.md); the window-state plugin remembers it
        menu::FULLSCREEN => {
            if let Some(w) = app.get_webview_window(MAIN) {
                let _ = w.set_fullscreen(!w.is_fullscreen().unwrap_or(false));
            }
        }
        menu::WEBSITE => open_external(app, &Url::parse("https://tadreb.live").expect("static url")),
        menu::QUIT => app.exit(0),
        _ => {}
    }
}

// ---------------------------------------------------------------------------------------------- commands
// Granted only to the bundled pages in the windows "main" and "station" (capabilities/picker.json + the app manifest in build.rs).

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
    /// The center slug from the installer's name, not dealt with yet: the page verifies it (`check_tag`) instead of the picker.
    tag: Option<String>,
    /// The saved centers' approvals and the ones the first-run page was told to skip.
    pcs: Vec<station::PcRecord>,
    skipped: Vec<String>,
}

#[tauri::command]
fn startup(app: AppHandle, shell: State<'_, Shell>) -> Startup {
    let saved = recent::load(&app);
    let first = shell.auto_open.swap(false, Ordering::SeqCst);
    let st = station::load(&app);
    // a name that was dealt with, or the user who asked for the picker, is not a new tie
    let tag = if first { new_tag(&st) } else { None };
    let auto_open = if first && tag.is_none() {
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
        tag,
        pcs: st.pcs,
        skipped: st.skipped,
    }
}

/// The slug in the name this copy was installed under, when it is not the one already dealt with.
fn new_tag(st: &station::Station) -> Option<String> {
    #[cfg(windows)]
    let name = win::installer_name();
    #[cfg(not(windows))]
    let name: Option<String> = None;
    name.as_deref().and_then(tag::slug_from_installer_name).filter(|slug| st.tag_seen.as_deref() != Some(slug))
}

/// The installer's name says this PC belongs to `<slug>`: only `/api/boot` can say that is true. It must answer as a center with
/// exactly that slug; the host is always built under [`center::BASE_DOMAIN`], so a renamed file cannot point anywhere else.
#[tauri::command]
async fn check_tag(shell: State<'_, Shell>, slug: String) -> Result<CenterInfo, CheckError> {
    if !center::is_slug(&slug) {
        return Err(CheckError::new(ErrorCode::Invalid));
    }
    let host = format!("{slug}.{}", center::BASE_DOMAIN);
    let info = match center::check_host(&shell.http, &host).await? {
        center::Boot::Center(info) if info.kind == center::CenterKind::Tenant && info.slug.as_deref() == Some(slug.as_str()) => info,
        _ => return Err(CheckError::new(ErrorCode::NotFound).at(&host)),
    };
    let info = center::with_logo(&shell.http, info).await;
    remember_verified(&shell, &info);
    Ok(info)
}

/// The page dealt with the tag (opened the center, or the name turned out to be wrong for good): do not ask again.
#[tauri::command]
fn tag_done(app: AppHandle, slug: String) {
    station::update(&app, |s| s.tag_seen = Some(slug));
}

fn remember_verified(shell: &Shell, info: &CenterInfo) {
    let mut verified = shell.verified.lock().unwrap();
    verified.retain(|c| c.host != info.host);
    verified.push(info.clone());
    if verified.len() > 16 {
        verified.remove(0);
    }
}

/// `host` is whatever the user typed (slug, domain or URL); it is normalized before the check.
#[tauri::command]
async fn check_center(shell: State<'_, Shell>, host: String) -> Result<CenterInfo, CheckError> {
    let info = center::check(&shell.http, &host).await?;
    let info = center::with_logo(&shell.http, info).await;
    remember_verified(&shell, &info);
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

/// The first-run page or this PC's settings: the one-time code. On success the token goes to Credential Manager and never back to
/// a page. Only a host verified in this session qualifies. Approval gates nothing online in this release.
#[tauri::command]
async fn approve_pc(app: AppHandle, shell: State<'_, Shell>, host: String, code: String) -> Result<station::PcRecord, CheckError> {
    if !shell.verified.lock().unwrap().iter().any(|c| c.host == host && c.kind == center::CenterKind::Tenant) {
        return Err(CheckError::new(ErrorCode::NotVerified));
    }
    let version = app.package_info().version.to_string();
    let redeemed = pc::redeem(&shell.http, &host, code.trim(), &version).await?;
    secure::write(&app, &host, &redeemed.token).map_err(|e| CheckError::new(ErrorCode::Server).at(&host).detail(e))?;
    let record = station::PcRecord {
        host: host.clone(),
        device_no: redeemed.device_no,
        name: redeemed.name,
        profile: redeemed.profile,
        last_contact: now_secs(),
    };
    station::update(&app, |s| {
        s.set_pc(record.clone());
        s.skipped.retain(|h| h != &host);
    });
    Ok(record)
}

/// The first-run page's «المتابعة دون موافقة».
#[tauri::command]
fn skip_approval(app: AppHandle, host: String) {
    station::update(&app, |s| {
        if !s.skipped.contains(&host) {
            s.skipped.push(host);
        }
    });
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct StationInfo {
    version: String,
    os_arabic: bool,
    /// Silent printing and autostart exist on Windows, and autostart not inside an MSIX package.
    can_print: bool,
    can_autostart: bool,
    printers: Vec<String>,
    default_printer: Option<String>,
    printer: Option<String>,
    silent_print: bool,
    autostart: bool,
    /// The center open in the main window, and its approval.
    center: Option<Recent>,
    pc: Option<station::PcRecord>,
}

#[tauri::command]
fn station_info(app: AppHandle, shell: State<'_, Shell>) -> StationInfo {
    let st = station::load(&app);
    let (printers, default_printer) = print::printers();
    let host = shell.center.lock().unwrap().clone();
    let saved = recent::load(&app);
    let host = host.or(saved.current);
    let center = host.as_ref().and_then(|h| saved.recent.iter().find(|r| &r.host == h).cloned());
    let pc = host.as_deref().and_then(|h| st.pc_for(h).cloned());
    // a center opened earlier this session or saved: the settings page may approve it without the picker
    if let Some(c) = &center {
        if c.kind == center::CenterKind::Tenant && !shell.verified.lock().unwrap().iter().any(|v| v.host == c.host) {
            remember_verified(
                &shell,
                &CenterInfo {
                    host: c.host.clone(),
                    kind: c.kind,
                    slug: c.slug.clone(),
                    name_ar: c.name_ar.clone(),
                    name_en: c.name_en.clone(),
                    version: None,
                    students: false,
                    primary_host: None,
                    logo: None,
                    logo_path: None,
                },
            );
        }
    }
    #[cfg(windows)]
    let (can_print, can_autostart, autostart) = (true, win::package_full_name().is_none(), win::autostart_enabled());
    #[cfg(not(windows))]
    let (can_print, can_autostart, autostart) = (false, false, false);
    StationInfo {
        version: app.package_info().version.to_string(),
        os_arabic: platform::os_is_arabic(),
        can_print,
        can_autostart,
        printers,
        default_printer,
        printer: st.printer,
        silent_print: st.silent_print,
        autostart,
        center,
        pc,
    }
}

/// «الطباعة الصامتة» and its printer, for this station. The change reaches each window's next page load through the user agent.
#[tauri::command]
fn set_printer(app: AppHandle, printer: Option<String>, silent: bool) {
    station::update(&app, |s| {
        s.printer = printer.filter(|p| !p.trim().is_empty());
        s.silent_print = silent;
    });
    #[cfg(windows)]
    apply_user_agent(&app);
}

/// «التشغيل مع ويندوز» (HKCU Run: this user, no administrator).
#[tauri::command]
fn set_autostart(on: bool) -> Result<(), String> {
    #[cfg(windows)]
    {
        let exe = std::env::current_exe().map_err(|e| e.to_string())?;
        win::set_autostart(on, &exe).map_err(|e| e.to_string())
    }
    #[cfg(not(windows))]
    {
        let _ = on;
        Err("Windows only".into())
    }
}

/// The settings page's test: its own small print-only sample goes to the chosen printer, by the same call a receipt uses.
#[tauri::command]
fn test_print(app: AppHandle) {
    print::request(&app, STATION_WINDOW);
}

/// The «يجب تحديث البرنامج» page's button.
#[tauri::command]
fn update_now(app: AppHandle) {
    update::check_required(&app);
}

fn now_secs() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

// ---------------------------------------------------------------------------------------------- reporting in

/// Every few hours (the first soon after launch): this PC reports to its center (last contact and version), and asks whether this
/// version is below the server's minimum, and asks its user to update then. No answer changes nothing. A revoked PC forgets its token and keeps working online.
fn background<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_secs(20));
        loop {
            tauri::async_runtime::block_on(report_in(&app));
            std::thread::sleep(std::time::Duration::from_secs(PC_REPORT_HOURS * 3600));
        }
    });
}

/// `PC_LIMITS.heartbeatEveryHours` in @ecms/shared desktop.ts.
const PC_REPORT_HOURS: u64 = 6;

async fn report_in<R: Runtime>(app: &AppHandle<R>) {
    let shell = app.state::<Shell>();
    let http = shell.http.clone();
    let version = app.package_info().version.to_string();
    let host = shell.center.lock().unwrap().clone();
    for record in station::load(app).pcs {
        let Some(token) = secure::read(app, &record.host) else { continue };
        match pc::heartbeat(&http, &record.host, &token, &version).await {
            pc::BeatResult::Alive(beat) => {
                let updated = station::PcRecord {
                    device_no: beat.device_no,
                    name: beat.name,
                    profile: beat.profile,
                    last_contact: now_secs(),
                    ..record
                };
                station::update(app, |s| s.set_pc(updated));
            }
            pc::BeatResult::Revoked => {
                secure::delete(app, &record.host);
                station::update(app, |s| s.forget_pc(&record.host));
            }
            pc::BeatResult::Unknown => {}
        }
    }
    let probe = host.unwrap_or_else(|| center::PLATFORM_HOST.to_owned());
    if pc::must_update(&http, &probe, &version).await && update::ask_required(app) {
        if let Some(w) = app.get_webview_window(MAIN) {
            let mut target = shell.local.join("index.html").expect("static path");
            target.query_pairs_mut().append_pair("view", "must-update");
            let _ = w.navigate(target);
        }
    }
}

// ---------------------------------------------------------------------------------------------- app

pub fn run() {
    let context = tauri::generate_context!();
    #[cfg(all(windows, feature = "ci-selftest"))]
    let context = match ci_selftest::maybe_run(context) {
        Ok(()) => return,
        Err(context) => context,
    };
    #[cfg(windows)]
    if !webview2_or_explain() {
        return;
    }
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
            base_ua: Mutex::new(None),
        })
        .manage(print::PrintState::default())
        // Holds nothing, and touches no file, until the reception page asks.
        .manage(offline::ipc::OfflineState::default())
        .menu(move |app| menu::build(app, arabic))
        .on_menu_event(|app, event| on_menu(app, event.id().as_ref()))
        .invoke_handler(tauri::generate_handler![
            startup,
            check_center,
            open_center,
            forget_center,
            check_tag,
            tag_done,
            approve_pc,
            skip_approval,
            station_info,
            set_printer,
            set_autostart,
            test_print,
            update_now,
            offline::ipc::offline_status,
            offline::ipc::offline_snapshot,
            offline::ipc::offline_refresh,
            offline::ipc::offline_sign_in,
            offline::ipc::offline_sign_out,
            offline::ipc::offline_append,
            offline::ipc::offline_unsent
        ])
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
            #[cfg(windows)]
            attach_windows_signals(handle, &window);
            let _ = window.set_zoom(zoom);
            window.show()?;
            let _ = window.set_focus();
            update::start(handle);
            background(handle);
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
