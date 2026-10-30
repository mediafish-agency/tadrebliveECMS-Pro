//! Native silent printing (D1): the receipt goes straight to the printer this station chose, with no dialog. It replaces Chrome's
//! `--kiosk-printing` for the reception, and unlike that flag it touches only the documents that ask for it: student cards,
//! labels and reports still get the print dialog, so they can never land on the receipt roll by accident.
//!
//! How a remote page asks, with no IPC and no injected script: the shell's user agent carries ` np/1` while silent printing is on
//! and a printer is chosen. Only then does the web app (`receipt-print.ts`) replace `window.print()` with a `window.open` of
//! [`crate::nav::PRINT_PATH`], which the shell cancels and answers by printing the asking window. One job takes one path or the
//! other, never both, so there is no double print. Off (the default), or on an old shell or old web app: `window.print()`.
//!
//! Off by default because a thermal printer's paper handling cannot be proven on a CI runner (README, real-hardware checklist).
use tauri::{AppHandle, Runtime};

/// The token in the user agent.
#[cfg_attr(not(windows), allow(dead_code))]
pub const NATIVE_PRINT_TOKEN: &str = "np/1";

/// The suffix this shell adds to the webview's user agent. It is a hint to its own web app, never a server trust signal.
#[cfg_attr(not(windows), allow(dead_code))]
pub fn ua_suffix(version: &str, native_print: bool) -> String {
    if native_print {
        format!(" ECMS-Pro-Desktop/{version} {NATIVE_PRINT_TOKEN}")
    } else {
        format!(" ECMS-Pro-Desktop/{version}")
    }
}

/// The window `label`'s page asked to be printed.
#[cfg(windows)]
pub fn request<R: Runtime>(app: &AppHandle<R>, label: &str) {
    use tauri::Manager;
    let Some(window) = app.get_webview_window(label) else { return };
    let state = app.state::<PrintState>();
    if !state.busy.lock().unwrap().insert(label.to_owned()) {
        return; // one job at a time per window; a second ask while printing must not make a second paper
    }
    let station = crate::station::load(app);
    let printer = station.native_print_on().then_some(station.printer).flatten();
    let done_app = app.clone();
    let done_label = label.to_owned();
    let started = window.with_webview(move |pv| unsafe {
        let Ok(core) = pv.controller().CoreWebView2() else {
            clear(&done_app, &done_label);
            return;
        };
        let Some(name) = printer else {
            // turned off between the page's reading of the user agent and now: the dialog, which is what off means
            let _ = crate::win::show_print_dialog(&core);
            clear(&done_app, &done_label);
            return;
        };
        let (a, l) = (done_app.clone(), done_label.clone());
        let started = crate::win::print_silently(&core, &pv.environment(), &name, move |result| {
            clear(&a, &l);
            if result != crate::win::Printed::Done {
                eprintln!("ecms-pro: silent print ended as {result:?}; showing the print dialog");
                dialog_after_failure(&a, &l);
            }
        });
        if let Err(e) = started {
            eprintln!("ecms-pro: could not start a silent print: {e}");
            clear(&done_app, &done_label);
            let _ = crate::win::show_print_dialog(&core);
        }
    });
    if started.is_err() {
        clear(app, label);
    }
}

/// Nothing printed (the printer gone, the spooler stopped): a person decides, and the receipt is not lost.
#[cfg(windows)]
fn dialog_after_failure<R: Runtime>(app: &AppHandle<R>, label: &str) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window(label) {
        let _ = window.with_webview(|pv| unsafe {
            if let Ok(core) = pv.controller().CoreWebView2() {
                let _ = crate::win::show_print_dialog(&core);
            }
        });
    }
}

#[cfg(windows)]
fn clear<R: Runtime>(app: &AppHandle<R>, label: &str) {
    use tauri::Manager;
    app.state::<PrintState>().busy.lock().unwrap().remove(label);
}

#[cfg(not(windows))]
pub fn request<R: Runtime>(_app: &AppHandle<R>, _label: &str) {}

/// The printers the station page lists, and the default one's name. Windows only.
pub fn printers() -> (Vec<String>, Option<String>) {
    #[cfg(windows)]
    {
        crate::win::printers()
    }
    #[cfg(not(windows))]
    {
        (Vec::new(), None)
    }
}

/// Windows waiting for a print to finish.
#[derive(Default)]
pub struct PrintState {
    #[cfg_attr(not(windows), allow(dead_code))]
    busy: std::sync::Mutex<std::collections::HashSet<String>>,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_is_there_only_while_silent_printing_is_on() {
        assert_eq!(ua_suffix("0.3.0", false), " ECMS-Pro-Desktop/0.3.0");
        assert_eq!(ua_suffix("0.3.0", true), " ECMS-Pro-Desktop/0.3.0 np/1");
    }
}
