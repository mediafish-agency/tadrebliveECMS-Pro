//! Center addresses: turn what the user typed into a host, then ask that host's `GET /api/boot`
//! whether it is an ECMS Pro center (or the platform console). The pure parts are unit-tested below;
//! the live checks are in `tests/live_boot.rs`.
//!
//! Phase 7 moved the platform console to its own host, [`CONSOLE_HOST`]; [`PLATFORM_HOST`] is now the marketing site.
//! The normalizer maps `admin` and `ecms.tadreb.live` to the console, and a boot that says `surface: "site"` (a marketing
//! host) is followed once to its `consoleOrigin`, which must answer as the console itself.
use std::time::Duration;

use serde::{Deserialize, Serialize};
use url::{Host, Url};

/// Centers without a custom domain live at `<slug>.ecms.tadreb.live`.
pub const BASE_DOMAIN: &str = "ecms.tadreb.live";
/// The marketing site (the platform's public host); also the "is the internet up?" probe when a center address fails.
pub const PLATFORM_HOST: &str = "ecms.tadreb.live";
/// The platform console's own host (Phase 7, `CONSOLE_HOST` in the API's env).
pub const CONSOLE_HOST: &str = "admin.ecms.tadreb.live";

const TIMEOUT: Duration = Duration::from_secs(10);
const PROBE_TIMEOUT: Duration = Duration::from_secs(5);
/// `/api/boot` is a few hundred bytes; anything far bigger is not ECMS.
const MAX_BODY: usize = 256 * 1024;
/// A center logo in the app's own pages and its saved list.
const MAX_LOGO: usize = 96 * 1024;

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
    /// A center whose students and guardians can sign in at `/portal/login` (its portal is on, or its learner area is
    /// open: the code sign-in, Phase 9). The picker's «دخول الطلاب» needs it.
    #[serde(default)]
    pub students: bool,
    /// Phase 8: the center's primary host, sent only while the mobile app is on for it (read, not used yet).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub primary_host: Option<String>,
    /// D1: the uploaded logo as a `data:` URL for the app's own pages (fetched by [`with_logo`]; their CSP allows nothing else).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
    /// The logo's same-origin path from the boot; read by [`with_logo`], never sent to a page.
    #[serde(skip)]
    pub logo_path: Option<String>,
}

/// Which page of a center the window opens.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Entry {
    /// The staff app: `https://<center>/admin` (a center whose website is on serves its site at `/`).
    #[default]
    Staff,
    /// Students and guardians: `https://<center>/portal/login` (the portal, with the code sign-in when learning is on).
    Students,
    /// The reception screen: `https://<center>/pos` (it keeps working at the root when the center's website is on).
    Reception,
}

/// Where `open_center` sends the window: the staff app or the portal of a center, the console's root.
pub fn entry_url(info: &CenterInfo, entry: Entry) -> Result<Url, CheckError> {
    let path = match (info.kind, entry) {
        (CenterKind::Tenant, Entry::Staff) => "/admin",
        (CenterKind::Tenant, Entry::Reception) => "/pos",
        (CenterKind::Tenant, Entry::Students) if info.students => "/portal/login",
        (CenterKind::Tenant, Entry::Students) | (CenterKind::Platform, Entry::Students) => {
            return Err(CheckError::new(ErrorCode::NoStudents).at(&info.host));
        }
        (CenterKind::Platform, Entry::Staff | Entry::Reception) => "/",
    };
    Url::parse(&format!("https://{}{path}", info.host))
        .map_err(|e| CheckError::new(ErrorCode::Invalid).at(&info.host).detail(e.to_string()))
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
    /// «دخول الطلاب» for a center whose portal is off (or for the console).
    NoStudents,
    /// The approval code was refused: wrong, used, cancelled or expired.
    CodeInvalid,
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
    pub fn at(mut self, host: &str) -> Self {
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
    // The marketing site is not the console any more (Phase 7): its address means the console. `admin` already became
    // `admin.ecms.tadreb.live` above.
    let host = if host == PLATFORM_HOST { CONSOLE_HOST.to_owned() } else { host };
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
    /// Phase 7, the platform's hosts once the console has its own: `console`, `site` (the marketing site) or `both`.
    #[serde(default)]
    surface: Option<String>,
    /// Phase 7 (with `surface`): the marketing site's origin. Read for completeness; the shell never opens it.
    #[serde(default)]
    #[allow(dead_code)]
    site_origin: Option<String>,
    /// Phase 7 (with `surface`): the console's own origin (`https://admin.ecms.tadreb.live`), or null.
    #[serde(default)]
    console_origin: Option<String>,
    /// Phase 8: a center's primary host, only while the mobile app is on for it.
    #[serde(default)]
    primary_host: Option<String>,
    /// Phase 4: the portal's availability on a center host.
    #[serde(default)]
    portal: Option<PortalBody>,
    /// Phase 9: «التعلّم» (absent while unavailable); `app` = the learner area is open (the code sign-in).
    #[serde(default)]
    learning: Option<LearningBody>,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct PortalBody {
    enabled: bool,
}

#[derive(Deserialize, Default)]
#[serde(default)]
struct LearningBody {
    app: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TenantBody {
    slug: String,
    name_ar: String,
    name_en: Option<String>,
    status: String,
    #[serde(default)]
    logo_url: Option<String>,
}

#[derive(Deserialize)]
struct ApiErrorBody {
    code: Option<String>,
}

fn api_code(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<ApiErrorBody>(body).ok().and_then(|e| e.code)
}

/// What one `/api/boot` answer says.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Boot {
    /// A center or the console: open it.
    Center(CenterInfo),
    /// A marketing host (`surface: "site"`): the console lives at this host instead (to be checked in turn).
    Console(String),
}

/// The console host of a boot's `consoleOrigin`: an `https://<host>` origin on the default port, no credentials, no
/// path, and a host the normalizer accepts.
fn console_host_of(origin: &str) -> Option<String> {
    let url = Url::parse(origin).ok()?;
    if url.scheme() != "https" || !url.username().is_empty() || url.password().is_some() || url.port().is_some_and(|p| p != 443) {
        return None;
    }
    if !matches!(url.path(), "" | "/") || url.query().is_some() || url.fragment().is_some() {
        return None;
    }
    let Some(Host::Domain(d)) = url.host() else { return None };
    normalize_host(d).filter(|h| h == &d.trim_end_matches('.').to_ascii_lowercase())
}

/// Interpret one `/api/boot` answer (see `BootController` and `tenant-gate.ts` in the API).
pub fn classify(host: &str, status: u16, body: &[u8]) -> Result<Boot, CheckError> {
    let fail = |code: ErrorCode| CheckError::new(code).at(host);
    match status {
        200 => {
            let boot: BootBody = serde_json::from_slice(body).map_err(|e| fail(ErrorCode::NotEcms).detail(e.to_string()))?;
            if boot.platform_host.is_empty() {
                return Err(fail(ErrorCode::NotEcms).detail("empty platformHost"));
            }
            match (boot.kind.as_str(), boot.tenant) {
                ("platform", _) if boot.surface.as_deref() == Some("site") => {
                    // The marketing site: the console is elsewhere. Follow its origin, never this host.
                    match boot.console_origin.as_deref().and_then(console_host_of) {
                        Some(console) if console != host => Ok(Boot::Console(console)),
                        _ => Err(fail(ErrorCode::NotEcms).detail("a marketing host without a console origin")),
                    }
                }
                ("platform", _) => Ok(Boot::Center(CenterInfo {
                    host: host.to_owned(),
                    kind: CenterKind::Platform,
                    slug: None,
                    name_ar: None,
                    name_en: None,
                    version: boot.version,
                    students: false,
                    primary_host: None,
                    logo: None,
                    logo_path: None,
                })),
                ("tenant", Some(t)) if t.status == "active" => Ok(Boot::Center(CenterInfo {
                    logo: None,
                    logo_path: t.logo_url.filter(|p| same_origin_path(p)),
                    host: host.to_owned(),
                    kind: CenterKind::Tenant,
                    slug: Some(t.slug),
                    name_ar: Some(t.name_ar),
                    name_en: t.name_en.filter(|n| !n.trim().is_empty()),
                    version: boot.version,
                    students: boot.portal.is_some_and(|p| p.enabled) || boot.learning.is_some_and(|l| l.app),
                    primary_host: boot.primary_host.as_deref().and_then(normalize_host),
                })),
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

/// A logo path we are willing to fetch: on the center's own origin, nothing else.
fn same_origin_path(p: &str) -> bool {
    p.starts_with('/') && !p.starts_with("//") && !p.contains(['\\', '\r', '\n'])
}

/// `data:` URL of an image answer, only for the types a logo upload produces and only when it is small. SVG is refused: this
/// goes into the one page that has IPC, and even as an `<img>` there is no reason to take the chance.
pub fn logo_data_url(status: u16, content_type: &str, body: &[u8]) -> Option<String> {
    use base64::Engine;
    let mime = content_type.split(';').next()?.trim().to_ascii_lowercase();
    let ok = status == 200 && matches!(mime.as_str(), "image/png" | "image/jpeg" | "image/webp");
    (ok && !body.is_empty() && body.len() <= MAX_LOGO)
        .then(|| format!("data:{mime};base64,{}", base64::engine::general_purpose::STANDARD.encode(body)))
}

/// Add the center's logo for the app's own pages. A logo that does not come is not an error: the page shows the initial.
pub async fn with_logo(client: &reqwest::Client, mut info: CenterInfo) -> CenterInfo {
    let Some(path) = info.logo_path.take() else { return info };
    let sent = client.get(format!("https://{}{path}", info.host)).timeout(PROBE_TIMEOUT).send().await;
    if let Ok(mut resp) = sent {
        let status = resp.status().as_u16();
        let content_type = resp.headers().get(reqwest::header::CONTENT_TYPE).and_then(|v| v.to_str().ok()).unwrap_or("").to_owned();
        let mut body = Vec::new();
        while let Ok(Some(chunk)) = resp.chunk().await {
            body.extend_from_slice(&chunk);
            if body.len() > MAX_LOGO {
                return info;
            }
        }
        info.logo = logo_data_url(status, &content_type, &body);
    }
    info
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

/// Normalize `input`, then validate it against the live `/api/boot`. A marketing host's answer is followed once to its
/// console, which must answer as a center or the console itself (never another redirect).
pub async fn check(client: &reqwest::Client, input: &str) -> Result<CenterInfo, CheckError> {
    let host = normalize_host(input).ok_or_else(|| CheckError::new(ErrorCode::Invalid))?;
    match check_host(client, &host).await? {
        Boot::Center(info) => Ok(info),
        Boot::Console(console) => match check_host(client, &console).await? {
            Boot::Center(info) if info.kind == CenterKind::Platform => Ok(info),
            _ => Err(CheckError::new(ErrorCode::NotEcms).at(&console).detail("the console origin is not the console")),
        },
    }
}

/// One host's `/api/boot`, classified, without normalizing the host or following a marketing host to its console.
pub async fn check_host(client: &reqwest::Client, host: &str) -> Result<Boot, CheckError> {
    match fetch_boot(client, host, TIMEOUT).await {
        Ok((status, body)) => classify(host, status, &body),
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
            Err(CheckError::new(code).at(host).detail(error_chain(&err)))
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
            ("سنتر.مصر", "xn--pgboe0f.xn--wgbh1c"),
            // the console (Phase 7): its own host, its label, and the marketing site's address
            ("admin", "admin.ecms.tadreb.live"),
            ("admin.ecms.tadreb.live", "admin.ecms.tadreb.live"),
            ("https://admin.ecms.tadreb.live/centers", "admin.ecms.tadreb.live"),
            ("ecms.tadreb.live", "admin.ecms.tadreb.live"),
            ("https://ecms.tadreb.live/admin", "admin.ecms.tadreb.live"),
            ("ECMS.TADREB.LIVE.", "admin.ecms.tadreb.live"),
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

    fn center(host: &str, status: u16, body: &[u8]) -> CenterInfo {
        match classify(host, status, body).unwrap() {
            Boot::Center(info) => info,
            other => panic!("not a center: {other:?}"),
        }
    }

    #[test]
    fn tenant_boot_is_a_center() {
        let body = r#"{"kind":"tenant","tenant":{"id":1,"slug":"demo","nameAr":"مركز النور","nameEn":"Al Nour","logoUrl":null,"brand":null,"status":"active"},"platformHost":"ecms.tadreb.live","version":"0.1.0"}"#;
        let info = center(HOST, 200, body.as_bytes());
        assert_eq!(info.kind, CenterKind::Tenant);
        assert_eq!(info.slug.as_deref(), Some("demo"));
        assert_eq!(info.name_ar.as_deref(), Some("مركز النور"));
        assert_eq!(info.name_en.as_deref(), Some("Al Nour"));
        assert!(!info.students);
        assert_eq!(info.primary_host, None);
    }

    #[test]
    fn todays_tenant_boot_parses_with_every_optional_field() {
        // production's shape on 2026-10-21 (Phases 3–9), plus Phase 8's primaryHost and app flags
        let body = r#"{"kind":"tenant","tenant":{"id":1,"slug":"demo","nameAr":"مركز النور التعليمي","nameEn":"Al Nour Center","logoUrl":"/api/public/center-logo?v=1","brand":null,"status":"active"},"platformHost":"ecms.tadreb.live","version":"0.1.0+6dd0a07","mediaBase":"https://cdn.example/ecms/media","access":"full","siteEnabled":true,"portal":{"available":true,"enabled":true},"whatsapp":{"available":true,"active":true,"paused":false,"chat":true,"kinds":{"absence":"api"}},"learning":{"available":true,"video":false,"app":false},"app":{"mobile":true,"push":false},"primaryHost":"Demo.ECMS.tadreb.live"}"#;
        let info = center(HOST, 200, body.as_bytes());
        assert_eq!(info.kind, CenterKind::Tenant);
        assert!(info.students);
        assert_eq!(info.primary_host.as_deref(), Some("demo.ecms.tadreb.live"));
    }

    #[test]
    fn students_enter_where_the_portal_or_the_learner_area_is_open() {
        let boot = |extra: &str| {
            format!(
                r#"{{"kind":"tenant","tenant":{{"slug":"demo","nameAr":"م","nameEn":null,"status":"active"}},"platformHost":"p","version":"1"{extra}}}"#
            )
        };
        assert!(!center(HOST, 200, boot("").as_bytes()).students);
        assert!(!center(HOST, 200, boot(r#","portal":{"available":true,"enabled":false}"#).as_bytes()).students);
        assert!(center(HOST, 200, boot(r#","portal":{"available":true,"enabled":true}"#).as_bytes()).students);
        assert!(!center(HOST, 200, boot(r#","learning":{"available":true,"video":true,"app":false}"#).as_bytes()).students);
        assert!(center(HOST, 200, boot(r#","learning":{"available":true,"video":false,"app":true}"#).as_bytes()).students);
        // a partial block reads as "no"
        assert!(!center(HOST, 200, boot(r#","portal":{}"#).as_bytes()).students);
    }

    #[test]
    fn entry_urls() {
        let mut tenant =
            center(HOST, 200, r#"{"kind":"tenant","tenant":{"slug":"demo","nameAr":"م","status":"active"},"platformHost":"p"}"#.as_bytes());
        assert_eq!(entry_url(&tenant, Entry::Staff).unwrap().as_str(), "https://demo.ecms.tadreb.live/admin");
        assert_eq!(entry_url(&tenant, Entry::Students).unwrap_err().code, ErrorCode::NoStudents);
        tenant.students = true;
        assert_eq!(entry_url(&tenant, Entry::Students).unwrap().as_str(), "https://demo.ecms.tadreb.live/portal/login");
        let console =
            center(CONSOLE_HOST, 200, br#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","surface":"console"}"#);
        assert_eq!(entry_url(&console, Entry::Staff).unwrap().as_str(), "https://admin.ecms.tadreb.live/");
        assert_eq!(entry_url(&console, Entry::Students).unwrap_err().code, ErrorCode::NoStudents);
        assert_eq!(serde_json::from_str::<Entry>(r#""students""#).unwrap(), Entry::Students);
        assert!(serde_json::from_str::<Entry>(r#""admin""#).is_err());
    }

    #[test]
    fn the_reception_entry_is_the_pos_screen() {
        let tenant =
            center(HOST, 200, r#"{"kind":"tenant","tenant":{"slug":"demo","nameAr":"م","status":"active"},"platformHost":"p"}"#.as_bytes());
        assert_eq!(entry_url(&tenant, Entry::Reception).unwrap().as_str(), "https://demo.ecms.tadreb.live/pos");
        let console =
            center(CONSOLE_HOST, 200, br#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","surface":"console"}"#);
        assert_eq!(entry_url(&console, Entry::Reception).unwrap().as_str(), "https://admin.ecms.tadreb.live/");
        assert_eq!(serde_json::from_str::<Entry>(r#""reception""#).unwrap(), Entry::Reception);
    }

    #[test]
    fn only_a_small_raster_logo_from_the_center_itself_is_kept() {
        let boot = |logo: &str| {
            format!(r#"{{"kind":"tenant","tenant":{{"slug":"d","nameAr":"م","status":"active","logoUrl":{logo}}},"platformHost":"p"}}"#)
        };
        assert_eq!(
            center(HOST, 200, boot(r#""/api/public/center-logo?v=1""#).as_bytes()).logo_path.as_deref(),
            Some("/api/public/center-logo?v=1")
        );
        for bad in [r#""https://evil.com/x.png""#, r#""//evil.com/x.png""#, "null", r#""x.png""#] {
            assert_eq!(center(HOST, 200, boot(bad).as_bytes()).logo_path, None, "{bad}");
        }
        assert_eq!(logo_data_url(200, "image/png", b"abc").as_deref(), Some("data:image/png;base64,YWJj"));
        assert_eq!(logo_data_url(200, "IMAGE/WEBP; x=1", b"abc").as_deref(), Some("data:image/webp;base64,YWJj"));
        assert_eq!(logo_data_url(200, "image/svg+xml", b"<svg/>"), None);
        assert_eq!(logo_data_url(200, "text/html", b"<html>"), None);
        assert_eq!(logo_data_url(404, "image/png", b"abc"), None);
        assert_eq!(logo_data_url(200, "image/png", b""), None);
        assert_eq!(logo_data_url(200, "image/png", &vec![0; MAX_LOGO + 1]), None);
    }

    #[test]
    fn platform_boot_is_allowed() {
        // before Phase 7 (no surface) and on the console host itself
        for body in [
            r#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","version":"0.1.0"}"#,
            r#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","version":"0.1.0","surface":"console","siteOrigin":"https://ecms.tadreb.live","consoleOrigin":"https://admin.ecms.tadreb.live"}"#,
            r#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","surface":"both","consoleOrigin":null}"#,
        ] {
            let info = center(CONSOLE_HOST, 200, body.as_bytes());
            assert_eq!(info.kind, CenterKind::Platform);
            assert_eq!(info.host, CONSOLE_HOST);
            assert_eq!(info.name_ar, None);
        }
    }

    #[test]
    fn the_marketing_site_points_at_the_console() {
        let body = br#"{"kind":"platform","tenant":null,"platformHost":"ecms.tadreb.live","version":"0.1.0","surface":"site","siteOrigin":"https://ecms.tadreb.live","consoleOrigin":"https://admin.ecms.tadreb.live"}"#;
        assert_eq!(classify("ecms.tadreb.live", 200, body).unwrap(), Boot::Console(CONSOLE_HOST.into()));
        // with a trailing slash, an explicit :443, or upper case
        for origin in ["https://admin.ecms.tadreb.live/", "https://admin.ecms.tadreb.live:443", "https://ADMIN.ecms.tadreb.live"] {
            let body = format!(r#"{{"kind":"platform","tenant":null,"platformHost":"x","surface":"site","consoleOrigin":"{origin}"}}"#);
            assert_eq!(classify("www.example.com", 200, body.as_bytes()).unwrap(), Boot::Console(CONSOLE_HOST.into()), "{origin}");
        }
    }

    #[test]
    fn a_marketing_site_without_a_usable_console_origin_is_refused() {
        for origin in [
            "null",
            r#""""#,
            r#""http://admin.ecms.tadreb.live""#,
            r#""https://admin.ecms.tadreb.live:8443""#,
            r#""https://u:p@admin.ecms.tadreb.live""#,
            r#""https://admin.ecms.tadreb.live/admin""#,
            r#""https://admin.ecms.tadreb.live/?x=1""#,
            r#""https://127.0.0.1""#,
            r#""javascript:alert(1)""#,
            // the marketing host itself, directly or through the normalizer's mapping: never a loop
            r#""https://shop.example.com""#,
            r#""https://ecms.tadreb.live""#,
        ] {
            let body = format!(r#"{{"kind":"platform","tenant":null,"platformHost":"x","surface":"site","consoleOrigin":{origin}}}"#);
            let err = classify("shop.example.com", 200, body.as_bytes()).unwrap_err();
            assert_eq!(err.code, ErrorCode::NotEcms, "{origin}");
        }
        let missing = br#"{"kind":"platform","tenant":null,"platformHost":"x","surface":"site"}"#;
        assert_eq!(classify("shop.example.com", 200, missing).unwrap_err().code, ErrorCode::NotEcms);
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
        assert_eq!(serde_json::to_string(&ErrorCode::NoStudents).unwrap(), r#""no_students""#);
    }
}
