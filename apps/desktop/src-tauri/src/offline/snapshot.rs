//! The center's data as of its last download (`OfflineSnapshot` in `@ecms/shared`, `GET` `OFFLINE_PATHS.snapshot`): fetched with the PC's token from Rust, and read
//! here only as far as the store needs (the epoch, the time, the device, the PIN checks). The rest stays opaque JSON for the page, without the PIN checks.
//! The server always sends gzip, whatever was asked: the shell's client does not unpack by itself, so this does, and takes plain JSON just as well.
//! An answer that is not whole never gets near the old file: the size, gzip's own checksum and the JSON all have to hold first.
use std::io::Read;
use std::path::Path;
use std::time::Duration;

use serde::Serialize;
use serde_json::Value;

use super::crypt::Sealer;
use super::{files, now_ms, parse_iso_ms, ErrorCode, StoreError};

/// `OFFLINE_PATHS.snapshot`.
pub const SNAPSHOT_PATH: &str = "/api/desktop/pc/offline/snapshot";
/// The largest center the server serves is 50,000 students (`snapshotStudentsMax`), about 45 MB of JSON at the size measured in §9.
const MAX_GZIP: usize = 64 * 1024 * 1024;
const MAX_JSON: usize = 256 * 1024 * 1024;
const TIMEOUT: Duration = Duration::from_secs(180);
const OFFSET_MAX_MS: i64 = 100 * 365 * 86_400_000;

/// What the store reads of a snapshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Head {
    pub epoch: String,
    pub generated_at: String,
    pub generated_ms: i64,
    pub today: String,
    pub device_no: u32,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StaffCheck {
    pub id: u64,
    pub name: String,
    pub verifier: String,
}

/// A snapshot in memory: its head, the PIN checks, and what the page may read.
#[derive(Debug, Clone)]
pub struct Loaded {
    pub head: Head,
    pub staff: Vec<StaffCheck>,
    /// The whole JSON, with every `pinVerifier` taken out.
    pub page: String,
    pub offset_ms: i64,
    pub fetched_ms: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SnapshotInfo {
    pub epoch: String,
    /// «البيانات حتى»: when the server made it.
    pub data_as_of: String,
    pub today: String,
    pub fetched_at: String,
    pub offset_ms: i64,
    pub device_no: u32,
}

impl Loaded {
    pub fn info(&self) -> SnapshotInfo {
        SnapshotInfo {
            epoch: self.head.epoch.clone(),
            data_as_of: self.head.generated_at.clone(),
            today: self.head.today.clone(),
            fetched_at: super::iso_ms(self.fetched_ms),
            offset_ms: self.offset_ms,
            device_no: self.head.device_no,
        }
    }
}

/// Read the JSON, check what must be there, and take the PIN checks out of the page's copy.
pub fn digest(raw: &[u8], offset_ms: i64, fetched_ms: i64) -> Result<Loaded, String> {
    let mut v: Value = serde_json::from_slice(raw).map_err(|e| format!("not JSON: {e}"))?;
    let text = |v: &Value, key: &str| -> Result<String, String> {
        v.get(key).and_then(Value::as_str).map(str::to_owned).ok_or_else(|| format!("no {key}"))
    };
    let epoch = text(&v, "epoch")?;
    if !super::journal::is_uuid(&epoch) {
        return Err("the epoch is not a UUID".into());
    }
    let generated_at = text(&v, "generatedAt")?;
    let generated_ms = parse_iso_ms(&generated_at).ok_or("generatedAt is not a time")?;
    let today = text(&v, "today")?;
    let device_no = v.pointer("/device/deviceNo").and_then(Value::as_u64).and_then(|n| u32::try_from(n).ok()).ok_or("no deviceNo")?;
    if !v.get("center").is_some_and(Value::is_object) || !v.get("students").is_some_and(Value::is_array) {
        return Err("no center or students".into());
    }
    let list = v.get_mut("staff").and_then(Value::as_array_mut).ok_or("no staff")?;
    let mut staff = Vec::with_capacity(list.len());
    for s in list.iter_mut() {
        let id = s.get("id").and_then(Value::as_u64).ok_or("a staff member with no id")?;
        let name = text(s, "name")?;
        let obj = s.as_object_mut().ok_or("a staff member that is not an object")?;
        let verifier = match obj.remove("pinVerifier") {
            Some(Value::String(check)) => check,
            _ => return Err("a staff member with no check".into()),
        };
        staff.push(StaffCheck { id, name, verifier });
    }
    let page = serde_json::to_string(&v).map_err(|e| e.to_string())?;
    Ok(Loaded { head: Head { epoch, generated_at, generated_ms, today, device_no }, staff, page, offset_ms, fetched_ms })
}

/// gzip with its checksum checked, and a limit, so a small file cannot fill the memory.
pub fn gunzip(gz: &[u8], limit: usize) -> Result<Vec<u8>, String> {
    let mut out = Vec::new();
    flate2::read::GzDecoder::new(gz).take(limit as u64 + 1).read_to_end(&mut out).map_err(|e| format!("gzip: {e}"))?;
    if out.len() > limit {
        return Err("larger than a snapshot can be".into());
    }
    Ok(out)
}

/// A good download, before the store decides whether to keep it.
#[derive(Debug, Clone)]
pub struct Downloaded {
    pub raw: Vec<u8>,
    pub loaded: Loaded,
}

/// How a download ended. Only `Good` can change the store's data.
#[derive(Debug, Clone)]
pub enum Answer {
    Good(Box<Downloaded>),
    /// 401 `pc_revoked`: the server does not know this token, or took it back.
    Revoked,
    /// Another 401, a 403: said, kept, and nothing changes. A proxy can answer these too.
    Refused { status: u16, code: Option<String> },
    /// 423: a suspended center's snapshot stays closed.
    Suspended,
    /// 413 `offline_snapshot_too_large`.
    TooLarge,
    /// 429: `snapshotPerMin`.
    RateLimited,
    /// 404, 5xx: not now.
    Unavailable { status: u16 },
    /// No answer, or the connection dropped before the headers.
    Offline { detail: String },
    /// A 200 that is cut off or does not read, or an answer nobody expects.
    Bad { status: u16, detail: String },
}

fn error_code(body: &[u8]) -> Option<String> {
    serde_json::from_slice::<Value>(body).ok()?.get("code")?.as_str().map(str::to_owned)
}

/// An answer → what it means. `asked_ms`: when the request left. `generatedAt` is taken close to then, and a slow build or download must not count as the PC's clock being late.
pub fn read_answer(status: u16, body: &[u8], asked_ms: i64, received_ms: i64) -> Answer {
    match status {
        200 => {
            let decoded = if body.starts_with(&[0x1f, 0x8b]) {
                gunzip(body, MAX_JSON)
            } else if body.len() > MAX_JSON {
                Err("larger than a snapshot can be".into())
            } else {
                Ok(body.to_vec())
            };
            let raw = match decoded {
                Ok(raw) => raw,
                Err(detail) => return Answer::Bad { status, detail },
            };
            // the offset is filled in below, once the server's time is known
            let mut loaded = match digest(&raw, 0, received_ms) {
                Ok(l) => l,
                Err(detail) => return Answer::Bad { status, detail },
            };
            loaded.offset_ms = (loaded.head.generated_ms - asked_ms).clamp(-OFFSET_MAX_MS, OFFSET_MAX_MS);
            Answer::Good(Box::new(Downloaded { raw, loaded }))
        }
        401 => match error_code(body) {
            Some(code) if code == "pc_revoked" => Answer::Revoked,
            code => Answer::Refused { status, code },
        },
        403 => Answer::Refused { status, code: error_code(body) },
        413 => Answer::TooLarge,
        423 => Answer::Suspended,
        429 => Answer::RateLimited,
        404 | 500..=599 => Answer::Unavailable { status },
        _ => Answer::Bad { status, detail: format!("HTTP {status}") },
    }
}

/// `base`: `https://<host>`. Every call is from Rust, with the token, and no cookie (pc.rs).
pub async fn download(client: &reqwest::Client, base: &str, token: &str) -> Answer {
    let asked_ms = now_ms();
    let sent = client
        .get(format!("{base}{SNAPSHOT_PATH}"))
        .bearer_auth(token)
        .header(reqwest::header::ACCEPT, "application/json")
        .timeout(TIMEOUT)
        .send()
        .await;
    let mut resp = match sent {
        Ok(r) => r,
        Err(e) => return Answer::Offline { detail: e.to_string() },
    };
    let status = resp.status().as_u16();
    let mut body = Vec::new();
    loop {
        match resp.chunk().await {
            Ok(Some(chunk)) => {
                body.extend_from_slice(&chunk);
                if body.len() > MAX_GZIP {
                    return Answer::Bad { status, detail: "larger than a snapshot can be".into() };
                }
            }
            Ok(None) => break,
            Err(e) => return Answer::Bad { status, detail: format!("cut off: {e}") },
        }
    }
    read_answer(status, &body, asked_ms, now_ms())
}

fn aad(dataset: &str) -> Vec<u8> {
    super::crypt::aad(dataset, "snapshot", 0)
}

/// Replace `snapshot.bin` whole: offset, time, then the server's JSON, sealed as one.
pub fn write_file(path: &Path, dataset: &str, sealer: &Sealer, d: &Downloaded) -> Result<(), StoreError> {
    let mut plain = Vec::with_capacity(16 + d.raw.len());
    plain.extend_from_slice(&d.loaded.offset_ms.to_le_bytes());
    plain.extend_from_slice(&d.loaded.fetched_ms.to_le_bytes());
    plain.extend_from_slice(&d.raw);
    let blob = sealer.seal_blob(&plain, &aad(dataset))?;
    files::write_atomic(path, &blob).map_err(|e| StoreError::io("snapshot", &e))
}

/// None when there is no file. Anything that fails its check is an error, never «no snapshot».
pub fn read_file(path: &Path, dataset: &str, sealer: &Sealer) -> Result<Option<Loaded>, StoreError> {
    let blob = match std::fs::read(path) {
        Ok(b) => b,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(StoreError::io("snapshot", &e)),
    };
    let damaged = |detail: String| StoreError::new(ErrorCode::Damaged).file("snapshot").detail(detail);
    let plain = sealer.open_blob(&blob, &aad(dataset)).ok_or_else(|| damaged("failed its check".into()))?;
    if plain.len() < 16 {
        return Err(damaged("too short".into()));
    }
    let word = |r: std::ops::Range<usize>| i64::from_le_bytes(plain[r].try_into().expect("8 bytes"));
    digest(&plain[16..], word(0..8), word(8..16)).map(Some).map_err(damaged)
}
