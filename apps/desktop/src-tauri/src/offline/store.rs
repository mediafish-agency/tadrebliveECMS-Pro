//! One data set: a center and a device identity. It takes the folder's lock, opens everything, and is the one writer behind ipc.rs's Mutex. Times are passed in, so a
//! restart and a lock's end can be tested.
use std::fs::{self, File};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use zeroize::Zeroizing;

use super::crypt::{self, Sealer};
use super::journal::{self, Ack, Acks, Journal, NumberFloor, Op, Record};
use super::pin::{self, Lockout, Session, Verifier};
use super::sealed_log::{Log, Repair, MAX_RECORD};
use super::snapshot::{self, Answer, Downloaded, Loaded, SnapshotInfo};
use super::{canon, files, iso_ms, parse_iso_ms, ErrorCode, StoreError, OP_VERSION};

const KEY: &str = "key.bin";
const JOURNAL: &str = "journal.bin";
const ACKS: &str = "acks.bin";
const NUMBERS: &str = "numbers.bin";
const SNAPSHOT: &str = "snapshot.bin";
const LOCKOUT: &str = "lockout.bin";
const STATE: &str = "state.bin";
#[cfg(windows)]
const LOCK: &str = "lock";
/// The largest `\d{1,9}` a number can carry (`OFFLINE_NO_RE`).
const DEVICE_MAX: u32 = 999_999_999;

/// Whose data this is. Another center or another device number is another folder, so nothing of one can reach the other.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Identity {
    pub host: String,
    pub device_no: u32,
}

impl Identity {
    pub fn new(host: &str, device_no: u32) -> Result<Self, StoreError> {
        let b = host.as_bytes();
        let ok = !b.is_empty()
            && b.len() <= 253
            && b.iter().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'.' || *c == b'-')
            && b[0].is_ascii_alphanumeric()
            && !host.contains("..")
            && device_no <= DEVICE_MAX;
        if ok {
            Ok(Self { host: host.to_owned(), device_no })
        } else {
            Err(StoreError::new(ErrorCode::BadOperation).detail("not a center's address or device number"))
        }
    }

    /// `d3~demo.ecms.tadreb.live`: `~` is not in a host name, and the leading letter keeps a center called `con` or `nul` off Windows's reserved names.
    pub fn folder(&self) -> String {
        format!("d{}~{}", self.device_no, self.host)
    }

    pub fn parse(folder: &str) -> Option<Self> {
        let (d, host) = folder.split_once('~')?;
        let device_no = d.strip_prefix('d')?.parse().ok()?;
        let id = Self::new(host, device_no).ok()?;
        (id.folder() == folder).then_some(id)
    }
}

/// Another data set in the folder: another center, or this center under an earlier approval. Never opened, sent or touched from here.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OtherDataSet {
    pub host: String,
    pub device_no: u32,
    /// Its journal has grown past its header.
    pub has_records: bool,
}

fn data_sets(root: &Path) -> Vec<(Identity, PathBuf)> {
    let Ok(dir) = fs::read_dir(root) else { return Vec::new() };
    dir.flatten().filter_map(|e| Some((Identity::parse(e.file_name().to_str()?)?, e.path()))).collect()
}

/// The folders here other than `current`.
pub fn other_data_sets(root: &Path, current: Option<&Identity>) -> Vec<OtherDataSet> {
    let header = super::sealed_log::HEADER_LEN as u64;
    let mut out: Vec<OtherDataSet> = data_sets(root)
        .into_iter()
        .filter(|(id, _)| Some(id) != current)
        .map(|(id, path)| {
            let has_records = fs::metadata(path.join(JOURNAL)).is_ok_and(|m| m.len() > header);
            OtherDataSet { host: id.host, device_no: id.device_no, has_records }
        })
        .collect();
    out.sort_by(|a, b| (&a.host, a.device_no).cmp(&(&b.host, b.device_no)));
    out
}

/// This center's data set when no approval names one: a revoked PC has forgotten its record and token (lib.rs `report_in`), and must still show its unsent work. The latest written.
pub fn newest_for_host(root: &Path, host: &str) -> Option<Identity> {
    data_sets(root)
        .into_iter()
        .filter(|(id, _)| id.host == host)
        .max_by_key(|(id, path)| (fs::metadata(path.join(JOURNAL)).and_then(|m| m.modified()).ok(), id.device_no))
        .map(|(id, _)| id)
}

/// What the server last said, so it stays on the screen after a restart.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct ServerState {
    /// 401 `pc_revoked`: Unix ms. The journal stays, sending stops, and approval must be asked for again (§5).
    pub revoked_at: Option<i64>,
    pub refused: Option<Refused>,
    pub epoch_changed: Option<EpochChanged>,
    /// Server time minus this PC's clock at the last contact.
    pub offset_ms: Option<i64>,
    pub last_good_ms: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Refused {
    pub status: u16,
    pub code: Option<String>,
    pub at: i64,
}

/// The server has another epoch than the snapshot here: not taken, until someone says so.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EpochChanged {
    pub stored: String,
    pub server: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SignedIn {
    pub staff_id: u64,
    pub name: String,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub host: String,
    pub device_no: u32,
    pub snapshot: Option<SnapshotInfo>,
    /// Why there is a file and no snapshot.
    pub snapshot_error: Option<StoreError>,
    /// Everything in the journal the server has not answered.
    pub unsent: u64,
    /// Of those, what was made on another epoch than the snapshot's: after a center's reset, for a manager's list, not for applying (§5).
    pub stranded: u64,
    pub records: u64,
    pub signed_in: Option<SignedIn>,
    pub server: ServerState,
    /// Torn ends cut off when this copy opened the files.
    pub repairs: Vec<Repair>,
    /// `lockout.bin` failed its check, so nobody can sign in until `lockedUntil`.
    pub lockout_damaged: bool,
    /// `state.bin` failed its check: what the server last said is not known.
    pub state_damaged: bool,
    /// Answers about operations this journal does not hold: something was restored or removed.
    pub orphan_acks: u64,
}

/// What the page asks to record. The kind and the body are its own; who, when and which number are the store's.
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppendInput {
    /// The UUID, when the page wants to know it ahead, or is repeating an append whose answer it never saw. The store makes one otherwise.
    #[serde(default)]
    pub id: Option<String>,
    pub kind: String,
    pub body: Value,
    #[serde(default)]
    pub printed: Option<Value>,
    /// This operation prints a paper and needs a temporary number.
    #[serde(default)]
    pub number: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Appended {
    pub id: String,
    pub no: Option<String>,
    pub at: String,
    /// This UUID was already on the disk with the same content: nothing new was written.
    pub repeated: bool,
}

/// One unsent operation as the page reads it: no proof.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsentRecord {
    pub id: String,
    pub kind: String,
    pub staff_id: u64,
    pub at: String,
    pub no: Option<String>,
    pub epoch: String,
    pub body: Value,
    pub printed: Option<Value>,
}

/// How a refresh ended. Only a problem with this PC's own files is an `Err`; what the server or the network said is an answer, and the data stayed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RefreshReport {
    pub outcome: Outcome,
    pub status: Option<u16>,
    pub code: Option<String>,
    pub detail: Option<String>,
    /// [`Outcome::EpochChanged`]: pass it back as `acceptEpoch` to take it.
    pub server_epoch: Option<String>,
    /// What is on the disk now.
    pub snapshot: Option<SnapshotInfo>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Outcome {
    Installed,
    EpochChanged,
    Revoked,
    Refused,
    Suspended,
    TooLarge,
    RateLimited,
    Unavailable,
    Offline,
    BadAnswer,
}

enum Snap {
    Empty,
    Ready(Box<Loaded>),
    Damaged(StoreError),
}

pub struct Store {
    root: PathBuf,
    dir: PathBuf,
    identity: Identity,
    dataset: String,
    /// Held while this copy has the folder: Windows refuses a second open, so a second running copy gets [`ErrorCode::Busy`].
    _lock: Option<File>,
    sealer: Sealer,
    pub(super) journal: Journal,
    pub(super) acks: Acks,
    pub(super) numbers: Log,
    next_seq: u64,
    snapshot: Snap,
    lockout: Lockout,
    lockout_damaged: bool,
    server: ServerState,
    state_damaged: bool,
    session: Option<Session>,
    repairs: Vec<Repair>,
}

#[cfg(windows)]
fn take_lock(dir: &Path) -> Result<Option<File>, StoreError> {
    use std::os::windows::fs::OpenOptionsExt;
    const SHARING_VIOLATION: i32 = 32;
    match fs::OpenOptions::new().read(true).write(true).create(true).truncate(false).share_mode(0).open(dir.join(LOCK)) {
        Ok(f) => Ok(Some(f)),
        Err(e) if e.raw_os_error() == Some(SHARING_VIOLATION) => Err(StoreError::new(ErrorCode::Busy)),
        Err(e) => Err(StoreError::io("lock", &e)),
    }
}

// macOS and Linux are not shipped by default, and the single-instance plugin is the guard there
#[cfg(not(windows))]
fn take_lock(_dir: &Path) -> Result<Option<File>, StoreError> {
    Ok(None)
}

impl Store {
    /// `create`: this PC is approved and about to download. Without it nothing is made: looking at a PC with no data leaves no trace.
    pub fn open(root: &Path, identity: &Identity, create: bool, now: i64) -> Result<Self, StoreError> {
        let dir = root.join(identity.folder());
        if !dir.is_dir() {
            if !create {
                return Err(StoreError::new(ErrorCode::NoData));
            }
            fs::create_dir_all(&dir).map_err(|e| StoreError::io("folder", &e))?;
        }
        let lock = take_lock(&dir)?;
        let dataset = identity.folder();
        let there = |name: &str| dir.join(name).exists();

        let key_path = dir.join(KEY);
        let key: Zeroizing<[u8; 32]> = if key_path.exists() {
            crypt::read_key(&key_path)?
        } else if [JOURNAL, ACKS, NUMBERS, SNAPSHOT].iter().any(|f| there(*f)) {
            return Err(StoreError::new(ErrorCode::KeyLost).file("key"));
        } else if create {
            crypt::create_key(&key_path)?
        } else {
            return Err(StoreError::new(ErrorCode::NoData));
        };
        let sealer = Sealer::new(&key);
        drop(key);

        if !there(JOURNAL) && [ACKS, NUMBERS, SNAPSHOT].iter().any(|f| there(*f)) {
            return Err(StoreError::new(ErrorCode::JournalLost).file("journal"));
        }
        let mut repairs = Vec::new();
        let (journal, torn) = Journal::open(&dir.join(JOURNAL), &dataset, &sealer)?;
        repairs.extend(torn);
        // a lost answer only means sending that operation again, and the server answers a repeat from its row
        let (acks, torn) = Acks::open(&dir.join(ACKS), &dataset, &sealer)?;
        repairs.extend(torn);
        let mut floor = 1u64;
        let (numbers, torn) = Log::open(&dir.join(NUMBERS), "numbers", &dataset, &sealer, |f| {
            let n: NumberFloor = serde_json::from_slice(f.plain)
                .map_err(|e| StoreError::new(ErrorCode::Damaged).file("numbers").detail(format!("record {}: {e}", f.index)))?;
            floor = floor.max(n.next);
            Ok(())
        })?;
        repairs.extend(torn);
        let next_seq = floor.max(journal.max_seq + 1);

        let snapshot = match snapshot::read_file(&dir.join(SNAPSHOT), &dataset, &sealer) {
            Ok(None) => Snap::Empty,
            Ok(Some(l)) => Snap::Ready(Box::new(l)),
            Err(e) => Snap::Damaged(e),
        };

        let mut store = Self {
            root: root.to_owned(),
            dir,
            identity: identity.clone(),
            dataset,
            _lock: lock,
            sealer,
            journal,
            acks,
            numbers,
            next_seq,
            snapshot,
            lockout: Lockout::default(),
            lockout_damaged: false,
            server: ServerState::default(),
            state_damaged: false,
            session: None,
            repairs,
        };
        store.load_lockout(now)?;
        match store.read_sealed::<ServerState>(STATE, "state") {
            Ok(Some(s)) => store.server = s,
            Ok(None) => {}
            Err(_) => store.state_damaged = true,
        }
        Ok(store)
    }

    pub fn identity(&self) -> &Identity {
        &self.identity
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    /// A small file replaced whole. None when it is not there.
    fn read_sealed<T: for<'a> Deserialize<'a>>(&self, name: &str, label: &str) -> Result<Option<T>, StoreError> {
        let blob = match fs::read(self.dir.join(name)) {
            Ok(b) => b,
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
            Err(e) => return Err(StoreError::io(label, &e)),
        };
        let damaged = || StoreError::new(ErrorCode::Damaged).file(label);
        let plain = self.sealer.open_blob(&blob, &crypt::aad(&self.dataset, label, 0)).ok_or_else(damaged)?;
        serde_json::from_slice(&plain).map(Some).map_err(|e| damaged().detail(e.to_string()))
    }

    fn write_sealed<T: Serialize>(&self, name: &str, label: &str, value: &T) -> Result<(), StoreError> {
        let plain = serde_json::to_vec(value).map_err(|e| StoreError::new(ErrorCode::Io).file(label).detail(e.to_string()))?;
        let blob = self.sealer.seal_blob(&plain, &crypt::aad(&self.dataset, label, 0))?;
        files::write_atomic(&self.dir.join(name), &blob).map_err(|e| StoreError::io(label, &e))
    }

    fn load_lockout(&mut self, now: i64) -> Result<(), StoreError> {
        match self.read_sealed::<Lockout>(LOCKOUT, "lockout") {
            Ok(Some(l)) => self.lockout = l,
            Ok(None) => {}
            Err(e) if e.code == ErrorCode::Damaged => {
                // kept beside it, and read as «locked», never as «no wrong tries»
                let _ = fs::rename(self.dir.join(LOCKOUT), self.dir.join(format!("lockout.damaged-{now}.bin")));
                self.lockout = Lockout::after_damage(now);
                self.lockout_damaged = true;
                self.write_sealed(LOCKOUT, "lockout", &self.lockout)?;
            }
            Err(e) => return Err(e),
        }
        Ok(())
    }

    // ------------------------------------------------------------------------------------------ status

    fn current_offset(&self) -> i64 {
        let from_snapshot = match &self.snapshot {
            Snap::Ready(l) => l.offset_ms,
            _ => 0,
        };
        self.server.offset_ms.unwrap_or(from_snapshot)
    }

    pub fn snapshot_info(&self) -> Option<SnapshotInfo> {
        match &self.snapshot {
            Snap::Ready(l) => Some(l.info()),
            _ => None,
        }
    }

    fn epoch(&self) -> Option<&str> {
        match &self.snapshot {
            Snap::Ready(l) => Some(l.head.epoch.as_str()),
            _ => None,
        }
    }

    pub fn unsent_count(&self) -> u64 {
        self.journal.entries.iter().filter(|e| !self.acks.by_id.contains_key(&e.id)).count() as u64
    }

    pub fn status(&self) -> Status {
        let epoch = self.epoch();
        let unsent = self.journal.entries.iter().filter(|e| !self.acks.by_id.contains_key(&e.id));
        let (mut count, mut stranded) = (0u64, 0u64);
        for e in unsent {
            count += 1;
            if epoch.is_some_and(|ep| ep != e.epoch) {
                stranded += 1;
            }
        }
        Status {
            host: self.identity.host.clone(),
            device_no: self.identity.device_no,
            snapshot: self.snapshot_info(),
            snapshot_error: match &self.snapshot {
                Snap::Damaged(e) => Some(e.clone()),
                _ => None,
            },
            unsent: count,
            stranded,
            records: self.journal.entries.len() as u64,
            signed_in: self.session.as_ref().map(|s| SignedIn { staff_id: s.staff_id, name: s.name.clone() }),
            server: self.server.clone(),
            repairs: self.repairs.clone(),
            lockout_damaged: self.lockout_damaged,
            state_damaged: self.state_damaged,
            orphan_acks: self.acks.by_id.keys().filter(|id| !self.journal.by_id.contains_key(*id)).count() as u64,
        }
    }

    // ------------------------------------------------------------------------------------------ the journal

    /// Write one operation. `Ok` means it is flushed to the disk: only then may a receipt print.
    pub fn append(&mut self, input: AppendInput, now: i64) -> Result<Appended, StoreError> {
        let bad = |detail: &str| StoreError::new(ErrorCode::BadOperation).detail(detail);
        let staff_id = self.session.as_ref().ok_or_else(|| StoreError::new(ErrorCode::NotSignedIn))?.staff_id;
        let epoch = match &self.snapshot {
            Snap::Ready(l) => l.head.epoch.clone(),
            Snap::Damaged(e) => return Err(e.clone()),
            Snap::Empty => return Err(StoreError::new(ErrorCode::NoSnapshot)),
        };
        if input.kind.is_empty() || input.kind.len() > 40 {
            return Err(bad("the kind must be 1 to 40 characters"));
        }
        if !input.body.is_object() {
            return Err(bad("the body must be an object"));
        }
        if let Some(problem) = journal::body_problem(&input.body) {
            return Err(bad(problem));
        }
        let size = |v: &Value| serde_json::to_string(v).map(|s| s.len()).unwrap_or(usize::MAX);
        let printed_size = input.printed.as_ref().map_or(0, size);
        if size(&input.body).saturating_add(printed_size).saturating_add(4096) > MAX_RECORD {
            return Err(bad("too large"));
        }
        let id = match input.id {
            Some(id) if journal::is_uuid(&id) => id,
            Some(_) => return Err(bad("the id is not a UUID")),
            None => journal::new_uuid()?,
        };
        if let Some(&at) = self.journal.by_id.get(&id) {
            let was = self.journal.read(&self.sealer, at)?;
            if was.op.kind == input.kind && was.op.body == input.body && was.printed == input.printed {
                return Ok(Appended { id, no: was.op.no, at: was.op.at, repeated: true });
            }
            return Err(StoreError::new(ErrorCode::IdConflict).detail(id));
        }
        // on the disk before it is used: whatever happens next, this number is not handed out again
        let seq = if input.number {
            let seq = self.next_seq;
            let floor = serde_json::to_vec(&NumberFloor { next: seq + 1 }).map_err(|e| StoreError::new(ErrorCode::Io).detail(e.to_string()))?;
            self.numbers.append(&self.sealer, &floor)?;
            self.next_seq = seq + 1;
            Some(seq)
        } else {
            None
        };
        let device_no = self.identity.device_no;
        let at = iso_ms(now);
        let mut op = Op {
            id,
            v: OP_VERSION,
            kind: input.kind,
            staff_id,
            at,
            offset_ms: self.current_offset(),
            no: seq.map(|n| format!("OFF-{device_no}-{n}")),
            body: input.body,
            proof: None,
        };
        let key = &self.session.as_ref().expect("checked above").key;
        op.proof = Some(canon::proof(key, &op.id, &op.hash()));
        let appended = Appended { id: op.id.clone(), no: op.no.clone(), at: op.at.clone(), repeated: false };
        self.journal.append(&self.sealer, &Record { op, epoch, device_no, seq, printed: input.printed })?;
        Ok(appended)
    }

    /// What the server has not answered, oldest first. `limit` is for a page's list; the count is in [`Store::status`].
    pub fn unsent_records(&mut self, limit: Option<usize>) -> Result<Vec<Record>, StoreError> {
        let wanted: Vec<usize> = self
            .journal
            .entries
            .iter()
            .enumerate()
            .filter(|(_, e)| !self.acks.by_id.contains_key(&e.id))
            .map(|(i, _)| i)
            .take(limit.unwrap_or(usize::MAX))
            .collect();
        wanted.into_iter().map(|i| self.journal.read(&self.sealer, i)).collect()
    }

    pub fn unsent_for_page(&mut self, limit: Option<usize>) -> Result<Vec<UnsentRecord>, StoreError> {
        Ok(self
            .unsent_records(limit)?
            .into_iter()
            .map(|r| UnsentRecord {
                id: r.op.id,
                kind: r.op.kind,
                staff_id: r.op.staff_id,
                at: r.op.at,
                no: r.op.no,
                epoch: r.epoch,
                body: r.op.body,
                printed: r.printed,
            })
            .collect())
    }

    /// The server's answer about one operation (O4's sender): kept apart from the record, and flushed. `retry` is not an answer: `false`, and it stays unsent.
    pub fn record_ack(&mut self, mut ack: Ack, now: i64) -> Result<bool, StoreError> {
        if ack.state == journal::STATE_RETRY {
            return Ok(false);
        }
        if !self.journal.by_id.contains_key(&ack.id) {
            return Err(StoreError::new(ErrorCode::BadOperation).file("acks").detail("an answer about an operation not in this journal"));
        }
        ack.received_ms = now;
        self.acks.append(&self.sealer, ack)?;
        Ok(true)
    }

    pub fn ack_of(&self, id: &str) -> Option<&Ack> {
        self.acks.by_id.get(id)
    }

    /// `OfflineBatchResponse.serverTime` (O4's sender): the clock's offset for what happens next.
    pub fn record_server_time(&mut self, server_time: &str, local_ms: i64) -> Result<(), StoreError> {
        let server = parse_iso_ms(server_time).ok_or_else(|| StoreError::new(ErrorCode::BadOperation).detail("serverTime is not a time"))?;
        self.server.offset_ms = Some(server - local_ms);
        self.save_server()
    }

    fn save_server(&mut self) -> Result<(), StoreError> {
        self.write_sealed(STATE, "state", &self.server)?;
        self.state_damaged = false;
        Ok(())
    }

    // ------------------------------------------------------------------------------------------ signing in

    fn staff_check(&self, staff_id: u64) -> Result<(String, String), StoreError> {
        let loaded = match &self.snapshot {
            Snap::Ready(l) => l,
            Snap::Damaged(e) => return Err(e.clone()),
            Snap::Empty => return Err(StoreError::new(ErrorCode::NoSnapshot)),
        };
        let s = loaded.staff.iter().find(|s| s.id == staff_id).ok_or_else(|| StoreError::new(ErrorCode::StaffUnknown))?;
        Ok((s.name.clone(), s.verifier.clone()))
    }

    /// The first half of a sign-in, under the lock: the shape, the lock, and the try counted on the disk. The check itself runs outside, and takes a moment.
    pub fn begin_sign_in(&mut self, staff_id: u64, pin: &str, now: i64) -> Result<PinCheck, StoreError> {
        if !pin::pin_shape_ok(pin) {
            return Err(StoreError::new(ErrorCode::PinInvalid));
        }
        let (name, text) = self.staff_check(staff_id)?;
        let verifier = Verifier::parse(&text).map_err(|e| StoreError::new(ErrorCode::Damaged).file("snapshot").detail(e))?;
        if let Some(until) = self.lockout.locked_until(staff_id, now) {
            let mut e = StoreError::new(ErrorCode::PinLocked);
            e.locked_until = Some(until);
            return Err(e);
        }
        self.lockout.begin(staff_id);
        self.write_sealed(LOCKOUT, "lockout", &self.lockout)?;
        Ok(PinCheck { staff_id, name, text, verifier })
    }

    /// The second half: `key` is what the PIN derived, whether it is right or not.
    pub fn finish_sign_in(&mut self, check: PinCheck, key: Zeroizing<[u8; 32]>, now: i64) -> Result<SignedIn, StoreError> {
        let PinCheck { staff_id, name, text, verifier } = check;
        if !verifier.accepts(&key) {
            let (until, left) = self.lockout.wrong(staff_id, now);
            self.write_sealed(LOCKOUT, "lockout", &self.lockout)?;
            let mut e = StoreError::new(if until.is_some() { ErrorCode::PinLocked } else { ErrorCode::PinWrong });
            e.locked_until = until;
            e.tries_left = Some(left);
            return Err(e);
        }
        self.lockout.right(staff_id);
        self.write_sealed(LOCKOUT, "lockout", &self.lockout)?;
        self.session = Some(Session { staff_id, name: name.clone(), verifier: text, key });
        Ok(SignedIn { staff_id, name })
    }

    /// Both halves in one go, for what is not on the UI's path.
    pub fn sign_in(&mut self, staff_id: u64, pin: &str, now: i64) -> Result<SignedIn, StoreError> {
        let check = self.begin_sign_in(staff_id, pin, now)?;
        let key = check.derive(pin)?;
        self.finish_sign_in(check, key, now)
    }

    /// The key is wiped as the session drops.
    pub fn sign_out(&mut self) {
        self.session = None;
    }

    pub fn signed_in(&self) -> Option<SignedIn> {
        self.session.as_ref().map(|s| SignedIn { staff_id: s.staff_id, name: s.name.clone() })
    }

    #[cfg(test)]
    pub(super) fn test_session(&mut self, staff_id: u64, key: [u8; 32]) {
        self.session = Some(Session { staff_id, name: "t".into(), verifier: String::new(), key: Zeroizing::new(key) });
    }

    // ------------------------------------------------------------------------------------------ the snapshot

    /// The page's copy, without any PIN check.
    pub fn snapshot_page(&self) -> Result<String, StoreError> {
        match &self.snapshot {
            Snap::Ready(l) => Ok(l.page.clone()),
            Snap::Damaged(e) => Err(e.clone()),
            Snap::Empty => Err(StoreError::new(ErrorCode::NoSnapshot)),
        }
    }

    fn report(&self, outcome: Outcome) -> RefreshReport {
        RefreshReport { outcome, status: None, code: None, detail: None, server_epoch: None, snapshot: self.snapshot_info() }
    }

    /// What a download came to. Everything but a good answer of this epoch leaves the data as it is, and whatever the server refused is kept to show (§5).
    pub fn apply_answer(&mut self, answer: Answer, accept_epoch: Option<&str>, now: i64) -> Result<RefreshReport, StoreError> {
        match answer {
            Answer::Good(d) => self.install(*d, accept_epoch, now),
            Answer::Revoked => {
                self.server.revoked_at.get_or_insert(now);
                self.save_server()?;
                Ok(self.report(Outcome::Revoked))
            }
            Answer::Refused { status, code } => {
                self.server.refused = Some(Refused { status, code: code.clone(), at: now });
                self.save_server()?;
                Ok(RefreshReport { status: Some(status), code, ..self.report(Outcome::Refused) })
            }
            Answer::Suspended => Ok(RefreshReport { status: Some(423), ..self.report(Outcome::Suspended) }),
            Answer::TooLarge => Ok(RefreshReport { status: Some(413), ..self.report(Outcome::TooLarge) }),
            Answer::RateLimited => Ok(RefreshReport { status: Some(429), ..self.report(Outcome::RateLimited) }),
            Answer::Unavailable { status } => Ok(RefreshReport { status: Some(status), ..self.report(Outcome::Unavailable) }),
            Answer::Offline { detail } => Ok(RefreshReport { detail: Some(detail), ..self.report(Outcome::Offline) }),
            Answer::Bad { status, detail } => Ok(RefreshReport { status: Some(status), detail: Some(detail), ..self.report(Outcome::BadAnswer) }),
        }
    }

    fn install(&mut self, d: Downloaded, accept_epoch: Option<&str>, now: i64) -> Result<RefreshReport, StoreError> {
        let head = &d.loaded.head;
        if head.device_no != self.identity.device_no {
            let detail = format!("the snapshot is for device {}", head.device_no);
            return Ok(RefreshReport { status: Some(200), detail: Some(detail), ..self.report(Outcome::BadAnswer) });
        }
        let path = self.dir.join(SNAPSHOT);
        let stored_epoch = self.epoch().map(str::to_owned);
        if let Some(stored) = stored_epoch.filter(|e| *e != head.epoch) {
            if accept_epoch != Some(head.epoch.as_str()) {
                let server = head.epoch.clone();
                self.server.epoch_changed = Some(EpochChanged { stored, server: server.clone(), at: now });
                self.save_server()?;
                return Ok(RefreshReport { server_epoch: Some(server), ..self.report(Outcome::EpochChanged) });
            }
            // someone said to go on: the old file stays beside the new one, as the unsent work of that epoch does in the journal
            let keep = self.dir.join(format!("snapshot.epoch-{stored}.bin"));
            fs::copy(&path, &keep).map_err(|e| StoreError::io("snapshot", &e))?;
        }
        if matches!(self.snapshot, Snap::Damaged(_)) {
            // an unreadable file proves nothing: it is set aside, not overwritten, and the good answer takes its place
            fs::copy(&path, self.dir.join(format!("snapshot.damaged-{now}.bin"))).map_err(|e| StoreError::io("snapshot", &e))?;
        }
        snapshot::write_file(&path, &self.dataset, &self.sealer, &d)?;
        let loaded = d.loaded;
        // a new PIN set online, or a person no longer on the list: their key can no longer sign what they do
        let same_person = self.session.as_ref().is_some_and(|s| loaded.staff.iter().any(|c| c.id == s.staff_id && c.verifier == s.verifier));
        if !same_person {
            self.session = None;
        }
        self.server = ServerState { offset_ms: Some(loaded.offset_ms), last_good_ms: Some(now), ..ServerState::default() };
        self.snapshot = Snap::Ready(Box::new(loaded));
        self.save_server()?;
        Ok(self.report(Outcome::Installed))
    }
}

/// A sign-in between its two halves. No PIN in it.
pub struct PinCheck {
    staff_id: u64,
    name: String,
    text: String,
    verifier: Verifier,
}

impl PinCheck {
    pub fn derive(&self, pin: &str) -> Result<Zeroizing<[u8; 32]>, StoreError> {
        self.verifier.derive(pin).map_err(|e| StoreError::new(ErrorCode::Damaged).file("snapshot").detail(e))
    }
}

/// Where temporary copies of the store's files go.
pub fn tmp_path(root: &Path, identity: &Identity, name: &str) -> PathBuf {
    files::tmp_of(&root.join(identity.folder()).join(name))
}
