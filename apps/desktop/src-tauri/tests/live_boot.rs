//! Live checks against production `/api/boot` (needs internet). They exercise exactly what the
//! `check_center` command runs: normalization → HTTPS GET → classification, plus the offline/not-found probe.
//! Skip with `ECMS_SKIP_LIVE=1` when working offline.
use ecms_pro_lib::center::{check, http_client, CenterKind, ErrorCode};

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
    }
}

#[tokio::test]
async fn platform_console_is_allowed() {
    if skip() {
        return;
    }
    let client = http_client().unwrap();
    let info = check(&client, "https://ecms.tadreb.live").await.unwrap();
    assert_eq!(info.host, "ecms.tadreb.live");
    assert_eq!(info.kind, CenterKind::Platform);
    assert_eq!(info.slug, None);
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
