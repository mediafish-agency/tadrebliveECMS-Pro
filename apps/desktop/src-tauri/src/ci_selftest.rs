//! CI only (`--features ci-selftest`; never in a release): `ecms-pro --ci-selftest <out.json> --base <url> --printer <name>`
//! drives the real Windows calls on a runner and writes what happened, for `apps/desktop/ci/windows-spike.ps1`. It covers
//! what a shell script cannot see: WebView2's load-failure signal, a print asked for with no user gesture and no IPC, the
//! Credential Manager and DPAPI from inside the process (packaged or not), and where this process's writes really land.
//! With `--reception` it instead runs the bundled offline reception page. Every step is recorded and a failing step does not stop the
//! next: the point is the evidence, not a green tick.
use std::path::PathBuf;
use std::sync::{mpsc, Arc, Mutex};
use std::time::Duration;

use serde_json::{json, Map, Value};
use tauri::webview::NewWindowResponse;
use tauri::{AppHandle, Context, Manager, Url, WebviewUrl, WebviewWindowBuilder};

use crate::win;

const CRED: &str = "ecms-spike-token";
const SECRET: &[u8] = b"spike-secret-not-a-real-token";
const NAV_WAIT: Duration = Duration::from_secs(70);
const RECEPTION_WAIT: Duration = Duration::from_secs(180);
const REPORT_HOST: &str = "selftest.invalid";

#[derive(Clone)]
struct Log {
    out: PathBuf,
    map: Arc<Mutex<Map<String, Value>>>,
}

impl Log {
    fn set(&self, key: &str, v: Value) {
        let mut m = self.map.lock().unwrap();
        m.insert(key.to_owned(), v);
        let _ = std::fs::write(&self.out, serde_json::to_vec_pretty(&*m).unwrap());
    }
}

fn arg_after(args: &[String], flag: &str) -> Option<String> {
    args.iter().position(|a| a == flag).and_then(|i| args.get(i + 1)).cloned()
}

/// Runs the self-test when asked to; hands the context back otherwise.
#[allow(clippy::result_large_err)]
pub fn maybe_run(context: Context) -> Result<(), Context> {
    let args: Vec<String> = std::env::args().collect();
    let Some(out) = arg_after(&args, "--ci-selftest") else { return Err(context) };
    let base = arg_after(&args, "--base").unwrap_or_else(|| "http://127.0.0.1:4475".into());
    let printer = arg_after(&args, "--printer").unwrap_or_default();
    let no_webview = args.iter().any(|a| a == "--no-webview");
    let reception = args.iter().any(|a| a == "--reception");
    let log = Log { out: PathBuf::from(out), map: Arc::default() };
    log.set("started", json!(true));
    if !reception {
        no_webview_steps(&log);
    }
    let app = tauri::Builder::default()
        .setup(move |app| {
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                if reception {
                    reception_steps(&handle, &log, &printer);
                } else if !no_webview {
                    webview_steps(&handle, &log, &base, &printer);
                }
                log.set("finished", json!(true));
                handle.exit(0);
            });
            Ok(())
        })
        .build(context)
        .expect("ci-selftest: could not start");
    app.run(|_, _| {});
    Ok(())
}

fn known(dir: Option<PathBuf>, rest: &str) -> Option<PathBuf> {
    dir.map(|d| d.join(rest))
}

/// What needs no window: the identity, the runtime, the token, DPAPI, the autostart value and the files.
fn no_webview_steps(log: &Log) {
    log.set("package", json!(win::package_full_name()));
    log.set("webview2", json!(win::webview2_version()));
    log.set("installerName", json!(win::installer_name()));
    let (printers, default) = win::printers();
    log.set("printers", json!({ "names": printers, "default": default }));

    let cred = (|| -> Result<bool, String> {
        win::cred_write(CRED, SECRET)?;
        Ok(win::cred_read(CRED)?.as_deref() == Some(SECRET))
    })();
    log.set("credentialManager", json!({ "roundTrip": format!("{cred:?}") }));

    let dpapi = win::dpapi_protect(SECRET).and_then(|blob| {
        let back = win::dpapi_unprotect(&blob)?;
        Ok((back == SECRET, blob))
    });
    match dpapi {
        Ok((same, blob)) => {
            let path = known(std::env::var_os("USERPROFILE").map(PathBuf::from), r"ECMS-Pro-Data\dpapi.bin");
            let wrote = path.as_ref().map(|p| write_file(p, &blob));
            log.set("dpapi", json!({ "roundTrip": same, "blobSavedForTheOutsideCheck": format!("{wrote:?}") }));
        }
        Err(e) => log.set("dpapi", json!({ "error": e })),
    }

    let exe = std::env::current_exe().unwrap_or_default();
    let auto = win::set_autostart(true, &exe).map(|()| win::autostart_enabled());
    log.set("autostart", json!({ "exe": exe.display().to_string(), "afterSet": format!("{auto:?}") }));

    // where the local database could live; the outer script looks for these from outside the process, before and after an uninstall
    let mut files = Map::new();
    for (name, path) in [
        ("localAppData", known(std::env::var_os("LOCALAPPDATA").map(PathBuf::from), r"live.tadreb.ecms\spike-db.bin")),
        ("roamingAppData", known(std::env::var_os("APPDATA").map(PathBuf::from), r"live.tadreb.ecms\spike-db.bin")),
        ("userProfile", known(std::env::var_os("USERPROFILE").map(PathBuf::from), r"ECMS-Pro-Data\spike-db.bin")),
        ("programData", known(std::env::var_os("ProgramData").map(PathBuf::from), r"ECMS-Pro\spike-db.bin")),
    ] {
        if let Some(path) = path {
            files.insert(
                name.into(),
                json!({ "path": path.display().to_string(), "write": format!("{:?}", write_file(&path, b"unsynced payment")) }),
            );
        }
    }
    log.set("files", Value::Object(files));
}

fn write_file(path: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    std::fs::write(path, bytes)
}

enum Event {
    Nav(win::NavEnded),
    NewWindow(String),
    Printed(win::Printed),
}

fn webview_steps(app: &AppHandle, log: &Log, base: &str, printer: &str) {
    let (tx, rx) = mpsc::channel::<Event>();
    let new_window_tx = tx.clone();
    let built = WebviewWindowBuilder::new(app, "t", WebviewUrl::External("about:blank".parse().unwrap()))
        .title("ci-selftest")
        .inner_size(700.0, 500.0)
        .additional_browser_args(crate::BROWSER_ARGS)
        .on_new_window(move |url, _features| {
            let _ = new_window_tx.send(Event::NewWindow(url.to_string()));
            NewWindowResponse::Deny
        })
        .build();
    let window = match built {
        Ok(w) => w,
        Err(e) => {
            log.set("window", json!({ "error": e.to_string() }));
            return;
        }
    };
    log.set("window", json!({ "created": true }));

    let nav_tx = tx.clone();
    let attached = window.with_webview(move |pv| unsafe {
        let core = pv.controller().CoreWebView2().expect("CoreWebView2");
        win::on_navigation_ended(&core, move |n| {
            let _ = nav_tx.send(Event::Nav(n));
        })
        .expect("watch");
    });
    log.set("watchAttached", json!(format!("{attached:?}")));
    std::thread::sleep(Duration::from_secs(2));
    while rx.try_recv().is_ok() {}

    // every way a load can end; the page-load event of Tauri fires for all of them alike
    let targets = [
        ("ok", format!("{base}/ok")),
        ("http502", format!("{base}/http502")),
        ("http404", format!("{base}/http404")),
        ("connectionRefused", "http://127.0.0.1:9/".to_owned()),
        ("dnsFailure", "https://no-such-host.invalid/".to_owned()),
    ];
    for (name, url) in &targets {
        let Ok(parsed) = Url::parse(url) else { continue };
        let _ = window.navigate(parsed);
        let got = rx.recv_timeout(NAV_WAIT);
        log.set(
            &format!("nav.{name}"),
            match got {
                Ok(Event::Nav(n)) => json!({ "success": n.success, "webError": n.web_error, "http": n.http_status, "url": n.url }),
                _ => json!({ "timeout": true }),
            },
        );
    }

    // a print asked for by a remote page, with no IPC and no user gesture: window.open to the sentinel path
    for (key, name) in [("print.toNamedPrinter", printer), ("print.toMissingPrinter", "No Such Printer ECMS")] {
        if name.is_empty() {
            continue;
        }
        let _ = window.navigate(Url::parse(&format!("{base}/print.html?case={key}")).unwrap());
        let mut asked = None;
        for _ in 0..3 {
            match rx.recv_timeout(Duration::from_secs(20)) {
                Ok(Event::NewWindow(url)) => {
                    asked = Some(url);
                    break;
                }
                Ok(_) => continue,
                Err(_) => break,
            }
        }
        log.set(&format!("{key}.sentinelSeen"), json!(asked));
        if asked.is_none() {
            continue;
        }
        let done_tx = tx.clone();
        let target = name.to_owned();
        let started = window.with_webview(move |pv| unsafe {
            let core = pv.controller().CoreWebView2().expect("CoreWebView2");
            let r = win::print_silently(&core, &pv.environment(), &target, move |p| {
                let _ = done_tx.send(Event::Printed(p));
            });
            if let Err(e) = r {
                eprintln!("print_silently: {e}");
            }
        });
        log.set(&format!("{key}.started"), json!(format!("{started:?}")));
        let t0 = std::time::Instant::now();
        let mut result = json!({ "timeout": true });
        while t0.elapsed() < Duration::from_secs(90) {
            match rx.recv_timeout(Duration::from_secs(5)) {
                Ok(Event::Printed(p)) => {
                    result = json!({ "status": format!("{p:?}"), "ms": t0.elapsed().as_millis() as u64 });
                    break;
                }
                _ => continue,
            }
        }
        log.set(&format!("{key}.result"), result);
        std::thread::sleep(Duration::from_secs(3));
    }
    let _ = window.close();
    let _ = app.get_webview_window("t");
}

/// The bundled reception page (docs/DESKTOP-OFFLINE-PLAN.md §8) in a real window, under the app's real origin, CSP and frozen
/// prototype. Its driver (apps/web/src/offline/selftest-driver.ts) walks the screen and reports through `window.open`, which is
/// recorded here and denied: no script is injected and the page has no IPC. Every proxied request goes to a dead proxy, so a page
/// that needed the network would fail. The print goes through the same native call as the reception's silent print.
fn reception_steps(app: &AppHandle, log: &Log, printer: &str) {
    let (tx, rx) = mpsc::channel::<Event>();
    let new_window_tx = tx.clone();
    let navigated = Arc::new(Mutex::new(Vec::<String>::new()));
    let seen = navigated.clone();
    let args = format!("{} --proxy-server=http://127.0.0.1:9", crate::BROWSER_ARGS);
    let ua = format!(
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36 Edg/140.0.0.0{}",
        crate::print::ua_suffix(env!("CARGO_PKG_VERSION"), true)
    );
    let built = WebviewWindowBuilder::new(app, "t", WebviewUrl::App("reception/index.html".into()))
        .title("ci-selftest reception")
        .inner_size(1280.0, 820.0)
        .additional_browser_args(&args)
        .user_agent(&ua)
        .data_directory(std::env::temp_dir().join(format!("ecms-reception-{}", std::process::id())))
        .on_navigation(move |url| {
            seen.lock().unwrap().push(url.to_string());
            true
        })
        .on_new_window(move |url, _features| {
            let _ = new_window_tx.send(Event::NewWindow(url.to_string()));
            NewWindowResponse::Deny
        })
        .build();
    let window = match built {
        Ok(w) => w,
        Err(e) => {
            log.set("window", json!({ "error": e.to_string() }));
            return;
        }
    };
    log.set("window", json!({ "created": true, "browserArgs": args }));

    let nav_tx = tx.clone();
    let attached = window.with_webview(move |pv| unsafe {
        let core = pv.controller().CoreWebView2().expect("CoreWebView2");
        win::on_navigation_ended(&core, move |n| {
            let _ = nav_tx.send(Event::Nav(n));
        })
        .expect("watch");
    });
    log.set("watchAttached", json!(format!("{attached:?}")));

    let t0 = std::time::Instant::now();
    let (mut steps, mut loads, mut print_asks, mut others) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let mut printed: Option<Value> = None;
    let mut last: Option<(Value, std::time::Instant)> = None;
    while t0.elapsed() < RECEPTION_WAIT {
        match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(Event::Nav(n)) => {
                loads.push(json!({ "success": n.success, "webError": n.web_error, "http": n.http_status, "url": n.url }));
                log.set("reception.loads", json!(loads));
            }
            Ok(Event::NewWindow(url)) => {
                let Ok(asked) = Url::parse(&url) else { continue };
                if asked.host_str() == Some(REPORT_HOST) {
                    let field = |name: &str| asked.query_pairs().find(|(k, _)| k == name).map(|(_, v)| v.into_owned()).unwrap_or_default();
                    let data = field("d");
                    let data = serde_json::from_str::<Value>(&data).unwrap_or_else(|_| json!({ "unparsed": data }));
                    if field("k") == "final" {
                        log.set("reception.page", data.clone());
                        last = Some((data, std::time::Instant::now()));
                    } else {
                        steps.push(data);
                        log.set("reception.steps", json!(steps));
                    }
                } else if asked.path() == crate::nav::PRINT_PATH {
                    print_asks.push(url);
                    log.set("reception.printAsks", json!(print_asks));
                    let done_tx = tx.clone();
                    let target = printer.to_owned();
                    let started = window.with_webview(move |pv| unsafe {
                        let core = pv.controller().CoreWebView2().expect("CoreWebView2");
                        let r = win::print_silently(&core, &pv.environment(), &target, move |p| {
                            let _ = done_tx.send(Event::Printed(p));
                        });
                        if let Err(e) = r {
                            eprintln!("print_silently: {e}");
                        }
                    });
                    log.set("reception.printStarted", json!(format!("{started:?}")));
                } else {
                    others.push(url);
                    log.set("reception.otherWindows", json!(others));
                }
            }
            Ok(Event::Printed(p)) => {
                printed = Some(json!({ "status": format!("{p:?}"), "secondsFromStart": t0.elapsed().as_secs() }));
                log.set("reception.printed", printed.clone().unwrap_or_default());
            }
            Err(_) => {}
        }
        // the page has finished: a little longer, so a second print or a late job would still be counted
        if last.as_ref().is_some_and(|(_, at)| at.elapsed() > Duration::from_secs(10)) && (print_asks.is_empty() || printed.is_some()) {
            break;
        }
    }
    log.set("reception.timedOut", json!(last.is_none()));
    log.set("reception.shellUrl", json!(window.url().map(|u| u.to_string()).unwrap_or_default()));
    log.set("reception.navigated", json!(*navigated.lock().unwrap()));
    let _ = window.close();
}
