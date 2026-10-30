//! This PC's own settings (`station.json` in the app data dir, via the store plugin): the printer and silent-print choice, the
//! center it was approved for, an install id for the update rollout. Everything here is per Windows user on this PC.
//! The device token is not here: it is in Windows Credential Manager (secure.rs).
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

pub const STORE_FILE: &str = "station.json";

/// What the app remembers of an approval. `host` is the center it belongs to.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PcRecord {
    pub host: String,
    pub device_no: u32,
    pub name: String,
    pub profile: String,
    /// Unix seconds of the last answer from the server.
    #[serde(default)]
    pub last_contact: u64,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Station {
    /// Random, made once. Only for the update rollout's percentage.
    pub install_id: String,
    /// Native silent printing is off until someone turns it on here and picks a printer.
    pub silent_print: bool,
    pub printer: Option<String>,
    pub pcs: Vec<PcRecord>,
    /// Centers whose first-run page said «المتابعة دون موافقة»; the page is not shown again for them.
    pub skipped: Vec<String>,
    /// The center slug from the installer's name (tag.rs) already dealt with: a new name means a new tie.
    pub tag_seen: Option<String>,
    /// An update downloaded and verified, kept for «لاحقًا» (update.rs): (version, sha256 hex of the file).
    pub pending_update: Option<(String, String)>,
}

impl Station {
    pub fn pc_for(&self, host: &str) -> Option<&PcRecord> {
        self.pcs.iter().find(|p| p.host == host)
    }

    /// One record per center, the newest kept.
    pub fn set_pc(&mut self, pc: PcRecord) {
        self.pcs.retain(|p| p.host != pc.host);
        self.pcs.push(pc);
    }

    pub fn forget_pc(&mut self, host: &str) {
        self.pcs.retain(|p| p.host != host);
    }

    /// A printer is chosen and silent printing is on: the page may hand its receipts to the shell.
    #[cfg_attr(not(windows), allow(dead_code))]
    pub fn native_print_on(&self) -> bool {
        self.silent_print && self.printer.as_deref().is_some_and(|p| !p.trim().is_empty())
    }
}

pub fn load<R: Runtime>(app: &AppHandle<R>) -> Station {
    app.store(STORE_FILE).ok().and_then(|s| s.get("station")).and_then(|v| serde_json::from_value(v).ok()).unwrap_or_default()
}

pub fn save<R: Runtime>(app: &AppHandle<R>, station: &Station) {
    if let Ok(store) = app.store(STORE_FILE) {
        store.set("station", json!(station));
        let _ = store.save();
    }
}

/// Load, change, save.
pub fn update<R: Runtime>(app: &AppHandle<R>, f: impl FnOnce(&mut Station)) -> Station {
    let mut s = load(app);
    f(&mut s);
    save(app, &s);
    s
}

/// The install id, made on first use.
pub fn install_id<R: Runtime>(app: &AppHandle<R>) -> String {
    let s = load(app);
    if !s.install_id.is_empty() {
        return s.install_id;
    }
    let mut bytes = [0u8; 16];
    if getrandom::fill(&mut bytes).is_err() {
        // only a percentage depends on it: a weak id would do no harm
        bytes[..8].copy_from_slice(&std::process::id().to_le_bytes().repeat(2));
    }
    let id: String = bytes.iter().map(|b| format!("{b:02x}")).collect();
    update(app, |s| s.install_id = id.clone());
    id
}

#[cfg(test)]
mod tests {
    use super::*;

    fn pc(host: &str, no: u32) -> PcRecord {
        PcRecord { host: host.into(), device_no: no, name: "x".into(), profile: "reception".into(), last_contact: 0 }
    }

    #[test]
    fn one_approval_per_center() {
        let mut s = Station::default();
        s.set_pc(pc("a.com", 1));
        s.set_pc(pc("b.com", 2));
        s.set_pc(pc("a.com", 7));
        assert_eq!(s.pcs.len(), 2);
        assert_eq!(s.pc_for("a.com").unwrap().device_no, 7);
        s.forget_pc("a.com");
        assert_eq!(s.pc_for("a.com"), None);
        assert!(s.pc_for("b.com").is_some());
    }

    #[test]
    fn silent_print_needs_the_switch_and_a_printer() {
        let mut s = Station::default();
        assert!(!s.native_print_on());
        s.silent_print = true;
        assert!(!s.native_print_on());
        s.printer = Some("  ".into());
        assert!(!s.native_print_on());
        s.printer = Some("XP-80".into());
        assert!(s.native_print_on());
        s.silent_print = false;
        assert!(!s.native_print_on());
    }

    #[test]
    fn a_file_from_an_older_release_or_a_hand_edit_still_reads() {
        let s: Station = serde_json::from_str(r#"{"printer":"XP-80","unknown":1}"#).unwrap();
        assert_eq!(s.printer.as_deref(), Some("XP-80"));
        assert!(!s.silent_print);
        assert!(s.pcs.is_empty());
    }
}
