//! Where may a webview go? Only the local picker and the chosen center; everything else either opens in
//! the system browser (web links, WhatsApp, phone, mail) or is dropped.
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

fn same_origin(a: &Url, b: &Url) -> bool {
    a.scheme() == b.scheme() && a.host_str() == b.host_str() && a.port_or_known_default() == b.port_or_known_default()
}

/// `true` when `url` is `https://<center>/…` on the default port.
pub fn is_center(url: &Url, center: Option<&str>) -> bool {
    url.scheme() == "https" && url.port_or_known_default() == Some(443) && center.is_some_and(|h| url.host_str() == Some(h))
}

/// Decide a navigation of a shell webview.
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

#[cfg(test)]
mod tests {
    use super::*;

    fn u(s: &str) -> Url {
        Url::parse(s).unwrap()
    }
    const CENTER: Option<&str> = Some("demo.ecms.tadreb.live");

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
}
