//! The store's tests. A kill is a file cut at every byte of its last records; a full disk and a failed flush are injected into the log's writes. The formats are
//! `vectors.json`, which `scripts/test/desktop-offline-vectors.spec.ts` holds to the server's own code.
use std::fs;
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};

use base64::Engine;
use serde_json::{json, Value};
use tauri::Url;

use super::canon;
use super::crypt;
use super::ipc::is_offline_page;
use super::journal::{Ack, Op};
use super::pin::{self, Verifier};
use super::sealed_log::{Fail, HEADER_LEN};
use super::snapshot::{self, read_answer, Answer};
use super::store::{newest_for_host, other_data_sets, tmp_path, AppendInput, Appended, Identity, Outcome, Store};
use super::{iso_ms, parse_iso_ms, ErrorCode, StoreError, OP_VERSION};

const NOW: i64 = 1_790_000_000_000;
const EPOCH: &str = "11111111-1111-4111-8111-111111111111";
const EPOCH2: &str = "22222222-2222-4222-8222-222222222222";
const HOST: &str = "demo.ecms.tadreb.live";
const STAFF: u64 = 7;
const STAFF_KEY: [u8; 32] = [9; 32];
const PIN: &str = "4821";

struct Scratch(PathBuf);

impl Drop for Scratch {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

fn scratch() -> Scratch {
    static N: AtomicU32 = AtomicU32::new(0);
    let dir = std::env::temp_dir().join(format!("ecms-offline-{}-{}", std::process::id(), N.fetch_add(1, Ordering::SeqCst)));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    Scratch(dir)
}

fn id() -> Identity {
    Identity::new(HOST, 3).unwrap()
}

fn folder(root: &Path) -> PathBuf {
    root.join(id().folder())
}

fn code<T>(r: Result<T, StoreError>) -> ErrorCode {
    match r {
        Ok(_) => panic!("expected an error"),
        Err(e) => e.code,
    }
}

/// A cheap check of `pin`, in the snapshot's form: N = 16.
fn verifier(pin: &str) -> String {
    let salt = [1u8, 2, 3, 4];
    let params = scrypt::Params::new(4, 1, 1, 32).unwrap();
    let mut key = [0u8; 32];
    scrypt::scrypt(pin.as_bytes(), &salt, &params, &mut key).unwrap();
    let b64 = base64::engine::general_purpose::STANDARD;
    format!("scrypt$16$1$1${}${}", b64.encode(salt), b64.encode(pin::check_of(&key)))
}

fn snapshot_json(epoch: &str, device: u32, check: &str) -> Vec<u8> {
    serde_json::to_vec(&json!({
        "epoch": epoch,
        "generatedAt": iso_ms(NOW),
        "today": "2026-09-21",
        "device": { "deviceNo": device, "name": "Reception 1", "profile": "reception" },
        "center": { "nameAr": "مركز" },
        "students": [{ "id": 1, "nameAr": "أحمد", "amount": 1.5 }],
        "drawers": [],
        "staff": [{ "id": STAFF, "name": "سارة", "isOwner": false, "perms": ["*"], "pinVerifier": check }],
    }))
    .unwrap()
}

fn good(raw: &[u8]) -> Answer {
    read_answer(200, raw, NOW - 2500, NOW)
}

/// A data set with a snapshot, and someone signed in with a fixed key.
fn ready(root: &Path) -> Store {
    let mut s = Store::open(root, &id(), true, NOW).unwrap();
    assert_eq!(s.apply_answer(good(&snapshot_json(EPOCH, 3, &verifier(PIN))), None, NOW).unwrap().outcome, Outcome::Installed);
    s.test_session(STAFF, STAFF_KEY);
    s
}

fn input(number: bool, tag: i64) -> AppendInput {
    AppendInput { id: None, kind: "payment.collect".into(), body: json!({ "amount": 10.5, "tag": tag }), printed: Some(json!({ "student": "أحمد" })), number }
}

fn numbered(s: &mut Store, tag: i64) -> Appended {
    s.append(input(true, tag), NOW + tag).unwrap()
}

fn seq_of(no: &str) -> u64 {
    no.rsplit('-').next().unwrap().parse().unwrap()
}

fn ack(id: &str, state: &str) -> Ack {
    Ack { id: id.to_owned(), state: state.to_owned(), applied: state == "applied", reason: None, code: None, result: Some(json!({ "no": "2026-1" })), received_ms: 0 }
}

fn remove_side_files(root: &Path) {
    for e in fs::read_dir(folder(root)).unwrap().flatten() {
        if e.file_name().to_string_lossy().contains(".torn-") {
            fs::remove_file(e.path()).unwrap();
        }
    }
}

// ---------------------------------------------------------------------------------------------- what must match the server

fn vectors() -> Value {
    serde_json::from_str(include_str!("vectors.json")).unwrap()
}

#[test]
fn the_constants_are_the_servers() {
    let v = vectors();
    assert_eq!(v["opVersion"], json!(OP_VERSION));
    assert_eq!(v["snapshotPath"], json!(snapshot::SNAPSHOT_PATH));
    assert_eq!(v["pinMin"], json!(pin::PIN_MIN));
    assert_eq!(v["pinMax"], json!(pin::PIN_MAX));
    let longest = format!("OFF-{}-{}", 999_999_999, 999_999_999_999u64);
    assert!(longest.len() as u64 <= v["offlineNoMax"].as_u64().unwrap());
}

#[test]
fn a_number_is_written_as_javascript_writes_it() {
    let v = vectors();
    for n in v["numbers"].as_array().unwrap() {
        let bits = u64::from_str_radix(n["bits"].as_str().unwrap(), 16).unwrap();
        assert_eq!(canon::js_number(f64::from_bits(bits)), n["js"].as_str().unwrap(), "bits {bits:x}");
    }
}

#[test]
fn the_hash_and_the_proof_match_the_server_byte_for_byte() {
    let v = vectors();
    let key: [u8; 32] = base64::engine::general_purpose::STANDARD.decode(v["proofKey"].as_str().unwrap()).unwrap().try_into().unwrap();
    let ops = v["ops"].as_array().unwrap();
    assert!(ops.len() >= 7);
    for o in ops {
        let op: Op = serde_json::from_str(o["raw"].as_str().unwrap()).unwrap();
        assert_eq!(op.canonical(), o["canonical"].as_str().unwrap());
        assert_eq!(op.hash(), o["hash"].as_str().unwrap());
        assert_eq!(canon::proof(&key, &op.id, &op.hash()), o["proof"].as_str().unwrap());
    }
}

#[test]
fn what_is_kept_and_read_back_still_hashes_the_same() {
    for o in vectors()["ops"].as_array().unwrap() {
        let op: Op = serde_json::from_str(o["raw"].as_str().unwrap()).unwrap();
        // what the journal writes and what O4 will send
        let again: Op = serde_json::from_str(&serde_json::to_string(&op).unwrap()).unwrap();
        assert_eq!(again.hash(), o["hash"].as_str().unwrap());
    }
}

#[test]
fn the_pin_check_matches_the_server() {
    let v = vectors();
    let b64 = base64::engine::general_purpose::STANDARD;
    for p in v["pin"].as_array().unwrap() {
        let verifier = Verifier::parse(p["snapshot"].as_str().unwrap()).unwrap();
        let key = verifier.derive(p["pin"].as_str().unwrap()).unwrap();
        assert_eq!(b64.encode(*key), p["key"].as_str().unwrap());
        assert!(verifier.accepts(&key));
        assert!(!verifier.accepts(&verifier.derive(p["wrong"].as_str().unwrap()).unwrap()));
    }
}

#[test]
fn signing_in_on_the_servers_check_gives_the_proof_the_server_expects() {
    let v = vectors();
    let p = &v["pin"][0];
    let s = scratch();
    let mut store = Store::open(&s.0, &id(), true, NOW).unwrap();
    store.apply_answer(good(&snapshot_json(EPOCH, 3, p["snapshot"].as_str().unwrap())), None, NOW).unwrap();
    store.sign_in(STAFF, p["pin"].as_str().unwrap(), NOW).unwrap();
    store.append(input(true, 1), NOW).unwrap();
    let r = store.unsent_records(None).unwrap().remove(0);
    let key: [u8; 32] = base64::engine::general_purpose::STANDARD.decode(p["key"].as_str().unwrap()).unwrap().try_into().unwrap();
    // pins.ts proofMatches: an HMAC with the stored key, which this key is
    assert_eq!(r.op.proof.as_deref(), Some(canon::proof(&key, &r.op.id, &r.op.hash()).as_str()));
    assert_eq!(r.op.staff_id, STAFF);
    assert_eq!(r.op.v, OP_VERSION);
    assert_eq!(r.op.at, iso_ms(NOW));
    assert_eq!(r.op.offset_ms, 2500);
    assert_eq!(r.op.no.as_deref(), Some("OFF-3-1"));
    assert_eq!(r.epoch, EPOCH);
}

#[test]
fn the_snapshots_time_reads_and_writes() {
    assert_eq!(iso_ms(0), "1970-01-01T00:00:00.000Z");
    assert_eq!(iso_ms(1_790_000_000_123), "2026-09-21T14:13:20.123Z");
    assert_eq!(iso_ms(951_782_400_000), "2000-02-29T00:00:00.000Z");
    for ms in [0, 951_782_400_000, 1_790_000_000_123, -1000] {
        assert_eq!(parse_iso_ms(&iso_ms(ms)), Some(ms));
    }
    assert_eq!(parse_iso_ms("2026-09-21T16:13:20.5+02:00"), Some(1_790_000_000_500));
    assert_eq!(parse_iso_ms("2026-09-21T14:13:20Z"), Some(1_790_000_000_000));
    for bad in ["", "yesterday", "2026-09-21", "2026-13-21T14:13:20Z", "2026-09-21T14:13:20", "2026-09-21T14:13:20.Z", "٢٠٢٦-09-21T14:13:20Z"] {
        assert_eq!(parse_iso_ms(bad), None, "{bad}");
    }
}

// ---------------------------------------------------------------------------------------------- a kill during a write

#[test]
fn a_kill_at_every_byte_of_the_journals_last_records_loses_no_good_record_and_no_number() {
    let s = scratch();
    let mut store = ready(&s.0);
    let issued: Vec<Appended> = (0..5).map(|i| numbered(&mut store, i)).collect();
    let spans: Vec<(u64, u64)> = store.journal.entries.iter().map(|e| (e.offset, e.offset + u64::from(e.total))).collect();
    let (journal, numbers) = (store.journal.log.path().to_owned(), store.numbers.path().to_owned());
    drop(store);
    let (full, numbers_full) = (fs::read(&journal).unwrap(), fs::read(&numbers).unwrap());
    let top = issued.iter().map(|a| seq_of(a.no.as_ref().unwrap())).max().unwrap();

    for cut in spans[3].0 as usize..=full.len() {
        fs::write(&journal, &full[..cut]).unwrap();
        fs::write(&numbers, &numbers_full).unwrap();
        let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
        let kept = spans.iter().filter(|(_, end)| *end as usize <= cut).count();
        let on_a_boundary = spans.iter().any(|(_, end)| *end as usize == cut);
        assert_eq!(st.journal.entries.len(), kept, "cut {cut}");
        assert_eq!(st.status().repairs.is_empty(), on_a_boundary, "cut {cut}");
        let ids: Vec<String> = st.unsent_records(None).unwrap().into_iter().map(|r| r.op.id).collect();
        assert_eq!(ids, issued[..kept].iter().map(|a| a.id.clone()).collect::<Vec<_>>(), "cut {cut}");

        st.test_session(STAFF, STAFF_KEY);
        let next = numbered(&mut st, 99);
        assert!(seq_of(next.no.as_ref().unwrap()) > top, "cut {cut}: a number came back");
        drop(st);

        let mut again = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert!(again.status().repairs.is_empty(), "cut {cut}: the append left a torn end");
        let after: Vec<String> = again.unsent_records(None).unwrap().into_iter().map(|r| r.op.id).collect();
        assert_eq!(after.len(), kept + 1, "cut {cut}");
        assert_eq!(after[kept], next.id, "cut {cut}");
        drop(again);
        remove_side_files(&s.0);
    }
}

#[test]
fn what_a_repair_cuts_off_is_kept_beside_the_journal() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    let journal = store.journal.log.path().to_owned();
    drop(store);
    let full = fs::read(&journal).unwrap();
    fs::write(&journal, &full[..full.len() - 3]).unwrap();
    let st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(st.status().repairs[0].file, "journal");
    drop(st);
    let side: Vec<_> = fs::read_dir(folder(&s.0)).unwrap().flatten().filter(|e| e.file_name().to_string_lossy().starts_with("journal.torn-")).collect();
    assert_eq!(side.len(), 1);
    assert_eq!(fs::read(side[0].path()).unwrap(), full[HEADER_LEN..full.len() - 3]);
}

#[test]
fn a_power_cut_that_leaves_zeros_at_the_end_is_a_torn_record() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    numbered(&mut store, 2);
    let last = store.journal.entries[1].clone();
    let journal = store.journal.log.path().to_owned();
    drop(store);
    let full = fs::read(&journal).unwrap();
    // the whole seal must be gone: part of a seal is not told from a changed byte, and stops as damaged
    for cut in last.offset as usize..full.len() - 16 {
        let mut torn = full[..cut].to_vec();
        torn.resize(full.len(), 0);
        fs::write(&journal, &torn).unwrap();
        let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert_eq!(st.journal.entries.len(), 1, "cut {cut}");
        st.test_session(STAFF, STAFF_KEY);
        numbered(&mut st, 3);
        drop(st);
        let reopened = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert_eq!(reopened.journal.entries.len(), 2, "cut {cut}");
        drop(reopened);
        remove_side_files(&s.0);
    }
}

#[test]
fn a_kill_at_every_byte_of_the_numbers_file_never_gives_a_number_again() {
    let s = scratch();
    let mut store = ready(&s.0);
    for i in 0..4 {
        numbered(&mut store, i);
    }
    let (numbers, journal) = (store.numbers.path().to_owned(), store.journal.log.path().to_owned());
    drop(store);
    let (full, journal_full) = (fs::read(&numbers).unwrap(), fs::read(&journal).unwrap());
    let frame = (full.len() - HEADER_LEN) / 4;
    for cut in full.len() - 2 * frame..=full.len() {
        fs::write(&numbers, &full[..cut]).unwrap();
        fs::write(&journal, &journal_full).unwrap();
        let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
        st.test_session(STAFF, STAFF_KEY);
        let next = numbered(&mut st, 9);
        assert!(seq_of(next.no.as_ref().unwrap()) > 4, "cut {cut}");
        drop(st);
        let reopened = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert!(reopened.status().repairs.is_empty(), "cut {cut}");
        assert_eq!(reopened.journal.entries.len(), 5);
        drop(reopened);
        remove_side_files(&s.0);
    }
}

#[test]
fn a_kill_at_every_byte_of_the_acks_file_keeps_the_answers_before_it() {
    let s = scratch();
    let mut store = ready(&s.0);
    let ops: Vec<Appended> = (0..4).map(|i| numbered(&mut store, i)).collect();
    for op in &ops[..3] {
        assert!(store.record_ack(ack(&op.id, "applied"), NOW).unwrap());
    }
    let acks = store.acks.log.path().to_owned();
    drop(store);
    let full = fs::read(&acks).unwrap();
    let frame = (full.len() - HEADER_LEN) / 3;
    for cut in full.len() - 2 * frame..=full.len() {
        fs::write(&acks, &full[..cut]).unwrap();
        let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
        let answered = ops.iter().filter(|o| st.ack_of(&o.id).is_some()).count();
        assert_eq!(answered, (cut - HEADER_LEN) / frame, "cut {cut}");
        assert_eq!(st.unsent_count(), 4 - answered as u64, "cut {cut}: what lost its answer is sent again");
        // the first of them keeps its answer, and an answer can be written after the repair
        st.record_ack(ack(&ops[3].id, "review"), NOW).unwrap();
        drop(st);
        let reopened = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert!(reopened.status().repairs.is_empty());
        assert_eq!(reopened.ack_of(&ops[3].id).map(|a| a.state.as_str()), Some("review"));
        drop(reopened);
        remove_side_files(&s.0);
    }
}

#[test]
fn a_kill_during_a_snapshots_replacement_leaves_the_old_one_whole() {
    let s = scratch();
    let mut store = ready(&s.0);
    let path = folder(&s.0).join("snapshot.bin");
    let old = fs::read(&path).unwrap();
    let old_page = store.snapshot_page().unwrap();
    // what the new one's file looks like on the disk
    let raw = snapshot_json(EPOCH, 3, &verifier("9999"));
    store.apply_answer(good(&raw), None, NOW + 60_000).unwrap();
    let newer = fs::read(&path).unwrap();
    let new_page = store.snapshot_page().unwrap();
    assert_ne!(old_page, new_page);
    drop(store);

    let tmp = tmp_path(&s.0, &id(), "snapshot.bin");
    for cut in 0..=newer.len() {
        fs::write(&path, &old).unwrap();
        fs::write(&tmp, &newer[..cut]).unwrap();
        let st = Store::open(&s.0, &id(), false, NOW).unwrap();
        assert_eq!(st.snapshot_page().unwrap(), old_page, "cut {cut}");
    }
    // after the rename: the new one, whole
    fs::write(&path, &newer).unwrap();
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().snapshot_page().unwrap(), new_page);
    // a good download goes over whatever a kill left in the temporary file
    fs::write(&tmp, b"left by a kill").unwrap();
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(st.apply_answer(good(&raw), None, NOW).unwrap().outcome, Outcome::Installed);
    assert!(!tmp.exists());
}

// ---------------------------------------------------------------------------------------------- tampering and the key

#[test]
fn every_changed_byte_of_a_record_stops_the_open_and_changes_nothing() {
    let s = scratch();
    let mut store = ready(&s.0);
    for i in 0..3 {
        numbered(&mut store, i);
    }
    let spans: Vec<(usize, usize)> = store.journal.entries.iter().map(|e| (e.offset as usize, (e.offset + u64::from(e.total)) as usize)).collect();
    let journal = store.journal.log.path().to_owned();
    drop(store);
    let full = fs::read(&journal).unwrap();
    // the middle record, and the last: a changed byte at the end is not a torn end
    for (from, to) in [spans[1], spans[2]] {
        for at in from..to {
            let mut changed = full.clone();
            changed[at] ^= 0x41;
            fs::write(&journal, &changed).unwrap();
            let err = Store::open(&s.0, &id(), false, NOW).err().map(|e| e.code);
            assert_eq!(err, Some(ErrorCode::Damaged), "byte {at}");
            assert_eq!(fs::read(&journal).unwrap(), changed, "byte {at}: an open that failed changed the file");
        }
    }
    for at in 0..HEADER_LEN {
        let mut changed = full.clone();
        changed[at] ^= 0x41;
        fs::write(&journal, &changed).unwrap();
        assert!(matches!(Store::open(&s.0, &id(), false, NOW).err().map(|e| e.code), Some(ErrorCode::Damaged | ErrorCode::WrongKey)), "byte {at}");
    }
    fs::write(&journal, &full).unwrap();
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().journal.entries.len(), 3);
}

#[test]
fn records_moved_or_dropped_from_the_middle_do_not_open() {
    let s = scratch();
    let mut store = ready(&s.0);
    for i in 0..3 {
        numbered(&mut store, i);
    }
    let spans: Vec<(usize, usize)> = store.journal.entries.iter().map(|e| (e.offset as usize, (e.offset + u64::from(e.total)) as usize)).collect();
    let journal = store.journal.log.path().to_owned();
    drop(store);
    let full = fs::read(&journal).unwrap();
    let swapped = [&full[..spans[0].0], &full[spans[1].0..spans[1].1], &full[spans[0].0..spans[0].1], &full[spans[2].0..]].concat();
    fs::write(&journal, &swapped).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::Damaged);
    let dropped = [&full[..spans[1].0], &full[spans[2].0..]].concat();
    fs::write(&journal, &dropped).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::Damaged);
}

#[test]
fn a_wrong_key_is_an_error_even_with_nothing_in_the_journal() {
    let s = scratch();
    let store = Store::open(&s.0, &id(), true, NOW).unwrap();
    drop(store);
    crypt::write_key(&folder(&s.0).join("key.bin"), &[5; 32]).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::WrongKey);
}

#[test]
fn a_lost_key_starts_nothing_over_the_old_files_and_deletes_nothing() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    drop(store);
    let dir = folder(&s.0);
    let names = ["journal.bin", "acks.bin", "numbers.bin", "snapshot.bin"];
    let before: Vec<Vec<u8>> = names.iter().map(|n| fs::read(dir.join(n)).unwrap()).collect();
    let key = fs::read(dir.join("key.bin")).unwrap();

    fs::remove_file(dir.join("key.bin")).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), true, NOW)), ErrorCode::KeyLost);
    assert!(!dir.join("key.bin").exists());
    assert_eq!(names.iter().map(|n| fs::read(dir.join(n)).unwrap()).collect::<Vec<_>>(), before);

    fs::write(dir.join("key.bin"), b"ECMSKEY1 not a blob DPAPI can open").unwrap();
    #[cfg(windows)]
    assert_eq!(code(Store::open(&s.0, &id(), true, NOW)), ErrorCode::KeyUnreadable);
    fs::write(dir.join("key.bin"), b"junk").unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), true, NOW)), ErrorCode::KeyUnreadable);
    assert_eq!(names.iter().map(|n| fs::read(dir.join(n)).unwrap()).collect::<Vec<_>>(), before);

    fs::write(dir.join("key.bin"), &key).unwrap();
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().journal.entries.len(), 1);
}

#[test]
fn a_lost_journal_is_not_started_again() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    drop(store);
    fs::remove_file(folder(&s.0).join("journal.bin")).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), true, NOW)), ErrorCode::JournalLost);
    assert!(!folder(&s.0).join("journal.bin").exists());
}

#[test]
fn another_centers_journal_does_not_open_here_even_with_its_key() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    drop(store);
    let other = Identity::new("other.ecms.tadreb.live", 3).unwrap();
    let there = s.0.join(other.folder());
    fs::create_dir_all(&there).unwrap();
    fs::copy(folder(&s.0).join("key.bin"), there.join("key.bin")).unwrap();
    fs::copy(folder(&s.0).join("journal.bin"), there.join("journal.bin")).unwrap();
    assert_eq!(code(Store::open(&s.0, &other, false, NOW)), ErrorCode::WrongKey);
}

#[test]
fn looking_at_a_pc_with_no_data_leaves_no_trace() {
    let s = scratch();
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::NoData);
    assert_eq!(fs::read_dir(&s.0).unwrap().count(), 0);
}

// ---------------------------------------------------------------------------------------------- the disk

#[test]
fn a_full_disk_is_an_error_and_the_journal_stays_readable() {
    let s = scratch();
    let mut store = ready(&s.0);
    let first = numbered(&mut store, 1);
    for n in [0usize, 1, 7, 8, 19, 20, 60, 4000] {
        store.journal.log.fail = Some(Fail::WriteAfter(n));
        assert_eq!(code(store.append(input(true, 2), NOW)), ErrorCode::Io, "after {n} bytes");
        assert_eq!(store.status().records, 1);
    }
    let last = numbered(&mut store, 3);
    assert!(seq_of(last.no.as_ref().unwrap()) > seq_of(first.no.as_ref().unwrap()) + 1, "the failed tries' numbers are not given again");
    drop(store);
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert!(st.status().repairs.is_empty());
    assert_eq!(st.unsent_records(None).unwrap().iter().map(|r| r.op.id.clone()).collect::<Vec<_>>(), vec![first.id, last.id]);
}

#[test]
fn a_full_disk_on_the_numbers_file_uses_no_number_and_writes_nothing() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    store.numbers.fail = Some(Fail::WriteAfter(3));
    assert_eq!(code(store.append(input(true, 2), NOW)), ErrorCode::Io);
    assert_eq!(store.status().records, 1);
    assert_eq!(numbered(&mut store, 3).no.as_deref(), Some("OFF-3-2"));
}

#[test]
fn a_write_that_could_not_be_cut_back_is_cleaned_before_the_next_one() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    store.journal.log.fail = Some(Fail::WriteAfter(30));
    store.journal.log.fail_cleanup = true;
    assert_eq!(code(store.append(input(true, 2), NOW)), ErrorCode::Io);
    numbered(&mut store, 3);
    drop(store);
    let st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert!(st.status().repairs.is_empty());
    assert_eq!(st.journal.entries.len(), 2);
}

#[test]
fn a_failed_flush_left_on_the_disk_is_found_by_its_uuid_and_not_recorded_twice() {
    let s = scratch();
    let mut store = ready(&s.0);
    let uuid = "3f2b8c1e-7a4d-4e9b-8c21-5d6e7f809a1b".to_owned();
    let mut asked = input(true, 2);
    asked.id = Some(uuid.clone());
    store.journal.log.fail = Some(Fail::Sync);
    store.journal.log.fail_cleanup = true;
    assert_eq!(code(store.append(asked.clone(), NOW)), ErrorCode::Io);
    drop(store);
    // the bytes did land, and the cleanup never ran: the page asks again with the same UUID
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    st.test_session(STAFF, STAFF_KEY);
    let again = st.append(asked, NOW + 5).unwrap();
    assert!(again.repeated);
    assert_eq!(again.at, iso_ms(NOW));
    assert_eq!(st.journal.entries.len(), 1);
}

#[test]
fn a_file_the_disk_refuses_is_an_error_and_not_an_empty_store() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    let journal = store.journal.log.path().to_owned();
    drop(store);
    let mut perms = fs::metadata(&journal).unwrap().permissions();
    perms.set_readonly(true);
    fs::set_permissions(&journal, perms.clone()).unwrap();
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::Io);
    perms.set_readonly(false);
    fs::set_permissions(&journal, perms).unwrap();
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().journal.entries.len(), 1);

    // the data folder cannot be made at all
    let file = s.0.join("a-file");
    fs::write(&file, b"x").unwrap();
    assert_eq!(code(Store::open(&file, &id(), true, NOW)), ErrorCode::Io);
}

// ---------------------------------------------------------------------------------------------- numbers, order and answers

#[test]
fn numbers_rise_by_one_per_device_and_survive_a_reopen() {
    let s = scratch();
    let mut store = ready(&s.0);
    assert_eq!(numbered(&mut store, 1).no.as_deref(), Some("OFF-3-1"));
    assert_eq!(numbered(&mut store, 2).no.as_deref(), Some("OFF-3-2"));
    // what prints no paper takes no number
    assert_eq!(store.append(input(false, 3), NOW).unwrap().no, None);
    assert_eq!(numbered(&mut store, 4).no.as_deref(), Some("OFF-3-3"));
    drop(store);
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    st.test_session(STAFF, STAFF_KEY);
    assert_eq!(numbered(&mut st, 5).no.as_deref(), Some("OFF-3-4"));
    assert_eq!(st.journal.entries.len(), 5);
}

#[test]
fn a_journal_with_its_numbers_file_gone_goes_on_after_its_highest_number() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    numbered(&mut store, 2);
    drop(store);
    fs::remove_file(folder(&s.0).join("numbers.bin")).unwrap();
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    st.test_session(STAFF, STAFF_KEY);
    assert_eq!(numbered(&mut st, 3).no.as_deref(), Some("OFF-3-3"));
}

#[test]
fn unsent_records_come_in_order_and_an_answer_is_kept_apart_from_them() {
    let s = scratch();
    let mut store = ready(&s.0);
    let ops: Vec<Appended> = (0..4).map(|i| numbered(&mut store, i)).collect();
    let journal = store.journal.log.path().to_owned();
    let before = fs::read(&journal).unwrap();
    let ids = |st: &mut Store| st.unsent_records(None).unwrap().into_iter().map(|r| r.op.id).collect::<Vec<_>>();
    assert_eq!(store.unsent_count(), 4);
    assert_eq!(ids(&mut store), ops.iter().map(|o| o.id.clone()).collect::<Vec<_>>());
    assert_eq!(store.unsent_records(Some(2)).unwrap().len(), 2);

    assert!(store.record_ack(ack(&ops[0].id, "applied"), NOW).unwrap());
    // nothing was recorded: it is still unsent
    assert!(!store.record_ack(ack(&ops[1].id, "retry"), NOW).unwrap());
    assert!(store.record_ack(ack(&ops[2].id, "held"), NOW).unwrap());
    assert!(store.record_ack(ack(&ops[2].id, "applied"), NOW + 1).unwrap());
    assert_eq!(fs::read(&journal).unwrap(), before, "an answer edited the journal");
    assert_eq!(ids(&mut store), vec![ops[1].id.clone(), ops[3].id.clone()]);
    assert_eq!(code(store.record_ack(ack("nobody", "applied"), NOW)), ErrorCode::BadOperation);
    drop(store);

    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(st.unsent_count(), 2);
    assert_eq!(ids(&mut st), vec![ops[1].id.clone(), ops[3].id.clone()]);
    assert_eq!(st.ack_of(&ops[2].id).unwrap().state, "applied");
    assert_eq!(st.ack_of(&ops[2].id).unwrap().received_ms, NOW + 1);
    assert_eq!(st.ack_of(&ops[0].id).unwrap().result, Some(json!({ "no": "2026-1" })));
}

#[test]
fn a_kind_and_a_body_are_opaque_and_what_the_record_needs_is_the_stores() {
    let s = scratch();
    let mut store = ready(&s.0);
    let body = json!({ "shiftId": 4, "drawerId": 2, "lines": [{ "z": 1, "a": null }], "note": "نقدية" });
    let printed = json!({ "lines": ["x"] });
    let asked = AppendInput { id: None, kind: "shift.count".into(), body: body.clone(), printed: Some(printed.clone()), number: true };
    let done = store.append(asked, NOW).unwrap();
    let list = store.unsent_for_page(None).unwrap();
    assert_eq!(list[0].id, done.id);
    assert_eq!(list[0].kind, "shift.count");
    assert_eq!(list[0].body, body);
    assert_eq!(list[0].printed, Some(printed));
    assert_eq!(list[0].no, done.no);
    assert!(!serde_json::to_string(&list[0]).unwrap().contains("proof"));
}

#[test]
fn what_cannot_be_an_operation_is_refused_before_a_number_is_used() {
    let s = scratch();
    let mut store = ready(&s.0);
    let with = |kind: &str, body: Value| AppendInput { id: None, kind: kind.into(), body, printed: None, number: true };
    assert_eq!(code(store.append(with("", json!({})), NOW)), ErrorCode::BadOperation);
    assert_eq!(code(store.append(with(&"x".repeat(41), json!({})), NOW)), ErrorCode::BadOperation);
    assert_eq!(code(store.append(with("a", json!([1])), NOW)), ErrorCode::BadOperation);
    let proto: Value = serde_json::from_str(r#"{"a":[{"__proto__":1}]}"#).unwrap();
    assert_eq!(code(store.append(with("a", proto), NOW)), ErrorCode::BadOperation);
    let mut bad_id = with("a", json!({}));
    bad_id.id = Some("not-a-uuid".into());
    assert_eq!(code(store.append(bad_id, NOW)), ErrorCode::BadOperation);
    assert_eq!(numbered(&mut store, 1).no.as_deref(), Some("OFF-3-1"));

    let mut first = with("a", json!({ "x": 1 }));
    first.id = Some("3f2b8c1e-7a4d-4e9b-8c21-5d6e7f809a1b".into());
    let done = store.append(first.clone(), NOW).unwrap();
    let again = store.append(first.clone(), NOW + 9).unwrap();
    assert!(again.repeated);
    assert_eq!(again.no, done.no);
    first.body = json!({ "x": 2 });
    assert_eq!(code(store.append(first, NOW)), ErrorCode::IdConflict);
}

// ---------------------------------------------------------------------------------------------- the PIN

#[test]
fn a_wrong_pin_locks_and_a_restart_does_not_forgive_it() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.sign_out();
    for left in (1..pin::FREE_TRIES).rev() {
        let e = store.sign_in(STAFF, "0000", NOW).err().unwrap();
        assert_eq!((e.code, e.tries_left), (ErrorCode::PinWrong, Some(left)));
    }
    let e = store.sign_in(STAFF, "0000", NOW).err().unwrap();
    assert_eq!((e.code, e.locked_until), (ErrorCode::PinLocked, Some(NOW + pin::FIRST_LOCK_MS)));
    // the right PIN does not help while it lasts
    assert_eq!(code(store.sign_in(STAFF, PIN, NOW + 1)), ErrorCode::PinLocked);
    drop(store);

    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(code(st.sign_in(STAFF, PIN, NOW + 2)), ErrorCode::PinLocked);
    let later = NOW + pin::FIRST_LOCK_MS + 1;
    // each further wrong try locks at once, and for longer
    let e = st.sign_in(STAFF, "0000", later).err().unwrap();
    assert_eq!((e.code, e.locked_until), (ErrorCode::PinLocked, Some(later + 2 * pin::FIRST_LOCK_MS)));
    let much_later = later + 2 * pin::FIRST_LOCK_MS + 1;
    assert_eq!(st.sign_in(STAFF, PIN, much_later).unwrap().staff_id, STAFF);
    assert!(st.signed_in().is_some());
    drop(st);

    // the right PIN cleared the count, and that is on the disk too
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(st.signed_in(), None);
    let e = st.sign_in(STAFF, "0000", much_later).err().unwrap();
    assert_eq!(e.tries_left, Some(pin::FREE_TRIES - 1));
}

#[test]
fn killing_the_app_in_the_middle_of_a_check_still_counts_the_try() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.sign_out();
    let _check = store.begin_sign_in(STAFF, "0000", NOW).unwrap();
    drop(store);
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    let e = st.sign_in(STAFF, "0000", NOW).err().unwrap();
    assert_eq!(e.tries_left, Some(pin::FREE_TRIES - 2));
}

#[test]
fn a_clock_set_back_does_not_stretch_a_lock() {
    let s = scratch();
    let mut store = ready(&s.0);
    for _ in 0..pin::FREE_TRIES {
        let _ = store.sign_in(STAFF, "0000", NOW);
    }
    let back = NOW - 86_400_000;
    let e = store.sign_in(STAFF, PIN, back).err().unwrap();
    assert_eq!(e.locked_until, Some(back + pin::LONGEST_LOCK_MS));
}

#[test]
fn a_damaged_lockout_is_a_lock_and_not_a_clean_slate() {
    let s = scratch();
    let mut store = ready(&s.0);
    let _ = store.sign_in(STAFF, "0000", NOW);
    drop(store);
    let path = folder(&s.0).join("lockout.bin");
    let mut bytes = fs::read(&path).unwrap();
    bytes[20] ^= 1;
    fs::write(&path, &bytes).unwrap();
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert!(st.status().lockout_damaged);
    assert_eq!(code(st.sign_in(STAFF, PIN, NOW)), ErrorCode::PinLocked);
    assert!(st.sign_in(STAFF, PIN, NOW + pin::LONGEST_LOCK_MS + 1).is_ok(), "the desk works again after the longest lock");
    assert!(fs::read_dir(folder(&s.0)).unwrap().flatten().any(|e| e.file_name().to_string_lossy().starts_with("lockout.damaged-")));
}

#[test]
fn a_pin_of_the_wrong_shape_or_an_unknown_person_is_no_try() {
    let s = scratch();
    let mut store = ready(&s.0);
    for bad in ["", "123", "1234567", "12a4", "١٢٣٤"] {
        assert_eq!(code(store.sign_in(STAFF, bad, NOW)), ErrorCode::PinInvalid, "{bad}");
    }
    assert_eq!(code(store.sign_in(99, PIN, NOW)), ErrorCode::StaffUnknown);
    assert_eq!(store.sign_in(STAFF, "0000", NOW).err().unwrap().tries_left, Some(pin::FREE_TRIES - 1));
}

#[test]
fn a_session_is_what_lets_an_append_through_and_sign_out_ends_it() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.sign_out();
    assert_eq!(store.signed_in(), None);
    assert_eq!(code(store.append(input(true, 1), NOW)), ErrorCode::NotSignedIn);
    store.sign_in(STAFF, PIN, NOW).unwrap();
    assert_eq!(store.status().signed_in.unwrap().staff_id, STAFF);
    store.append(input(true, 1), NOW).unwrap();
}

#[test]
fn no_file_of_the_data_set_holds_the_pin_or_its_check() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.sign_out();
    store.sign_in(STAFF, PIN, NOW).unwrap();
    let _ = store.sign_in(STAFF, "0000", NOW);
    store.append(input(true, 1), NOW).unwrap();
    let check = verifier(PIN);
    assert!(!store.snapshot_page().unwrap().contains("pinVerifier"), "the page's copy holds a check");
    assert!(!store.snapshot_page().unwrap().contains(&check));
    drop(store);
    for e in fs::read_dir(folder(&s.0)).unwrap().flatten() {
        let bytes = fs::read(e.path()).unwrap();
        for needle in [PIN.as_bytes(), check.as_bytes(), "scrypt$".as_bytes(), "pinVerifier".as_bytes()] {
            assert!(!bytes.windows(needle.len()).any(|w| w == needle), "{:?}", e.file_name());
        }
    }
}

#[test]
fn verifiers_outside_what_the_server_makes_are_refused() {
    let good_check = verifier(PIN);
    assert!(Verifier::parse(&good_check).is_ok());
    let check = good_check.rsplit('$').next().unwrap();
    for bad in [
        "".to_owned(),
        format!("bcrypt$16$1$1$AAAA${check}"),
        format!("scrypt$15$1$1$AAAA${check}"),
        format!("scrypt$1$1$1$AAAA${check}"),
        format!("scrypt$1048576$8$1$AAAA${check}"),
        format!("scrypt$16$0$1$AAAA${check}"),
        format!("scrypt$16$1$0$AAAA${check}"),
        "scrypt$16$1$1$AAAA$AAAA".to_owned(),
        "scrypt$16$1$1$!!!!$AAAA".to_owned(),
    ] {
        assert!(Verifier::parse(&bad).is_err(), "{bad}");
    }
}

// ---------------------------------------------------------------------------------------------- the snapshot's answers

fn gz(raw: &[u8]) -> Vec<u8> {
    let mut e = flate2::write::GzEncoder::new(Vec::new(), flate2::Compression::default());
    e.write_all(raw).unwrap();
    e.finish().unwrap()
}

#[test]
fn a_snapshot_keeps_its_time_its_epoch_and_the_clocks_offset() {
    let s = scratch();
    let store = ready(&s.0);
    let info = store.snapshot_info().unwrap();
    assert_eq!(info.epoch, EPOCH);
    assert_eq!(info.data_as_of, iso_ms(NOW));
    assert_eq!(info.offset_ms, 2500);
    assert_eq!(info.fetched_at, iso_ms(NOW));
    drop(store);
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().snapshot_info().unwrap(), info);
}

#[test]
fn gzip_and_plain_json_both_read_and_anything_cut_off_does_not() {
    let raw = snapshot_json(EPOCH, 3, &verifier(PIN));
    assert!(matches!(read_answer(200, &gz(&raw), NOW, NOW), Answer::Good(_)));
    assert!(matches!(read_answer(200, &raw, NOW, NOW), Answer::Good(_)));
    let packed = gz(&raw);
    for cut in [2, 10, packed.len() / 2, packed.len() - 1] {
        assert!(matches!(read_answer(200, &packed[..cut], NOW, NOW), Answer::Bad { .. }), "cut {cut}");
    }
    let mut flipped = packed.clone();
    let middle = flipped.len() / 2;
    flipped[middle] ^= 0xff;
    assert!(matches!(read_answer(200, &flipped, NOW, NOW), Answer::Bad { .. }));
    assert!(matches!(read_answer(200, &raw[..raw.len() - 1], NOW, NOW), Answer::Bad { .. }));
    assert!(matches!(read_answer(200, b"<html>", NOW, NOW), Answer::Bad { .. }));
    assert!(matches!(read_answer(200, br#"{"epoch":"not a uuid"}"#, NOW, NOW), Answer::Bad { .. }));
    assert!(snapshot::gunzip(&gz(&vec![b' '; 2000]), 1000).is_err(), "a small file that unpacks into a huge one");
}

#[test]
fn a_snapshot_without_a_part_this_store_reads_is_refused_and_one_with_new_parts_is_not() {
    let staffless = serde_json::to_vec(&json!({ "epoch": EPOCH, "generatedAt": iso_ms(NOW), "today": "x", "device": { "deviceNo": 3 }, "center": {}, "students": [] })).unwrap();
    assert!(matches!(read_answer(200, &staffless, NOW, NOW), Answer::Bad { .. }));
    let unknown_parts = serde_json::to_vec(&json!({ "epoch": EPOCH, "generatedAt": iso_ms(NOW), "today": "x", "device": { "deviceNo": 3 }, "center": {}, "students": [], "staff": [], "somethingNew": [1] })).unwrap();
    let Answer::Good(d) = read_answer(200, &unknown_parts, NOW, NOW) else { panic!("refused") };
    assert!(d.loaded.page.contains("somethingNew"));
}

#[test]
fn every_status_the_server_gives_means_what_it_says() {
    let cases: [(u16, &[u8], fn(&Answer) -> bool); 11] = [
        (401, br#"{"code":"pc_revoked"}"#, |a| matches!(a, Answer::Revoked)),
        // a proxy can answer 401 too
        (401, b"", |a| matches!(a, Answer::Refused { status: 401, code: None })),
        (401, br#"{"code":"other"}"#, |a| matches!(a, Answer::Refused { status: 401, code: Some(_) })),
        (403, br#"{"code":"x"}"#, |a| matches!(a, Answer::Refused { status: 403, code: Some(_) })),
        (404, b"", |a| matches!(a, Answer::Unavailable { status: 404 })),
        (413, br#"{"code":"offline_snapshot_too_large"}"#, |a| matches!(a, Answer::TooLarge)),
        (423, b"", |a| matches!(a, Answer::Suspended)),
        (429, b"", |a| matches!(a, Answer::RateLimited)),
        (500, b"", |a| matches!(a, Answer::Unavailable { status: 500 })),
        (503, b"", |a| matches!(a, Answer::Unavailable { status: 503 })),
        (302, b"", |a| matches!(a, Answer::Bad { status: 302, .. })),
    ];
    for (status, body, wanted) in cases {
        assert!(wanted(&read_answer(status, body, NOW, NOW)), "{status}");
    }
}

#[test]
fn a_refusal_a_revocation_and_a_failure_keep_every_file_and_say_so_after_a_restart() {
    let s = scratch();
    let mut store = ready(&s.0);
    let done = numbered(&mut store, 1);
    let page = store.snapshot_page().unwrap();
    let dir = folder(&s.0);
    let names = ["key.bin", "journal.bin", "acks.bin", "numbers.bin", "snapshot.bin"];
    let before: Vec<Vec<u8>> = names.iter().map(|n| fs::read(dir.join(n)).unwrap()).collect();
    let answers = vec![
        (Answer::Offline { detail: "no route".into() }, Outcome::Offline),
        (Answer::Unavailable { status: 503 }, Outcome::Unavailable),
        (Answer::RateLimited, Outcome::RateLimited),
        (Answer::Suspended, Outcome::Suspended),
        (Answer::TooLarge, Outcome::TooLarge),
        (Answer::Bad { status: 200, detail: "cut off".into() }, Outcome::BadAnswer),
        (Answer::Refused { status: 403, code: Some("x".into()) }, Outcome::Refused),
        (Answer::Revoked, Outcome::Revoked),
    ];
    for (answer, outcome) in answers {
        let r = store.apply_answer(answer, None, NOW).unwrap();
        assert_eq!(r.outcome, outcome);
        assert_eq!(r.snapshot.unwrap().epoch, EPOCH);
        assert_eq!(store.snapshot_page().unwrap(), page);
    }
    assert_eq!(names.iter().map(|n| fs::read(dir.join(n)).unwrap()).collect::<Vec<_>>(), before);
    // the session survives: nothing about the desk changed
    assert!(store.signed_in().is_some());
    drop(store);

    let st = Store::open(&s.0, &id(), false, NOW).unwrap();
    let status = st.status();
    assert_eq!(status.server.revoked_at, Some(NOW));
    assert_eq!(status.server.refused.as_ref().map(|r| r.status), Some(403));
    assert_eq!(status.unsent, 1);
    assert_eq!(st.ack_of(&done.id), None);
    assert_eq!(st.snapshot_page().unwrap(), page);
}

#[test]
fn a_changed_epoch_keeps_everything_until_someone_says_to_go_on() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    let page = store.snapshot_page().unwrap();
    let raw2 = snapshot_json(EPOCH2, 3, &verifier(PIN));

    let r = store.apply_answer(good(&raw2), None, NOW).unwrap();
    assert_eq!(r.outcome, Outcome::EpochChanged);
    assert_eq!(r.server_epoch.as_deref(), Some(EPOCH2));
    assert_eq!(r.snapshot.unwrap().epoch, EPOCH);
    assert_eq!(store.snapshot_page().unwrap(), page);
    assert_eq!(store.status().server.epoch_changed.unwrap().server, EPOCH2);
    assert_eq!(store.status().stranded, 0);
    // another epoch than the one named is not what was agreed to
    assert_eq!(store.apply_answer(good(&raw2), Some(EPOCH), NOW).unwrap().outcome, Outcome::EpochChanged);

    let r = store.apply_answer(good(&raw2), Some(EPOCH2), NOW).unwrap();
    assert_eq!(r.outcome, Outcome::Installed);
    assert_eq!(r.snapshot.unwrap().epoch, EPOCH2);
    // the old work is still there, and the count says it can no longer apply
    let status = store.status();
    assert_eq!((status.unsent, status.stranded), (1, 1));
    assert_eq!(status.server.epoch_changed, None);
    assert!(folder(&s.0).join(format!("snapshot.epoch-{EPOCH}.bin")).exists());
    // what is done from now on is on the new epoch, and the numbers go on
    store.test_session(STAFF, STAFF_KEY);
    assert_eq!(numbered(&mut store, 2).no.as_deref(), Some("OFF-3-2"));
    let records = store.unsent_records(None).unwrap();
    assert_eq!((records[0].epoch.as_str(), records[1].epoch.as_str()), (EPOCH, EPOCH2));
    assert_eq!(store.status().stranded, 1);
}

#[test]
fn a_snapshot_for_another_device_is_not_kept() {
    let s = scratch();
    let mut store = ready(&s.0);
    let page = store.snapshot_page().unwrap();
    assert_eq!(store.apply_answer(good(&snapshot_json(EPOCH, 4, &verifier(PIN))), None, NOW).unwrap().outcome, Outcome::BadAnswer);
    assert_eq!(store.snapshot_page().unwrap(), page);
}

#[test]
fn a_damaged_snapshot_is_reported_and_only_a_good_download_replaces_it() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    drop(store);
    let path = folder(&s.0).join("snapshot.bin");
    let mut bytes = fs::read(&path).unwrap();
    bytes[30] ^= 1;
    fs::write(&path, &bytes).unwrap();
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(code(st.snapshot_page()), ErrorCode::Damaged);
    assert_eq!(st.status().snapshot_error.map(|e| e.code), Some(ErrorCode::Damaged));
    assert_eq!(st.status().unsent, 1, "the journal is not its problem");
    assert_eq!(code(st.sign_in(STAFF, PIN, NOW)), ErrorCode::Damaged);
    st.test_session(STAFF, STAFF_KEY);
    assert_eq!(code(st.append(input(true, 2), NOW)), ErrorCode::Damaged);

    assert_eq!(st.apply_answer(Answer::Bad { status: 200, detail: "x".into() }, None, NOW).unwrap().outcome, Outcome::BadAnswer);
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(st.apply_answer(good(&snapshot_json(EPOCH, 3, &verifier(PIN))), None, NOW).unwrap().outcome, Outcome::Installed);
    assert!(st.snapshot_page().is_ok());
    assert!(folder(&s.0).join(format!("snapshot.damaged-{NOW}.bin")).exists());
}

#[test]
fn a_new_pin_set_online_ends_the_session_at_the_next_snapshot_and_the_same_one_does_not() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.sign_out();
    store.sign_in(STAFF, PIN, NOW).unwrap();
    store.apply_answer(good(&snapshot_json(EPOCH, 3, &verifier(PIN))), None, NOW).unwrap();
    assert!(store.signed_in().is_some());
    store.apply_answer(good(&snapshot_json(EPOCH, 3, &verifier("7777"))), None, NOW).unwrap();
    assert_eq!(store.signed_in(), None);
    assert_eq!(code(store.append(input(true, 1), NOW)), ErrorCode::NotSignedIn);
    assert_eq!(store.sign_in(STAFF, "7777", NOW).unwrap().staff_id, STAFF);
}

#[test]
fn the_clock_of_the_last_contact_is_kept_and_signs_what_comes_next() {
    let s = scratch();
    let mut store = ready(&s.0);
    store.record_server_time(&iso_ms(NOW + 90_000), NOW).unwrap();
    numbered(&mut store, 1);
    drop(store);
    let mut st = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(st.unsent_records(None).unwrap()[0].op.offset_ms, 90_000);
    assert_eq!(st.status().server.offset_ms, Some(90_000));
    assert_eq!(code(st.record_server_time("soon", NOW)), ErrorCode::BadOperation);
}

// ---------------------------------------------------------------------------------------------- a real download, from a local server

/// One answer per connection, then the thread ends and hands back what was asked.
fn serve(answers: Vec<Vec<u8>>) -> (String, std::thread::JoinHandle<Vec<String>>) {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    let thread = std::thread::spawn(move || {
        let mut heads = Vec::new();
        for answer in answers {
            let (mut sock, _) = listener.accept().unwrap();
            let mut head = Vec::new();
            let mut byte = [0u8; 1];
            while !head.ends_with(b"\r\n\r\n") && sock.read(&mut byte).unwrap() == 1 {
                head.push(byte[0]);
            }
            heads.push(String::from_utf8_lossy(&head).into_owned());
            sock.write_all(&answer).unwrap();
            let _ = sock.shutdown(std::net::Shutdown::Both);
        }
        heads
    });
    (base, thread)
}

fn http(status: &str, headers: &str, body: &[u8]) -> Vec<u8> {
    let mut out = format!("HTTP/1.1 {status}\r\n{headers}Connection: close\r\nContent-Length: {}\r\n\r\n", body.len()).into_bytes();
    out.extend_from_slice(body);
    out
}

fn client() -> reqwest::Client {
    let _ = rustls::crypto::ring::default_provider().install_default();
    reqwest::Client::builder().no_proxy().build().unwrap()
}

#[tokio::test]
async fn a_download_over_the_network_end_to_end() {
    let s = scratch();
    let raw = snapshot_json(EPOCH, 3, &verifier(PIN));
    let packed = gz(&raw);
    let mut cut_off = http("200 OK", "Content-Encoding: gzip\r\n", &packed);
    // says the whole length, and the connection drops half way
    cut_off.truncate(cut_off.len() - packed.len() / 2);
    let answers = vec![
        http("200 OK", "Content-Type: application/json\r\nContent-Encoding: gzip\r\n", &packed),
        cut_off,
        http("401 Unauthorized", "", br#"{"statusCode":401,"code":"pc_revoked"}"#),
        http("403 Forbidden", "", br#"{"code":"offline_revoked_full"}"#),
        http("423 Locked", "", b""),
        http("200 OK", "Content-Type: application/json\r\n", &raw),
    ];
    let (base, server) = serve(answers);
    let http = client();
    let mut store = Store::open(&s.0, &id(), true, NOW).unwrap();

    let first = snapshot::download(&http, &base, "pcd_token").await;
    assert_eq!(store.apply_answer(first, None, NOW).unwrap().outcome, Outcome::Installed);
    let page = store.snapshot_page().unwrap();

    let second = snapshot::download(&http, &base, "pcd_token").await;
    assert!(matches!(second, Answer::Bad { status: 200, .. }), "{second:?}");
    assert_eq!(store.apply_answer(second, None, NOW).unwrap().outcome, Outcome::BadAnswer);
    assert_eq!(store.snapshot_page().unwrap(), page);

    for wanted in [Outcome::Revoked, Outcome::Refused, Outcome::Suspended, Outcome::Installed] {
        let answer = snapshot::download(&http, &base, "pcd_token").await;
        assert_eq!(store.apply_answer(answer, None, NOW).unwrap().outcome, wanted);
        assert_eq!(store.snapshot_page().unwrap(), page);
    }

    let heads = server.join().unwrap();
    assert_eq!(heads.len(), 6);
    assert!(heads[0].starts_with(&format!("GET {} HTTP/1.1", snapshot::SNAPSHOT_PATH)), "{}", heads[0]);
    assert!(heads[0].to_ascii_lowercase().contains("authorization: bearer pcd_token"), "{}", heads[0]);
    assert!(!heads[0].to_ascii_lowercase().contains("cookie"), "{}", heads[0]);
}

#[tokio::test]
async fn no_server_at_all_is_being_offline() {
    let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
    let base = format!("http://{}", listener.local_addr().unwrap());
    drop(listener);
    assert!(matches!(snapshot::download(&client(), &base, "t").await, Answer::Offline { .. }));
}

// ---------------------------------------------------------------------------------------------- who else is there

#[test]
fn two_threads_share_one_writer_and_no_number_is_given_twice() {
    let s = scratch();
    let store = Arc::new(Mutex::new(ready(&s.0)));
    let threads: Vec<_> = (0..8)
        .map(|t| {
            let store = store.clone();
            std::thread::spawn(move || {
                (0..10).map(|i| numbered(&mut store.lock().unwrap(), t * 100 + i).no.unwrap()).collect::<Vec<_>>()
            })
        })
        .collect();
    let mut all: Vec<u64> = threads.into_iter().flat_map(|t| t.join().unwrap()).map(|no| seq_of(&no)).collect();
    all.sort_unstable();
    assert_eq!(all, (1..=80).collect::<Vec<u64>>());
    drop(store);
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().journal.entries.len(), 80);
}

#[cfg(windows)]
#[test]
fn a_second_running_copy_is_told_the_store_is_busy_and_touches_nothing() {
    let s = scratch();
    let mut store = ready(&s.0);
    numbered(&mut store, 1);
    assert_eq!(code(Store::open(&s.0, &id(), false, NOW)), ErrorCode::Busy);
    assert_eq!(numbered(&mut store, 2).no.as_deref(), Some("OFF-3-2"));
    drop(store);
    assert_eq!(Store::open(&s.0, &id(), false, NOW).unwrap().journal.entries.len(), 2);
}

#[test]
fn each_center_and_device_has_its_own_data_and_its_own_numbers() {
    let s = scratch();
    let mut a = ready(&s.0);
    numbered(&mut a, 1);
    drop(a);
    let other = Identity::new("other.ecms.tadreb.live", 3).unwrap();
    let mut b = Store::open(&s.0, &other, true, NOW).unwrap();
    assert_eq!(b.status().unsent, 0);
    b.apply_answer(good(&snapshot_json(EPOCH, 3, &verifier(PIN))), None, NOW).unwrap();
    b.test_session(STAFF, STAFF_KEY);
    assert_eq!(numbered(&mut b, 1).no.as_deref(), Some("OFF-3-1"));
    let same_center = Identity::new(HOST, 4).unwrap();
    let mut c = Store::open(&s.0, &same_center, true, NOW).unwrap();
    c.apply_answer(good(&snapshot_json(EPOCH, 4, &verifier(PIN))), None, NOW).unwrap();
    c.test_session(STAFF, STAFF_KEY);
    assert_eq!(numbered(&mut c, 1).no.as_deref(), Some("OFF-4-1"));
    drop(b);
    drop(c);

    let others = other_data_sets(&s.0, Some(&id()));
    assert_eq!(others.iter().map(|o| (o.host.as_str(), o.device_no, o.has_records)).collect::<Vec<_>>(), vec![(HOST, 4, true), ("other.ecms.tadreb.live", 3, true)]);
    assert_eq!(other_data_sets(&s.0, None).len(), 3);
    let a = Store::open(&s.0, &id(), false, NOW).unwrap();
    assert_eq!(a.status().records, 1);
}

#[test]
fn a_pc_that_lost_its_approval_still_finds_its_data() {
    let s = scratch();
    assert_eq!(newest_for_host(&s.0, HOST), None);
    let mut a = ready(&s.0);
    numbered(&mut a, 1);
    drop(a);
    assert_eq!(newest_for_host(&s.0, HOST), Some(id()));
    assert_eq!(newest_for_host(&s.0, "other.ecms.tadreb.live"), None);
}

#[test]
fn a_folder_name_can_only_be_a_center_and_a_device() {
    assert_eq!(id().folder(), "d3~demo.ecms.tadreb.live");
    assert_eq!(Identity::parse("d3~demo.ecms.tadreb.live"), Some(id()));
    assert_eq!(Identity::new("con", 1).unwrap().folder(), "d1~con");
    for host in ["", "..", "a/b", "a\\b", "a..b", ".a", "A.com", "a b", "a~b"] {
        assert!(Identity::new(host, 1).is_err(), "{host}");
    }
    assert!(Identity::new("a.com", 1_000_000_000).is_err());
    for name in ["d3", "x3~a.com", "d~a.com", "d03~a.com", "d3~A.com", "d3~.."] {
        assert_eq!(Identity::parse(name), None, "{name}");
    }
}

#[test]
fn only_the_bundled_reception_page_may_ask() {
    let local = Url::parse("http://tauri.localhost/").unwrap();
    let is = |u: &str| is_offline_page(&Url::parse(u).unwrap(), &local);
    assert!(is("http://tauri.localhost/reception/index.html"));
    assert!(is("http://tauri.localhost/reception/index.html#/pos"));
    assert!(!is("http://tauri.localhost/index.html"), "the picker");
    assert!(!is("http://tauri.localhost/reception"), "not under the folder");
    assert!(!is("http://tauri.localhost/reception/../index.html"));
    assert!(!is("https://tauri.localhost/reception/index.html"));
    assert!(!is("https://demo.ecms.tadreb.live/reception/index.html"), "a center's live page");
    assert!(!is("http://tauri.localhost.evil.example/reception/index.html"));
    assert!(!is("about:blank"));
}

#[test]
fn an_error_serializes_as_the_page_reads_it() {
    let mut e = StoreError::new(ErrorCode::PinLocked);
    e.locked_until = Some(5);
    assert_eq!(serde_json::to_value(&e).unwrap(), json!({ "code": "pin_locked", "lockedUntil": 5 }));
    assert_eq!(serde_json::to_value(StoreError::new(ErrorCode::KeyLost).file("key")).unwrap(), json!({ "code": "key_lost", "file": "key" }));
}
