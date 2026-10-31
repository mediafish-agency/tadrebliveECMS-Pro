//! Where may a webview go? Only the local picker and the chosen center; everything else either opens in
//! the system browser (web links, WhatsApp, phone, mail) or is dropped.
//!
//! **Payment mode** (0.2.0): when a center page navigates to Fawry's 3DS or card page (an https host of
//! [`FAWRY_REDIRECT_HOSTS`], the same list as `@ecms/shared` saas-orders.ts), the window follows the payment in-app:
//! for up to [`PAYMENT_MODE_MAX`], any https navigation stays in the window (the bank's 3DS pages), so the payment
//! returns to the center in the same window and session. The window title shows the host (lib.rs). The mode ends when
//! the center (or the picker) loads again, or after 15 minutes. Remote pages never get IPC, in payment mode or not.
use std::time::{Duration, Instant};

use url::Url;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Nav {
    /// Load it in the app.
    Allow,
    /// Cancel it in the app and hand it to the OS (default browser, mail or phone app).
    External,
    /// Cancel it and do nothing else.
    Block,
}

/// Schemes we are willing to pass to the OS opener. Anything else (`file:`, `smb:`, protocol handlers of
/// random apps) is dropped, so a page can never launch local programs through us.
const EXTERNAL_SCHEMES: &[&str] = &["https", "http", "mailto", "tel", "sms", "whatsapp"];

/// Fawry's 3DS `redirect_url` and card plugin hosts (`@ecms/shared` FAWRY_REDIRECT_HOSTS; `*.` = any subdomain).
pub const FAWRY_REDIRECT_HOSTS: &[&str] = &["atfawry.com", "*.atfawry.com", "atfawry.fawrystaging.com"];

/// How long a window stays in payment mode without the center loading again.
pub const PAYMENT_MODE_MAX: Duration = Duration::from_secs(15 * 60);

pub(crate) fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme() && a.host_str() == b.host_str() && a.port_or_known_default() == b.port_or_known_default()
}

/// `true` when `url` is `https://<center>/…` on the default port.
pub fn is_center(url: &Url, center: Option<&str>) -> bool {
    url.scheme() == "https" && url.port_or_known_default() == Some(443) && center.is_some_and(|h| url.host_str() == Some(h))
}

/// `true` for Fawry's pages: https on the default port, no credentials, a host of [`FAWRY_REDIRECT_HOSTS`].
pub fn is_payment_page(url: &Url) -> bool {
    if url.scheme() != "https" || url.port_or_known_default() != Some(443) || !url.username().is_empty() || url.password().is_some() {
        return false;
    }
    let Some(host) = url.host_str().map(|h| h.trim_end_matches('.').to_ascii_lowercase()) else { return false };
    FAWRY_REDIRECT_HOSTS.iter().any(|pattern| match pattern.strip_prefix("*.") {
        Some(parent) => host.len() > parent.len() + 1 && host.ends_with(parent) && host[..host.len() - parent.len()].ends_with('.'),
        None => host == *pattern,
    })
}

/// The page asks the shell to print itself (D1): `window.open` of this path on the center's own origin. No IPC, no script; the
/// shell cancels the new window and prints the page that asked (print.rs). A page only does this when the user agent says
/// the shell will (` np/1`), and then it does not call `window.print()`, so one job is one paper.
pub const PRINT_PATH: &str = "/__ecms_desktop/print";

/// `true` for that request on the chosen center: never from another site, never on another port or scheme.
pub fn is_print_request(url: &Url, center: Option<&str>) -> bool {
    is_center(url, center) && url.path() == PRINT_PATH
}

/// WebView2's OPERATION_CANCELED: a navigation replaced by another, or stopped because it became a download.
const WEB_ERROR_CANCELED: i32 = 14;

/// Did a top-level load of the center fail, so the window would show an error or a white page? A server that answered with a
/// 4xx is not a failure of the app (the page says what is wrong); a 5xx from the front door is. Windows only for now:
/// that signal is WebView2's (win.rs), and other systems' webviews do not expose it through Tauri.
pub fn load_failed(success: bool, web_error: i32, http_status: i32) -> bool {
    !success && web_error != WEB_ERROR_CANCELED && !(400..500).contains(&http_status)
}

/// Decide a navigation of a shell webview (no payment mode).
/// `local` is the picker's own origin (`tauri://localhost` or `http://tauri.localhost` on Windows);
/// `center` is the host the user opened, if any.
pub fn decide(url: &Url, local: &Url, center: Option<&str>) -> Nav {
    if same_origin(url, local) || is_center(url, center) {
        return Nav::Allow;
    }
    match url.scheme() {
        // Empty frames some widgets create; they cannot load content.
        "about" => match url.path() {
            "blank" | "srcdoc" => Nav::Allow,
            _ => Nav::Block,
        },
        // Exports are downloaded through blob: URLs minted by the center page itself.
        "blob" => match Url::parse(url.path()) {
            Ok(inner) if is_center(&inner, center) || same_origin(&inner, local) => Nav::Allow,
            _ => Nav::Block,
        },
        s if EXTERNAL_SCHEMES.contains(&s) => Nav::External,
        _ => Nav::Block,
    }
}

/// A window's payment mode: since when (None = off).
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq)]
pub struct Payment {
    since: Option<Instant>,
}

impl Payment {
    /// In payment mode at `now` (started and not older than [`PAYMENT_MODE_MAX`]).
    pub fn active(&self, now: Instant) -> bool {
        self.since.is_some_and(|t| now.saturating_duration_since(t) < PAYMENT_MODE_MAX)
    }

    /// Decide a top-level navigation of a window and update its payment mode:
    /// * the picker or the center → allowed, and payment mode ends;
    /// * while in payment mode: any https URL without credentials stays in-app (Fawry, the bank's 3DS pages);
    /// * a Fawry page while a center is open → payment mode starts (or restarts its clock), allowed;
    /// * anything else → [`decide`].
    pub fn navigate(&mut self, url: &Url, local: &Url, center: Option<&str>, now: Instant) -> Nav {
        if same_origin(url, local) || is_center(url, center) {
            self.since = None;
            return Nav::Allow;
        }
        if !self.active(now) {
            self.since = None;
        }
        if center.is_some() && is_payment_page(url) {
            self.since = Some(now);
            return Nav::Allow;
        }
        if self.since.is_some() && url.scheme() == "https" && url.username().is_empty() && url.password().is_none() {
            return Nav::Allow;
        }
        decide(url, local, center)
    }

    /// Leave payment mode (the center or the picker loaded, or the user switched centers).
    pub fn end(&mut self) {
        self.since = None;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }
    const CENTER: Option<&str> = Some("demo.ecms.tadreb.live");

    #[test]
    fn a_print_request_is_the_exact_path_on_the_chosen_center() {
        let ok = u("https://demo.ecms.tadreb.live/__ecms_desktop/print?paper=80mm");
        assert!(is_print_request(&ok, CENTER));
        assert!(!is_print_request(&ok, None));
        assert!(!is_print_request(&ok, Some("other.ecms.tadreb.live")));
        for no in [
            "https://evil.com/__ecms_desktop/print",
            "http://demo.ecms.tadreb.live/__ecms_desktop/print",
            "https://demo.ecms.tadreb.live:8443/__ecms_desktop/print",
            "https://demo.ecms.tadreb.live/__ecms_desktop/print/x",
            "https://demo.ecms.tadreb.live/print/receipt/1",
        ] {
            assert!(!is_print_request(&u(no), CENTER), "{no}");
        }
    }

    #[test]
    fn a_failed_load_is_no_answer_or_a_5xx_never_a_4xx_or_a_cancel() {
        assert!(!load_failed(true, 0, 200));
        // HOST_NAME_NOT_RESOLVED, CANNOT_CONNECT, TIMEOUT, a certificate error
        for web in [13, 12, 7, 5] {
            assert!(load_failed(false, web, 0), "{web}");
        }
        assert!(load_failed(false, 0, 502));
        assert!(!load_failed(false, 0, 404));
        assert!(!load_failed(false, WEB_ERROR_CANCELED, 0));
    }

    #[test]
    fn local_picker_is_always_allowed() {
        for local in ["tauri://localhost", "http://tauri.localhost"] {
            let local = u(local);
            assert_eq!(decide(&local.join("index.html").unwrap(), &local, None), Nav::Allow);
            assert_eq!(decide(&local.join("/fonts/x.woff2").unwrap(), &local, CENTER), Nav::Allow);
        }
    }

    #[test]
    fn only_the_chosen_center_over_https() {
        let local = u("tauri://localhost");
        assert_eq!(decide(&u("https://demo.ecms.tadreb.live/students?x=1"), &local, CENTER), Nav::Allow);
        assert_eq!(decide(&u("https://demo.ecms.tadreb.live:443/"), &local, CENTER), Nav::Allow);
        // other centers, other ports, plain http and look-alikes leave the app
        assert_eq!(decide(&u("https://other.ecms.tadreb.live/"), &local, CENTER), Nav::External);
        assert_eq!(decide(&u("https://demo.ecms.tadreb.live:8443/"), &local, CENTER), Nav::External);
        assert_eq!(decide(&u("http://demo.ecms.tadreb.live/"), &local, CENTER), Nav::External);
        assert_eq!(decide(&u("https://demo.ecms.tadreb.live.evil.com/"), &local, CENTER), Nav::External);
        // before a center is chosen nothing remote loads in-app
        assert_eq!(decide(&u("https://demo.ecms.tadreb.live/"), &local, None), Nav::External);
    }

    #[test]
    fn the_console_host_is_a_center_like_any_other() {
        let local = u("tauri://localhost");
        let console = Some("admin.ecms.tadreb.live");
        assert_eq!(decide(&u("https://admin.ecms.tadreb.live/centers"), &local, console), Nav::Allow);
        // the marketing site is not the console: it opens in the browser
        assert_eq!(decide(&u("https://ecms.tadreb.live/pricing"), &local, console), Nav::External);
    }

    #[test]
    fn contact_links_go_to_the_os() {
        let local = u("tauri://localhost");
        for link in
            ["https://wa.me/201000000001?text=hi", "tel:+201000000001", "mailto:a@b.com", "sms:+20100", "whatsapp://send?phone=20100"]
        {
            assert_eq!(decide(&u(link), &local, CENTER), Nav::External, "{link}");
        }
    }

    #[test]
    fn dangerous_schemes_are_dropped() {
        let local = u("tauri://localhost");
        for link in [
            "file:///etc/passwd",
            "javascript:alert(1)",
            "data:text/html,<script>1</script>",
            "ms-msdt:/id",
            "smb://host/share",
            "about:config",
        ] {
            assert_eq!(decide(&u(link), &local, CENTER), Nav::Block, "{link}");
        }
    }

    #[test]
    fn blob_downloads_only_from_the_center() {
        let local = u("tauri://localhost");
        assert_eq!(decide(&u("blob:https://demo.ecms.tadreb.live/0b1c-22"), &local, CENTER), Nav::Allow);
        assert_eq!(decide(&u("blob:https://evil.com/0b1c-22"), &local, CENTER), Nav::Block);
        assert_eq!(decide(&u("about:blank"), &local, CENTER), Nav::Allow);
    }

    #[test]
    fn fawry_pages_are_the_shared_list() {
        for ok in [
            "https://atfawry.com/ECommerceWeb/api/payments/3ds?x=1",
            "https://www.atfawry.com/atfawry/plugin/card-token",
            "https://ATFAWRY.COM/",
            "https://atfawry.com:443/x",
            "https://atfawry.fawrystaging.com/atfawry/plugin/card-token?locale=ar",
        ] {
            assert!(is_payment_page(&u(ok)), "{ok}");
        }
        for no in [
            "http://atfawry.com/",
            "https://atfawry.com:8443/",
            "https://evilatfawry.com/",
            "https://atfawry.com.evil.com/",
            "https://fawrystaging.com/",
            "https://x.atfawry.fawrystaging.com/",
            "https://user:pw@atfawry.com/",
            "https://.atfawry.com/",
        ] {
            assert!(!is_payment_page(&u(no)), "{no}");
        }
    }

    #[test]
    fn payment_mode_follows_fawry_and_the_bank_then_ends_on_the_center() {
        let local = u("tauri://localhost");
        let t0 = Instant::now();
        let mut p = Payment::default();
        // before any payment, a bank page leaves the app
        assert_eq!(p.navigate(&u("https://acs.bank.example/3ds"), &local, CENTER, t0), Nav::External);
        // the center page goes to Fawry's 3DS page: payment mode
        assert_eq!(p.navigate(&u("https://atfawry.com/3ds/start"), &local, CENTER, t0), Nav::Allow);
        assert!(p.active(t0));
        // the bank's 3DS pages stay in the window
        let t1 = t0 + Duration::from_secs(60);
        assert_eq!(p.navigate(&u("https://acs.bank.example/challenge?id=1"), &local, CENTER, t1), Nav::Allow);
        assert_eq!(p.navigate(&u("https://acs.bank.example:8443/challenge"), &local, CENTER, t1), Nav::Allow);
        // never plain http, credentials or other schemes
        assert_eq!(p.navigate(&u("http://acs.bank.example/"), &local, CENTER, t1), Nav::External);
        assert_eq!(p.navigate(&u("https://u:p@acs.bank.example/"), &local, CENTER, t1), Nav::External);
        assert_eq!(p.navigate(&u("file:///etc/passwd"), &local, CENTER, t1), Nav::Block);
        assert_eq!(p.navigate(&u("javascript:alert(1)"), &local, CENTER, t1), Nav::Block);
        assert!(p.active(t1));
        // back on the center: the mode ends, other hosts leave the app again
        assert_eq!(p.navigate(&u("https://demo.ecms.tadreb.live/admin/subscription/pay?o=1"), &local, CENTER, t1), Nav::Allow);
        assert!(!p.active(t1));
        assert_eq!(p.navigate(&u("https://acs.bank.example/challenge"), &local, CENTER, t1), Nav::External);
    }

    #[test]
    fn payment_mode_ends_after_fifteen_minutes() {
        let local = u("tauri://localhost");
        let t0 = Instant::now();
        let mut p = Payment::default();
        assert_eq!(p.navigate(&u("https://atfawry.com/3ds"), &local, CENTER, t0), Nav::Allow);
        let late = t0 + PAYMENT_MODE_MAX;
        assert!(!p.active(late));
        assert_eq!(p.navigate(&u("https://acs.bank.example/"), &local, CENTER, late), Nav::External);
        // and it does not come back by itself
        assert_eq!(p.navigate(&u("https://acs.bank.example/"), &local, CENTER, late - Duration::from_secs(1)), Nav::External);
        // a new Fawry page starts a new clock
        assert_eq!(p.navigate(&u("https://atfawry.com/3ds"), &local, CENTER, late), Nav::Allow);
        assert!(p.active(late + PAYMENT_MODE_MAX - Duration::from_secs(1)));
    }

    #[test]
    fn payment_mode_needs_a_center_and_ends_on_the_picker() {
        let local = u("tauri://localhost");
        let t0 = Instant::now();
        let mut p = Payment::default();
        // the picker never starts a payment
        assert_eq!(p.navigate(&u("https://atfawry.com/3ds"), &local, None, t0), Nav::External);
        assert!(!p.active(t0));
        assert_eq!(p.navigate(&u("https://atfawry.com/3ds"), &local, CENTER, t0), Nav::Allow);
        assert_eq!(p.navigate(&local.join("index.html").unwrap(), &local, None, t0), Nav::Allow);
        assert!(!p.active(t0));
        p.navigate(&u("https://atfawry.com/3ds"), &local, CENTER, t0);
        p.end();
        assert!(!p.active(t0));
    }
}
