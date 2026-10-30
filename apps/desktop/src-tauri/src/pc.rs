//! The PC's approval on the server (D1; `@ecms/shared` desktop.ts, DESKTOP_PATHS): redeeming the code, reporting in, and the
//! minimum version. Every call is from Rust, with no cookie: center pages get no IPC and never see the token.
//! In D1 none of this gates anything: an unapproved copy opens the center just the same, and an answer that does not come
//! changes nothing.
use std::time::Duration;

use serde::{Deserialize, Serialize};

use crate::center::{CheckError, ErrorCode};

const TIMEOUT: Duration = Duration::from_secs(15);

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Redeemed {
    pub device_no: u32,
    pub name: String,
    pub profile: String,
    pub token: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Beat {
    pub device_no: u32,
    pub name: String,
    pub profile: String,
}

/// How a report-in ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum BeatResult {
    Alive(Beat),
    /// 401 pc_revoked: the owner took this PC back. The app forgets the token and goes on working online.
    Revoked,
    /// No answer, or one we cannot read: nothing changes.
    Unknown,
}

/// A redeem's answer → the approval, or the error the page shows.
pub fn read_redeem(host: &str, status: u16, body: &[u8]) -> Result<Redeemed, CheckError> {
    let fail = |code: ErrorCode| CheckError::new(code).at(host);
    match status {
        200 => {
            let r: Redeemed = serde_json::from_slice(body).map_err(|e| fail(ErrorCode::Server).detail(e.to_string()))?;
            if r.token.len() < 16 {
                return Err(fail(ErrorCode::Server).detail("no token in the answer"));
            }
            Ok(r)
        }
        // the schema's own refusal of a malformed code is the same thing to the person typing it
        400 | 422 => Err(fail(ErrorCode::CodeInvalid)),
        429 => Err(fail(ErrorCode::Unreachable).detail("HTTP 429")),
        404 | 423 | 503 => Err(fail(ErrorCode::Unavailable).detail(format!("HTTP {status}"))),
        _ => Err(fail(ErrorCode::Server).detail(format!("HTTP {status}"))),
    }
}

fn error_code(body: &[u8]) -> Option<String> {
    #[derive(Deserialize)]
    struct Failure {
        code: String,
    }
    serde_json::from_slice::<Failure>(body).ok().map(|f| f.code)
}

pub fn read_beat(status: u16, body: &[u8]) -> BeatResult {
    match status {
        200 => serde_json::from_slice(body).map_or(BeatResult::Unknown, BeatResult::Alive),
        // a proxy or a repointed domain can answer 401 too, and a token cannot be taken back once it is deleted
        401 if error_code(body).as_deref() == Some("pc_revoked") => BeatResult::Revoked,
        _ => BeatResult::Unknown,
    }
}

/// `true` when the server says this version must update. Everything else, a failure included, is `false`: an outage or a
/// typo must never lock a center out.
pub fn read_version(status: u16, body: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Dto {
        status: String,
    }
    status == 200 && serde_json::from_slice::<Dto>(body).is_ok_and(|d| d.status == "force")
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RedeemBody<'a> {
    code: &'a str,
    app_version: &'a str,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct BeatBody<'a> {
    app_version: &'a str,
}

async fn body_of(resp: reqwest::Response) -> (u16, Vec<u8>) {
    let status = resp.status().as_u16();
    let body = resp.bytes().await.map(|b| b.to_vec()).unwrap_or_default();
    (status, body)
}

pub async fn redeem(client: &reqwest::Client, host: &str, code: &str, version: &str) -> Result<Redeemed, CheckError> {
    let sent = client
        .post(format!("https://{host}/api/desktop/pc/redeem"))
        .json(&RedeemBody { code, app_version: version })
        .timeout(TIMEOUT)
        .send()
        .await
        .map_err(|e| {
            CheckError::new(if e.is_timeout() { ErrorCode::Unreachable } else { ErrorCode::Offline }).at(host).detail(e.to_string())
        })?;
    let (status, body) = body_of(sent).await;
    read_redeem(host, status, &body)
}

pub async fn heartbeat(client: &reqwest::Client, host: &str, token: &str, version: &str) -> BeatResult {
    let sent = client
        .post(format!("https://{host}/api/desktop/pc/heartbeat"))
        .bearer_auth(token)
        .json(&BeatBody { app_version: version })
        .timeout(TIMEOUT)
        .send()
        .await;
    match sent {
        Ok(resp) => {
            let (status, body) = body_of(resp).await;
            read_beat(status, &body)
        }
        Err(_) => BeatResult::Unknown,
    }
}

pub async fn must_update(client: &reqwest::Client, host: &str, version: &str) -> bool {
    let sent = client.get(format!("https://{host}/api/public/desktop/version?version={version}")).timeout(TIMEOUT).send().await;
    match sent {
        Ok(resp) => {
            let (status, body) = body_of(resp).await;
            read_version(status, &body)
        }
        Err(_) => false,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_redeemed_code_gives_the_token_and_the_number() {
        let body = br#"{"deviceNo":3,"name":"Reception 1","profile":"reception","token":"pcd_0123456789abcdefghij"}"#;
        let r = read_redeem("a.com", 200, body).unwrap();
        assert_eq!((r.device_no, r.profile.as_str()), (3, "reception"));
    }

    #[test]
    fn a_refused_code_says_so_and_other_failures_do_not_blame_the_code() {
        let code = |status, body: &[u8]| read_redeem("a.com", status, body).unwrap_err().code;
        assert_eq!(code(422, br#"{"code":"pc_code_invalid"}"#), ErrorCode::CodeInvalid);
        assert_eq!(code(400, b""), ErrorCode::CodeInvalid);
        assert_eq!(code(429, b""), ErrorCode::Unreachable);
        assert_eq!(code(423, b""), ErrorCode::Unavailable);
        assert_eq!(code(500, b""), ErrorCode::Server);
        assert_eq!(code(200, b"<html>"), ErrorCode::Server);
        assert_eq!(code(200, br#"{"deviceNo":1,"name":"x","profile":"reception","token":""}"#), ErrorCode::Server);
    }

    #[test]
    fn only_the_servers_own_401_means_revoked() {
        assert_eq!(read_beat(401, br#"{"statusCode":401,"code":"pc_revoked"}"#), BeatResult::Revoked);
        assert_eq!(read_beat(401, b""), BeatResult::Unknown);
        assert_eq!(read_beat(401, br#"{"code":"unauthorized"}"#), BeatResult::Unknown);
        assert_eq!(read_beat(500, b""), BeatResult::Unknown);
        assert_eq!(read_beat(200, b"nope"), BeatResult::Unknown);
        let ok = read_beat(200, br#"{"deviceNo":1,"name":"x","profile":"attendance"}"#);
        assert!(matches!(ok, BeatResult::Alive(b) if b.device_no == 1));
    }

    #[test]
    fn the_minimum_version_fails_open() {
        assert!(read_version(200, br#"{"status":"force","min":"0.3.0"}"#));
        assert!(!read_version(200, br#"{"status":"ok","min":null}"#));
        assert!(!read_version(500, br#"{"status":"force"}"#));
        assert!(!read_version(200, b"<html>"));
    }
}
