//! The data set's key and its seals: AES-256-GCM with a fresh random nonce per seal, the same ring the TLS client already uses. The additional data names
//! the data set, the file and the position, so a record cannot be moved to another place, another file or another center's folder and still open.
use std::path::Path;

use ring::aead::{Aad, LessSafeKey, Nonce, UnboundKey, AES_256_GCM};
use zeroize::Zeroizing;

use super::{files, ErrorCode, StoreError};

pub const NONCE_LEN: usize = 12;
pub const TAG_LEN: usize = 16;
const KEY_MAGIC: &[u8; 8] = b"ECMSKEY1";

pub struct Sealer(LessSafeKey);

impl Sealer {
    pub fn new(key: &[u8; 32]) -> Self {
        Self(LessSafeKey::new(UnboundKey::new(&AES_256_GCM, key).expect("a 32-byte key")))
    }

    pub fn seal(&self, plain: &[u8], aad: &[u8]) -> Result<([u8; NONCE_LEN], Vec<u8>), StoreError> {
        let mut nonce = [0u8; NONCE_LEN];
        getrandom::fill(&mut nonce).map_err(|e| StoreError::new(ErrorCode::Io).detail(e.to_string()))?;
        let mut sealed = Vec::with_capacity(plain.len() + TAG_LEN);
        sealed.extend_from_slice(plain);
        self.0
            .seal_in_place_append_tag(Nonce::assume_unique_for_key(nonce), Aad::from(aad), &mut sealed)
            .map_err(|_| StoreError::new(ErrorCode::Io).detail("could not seal"))?;
        Ok((nonce, sealed))
    }

    /// None when the key is wrong or a byte changed.
    pub fn open(&self, nonce: &[u8], sealed: &[u8], aad: &[u8]) -> Option<Vec<u8>> {
        let nonce = Nonce::try_assume_unique_for_key(nonce).ok()?;
        let mut buf = sealed.to_vec();
        let n = self.0.open_in_place(nonce, Aad::from(aad), &mut buf).ok()?.len();
        buf.truncate(n);
        Some(buf)
    }

    /// A whole file: nonce, then the sealed bytes.
    pub fn seal_blob(&self, plain: &[u8], aad: &[u8]) -> Result<Vec<u8>, StoreError> {
        let (nonce, sealed) = self.seal(plain, aad)?;
        let mut out = Vec::with_capacity(NONCE_LEN + sealed.len());
        out.extend_from_slice(&nonce);
        out.extend_from_slice(&sealed);
        Ok(out)
    }

    pub fn open_blob(&self, blob: &[u8], aad: &[u8]) -> Option<Vec<u8>> {
        if blob.len() < NONCE_LEN + TAG_LEN {
            return None;
        }
        self.open(&blob[..NONCE_LEN], &blob[NONCE_LEN..], aad)
    }
}

/// What a seal is bound to.
pub fn aad(dataset: &str, label: &str, index: u64) -> Vec<u8> {
    let mut out = Vec::with_capacity(dataset.len() + label.len() + 24);
    out.extend_from_slice(b"ecms-offline\0");
    out.extend_from_slice(dataset.as_bytes());
    out.push(0);
    out.extend_from_slice(label.as_bytes());
    out.push(0);
    out.extend_from_slice(&index.to_le_bytes());
    out
}

#[cfg(windows)]
fn wrap(key: &[u8]) -> Result<Vec<u8>, String> {
    crate::win::dpapi_protect(key)
}

#[cfg(windows)]
fn unwrap(blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    crate::win::dpapi_unprotect(blob).map(Zeroizing::new)
}

// macOS and Linux are not shipped by default: as in secure.rs, a file only this user can read
#[cfg(not(windows))]
fn wrap(key: &[u8]) -> Result<Vec<u8>, String> {
    Ok(key.to_vec())
}

#[cfg(not(windows))]
fn unwrap(blob: &[u8]) -> Result<Zeroizing<Vec<u8>>, String> {
    Ok(Zeroizing::new(blob.to_vec()))
}

pub fn create_key(path: &Path) -> Result<Zeroizing<[u8; 32]>, StoreError> {
    let mut key = Zeroizing::new([0u8; 32]);
    getrandom::fill(&mut *key).map_err(|e| StoreError::new(ErrorCode::Io).detail(e.to_string()))?;
    write_key(path, &key)?;
    Ok(key)
}

pub fn write_key(path: &Path, key: &[u8; 32]) -> Result<(), StoreError> {
    let wrapped = wrap(key).map_err(|e| StoreError::new(ErrorCode::KeyUnreadable).file("key").detail(e))?;
    let mut bytes = KEY_MAGIC.to_vec();
    bytes.extend_from_slice(&wrapped);
    files::write_atomic(path, &bytes).map_err(|e| StoreError::io("key", &e))
}

pub fn read_key(path: &Path) -> Result<Zeroizing<[u8; 32]>, StoreError> {
    let unreadable = |detail: &str| StoreError::new(ErrorCode::KeyUnreadable).file("key").detail(detail);
    let bytes = std::fs::read(path).map_err(|e| StoreError::io("key", &e))?;
    let blob = bytes.strip_prefix(KEY_MAGIC.as_slice()).ok_or_else(|| unreadable("not a key file"))?;
    let plain = unwrap(blob).map_err(|e| StoreError::new(ErrorCode::KeyUnreadable).file("key").detail(e))?;
    let mut key = Zeroizing::new([0u8; 32]);
    if plain.len() != key.len() {
        return Err(unreadable("not 32 bytes"));
    }
    key.copy_from_slice(&plain);
    Ok(key)
}
