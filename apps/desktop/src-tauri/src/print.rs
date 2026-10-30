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
use std::collections::HashMap;
use std::time::{Duration, Instant};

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

/// The window `label`'s page asked to be printed. While its last job is still with the printer the ask waits for that job's end,
/// because the page moves on at `afterprint`, which comes before the job ends.
#[cfg(windows)]
pub fn request<R: Runtime>(app: &AppHandle<R>, label: &str) {
    use tauri::Manager;
    let ask = app.state::<PrintState>().queue.lock().unwrap().ask(label, Instant::now());
    match ask {
        Ask::Start(id) => start(app, label, id),
        Ask::Wait { replaced_one } => {
            if replaced_one {
                tell_not_printed(app);
            }
        }
    }
}

/// Send what the window shows now to the chosen printer, and watch that the job ends.
#[cfg(windows)]
fn start<R: Runtime>(app: &AppHandle<R>, label: &str, id: u64) {
    use tauri::Manager;
    let watch_app = app.clone();
    let watch_label = label.to_owned();
    std::thread::spawn(move || {
        std::thread::sleep(JOB_LIMIT);
        let stuck = watch_app.state::<PrintState>().queue.lock().unwrap().expire(&watch_label, id);
        if stuck {
            eprintln!("ecms-pro: a silent print did not end within {JOB_LIMIT:?}");
            tell_not_printed(&watch_app);
        }
    });
    let station = crate::station::load(app);
    let printer = station.native_print_on().then_some(station.printer).flatten();
    let done_app = app.clone();
    let done_label = label.to_owned();
    let Some(window) = app.get_webview_window(label) else {
        settle(app, label, id, true);
        return;
    };
    let started = window.with_webview(move |pv| unsafe {
        let Ok(core) = pv.controller().CoreWebView2() else {
            settle(&done_app, &done_label, id, false);
            return;
        };
        let Some(name) = printer else {
            // turned off between the page's reading of the user agent and now: the dialog, which is what off means
            let _ = crate::win::show_print_dialog(&core);
            settle(&done_app, &done_label, id, true);
            return;
        };
        let (a, l) = (done_app.clone(), done_label.clone());
        let started = crate::win::print_silently(&core, &pv.environment(), &name, move |result| {
            if result != crate::win::Printed::Done {
                eprintln!("ecms-pro: silent print ended as {result:?}");
            }
            settle(&a, &l, id, result == crate::win::Printed::Done);
        });
        if let Err(e) = started {
            eprintln!("ecms-pro: could not start a silent print: {e}");
            settle(&done_app, &done_label, id, false);
        }
    });
    if started.is_err() {
        settle(app, label, id, false);
    }
}

/// Job `id` ended: the next one, the dialog, or a message, by what the window can still print ([`Queue::finish`]).
#[cfg(windows)]
fn settle<R: Runtime>(app: &AppHandle<R>, label: &str, id: u64, printed: bool) {
    use tauri::Manager;
    let after = app.state::<PrintState>().queue.lock().unwrap().finish(label, id, printed, Instant::now());
    match after {
        After::Nothing => {}
        After::PrintWaiting(next) => start(app, label, next),
        After::Dialog => dialog_after_failure(app, label),
        After::NotPrinted => tell_not_printed(app),
        After::NotPrintedThenDialog => {
            tell_not_printed(app);
            dialog_after_failure(app, label);
        }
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

/// The window no longer shows that receipt, so no dialog can print it: say so. Never on the main thread, where a job's end arrives.
#[cfg(windows)]
fn tell_not_printed<R: Runtime>(app: &AppHandle<R>) {
    let app = app.clone();
    std::thread::spawn(move || crate::update::tell_receipt_not_printed(&app));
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

/// How long a window still shows the job that asked: the web app moves on after `AFTERPRINT_FALLBACK_MS` (10 s, pos-printer.ts).
#[cfg_attr(not(windows), allow(dead_code))]
const PAGE_HOLDS: Duration = Duration::from_secs(8);
/// A job with no end by then is stuck (a hung driver), and must not hold up the receipts after it.
#[cfg_attr(not(windows), allow(dead_code))]
const JOB_LIMIT: Duration = Duration::from_secs(60);

/// The jobs under way, one per window.
#[derive(Default)]
pub struct PrintState {
    #[cfg_attr(not(windows), allow(dead_code))]
    queue: std::sync::Mutex<Queue>,
}

#[derive(Default)]
#[cfg_attr(not(windows), allow(dead_code))]
struct Queue {
    jobs: HashMap<String, Job>,
    last_id: u64,
}

#[cfg_attr(not(windows), allow(dead_code))]
struct Job {
    id: u64,
    asked: Instant,
    /// A later ask, waiting for this job's end.
    waiting: Option<Instant>,
}

#[derive(Debug, PartialEq)]
#[cfg_attr(not(windows), allow(dead_code))]
enum Ask {
    Start(u64),
    /// `replaced_one`: an earlier waiting ask's page has moved on, so that receipt did not print.
    Wait {
        replaced_one: bool,
    },
}

#[derive(Debug, PartialEq)]
#[cfg_attr(not(windows), allow(dead_code))]
enum After {
    Nothing,
    PrintWaiting(u64),
    /// The window still shows the failed job.
    Dialog,
    /// The window shows something else: a dialog would print the wrong page.
    NotPrinted,
    /// This job failed, and the window shows the fresh job waiting after it.
    NotPrintedThenDialog,
}

#[cfg_attr(not(windows), allow(dead_code))]
impl Queue {
    fn ask(&mut self, label: &str, now: Instant) -> Ask {
        if let Some(job) = self.jobs.get_mut(label) {
            return Ask::Wait { replaced_one: job.waiting.replace(now).is_some() };
        }
        self.last_id += 1;
        self.jobs.insert(label.to_owned(), Job { id: self.last_id, asked: now, waiting: None });
        Ask::Start(self.last_id)
    }

    fn finish(&mut self, label: &str, id: u64, printed: bool, now: Instant) -> After {
        if self.jobs.get(label).map(|j| j.id) != Some(id) {
            return After::Nothing; // a job that already counted as stuck
        }
        let job = self.jobs.remove(label).expect("checked above");
        let fresh = |at: Instant| now.duration_since(at) <= PAGE_HOLDS;
        match (printed, job.waiting) {
            (true, None) => After::Nothing,
            (true, Some(at)) if fresh(at) => {
                self.last_id += 1;
                self.jobs.insert(label.to_owned(), Job { id: self.last_id, asked: at, waiting: None });
                After::PrintWaiting(self.last_id)
            }
            (false, Some(at)) if fresh(at) => After::NotPrintedThenDialog,
            (_, Some(_)) => After::NotPrinted,
            (false, None) if fresh(job.asked) => After::Dialog,
            (false, None) => After::NotPrinted,
        }
    }

    /// `true` when job `id` was still running: it no longer holds the window.
    fn expire(&mut self, label: &str, id: u64) -> bool {
        if self.jobs.get(label).map(|j| j.id) != Some(id) {
            return false;
        }
        self.jobs.remove(label);
        true
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_token_is_there_only_while_silent_printing_is_on() {
        assert_eq!(ua_suffix("0.3.0", false), " ECMS-Pro-Desktop/0.3.0");
        assert_eq!(ua_suffix("0.3.0", true), " ECMS-Pro-Desktop/0.3.0 np/1");
    }

    const S: Duration = Duration::from_secs(1);

    #[test]
    fn two_quick_asks_print_both_in_order() {
        let (mut q, t) = (Queue::default(), Instant::now());
        let Ask::Start(first) = q.ask("main", t) else { panic!("the first ask starts") };
        assert_eq!(q.ask("main", t + S), Ask::Wait { replaced_one: false });
        let After::PrintWaiting(second) = q.finish("main", first, true, t + 2 * S) else { panic!("the second follows") };
        assert_eq!(q.finish("main", second, true, t + 3 * S), After::Nothing);
        assert!(matches!(q.ask("main", t + 4 * S), Ask::Start(_)));
    }

    #[test]
    fn a_page_that_moved_on_is_never_printed_and_never_silent() {
        let (mut q, t) = (Queue::default(), Instant::now());
        let Ask::Start(first) = q.ask("main", t) else { panic!() };
        q.ask("main", t + S);
        assert_eq!(q.finish("main", first, true, t + 30 * S), After::NotPrinted);
        // and an ask that replaces a waiting one reports the receipt it replaced
        let Ask::Start(_) = q.ask("main", t + 31 * S) else { panic!() };
        q.ask("main", t + 32 * S);
        assert_eq!(q.ask("main", t + 33 * S), Ask::Wait { replaced_one: true });
    }

    #[test]
    fn a_failed_job_gets_the_dialog_only_while_the_window_shows_it() {
        let (mut q, t) = (Queue::default(), Instant::now());
        let Ask::Start(a) = q.ask("main", t) else { panic!() };
        assert_eq!(q.finish("main", a, false, t + S), After::Dialog);
        let Ask::Start(b) = q.ask("main", t) else { panic!() };
        assert_eq!(q.finish("main", b, false, t + 30 * S), After::NotPrinted);
        let Ask::Start(c) = q.ask("main", t) else { panic!() };
        q.ask("main", t + S);
        assert_eq!(q.finish("main", c, false, t + 2 * S), After::NotPrintedThenDialog);
    }

    #[test]
    fn a_stuck_job_frees_the_window_and_its_late_end_changes_nothing() {
        let (mut q, t) = (Queue::default(), Instant::now());
        let Ask::Start(stuck) = q.ask("main", t) else { panic!() };
        assert!(q.expire("main", stuck));
        assert!(!q.expire("main", stuck));
        let Ask::Start(next) = q.ask("main", t + 61 * S) else { panic!("the window is free again") };
        assert_eq!(q.finish("main", stuck, false, t + 62 * S), After::Nothing);
        assert_eq!(q.finish("main", next, true, t + 63 * S), After::Nothing);
    }
}
