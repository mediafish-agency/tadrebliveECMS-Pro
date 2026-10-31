//! A file of sealed records that only ever grows: the journal, the acks and the numbers.
//!
//!   header: `ECMSLOG1`, nonce, a sealed known text (written whole, atomically, when the file is made): a wrong key says so even on an empty log.
//!   record: length u32, a checksum of the length and the position (4 bytes), nonce, sealed bytes.
//!
//! The checksum is not for security, the seal is: it tells a torn record from a damaged one. What a crash can leave at the end of the file, and is
//! repaired on open: too few bytes for a record, or zeros where the disk grew the file and the data never arrived. Nothing else is explained away: a record
//! that fails its check, in the middle or at the end, stops the open with [`ErrorCode::Damaged`], so a changed byte is never read as «the log ends here».
//! What a repair cuts off goes to a side file first (`journal.torn-<at>-<n>.bin`). It never reported success, so no receipt printed from it.
use std::fs::{File, OpenOptions};
use std::io::{ErrorKind, Read, Seek, SeekFrom, Write};
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use super::crypt::{aad, Sealer, NONCE_LEN, TAG_LEN};
use super::{files, ErrorCode, StoreError};

const MAGIC: &[u8; 8] = b"ECMSLOG1";
const KEY_CHECK: &[u8; 16] = b"ecms-offline-ok!";
pub const HEADER_LEN: usize = MAGIC.len() + NONCE_LEN + KEY_CHECK.len() + TAG_LEN;
/// Length and checksum.
const RECORD_HEAD: usize = 8;
/// One record's sealed bytes. A cut-off length cannot make a reader wait for gigabytes.
pub const MAX_RECORD: usize = 8 * 1024 * 1024;

/// A torn end that was cut off when the log opened.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Repair {
    pub file: String,
    pub at: u64,
    pub bytes: u64,
}

/// One good record as the log opens.
pub struct Frame<'a> {
    pub index: u64,
    pub offset: u64,
    pub total: u32,
    pub plain: &'a [u8],
}

#[cfg(test)]
#[derive(Debug, Clone, Copy)]
pub enum Fail {
    /// The next write stops after this many bytes (a full disk).
    WriteAfter(usize),
    /// The next write lands whole and its flush fails.
    Sync,
}

pub struct Log {
    #[cfg_attr(not(test), allow(dead_code))]
    path: PathBuf,
    label: &'static str,
    dataset: String,
    file: File,
    /// Where the good records end.
    len: u64,
    /// How many there are, and the next one's position.
    count: u64,
    /// A failed write may have left bytes past `len`.
    dirty: bool,
    #[cfg(test)]
    pub fail: Option<Fail>,
    #[cfg(test)]
    pub fail_cleanup: bool,
}

fn checksum(label: &str, index: u64, len: u32) -> [u8; 4] {
    let mut h = Sha256::new();
    h.update(label.as_bytes());
    h.update(index.to_le_bytes());
    h.update(len.to_le_bytes());
    let d = h.finalize();
    [d[0], d[1], d[2], d[3]]
}

fn damaged(label: &str, index: u64, offset: usize) -> StoreError {
    StoreError::new(ErrorCode::Damaged).file(label).detail(format!("record {index} at byte {offset}"))
}

fn new_header(sealer: &Sealer, label: &str, dataset: &str) -> Result<Vec<u8>, StoreError> {
    let (nonce, sealed) = sealer.seal(KEY_CHECK, &aad(dataset, label, u64::MAX))?;
    let mut out = Vec::with_capacity(HEADER_LEN);
    out.extend_from_slice(MAGIC);
    out.extend_from_slice(&nonce);
    out.extend_from_slice(&sealed);
    Ok(out)
}

fn check_header(all: &[u8], sealer: &Sealer, label: &str, dataset: &str) -> Result<(), StoreError> {
    if all.len() < HEADER_LEN || &all[..MAGIC.len()] != MAGIC.as_slice() {
        return Err(StoreError::new(ErrorCode::Damaged).file(label).detail("no header"));
    }
    let nonce = &all[MAGIC.len()..MAGIC.len() + NONCE_LEN];
    match sealer.open(nonce, &all[MAGIC.len() + NONCE_LEN..HEADER_LEN], &aad(dataset, label, u64::MAX)) {
        Some(text) if text.as_slice() == KEY_CHECK.as_slice() => Ok(()),
        _ => Err(StoreError::new(ErrorCode::WrongKey).file(label)),
    }
}

/// Keep what is cut off, under the first free name. Best effort: a full disk must still get its log back.
fn set_aside(path: &Path, at: usize, bytes: &[u8]) {
    for n in 0..1000 {
        let side = path.with_extension(format!("torn-{at}-{n}.bin"));
        match OpenOptions::new().write(true).create_new(true).open(&side) {
            Ok(mut f) => {
                let _ = f.write_all(bytes);
                let _ = f.sync_all();
                return;
            }
            Err(e) if e.kind() == ErrorKind::AlreadyExists => continue,
            Err(_) => return,
        }
    }
}

impl Log {
    /// Read every record through `visit`, repair a torn end, and be ready to append. A log that is not there is made.
    pub fn open(
        path: &Path,
        label: &'static str,
        dataset: &str,
        sealer: &Sealer,
        mut visit: impl FnMut(Frame<'_>) -> Result<(), StoreError>,
    ) -> Result<(Self, Option<Repair>), StoreError> {
        let io = |e: std::io::Error| StoreError::io(label, &e);
        if !path.exists() {
            files::write_atomic(path, &new_header(sealer, label, dataset)?).map_err(io)?;
        }
        let mut file = OpenOptions::new().read(true).write(true).open(path).map_err(io)?;
        let mut all = Vec::new();
        file.read_to_end(&mut all).map_err(io)?;
        check_header(&all, sealer, label, dataset)?;

        let mut offset = HEADER_LEN;
        let mut index = 0u64;
        let torn_at = loop {
            let rest = &all[offset..];
            if rest.is_empty() {
                break None;
            }
            if rest.len() < RECORD_HEAD {
                break Some(offset);
            }
            let len = u32::from_le_bytes([rest[0], rest[1], rest[2], rest[3]]);
            if rest[4..RECORD_HEAD] != checksum(label, index, len) {
                // only the start of the head arrived, or none of it: nothing after it did either
                if rest[RECORD_HEAD..].iter().all(|b| *b == 0) {
                    break Some(offset);
                }
                return Err(damaged(label, index, offset));
            }
            let sealed_len = len as usize;
            if !(TAG_LEN..=MAX_RECORD).contains(&sealed_len) {
                return Err(damaged(label, index, offset));
            }
            let total = RECORD_HEAD + NONCE_LEN + sealed_len;
            if rest.len() < total {
                break Some(offset);
            }
            let sealed = &rest[RECORD_HEAD + NONCE_LEN..total];
            match sealer.open(&rest[RECORD_HEAD..RECORD_HEAD + NONCE_LEN], sealed, &aad(dataset, label, index)) {
                Some(plain) => {
                    visit(Frame { index, offset: offset as u64, total: total as u32, plain: &plain })?;
                    offset += total;
                    index += 1;
                }
                // the file grew and the end of the data never arrived
                None if rest.len() == total && sealed[sealed_len - TAG_LEN..].iter().all(|b| *b == 0) => break Some(offset),
                None => return Err(damaged(label, index, offset)),
            }
        };
        let repair = match torn_at {
            None => None,
            Some(at) => {
                set_aside(path, at, &all[at..]);
                file.set_len(at as u64).map_err(io)?;
                file.sync_all().map_err(io)?;
                Some(Repair { file: label.to_owned(), at: at as u64, bytes: (all.len() - at) as u64 })
            }
        };
        let log = Self {
            path: path.to_owned(),
            label,
            dataset: dataset.to_owned(),
            file,
            len: offset as u64,
            count: index,
            dirty: false,
            #[cfg(test)]
            fail: None,
            #[cfg(test)]
            fail_cleanup: false,
        };
        Ok((log, repair))
    }

    #[cfg(test)]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// Cut off what a failed write left, before anything else is written after it.
    fn clean_tail(&mut self) -> std::io::Result<()> {
        if !self.dirty {
            return Ok(());
        }
        #[cfg(test)]
        {
            if std::mem::take(&mut self.fail_cleanup) {
                return Err(std::io::Error::other("cleanup failed (test)"));
            }
        }
        self.file.set_len(self.len)?;
        self.file.sync_all()?;
        self.dirty = false;
        Ok(())
    }

    fn write_and_flush(&mut self, bytes: &[u8]) -> std::io::Result<()> {
        self.file.seek(SeekFrom::Start(self.len))?;
        #[cfg(test)]
        {
            match self.fail.take() {
                Some(Fail::WriteAfter(n)) => {
                    self.file.write_all(&bytes[..n.min(bytes.len())])?;
                    return Err(std::io::Error::other("the disk is full (test)"));
                }
                Some(Fail::Sync) => {
                    self.file.write_all(bytes)?;
                    return Err(std::io::Error::other("the flush failed (test)"));
                }
                None => {}
            }
        }
        self.file.write_all(bytes)?;
        self.file.sync_all()
    }

    /// Returns after the record is flushed: `(position, offset, total bytes)`. An error leaves the log as it was, or, if even the cleanup failed, cleans up
    /// before the next write; what is on the disk then is what the next open repairs.
    pub fn append(&mut self, sealer: &Sealer, plain: &[u8]) -> Result<(u64, u64, u32), StoreError> {
        let sealed_len = plain.len() + TAG_LEN;
        if sealed_len > MAX_RECORD {
            return Err(StoreError::new(ErrorCode::BadOperation).file(self.label).detail("too large"));
        }
        self.clean_tail().map_err(|e| StoreError::io(self.label, &e))?;
        let index = self.count;
        let (nonce, sealed) = sealer.seal(plain, &aad(&self.dataset, self.label, index))?;
        let len = sealed_len as u32;
        let mut record = Vec::with_capacity(RECORD_HEAD + NONCE_LEN + sealed_len);
        record.extend_from_slice(&len.to_le_bytes());
        record.extend_from_slice(&checksum(self.label, index, len));
        record.extend_from_slice(&nonce);
        record.extend_from_slice(&sealed);
        if let Err(e) = self.write_and_flush(&record) {
            self.dirty = true;
            let _ = self.clean_tail();
            return Err(StoreError::io(self.label, &e));
        }
        let at = self.len;
        self.len += record.len() as u64;
        self.count += 1;
        Ok((index, at, record.len() as u32))
    }

    /// One record again, checked again.
    pub fn read(&mut self, sealer: &Sealer, index: u64, offset: u64, total: u32) -> Result<Vec<u8>, StoreError> {
        let label = self.label;
        let io = |e: std::io::Error| StoreError::io(label, &e);
        let mut buf = vec![0u8; total as usize];
        self.file.seek(SeekFrom::Start(offset)).map_err(io)?;
        self.file.read_exact(&mut buf).map_err(io)?;
        if buf.len() < RECORD_HEAD + NONCE_LEN + TAG_LEN {
            return Err(damaged(label, index, offset as usize));
        }
        sealer
            .open(&buf[RECORD_HEAD..RECORD_HEAD + NONCE_LEN], &buf[RECORD_HEAD + NONCE_LEN..], &aad(&self.dataset, label, index))
            .ok_or_else(|| damaged(label, index, offset as usize))
    }
}
