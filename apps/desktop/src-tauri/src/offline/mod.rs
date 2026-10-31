//! The reception's local store (docs/DESKTOP-OFFLINE-PLAN.md §3, §5, step O2): what a PC keeps so the reception works with no connection, and
//! holds until the server has it. Rust owns all of it: center pages never see it, and the bundled reception page reaches it only through ipc.rs.
//!
//! * One data set per center and device identity, in `%USERPROFILE%\ECMS-Pro-Data\d<device>~<host>`, a folder an MSIX uninstall leaves alone (§8).
//! * `key.bin`: a random AES-256 key, wrapped by DPAPI for this Windows user (crypt.rs). Another program of that user can read it (README, the token):
//!   this protects a copied file. A lost or unreadable key stops the store with an error: it never makes a new journal over an old one.
//! * `journal.bin`: append-only, one sealed record per operation (journal.rs). `append` returns after the record is flushed to disk, and only then does a
//!   receipt print. `acks.bin`: the server's answers, kept apart, so a journal record is never edited. `numbers.bin`: the temporary numbers handed out.
//! * `snapshot.bin`, `lockout.bin`, `state.bin`: replaced whole and atomically (files.rs), and only ever by something good.
//! * Nothing here deletes a data set or a record. What a crash tore off the end of a log is moved to a side file (sealed_log.rs), and is still there.
//! * An operation's kind and body are opaque JSON here: the server decides what they mean, and they can change without touching this store.
//!
//! Formats that must match the server are pinned by `vectors.json`, generated from the server's code (scripts/test/desktop-offline-vectors.spec.ts).
pub mod canon;
mod crypt;
mod files;
pub mod ipc;
pub mod journal;
pub mod pin;
mod sealed_log;
pub mod snapshot;
pub mod store;
#[cfg(test)]
mod tests;

use std::path::PathBuf;

use serde::Serialize;

const DATA_FOLDER: &str = "ECMS-Pro-Data";

/// `OFFLINE_OP_VERSION` in `@ecms/shared` desktop-offline.ts: the shape of the operations this app writes.
pub const OP_VERSION: u32 = 1;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ErrorCode {
    /// No center is open or saved.
    NoCenter,
    /// This PC has no approval for the center and no data set of it.
    NotApproved,
    /// Approved, but nothing was ever downloaded here.
    NoData,
    /// Another running copy of the app holds this data set.
    Busy,
    /// Data exists, and its key file is gone. Nothing is started over it.
    KeyLost,
    /// The key file is there and this Windows user cannot unwrap it.
    KeyUnreadable,
    /// The key opens, and it is not the one these files were written with.
    WrongKey,
    /// A key and other files exist, and the journal is gone.
    JournalLost,
    /// A record or a file failed its check: tampered, or the disk damaged it. Never treated as empty.
    Damaged,
    /// The disk refused: full, read-only, or a write that failed.
    Io,
    NoSnapshot,
    NotSignedIn,
    PinInvalid,
    PinWrong,
    PinLocked,
    StaffUnknown,
    BadOperation,
    /// This UUID was already used for another operation.
    IdConflict,
    /// Asked from anything but the bundled reception page.
    NotThisPage,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoreError {
    pub code: ErrorCode,
    /// Which file of the data set.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub file: Option<String>,
    /// Technical detail for logs and the "details" disclosure. Never a PIN or a key.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
    /// [`ErrorCode::PinLocked`] and a wrong PIN that locked: Unix milliseconds.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub locked_until: Option<i64>,
    /// [`ErrorCode::PinWrong`]: tries left before a lock.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tries_left: Option<u32>,
}

impl StoreError {
    pub fn new(code: ErrorCode) -> Self {
        Self { code, file: None, detail: None, locked_until: None, tries_left: None }
    }
    pub fn file(mut self, file: &str) -> Self {
        self.file = Some(file.to_owned());
        self
    }
    pub fn detail(mut self, detail: impl Into<String>) -> Self {
        self.detail = Some(detail.into());
        self
    }
    pub(crate) fn io(file: &str, e: &std::io::Error) -> Self {
        Self::new(ErrorCode::Io).file(file).detail(e.to_string())
    }
}

/// `%USERPROFILE%\ECMS-Pro-Data`: measured in O0 to survive an MSIX uninstall on a normal account.
pub fn data_root() -> Result<PathBuf, StoreError> {
    #[cfg(windows)]
    let home = std::env::var_os("USERPROFILE");
    #[cfg(not(windows))]
    let home = std::env::var_os("HOME");
    home.filter(|h| !h.is_empty())
        .map(|h| PathBuf::from(h).join(DATA_FOLDER))
        .ok_or_else(|| StoreError::new(ErrorCode::Io).detail("no user profile folder"))
}

pub fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

fn days_from_civil(y: i64, m: u32, d: u32) -> i64 {
    let y = if m <= 2 { y - 1 } else { y };
    let era = y.div_euclid(400);
    let yoe = y.rem_euclid(400);
    let mp = (i64::from(m) + 9) % 12;
    let doy = (153 * mp + 2) / 5 + i64::from(d) - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (yoe + era * 400 + i64::from(m <= 2), m, d)
}

/// `Date.prototype.toISOString`: `2026-10-31T10:11:12.345Z`, which `OfflineOpSchema.at` accepts.
pub fn iso_ms(ms: i64) -> String {
    let (y, m, d) = civil_from_days(ms.div_euclid(86_400_000));
    let t = ms.rem_euclid(86_400_000);
    format!("{y:04}-{m:02}-{d:02}T{:02}:{:02}:{:02}.{:03}Z", t / 3_600_000, t / 60_000 % 60, t / 1000 % 60, t % 1000)
}

/// What the server's clock writes: `YYYY-MM-DDTHH:MM:SS[.fff]Z`, or with an offset. Anything else is None.
pub fn parse_iso_ms(s: &str) -> Option<i64> {
    let b = s.as_bytes();
    if !s.is_ascii() || b.len() < 20 || b[4] != b'-' || b[7] != b'-' || b[10] != b'T' || b[13] != b':' || b[16] != b':' {
        return None;
    }
    let num = |r: std::ops::Range<usize>| -> Option<i64> {
        let t = s.get(r)?;
        if t.is_empty() || !t.bytes().all(|c| c.is_ascii_digit()) {
            return None;
        }
        t.parse().ok()
    };
    let (y, mo, d, h, mi, sec) = (num(0..4)?, num(5..7)?, num(8..10)?, num(11..13)?, num(14..16)?, num(17..19)?);
    if !(1..=12).contains(&mo) || !(1..=31).contains(&d) || h > 23 || mi > 59 || sec > 60 {
        return None;
    }
    let mut at = 19;
    let mut millis = 0;
    if b[at] == b'.' {
        let start = at + 1;
        at = start;
        while at < b.len() && b[at].is_ascii_digit() {
            at += 1;
        }
        if at == start {
            return None;
        }
        let first = &s[start..at.min(start + 3)];
        millis = first.parse::<i64>().ok()? * 10_i64.pow(3 - first.len() as u32);
    }
    let offset = match *b.get(at)? {
        b'Z' if at + 1 == b.len() => 0,
        sign @ (b'+' | b'-') if at + 6 == b.len() && b[at + 3] == b':' => {
            let minutes = num(at + 1..at + 3)? * 60 + num(at + 4..at + 6)?;
            if sign == b'+' {
                minutes
            } else {
                -minutes
            }
        }
        _ => return None,
    };
    let days = days_from_civil(y, mo as u32, d as u32);
    Some((days * 86_400 + h * 3600 + mi * 60 + sec - offset * 60) * 1000 + millis)
}
