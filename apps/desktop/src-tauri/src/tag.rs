//! The center tie (D1): the same installer, named for a center by the center's own host (`deploy/caddy/files.caddy`):
//! `ECMS-Pro-Setup-<slug>.exe`. The NSIS hook (`windows/hooks.nsh`) records the file name as it was run, and all the
//! parsing lives here, so it is tested. The name is only a hint: anybody can rename a file, so the app verifies the slug
//! against `https://<slug>.ecms.tadreb.live/api/boot` before opening it, and only ever builds a host under
//! [`crate::center::BASE_DOMAIN`] from it. A dotted name is never read as a host: a renamed copy of the signed installer
//! could otherwise open a look-alike site with no address bar.

use crate::center::is_slug;

/// The prefix the installer's name must start with. NSIS compares it without regard to case (`StrCmp`), and so does this.
pub const PREFIX: &str = "ECMS-Pro-Setup-";

/// `ECMS-Pro-Setup-demo.exe` → `demo`. Tolerates what browsers and Windows add when a file of that name already exists
/// (`… (1).exe`, `…(1).exe`, `… - Copy.exe`, `… - نسخة.exe`) and an extension in any case. None for anything else: the
/// generic installer, an empty slug, a slug the API could not have issued, a name with a dot or a path in it.
pub fn slug_from_installer_name(name: &str) -> Option<String> {
    let name = name.trim();
    if name.contains(['/', '\\']) {
        return None;
    }
    let stem = strip_suffix_ignore_case(name, ".exe")?;
    let rest = strip_prefix_ignore_case(stem, PREFIX)?;
    let rest = strip_duplicate_marks(rest).to_ascii_lowercase();
    is_slug(&rest).then_some(rest)
}

fn strip_suffix_ignore_case<'a>(s: &'a str, suffix: &str) -> Option<&'a str> {
    let cut = s.len().checked_sub(suffix.len())?;
    (s.is_char_boundary(cut) && s[cut..].eq_ignore_ascii_case(suffix)).then(|| &s[..cut])
}

fn strip_prefix_ignore_case<'a>(s: &'a str, prefix: &str) -> Option<&'a str> {
    (s.len() >= prefix.len() && s.is_char_boundary(prefix.len()) && s[..prefix.len()].eq_ignore_ascii_case(prefix))
        .then(|| &s[prefix.len()..])
}

/// Peel ` (1)`, `(1)` and ` - Copy` (any language: everything after ` - `) off the end, repeatedly: `demo - Copy (2)`.
fn strip_duplicate_marks(mut s: &str) -> &str {
    loop {
        let t = s.trim_end();
        if let Some(open) = t.strip_suffix(')').and_then(|inner| inner.rfind('(').map(|i| (inner, i))) {
            let (inner, i) = open;
            if !inner[i + 1..].is_empty() && inner[i + 1..].bytes().all(|b| b.is_ascii_digit()) {
                s = &inner[..i];
                continue;
            }
        }
        if let Some(i) = t.find(" - ") {
            s = &t[..i];
            continue;
        }
        return t;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_the_slug_of_every_name_a_browser_or_windows_makes() {
        for (name, slug) in [
            ("ECMS-Pro-Setup-demo.exe", "demo"),
            ("ecms-pro-setup-demo.EXE", "demo"),
            ("ECMS-Pro-Setup-demo (1).exe", "demo"),
            ("ECMS-Pro-Setup-demo(1).exe", "demo"),
            ("ECMS-Pro-Setup-demo (12).exe", "demo"),
            ("ECMS-Pro-Setup-demo - Copy.exe", "demo"),
            ("ECMS-Pro-Setup-demo - Copy (2).exe", "demo"),
            ("ECMS-Pro-Setup-demo - نسخة.exe", "demo"),
            ("  ECMS-Pro-Setup-center-1.exe ", "center-1"),
            ("ECMS-Pro-Setup-Al-Nour.exe", "al-nour"),
        ] {
            assert_eq!(slug_from_installer_name(name).as_deref(), Some(slug), "{name:?}");
        }
    }

    #[test]
    fn refuses_everything_else() {
        for name in [
            "",
            "setup.exe",
            "ecms-pro-0.3.0-x64-setup.exe",
            "ECMS Pro_0.3.0_x64-setup.exe",
            "ECMS-Pro-Setup-.exe",
            "ECMS-Pro-Setup-demo",
            "ECMS-Pro-Setup-demo.msi",
            "ECMS-Pro-Setup-ab.exe",
            "ECMS-Pro-Setup-1abc.exe",
            "ECMS-Pro-Setup-de mo.exe",
            "ECMS-Pro-Setup-demo_x.exe",
            "ECMS-Pro-Setup-مركز.exe",
            // never a host: a renamed installer must not point the app at another site
            "ECMS-Pro-Setup-evil.com.exe",
            "ECMS-Pro-Setup-demo.ecms.tadreb.live.exe",
            r"C:\Downloads\ECMS-Pro-Setup-demo.exe",
            "../ECMS-Pro-Setup-demo.exe",
            "XECMS-Pro-Setup-demo.exe",
        ] {
            assert_eq!(slug_from_installer_name(name), None, "{name:?}");
        }
        assert_eq!(slug_from_installer_name(&format!("ECMS-Pro-Setup-{}.exe", "a".repeat(32))), None);
    }

    #[test]
    fn a_name_that_ends_in_a_multibyte_letter_does_not_panic() {
        assert_eq!(slug_from_installer_name("نسخ"), None);
        assert_eq!(slug_from_installer_name("ECMS-Pro-Setup-م"), None);
    }
}
