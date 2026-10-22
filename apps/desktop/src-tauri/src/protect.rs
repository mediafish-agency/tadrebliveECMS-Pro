//! Protected windows (Phase 9 seam, docs/PHASE8-APPS-PLAN.md §5.6; Phase 9 D24).
//!
//! A same-center pop-up whose URL path starts with one of [`PROTECTED_PATH_PREFIXES`] is built with
//! `content_protected(true)` (Windows: `SetWindowDisplayAffinity`; macOS: `NSWindowSharingNone`; Linux: no-op) and
//! keeps a fixed title. The learning player opens in its own same-center window (`window.open`), so the shell decides
//! from the URL alone: no IPC for remote pages, no `remote` capability, no command a center page could call.
//! Inert until Phase 9 P2 serves that path.

/// Path prefixes (on the chosen center's origin) whose pop-ups are capture-protected.
pub const PROTECTED_PATH_PREFIXES: &[&str] = &["/portal/learn/play/"];

/// The fixed title of a protected window (the page's own title is never shown there).
pub const PROTECTED_TITLE: &str = "ECMS Pro";

/// `true` when a pop-up at `path` must be capture-protected. Only a real path prefix counts: `..` segments and
/// percent-encoded slashes are rejected by the URL parser before we see the path, and `/portal/learn/play` without the
/// trailing slash is not the player.
pub fn is_protected_path(path: &str) -> bool {
    PROTECTED_PATH_PREFIXES.iter().any(|p| path.starts_with(p))
}

#[cfg(test)]
mod tests {
    use super::*;
    use url::Url;

    fn path(s: &str) -> String {
        Url::parse(s).unwrap().path().to_owned()
    }

    #[test]
    fn the_player_path_is_protected() {
        assert_eq!(PROTECTED_PATH_PREFIXES, ["/portal/learn/play/"]);
        assert!(is_protected_path(&path("https://demo.ecms.tadreb.live/portal/learn/play/abc?x=1")));
        assert!(is_protected_path(&path("https://demo.ecms.tadreb.live/portal/learn/play/")));
        // the URL parser resolves dot segments before the check
        assert!(is_protected_path(&path("https://demo.ecms.tadreb.live/portal/x/../learn/play/1")));
    }

    #[test]
    fn other_paths_are_not() {
        for p in [
            "https://demo.ecms.tadreb.live/portal/learn/play",
            "https://demo.ecms.tadreb.live/portal/learn/",
            "https://demo.ecms.tadreb.live/print/receipt/12",
            "https://demo.ecms.tadreb.live/admin/portal/learn/play/1",
            "https://demo.ecms.tadreb.live/Portal/learn/play/1",
            "https://demo.ecms.tadreb.live/portal%2Flearn%2Fplay%2F1",
        ] {
            assert!(!is_protected_path(&path(p)), "{p}");
        }
    }
}
