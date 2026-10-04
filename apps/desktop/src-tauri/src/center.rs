//! Center addresses: turn what the user typed into a host, then ask that host's `GET /api/boot`
//! whether it is an ECMS Pro center (or the platform console). The pure parts are unit-tested below;
//! the live checks are in `tests/live_boot.rs`.
use std::time::Duration;

use serde::{Deserialize, Serialize};
use url::{Host, Url};

/// Centers without a custom domain live at `<slug>.ecms.tadreb.live`.
pub const BASE_DOMAIN: &str = "ecms.tadreb.live";
/// The platform console; also the "is the internet up?" probe when a center address fails.
pub const PLATFORM_HOST: &str = "ecms.tadreb.live";

const TIMEOUT: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// `/api/boot` is a few hundred bytes; anything far bigger is not ECMS.
const MAX_BODY: usize = 256 * 1024;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CenterKind {
    Tenant,
    Platform,
}

/// A validated address, as returned to the picker and kept in the recent list.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CenterInfo {
    pub host: String,
    pub kind: CenterKind,
    pub slug: Option<String>,
    pub name_ar: Option<String>,
    pub name_en: Option<String>,
    pub version: Option<String>,
}

/// Machine-readable failure; the picker turns `code` into an Arabic or English sentence.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// Not a slug, domain or https URL.
    Invalid,
    /// The address answers (or the internet works) but no center is served there.
    NotFound,
    /// The center exists but is suspended.
    Suspended,
    /// The center is being set up or upgraded (HTTP 503 from the tenant gate).
    Unavailable,
    /// Something answered, but it is not ECMS Pro.
    NotEcms,
    /// Neither the center nor the platform can be reached: no internet.
    Offline,
    /// The internet works but this address did not answer within 10 s.
    Unreachable,
    /// ECMS answered with an unexpected server error.
    Server,
    /// `open_center` was called for a host that did not pass `check_center` in this session.
    NotVerified,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckError {
    pub code: ErrorCode,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub host: Option<String>,
    /// Technical detail for logs and the "details" disclosure; never needed to understand the error.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

impl CheckError {
    pub fn new(code: ErrorCode) -> Self {
        Self { code, host: None, detail: None }
    }
    fn at(mut self, host: &str) -> Self {
        self.host = Some(host.to_owned());
        self
    }
    pub fn detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
}

/// Same rule as the API's slug check (`/^[a-z][a-z0-9-]{2,30}$/`).
pub fn is_slug(s: &str) -> bool {
    let b = s.as_bytes();
    (3..=31).contains(&b.len()) && b[0].is_ascii_lowercase() && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'-')
}

/// `demo` | `demo.ecms.tadreb.live` | `https://demo.ecms.tadreb.live/login?x` | `center.com` → lowercase host.
/// Returns None for anything that cannot be a center address (IPs, other schemes, ports, credentials, junk).
pub fn normalize_host(input: &str) -> Option<String> {
    // Text pasted from RTL apps often carries invisible bidi marks; hosts never contain them.
    let cleaned: String = input
        .chars()
        .filter(|c| !matches!(c, '\u{200b}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}' | '\u{feff}'))
        .collect::<String>()
        .trim()
        .to_lowercase();
    // "demo center" is not "democenter": inner spaces mean the user typed a name, not an address.
    if cleaned.is_empty() || cleaned.contains(char::is_whitespace) {
        return None;
    }
    let candidate = match cleaned.split_once("://") {
        Some(("http" | "https", _)) => cleaned.clone(),
        Some(_) => return None,
        None => format!("https://{cleaned}"),
    };
    let url = Url::parse(&candidate).ok()?;
    if !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    // Centers are served on the default HTTPS port only.
    if url.port().is_some_and(|p| p != 443) {
        return None;
    }
    let host = match url.host()? {
        Host::Domain(d) => d.trim_end_matches('.').to_owned(),
        Host::Ipv4(_) | Host::Ipv6(_) => return None,
    };
    let host = if host.contains('.') {
        host
    } else if is_slug(&host) && !host.starts_with("xn--") {
        format!("{host}.{BASE_DOMAIN}")
    } else {
        return None;
    };
    let labels_ok = host.split('.').all(|l| {
        !l.is_empty()
            && l.len() <= 63
            && !l.starts_with('-')
            && !l.ends_with('-')
            && l.bytes().all(|c| c.is_ascii_alphanumeric() || c == b'-')
    });
    (labels_ok && host.len() <= 253 && host.rsplit('.').next().is_some_and(|tld| tld.len() >= 2)).then_some(host)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct BootBody {
    kind: String,
    platform_host: String,
    tenant: Option<TenantBody>,
    version: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TenantBody {
    slug: String,
    name_ar: String,
    name_en: Option<String>,
    status: String,
}

#[derive(Deserialize)]
struct ApiErrorBody {
    code: Option<String>,
}

fn api_code(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<ApiErrorBody>(body).ok().and_then(|e| e.code)
}

/// Interpret one `/api/boot` answer (see `BootController` and `tenant-gate.ts` in the API).
pub fn classify(host: &str, status: u16, body: &[u8]) -> Result<CenterInfo, CheckError> {
    let fail = |code: ErrorCode| CheckError::new(code).at(host);
    match status {
        200 => {
            let boot: BootBody = serde_json::from_slice(body).map_err(|e| fail(ErrorCode::NotEcms).detail(e.to_string()))?;
            if boot.platform_host.is_empty() {
                return Err(fail(ErrorCode::NotEcms).detail("empty platformHost"));
            }
            match (boot.kind.as_str(), boot.tenant) {
                ("platform", _) => Ok(CenterInfo {
                    host: host.to_owned(),
                    kind: CenterKind::Platform,
                    slug: None,
                    name_ar: None,
                    name_en: None,
                    version: boot.version,
                }),
                ("tenant", Some(t)) if t.status == "active" => Ok(CenterInfo {
                    host: host.to_owned(),
                    kind: CenterKind::Tenant,
                    slug: Some(t.slug),
                    name_ar: Some(t.name_ar),
                    name_en: t.name_en.filter(|n| !n.trim().is_empty()),
                    version: boot.version,
                }),
                ("tenant", Some(t)) => Err(fail(ErrorCode::Suspended).detail(format!("status {}", t.status))),
                (kind, _) => Err(fail(ErrorCode::NotEcms).detail(format!("kind {kind}"))),
            }
        }
        404 => match api_code(body) {
            Some(code) if code.starts_with("tenant_") => Err(fail(ErrorCode::NotFound).detail(code)),
            _ => Err(fail(ErrorCode::NotEcms).detail("HTTP 404")),
        },
        423 => Err(fail(ErrorCode::Suspended).detail(api_code(body).unwrap_or_else(|| "HTTP 423".into()))),
        503 => match api_code(body) {
            Some(code) if code == "tenant_upgrading" || code == "tenant_provisioning" => Err(fail(ErrorCode::Unavailable).detail(code)),
            _ => Err(fail(ErrorCode::Server).detail("HTTP 503")),
        },
        500..=599 => Err(fail(ErrorCode::Server).detail(format!("HTTP {status}"))),
        _ => Err(fail(ErrorCode::NotEcms).detail(format!("HTTP {status}"))),
    }
}

/// One shared client: rustls with the `ring` provider, OS trust store, no redirects (a center answers
/// `/api/boot` itself; following a redirect would validate a different host than the one we open).
pub fn http_client() -> reqwest::Result<reqwest::Client> {
    // Err only means a provider is already installed, which is fine.
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder()
        .user_agent(concat!("ECMS-Pro-Desktop/", env!("CARGO_PKG_VERSION")))
        .timeout(TIMEOUT)
        .connect_timeout(TIMEOUT)
        .redirect(reqwest::redirect::Policy::none())
        .build()
}

async fn fetch_boot(client: &reqwest::Client, host: &str, timeout: Duration) -> reqwest::Result<(u16, Vec<u8>)> {
    let mut resp =
        client.get(format!("https://{host}/api/boot")).header(reqwest::header::ACCEPT, "application/json").timeout(timeout).send().await?;
    let status = resp.status().as_u16();
    let mut body = Vec::new();
    while let Some(chunk) = resp.chunk().await? {
        body.extend_from_slice(&chunk);
        if body.len() > MAX_BODY {
            break;
        }
    }
    Ok((status, body))
}

fn error_chain(err: &(dyn std::error::Error + 'static)) -> String {
    let mut out = err.to_string();
    let mut src = err.source();
    while let Some(e) = src {
        out.push_str(": ");
        out.push_str(&e.to_string());
        src = e.source();
    }
    out
}

/// Normalize `input`, then validate it against the live `/api/boot`.
pub async fn check(client: &reqwest::Client, input: &str) -> Result<CenterInfo, CheckError> {
    let host = normalize_host(input).ok_or_else(|| CheckError::new(ErrorCode::Invalid))?;
    match fetch_boot(client, &host, TIMEOUT).await {
        Ok((status, body)) => classify(&host, status, &body),
        Err(err) => {
            // Unknown `*.ecms.tadreb.live` names fail the TLS handshake (no certificate is issued for them),
            // unknown custom domains fail DNS. Both look like "no internet" unless we know the internet works,
            // so probe the platform before blaming the address.
            let online = host != PLATFORM_HOST && matches!(fetch_boot(client, PLATFORM_HOST, PROBE_TIMEOUT).await, Ok((200, _)));
            let code = match (online, err.is_timeout()) {
                (false, _) => ErrorCode::Offline,
                (true, true) => ErrorCode::Unreachable,
                (true, false) => ErrorCode::NotFound,
            };
            Err(CheckError::new(code).at(&host).detail(error_chain(&err)))
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalizes_every_accepted_form() {
        let cases = [
            ("demo", "demo.ecms.tadreb.live"),
            ("  Demo \u{200f}", "demo.ecms.tadreb.live"),
            ("demo.ecms.tadreb.live", "demo.ecms.tadreb.live"),
            ("DEMO.ECMS.TADREB.LIVE.", "demo.ecms.tadreb.live"),
            ("https://demo.ecms.tadreb.live/login?next=%2F#x", "demo.ecms.tadreb.live"),
            ("http://demo.ecms.tadreb.live", "demo.ecms.tadreb.live"),
            ("https://demo.ecms.tadreb.live:443/", "demo.ecms.tadreb.live"),
            ("center-one.com", "center-one.com"),
            ("www.center.com.eg/students", "www.center.com.eg"),
            ("ecms.tadreb.live", "ecms.tadreb.live"),
            ("سنتر.مصر", "xn--pgboe0f.xn--wgbh1c"),
        ];
        for (input, want) in cases {
            assert_eq!(normalize_host(input).as_deref(), Some(want), "input {input:?}");
        }
    }

    #[test]
    fn rejects_what_cannot_be_a_center() {
        for input in [
            "",
            "   ",
            "ab",
            "1abc",
            "-abc",
            "demo_x",
            "demo center",
            "ftp://demo.com",
            "file:///etc/passwd",
            "javascript:alert(1)",
            "https://user:pw@demo.com",
            "https://demo.com:8443",
            "127.0.0.1",
            "https://[::1]/",
            "سنتر",
            "a..b.com",
            "-a.com",
            "a.c",
        ] {
            assert_eq!(normalize_host(input), None, "input {input:?}");
        }
    }

    #[test]
    fn slug_rule_matches_the_api() {
        assert!(is_slug("abc"));
        assert!(is_slug("center-1"));
        assert!(is_slug(&"a".repeat(31)));
        assert!(!is_slug(&"a".repeat(32)));
        assert!(!is_slug("ab"));
        assert!(!is_slug("9abc"));
        assert!(!is_slug("Abc"));
    }

    const HOST: &str = "demo.ecms.tadreb.live";

    #[test]
    fn tenant_boot_is_a_center() {
        let body = r#"{"kind":"tenant","tenant":{"id":1,"slug":"demo","nameAr":"سنتر النور","nameEn":"Al Nour","logoUrl":null,"brand":null,"status":"active"},"platformHost":"ecms.tadreb.live","version":"0.1.0"}"#;
        let info = classify(HOST, 200, body.as_bytes()).unwrap();
        assert_eq!(info.kind, CenterKind::Tenant);
        assert_eq!(info.slug.as_deref(), Some("demo"));
        assert_eq!(info.name_ar.as_deref(), Some("سنتر النور"));
        assert_eq!(info.name_en.as_deref(), Some("Al Nour"));
    }

    #[test]
    fn platform_boot_is_allowed() {
        let body = br#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","version":"0.1.0"}"#;
        let info = classify("ecms.tadreb.live", 200, body).unwrap();
        assert_eq!(info.kind, CenterKind::Platform);
        assert_eq!(info.name_ar, None);
    }

    #[test]
    fn gate_rejections_map_to_friendly_codes() {
        let code = |status, body: &[u8]| classify(HOST, status, body).unwrap_err().code;
        assert_eq!(code(404, br#"{"statusCode":404,"code":"tenant_not_found"}"#), ErrorCode::NotFound);
        assert_eq!(code(423, br#"{"statusCode":423,"code":"tenant_suspended"}"#), ErrorCode::Suspended);
        assert_eq!(code(503, br#"{"statusCode":503,"code":"tenant_upgrading"}"#), ErrorCode::Unavailable);
        assert_eq!(code(503, br#"{"statusCode":503,"code":"tenant_provisioning"}"#), ErrorCode::Unavailable);
        assert_eq!(code(503, b"<html>bad gateway</html>"), ErrorCode::Server);
        assert_eq!(code(502, b""), ErrorCode::Server);
    }

    #[test]
    fn foreign_sites_are_not_ecms() {
        let code = |status, body: &[u8]| classify("example.com", status, body).unwrap_err().code;
        assert_eq!(code(200, b"<!doctype html><html></html>"), ErrorCode::NotEcms);
        assert_eq!(code(200, br#"{"kind":"tenant"}"#), ErrorCode::NotEcms);
        assert_eq!(code(200, br#"{"kind":"tenant","tenant":null,"platformHost":"x"}"#), ErrorCode::NotEcms);
        assert_eq!(code(200, br#"{"kind":"other","tenant":null,"platformHost":"x"}"#), ErrorCode::NotEcms);
        assert_eq!(code(301, b""), ErrorCode::NotEcms);
        assert_eq!(code(404, b"Not Found"), ErrorCode::NotEcms);
    }

    #[test]
    fn inactive_tenant_counts_as_suspended() {
        let body =
            r#"{"kind":"tenant","tenant":{"slug":"x","nameAr":"س","nameEn":null,"status":"suspended"},"platformHost":"p","version":"1"}"#;
        assert_eq!(classify(HOST, 200, body.as_bytes()).unwrap_err().code, ErrorCode::Suspended);
    }

    #[test]
    fn errors_serialize_for_the_picker() {
        let e = CheckError::new(ErrorCode::NotFound).at(HOST);
        assert_eq!(serde_json::to_string(&e).unwrap(), r#"{"code":"not_found","host":"demo.ecms.tadreb.live"}"#);
    }
}
