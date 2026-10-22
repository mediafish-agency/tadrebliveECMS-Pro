//! Live checks against production `/api/boot` (needs internet). They exercise exactly what the
//! `check_center` command runs: normalization → HTTPS GET → classification, plus the offline/not-found probe.
//! Skip with `ECMS_SKIP_LIVE=1` when working offline.
//!
//! Since Phase 7 the platform console has its own host (`admin.ecms.tadreb.live`) and `ecms.tadreb.live` is the
//! marketing site, whose boot says `surface: "site"` and names the console's origin.
use ecms_pro_lib::center::{check, check_host, entry_url, http_client, Boot, CenterKind, Entry, ErrorCode, CONSOLE_HOST, PLATFORM_HOST};

fn skip() -> bool {
    std::env::var_os("ECMS_SKIP_LIVE").is_some()
}

#[tokio::test]
async fn demo_center_is_a_tenant() {
    if skip() {
        return;
    }
    let client = http_client().unwrap();
    for input in ["https://demo.ecms.tadreb.live", "demo", "demo.ecms.tadreb.live/students"] {
        let info = check(&client, input).await.unwrap_or_else(|e| panic!("{input}: {e:?}"));
        assert_eq!(info.host, "demo.ecms.tadreb.live");
        assert_eq!(info.kind, CenterKind::Tenant);
        assert_eq!(info.slug.as_deref(), Some("demo"));
        assert!(info.name_ar.as_deref().is_some_and(|n| !n.is_empty()));
        // the staff app lives at /admin (demo's website is on: `/` is its public site)
        assert_eq!(entry_url(&info, Entry::Staff).unwrap().as_str(), "https://demo.ecms.tadreb.live/admin");
    }
}

#[tokio::test]
async fn the_marketing_host_names_the_console() {
    if skip() {
        return;
    }
    let client = http_client().unwrap();
    // its own boot: the marketing site, pointing at the console's host
    assert_eq!(check_host(&client, PLATFORM_HOST).await.unwrap(), Boot::Console(CONSOLE_HOST.into()));
    // what a user types for it opens the console
    for input in ["https://ecms.tadreb.live", "ecms.tadreb.live", "https://ecms.tadreb.live/admin"] {
        let info = check(&client, input).await.unwrap_or_else(|e| panic!("{input}: {e:?}"));
        assert_eq!(info.host, CONSOLE_HOST, "{input}");
        assert_eq!(info.kind, CenterKind::Platform);
    }
}

#[tokio::test]
async fn the_console_host_is_the_platform_console() {
    if skip() {
        return;
    }
    let client = http_client().unwrap();
    for input in ["admin", "admin.ecms.tadreb.live", "https://admin.ecms.tadreb.live/centers"] {
        let info = check(&client, input).await.unwrap_or_else(|e| panic!("{input}: {e:?}"));
        assert_eq!(info.host, CONSOLE_HOST, "{input}");
        assert_eq!(info.kind, CenterKind::Platform);
        assert_eq!(info.slug, None);
        assert_eq!(entry_url(&info, Entry::Staff).unwrap().as_str(), "https://admin.ecms.tadreb.live/");
    }
}

#[tokio::test]
async fn unknown_center_is_not_found_rather_than_offline() {
    if skip() {
        return;
    }
    let client = http_client().unwrap();
    let err = check(&client, "zz-no-such-center-7x").await.unwrap_err();
    assert_eq!(err.code, ErrorCode::NotFound, "{err:?}");
    assert_eq!(err.host.as_deref(), Some("zz-no-such-center-7x.ecms.tadreb.live"));
}

#[tokio::test]
async fn junk_input_never_hits_the_network() {
    let client = http_client().unwrap();
    assert_eq!(check(&client, "ftp://x").await.unwrap_err().code, ErrorCode::Invalid);
    assert_eq!(check(&client, "  ").await.unwrap_err().code, ErrorCode::Invalid);
}
