//! What a PC did, and what the server said about it. One record per operation, carrying the server's own fields (`OfflineOpSchema`) untouched in `op`: the kind and
//! the body are opaque here. Next to it what the server never needs: the number's sequence, the epoch it was made on, and what the paper said.
//! A record is never edited: the server's answers go to a second log, and the last answer per UUID wins.
use std::collections::HashMap;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};

use super::canon;
use super::crypt::Sealer;
use super::sealed_log::{Log, Repair};
use super::{ErrorCode, StoreError};

/// An operation exactly as the server reads it. `no` is written as null when there is none.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Op {
    pub id: String,
    pub v: u32,
    pub kind: String,
    pub staff_id: u64,
    pub at: String,
    pub offset_ms: i64,
    pub no: Option<String>,
    pub body: Value,
    pub proof: Option<String>,
}

impl Op {
    /// `opHash` in ops.ts: every field but the id and the proof.
    pub fn canonical(&self) -> String {
        let mut m = Map::new();
        m.insert("at".into(), json!(self.at));
        m.insert("body".into(), self.body.clone());
        m.insert("kind".into(), json!(self.kind));
        m.insert("no".into(), json!(self.no));
        m.insert("offsetMs".into(), json!(self.offset_ms));
        m.insert("staffId".into(), json!(self.staff_id));
        m.insert("v".into(), json!(self.v));
        canon::canonical(&Value::Object(m))
    }

    pub fn hash(&self) -> String {
        canon::sha256_hex(&self.canonical())
    }
}

/// One line of the journal.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Record {
    pub op: Op,
    /// The epoch of the snapshot it was made on (`OfflineBatchSchema.epoch`). After a center's reset this says what can no longer apply (§5).
    pub epoch: String,
    pub device_no: u32,
    /// The number's sequence, when it has one.
    pub seq: Option<u64>,
    /// What the paper said, for the list a manager reads when an operation cannot apply.
    pub printed: Option<Value>,
}

/// Where a record is, and what the store needs without opening it again.
#[derive(Debug, Clone)]
pub struct Entry {
    pub id: String,
    pub index: u64,
    pub offset: u64,
    pub total: u32,
    pub epoch: String,
    pub seq: Option<u64>,
}

pub struct Journal {
    pub log: Log,
    pub entries: Vec<Entry>,
    pub by_id: HashMap<String, usize>,
    pub max_seq: u64,
}

fn unreadable(label: &str, index: u64, offset: u64, e: &serde_json::Error) -> StoreError {
    StoreError::new(ErrorCode::Damaged).file(label).detail(format!("record {index} at byte {offset}: {e}"))
}

impl Journal {
    pub fn open(path: &Path, dataset: &str, sealer: &Sealer) -> Result<(Self, Option<Repair>), StoreError> {
        let mut entries = Vec::new();
        let mut by_id = HashMap::new();
        let mut max_seq = 0u64;
        let (log, repair) = Log::open(path, "journal", dataset, sealer, |f| {
            let r: Record = serde_json::from_slice(f.plain).map_err(|e| unreadable("journal", f.index, f.offset, &e))?;
            max_seq = max_seq.max(r.seq.unwrap_or(0));
            by_id.insert(r.op.id.clone(), entries.len());
            entries.push(Entry { id: r.op.id, index: f.index, offset: f.offset, total: f.total, epoch: r.epoch, seq: r.seq });
            Ok(())
        })?;
        Ok((Self { log, entries, by_id, max_seq }, repair))
    }

    pub fn read(&mut self, sealer: &Sealer, at: usize) -> Result<Record, StoreError> {
        let e = &self.entries[at];
        let (index, offset) = (e.index, e.offset);
        let plain = self.log.read(sealer, index, offset, e.total)?;
        serde_json::from_slice(&plain).map_err(|err| unreadable("journal", index, offset, &err))
    }

    pub fn append(&mut self, sealer: &Sealer, record: &Record) -> Result<(), StoreError> {
        let plain = serde_json::to_vec(record).map_err(|e| StoreError::new(ErrorCode::BadOperation).detail(e.to_string()))?;
        let (index, offset, total) = self.log.append(sealer, &plain)?;
        self.max_seq = self.max_seq.max(record.seq.unwrap_or(0));
        self.by_id.insert(record.op.id.clone(), self.entries.len());
        self.entries.push(Entry { id: record.op.id.clone(), index, offset, total, epoch: record.epoch.clone(), seq: record.seq });
        Ok(())
    }
}

/// The server's answer about one operation (`OfflineOpResult`), and when it came.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Ack {
    pub id: String,
    pub state: String,
    pub applied: bool,
    pub reason: Option<String>,
    pub code: Option<String>,
    pub result: Option<Value>,
    #[serde(default)]
    pub received_ms: i64,
}

/// A `retry` means the server recorded nothing: it stays unsent, and is not an answer to keep.
pub const STATE_RETRY: &str = "retry";

pub struct Acks {
    pub log: Log,
    pub by_id: HashMap<String, Ack>,
}

impl Acks {
    pub fn open(path: &Path, dataset: &str, sealer: &Sealer) -> Result<(Self, Option<Repair>), StoreError> {
        let mut by_id = HashMap::new();
        let (log, repair) = Log::open(path, "acks", dataset, sealer, |f| {
            let a: Ack = serde_json::from_slice(f.plain).map_err(|e| unreadable("acks", f.index, f.offset, &e))?;
            by_id.insert(a.id.clone(), a);
            Ok(())
        })?;
        Ok((Self { log, by_id }, repair))
    }

    pub fn append(&mut self, sealer: &Sealer, ack: Ack) -> Result<(), StoreError> {
        let plain = serde_json::to_vec(&ack).map_err(|e| StoreError::new(ErrorCode::BadOperation).detail(e.to_string()))?;
        self.log.append(sealer, &plain)?;
        self.by_id.insert(ack.id.clone(), ack);
        Ok(())
    }
}

/// A frame of `numbers.bin`: the next number is at least this. It is on the disk before the number is used, so a crash burns a number and never reuses one.
#[derive(Debug, Clone, Copy, Serialize, Deserialize)]
pub struct NumberFloor {
    pub next: u64,
}

/// The server's `z.string().uuid()`, without its all-zero and all-one forms, which nothing here makes.
pub fn is_uuid(s: &str) -> bool {
    let b = s.as_bytes();
    b.len() == 36
        && b.iter().enumerate().all(|(i, c)| if matches!(i, 8 | 13 | 18 | 23) { *c == b'-' } else { c.is_ascii_hexdigit() })
        && (b'1'..=b'8').contains(&b[14])
        && matches!(b[19], b'8' | b'9' | b'a' | b'b' | b'A' | b'B')
}

/// A random version 4 UUID.
pub fn new_uuid() -> Result<String, StoreError> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| StoreError::new(ErrorCode::Io).detail(e.to_string()))?;
    b[6] = (b[6] & 0x0f) | 0x40;
    b[8] = (b[8] & 0x3f) | 0x80;
    let hex: String = b.iter().map(|x| format!("{x:02x}")).collect();
    Ok(format!("{}-{}-{}-{}-{}", &hex[..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..]))
}

/// `__proto__` does not survive the server's schema at the top of a body, and a body that reads differently there has a different hash: the proof would fail
/// for an honest operation. Refused here, at any depth, before any number is used.
pub fn body_problem(v: &Value) -> Option<&'static str> {
    match v {
        Value::Array(items) => items.iter().find_map(body_problem),
        Value::Object(map) => {
            if map.contains_key("__proto__") {
                return Some("__proto__ in a body");
            }
            map.values().find_map(body_problem)
        }
        _ => None,
    }
}
