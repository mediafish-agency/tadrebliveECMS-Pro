//! Who is working: the staff member's PIN against the snapshot's check (pins.ts `snapshotVerifier`, `pinKey`), and how many wrong tries this PC allows.
//! The PIN goes straight into scrypt and is never kept or logged. The key lives in memory while someone is signed in and is wiped when they leave.
//!
//! The lockout says who is at the desk, and slows a person at the keyboard. It cannot stop someone who has the file and the Windows user (§5): they can guess
//! outside the app. A try is counted on the disk before it is checked, so killing the app in the middle of one gains nothing. A clock moved forward does get
//! past a running lock, which an offline PC cannot tell from time passing; the count stays, so each further wrong try locks at once.
use std::collections::BTreeMap;

use base64::Engine;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use zeroize::Zeroizing;

pub const PIN_MIN: usize = 4;
pub const PIN_MAX: usize = 6;
/// Wrong tries before the first lock.
pub const FREE_TRIES: u32 = 5;
pub const FIRST_LOCK_MS: i64 = 60_000;
pub const LONGEST_LOCK_MS: i64 = 30 * 60_000;
/// pins.ts `MAX_MEM`: what the server's own check allows.
const MAX_MEM: u64 = 256 * 1024 * 1024;

/// `OFFLINE_PIN_RE`: `^\d{4,6}$`, ASCII digits.
pub fn pin_shape_ok(pin: &str) -> bool {
    (PIN_MIN..=PIN_MAX).contains(&pin.len()) && pin.bytes().all(|b| b.is_ascii_digit())
}

/// `scrypt$N$r$p$<salt>$<check>`, read from the string: the parameters travel with it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Verifier {
    log_n: u8,
    r: u32,
    p: u32,
    salt: Vec<u8>,
    check: Vec<u8>,
}

/// pins.ts `checkOf`.
pub fn check_of(key: &[u8; 32]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(b"ecms-offline-pin-check:");
    h.update(key);
    h.finalize().into()
}

/// The server's `timingSafeEqual`.
fn same(a: &[u8], b: &[u8]) -> bool {
    a.len() == b.len() && a.iter().zip(b).fold(0u8, |acc, (x, y)| acc | (x ^ y)) == 0
}

impl Verifier {
    pub fn parse(s: &str) -> Result<Self, String> {
        let parts: Vec<&str> = s.split('$').collect();
        let [kind, n, r, p, salt, check] = parts.as_slice() else { return Err("not a verifier".into()) };
        if *kind != "scrypt" {
            return Err("unknown kind".into());
        }
        let n: u64 = n.parse().map_err(|_| "bad N".to_owned())?;
        let r: u32 = r.parse().map_err(|_| "bad r".to_owned())?;
        let p: u32 = p.parse().map_err(|_| "bad p".to_owned())?;
        if n < 2 || !n.is_power_of_two() || r == 0 || p == 0 || 128u64.saturating_mul(n).saturating_mul(u64::from(r)) > MAX_MEM {
            return Err("scrypt parameters out of range".into());
        }
        let b64 = base64::engine::general_purpose::STANDARD;
        let salt = b64.decode(salt).map_err(|_| "bad salt".to_owned())?;
        let check = b64.decode(check).map_err(|_| "bad check".to_owned())?;
        if check.len() != 32 {
            return Err("bad check".into());
        }
        Ok(Self { log_n: n.trailing_zeros() as u8, r, p, salt, check })
    }

    /// The key of this PIN. It takes a noticeable moment, so callers run it away from the lock and the UI.
    pub fn derive(&self, pin: &str) -> Result<Zeroizing<[u8; 32]>, String> {
        let params = scrypt::Params::new(self.log_n, self.r, self.p, 32).map_err(|e| e.to_string())?;
        let mut key = Zeroizing::new([0u8; 32]);
        scrypt::scrypt(pin.as_bytes(), &self.salt, &params, &mut *key).map_err(|e| e.to_string())?;
        Ok(key)
    }

    pub fn accepts(&self, key: &[u8; 32]) -> bool {
        same(&check_of(key), &self.check)
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Tries {
    pub fails: u32,
    pub until: i64,
}

/// Saved in `lockout.bin`, so a restart does not forgive anything.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Lockout {
    pub staff: BTreeMap<u64, Tries>,
    /// Everyone: the file failed its check, so its counts cannot be known and are not forgiven.
    pub everyone_until: i64,
}

impl Lockout {
    /// What a damaged file becomes: nobody for the longest lock, then the desk works again. It is not read as «no wrong tries».
    pub fn after_damage(now: i64) -> Self {
        Self { staff: BTreeMap::new(), everyone_until: now + LONGEST_LOCK_MS }
    }

    /// A clock set back must not stretch a lock for years.
    fn clamp(until: &mut i64, now: i64) {
        if *until > now + LONGEST_LOCK_MS {
            *until = now + LONGEST_LOCK_MS;
        }
    }

    /// When this person may try again; None = now.
    pub fn locked_until(&mut self, staff: u64, now: i64) -> Option<i64> {
        Self::clamp(&mut self.everyone_until, now);
        let mut until = self.everyone_until;
        if let Some(t) = self.staff.get_mut(&staff) {
            Self::clamp(&mut t.until, now);
            until = until.max(t.until);
        }
        (until > now).then_some(until)
    }

    /// Count a try before it is checked.
    pub fn begin(&mut self, staff: u64) {
        self.staff.entry(staff).or_default().fails += 1;
    }

    /// It was wrong: `(locked until, tries left)`.
    pub fn wrong(&mut self, staff: u64, now: i64) -> (Option<i64>, u32) {
        let t = self.staff.entry(staff).or_default();
        if t.fails < FREE_TRIES {
            return (None, FREE_TRIES - t.fails);
        }
        let doublings = (t.fails - FREE_TRIES).min(10);
        let lock = (FIRST_LOCK_MS << doublings).min(LONGEST_LOCK_MS);
        t.until = now + lock;
        (Some(t.until), 0)
    }

    pub fn right(&mut self, staff: u64) {
        self.staff.remove(&staff);
    }
}

/// Who is signed in. The key is wiped when this is dropped: at sign-out, a new sign-in, another center, or when the app closes.
pub struct Session {
    pub staff_id: u64,
    pub name: String,
    /// The snapshot's check they signed in against: a new PIN set online ends the session at the next snapshot.
    pub verifier: String,
    pub key: Zeroizing<[u8; 32]>,
}
