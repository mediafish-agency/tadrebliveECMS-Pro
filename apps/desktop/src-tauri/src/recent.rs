//! Remembered centers (`centers.json` in the app data dir, via the store plugin):
//! `current` = host to auto-open at launch, `recent` = up to 8 hosts, newest first, `zoom` = page zoom,
//! `version` = the store's layout ([`STORE_VERSION`]; a file without it is 0.1.0's, version 1).
//!
//! Version 2 (0.2.0): the platform console moved from `ecms.tadreb.live` to its own host (Phase 7), so a 0.1.0 entry of
//! kind `platform` on `ecms.tadreb.live` becomes `admin.ecms.tadreb.live` on the first load (and `current` with it); two
//! entries that end up on the same host are merged. The zoom is kept as it is. Each entry also remembers which page of
//! the center it opened (`entry`: the staff app or «دخول الطلاب»; 0.1.0's entries read as the staff app).
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

use crate::center::{CenterInfo, CenterKind, Entry, CONSOLE_HOST, PLATFORM_HOST};

pub const STORE_FILE: &str = "centers.json";
pub const MAX_RECENT: usize = 8;
/// The store layout this version writes.
pub const STORE_VERSION: u64 = 2;

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Recent {
    pub host: String,
    pub kind: CenterKind,
    #[serde(default)]
    pub slug: Option<String>,
    #[serde(default)]
    pub name_ar: Option<String>,
    #[serde(default)]
    pub name_en: Option<String>,
    /// Unix seconds.
    #[serde(default)]
    pub last_used: u64,
    /// The page last opened there (0.1.0's entries: the staff app).
    #[serde(default)]
    pub entry: Entry,
    /// D1: the center's logo as a `data:` URL, for the app's own pages (none when it has none, or none was fetched).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub logo: Option<String>,
}

impl Recent {
    pub fn from_info(info: &CenterInfo, entry: Entry, now: u64) -> Self {
        Self {
            host: info.host.clone(),
            kind: info.kind,
            slug: info.slug.clone(),
            name_ar: info.name_ar.clone(),
            name_en: info.name_en.clone(),
            last_used: now,
            entry,
            logo: info.logo.clone(),
        }
    }
}

/// Put `item` first, drop older entries for the same host, keep at most [`MAX_RECENT`].
pub fn push(mut list: Vec<Recent>, item: Recent) -> Vec<Recent> {
    list.retain(|r| r.host != item.host);
    list.insert(0, item);
    list.truncate(MAX_RECENT);
    list
}

/// Store version 1 → 2: the console's old address becomes its own host; entries on the same host are merged (the
/// newer position, the latest `last_used`); `current` follows the move.
pub fn migrate_v1(list: Vec<Recent>, current: Option<String>) -> (Vec<Recent>, Option<String>) {
    let moved = |r: &Recent| r.kind == CenterKind::Platform && r.host == PLATFORM_HOST;
    let current_moved = current.as_deref() == Some(PLATFORM_HOST) && list.iter().any(moved);
    let mut out: Vec<Recent> = Vec::with_capacity(list.len());
    for mut r in list {
        if moved(&r) {
            r.host = CONSOLE_HOST.to_owned();
        }
        match out.iter_mut().find(|o| o.host == r.host) {
            Some(kept) => kept.last_used = kept.last_used.max(r.last_used),
            None => out.push(r),
        }
    }
    out.truncate(MAX_RECENT);
    let current = if current_moved { Some(CONSOLE_HOST.to_owned()) } else { current };
    (out, current)
}

#[derive(Debug, Default)]
pub struct Saved {
    pub current: Option<String>,
    pub recent: Vec<Recent>,
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Tolerates a missing or hand-edited file: unreadable entries are skipped, never fatal. An older store is migrated
/// (and saved) on the first load.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Saved {
    let Ok(store) = app.store(STORE_FILE) else { return Saved::default() };
    let recent: Vec<Recent> = store
        .get("recent")
        .and_then(|v| v.as_array().cloned())
        .unwrap_or_default()
        .into_iter()
        .filter_map(|v| serde_json::from_value(v).ok())
        .take(MAX_RECENT)
        .collect();
    let current = store.get("current").and_then(|v| v.as_str().map(str::to_owned));
    let version = store.get("version").and_then(|v| v.as_u64()).unwrap_or(1);
    let (recent, current) = if version < STORE_VERSION {
        let (recent, current) = migrate_v1(recent, current);
        store.set("recent", json!(recent));
        match &current {
            Some(h) => store.set("current", json!(h)),
            None => {
                store.delete("current");
            }
        }
        store.set("version", json!(STORE_VERSION));
        let _ = store.save();
        (recent, current)
    } else {
        (recent, current)
    };
    let current = current.filter(|h| recent.iter().any(|r| &r.host == h));
    Saved { current, recent }
}

/// Make `info` the current center and the newest recent entry.
pub fn remember<R: Runtime>(app: &AppHandle<R>, info: &CenterInfo, entry: Entry) {
    let list = push(load(app).recent, Recent::from_info(info, entry, now()));
    let Ok(store) = app.store(STORE_FILE) else { return };
    store.set("recent", json!(list));
    store.set("current", json!(info.host));
    store.set("version", json!(STORE_VERSION));
    let _ = store.save();
}

/// The page this center opens on next time (the menu's «شاشة الاستقبال» / «نظام الموظفين»).
pub fn set_entry<R: Runtime>(app: &AppHandle<R>, host: &str, entry: Entry) {
    let mut list = load(app).recent;
    let Some(item) = list.iter_mut().find(|r| r.host == host) else { return };
    item.entry = entry;
    if let Ok(store) = app.store(STORE_FILE) {
        store.set("recent", json!(list));
        let _ = store.save();
    }
}

/// Remove `host` from the list (and stop auto-opening it). Returns the new list.
pub fn forget<R: Runtime>(app: &AppHandle<R>, host: &str) -> Vec<Recent> {
    let saved = load(app);
    let list: Vec<Recent> = saved.recent.into_iter().filter(|r| r.host != host).collect();
    if let Ok(store) = app.store(STORE_FILE) {
        store.set("recent", json!(list));
        if saved.current.as_deref() == Some(host) {
            store.delete("current");
        }
        let _ = store.save();
    }
    list
}

pub fn zoom<R: Runtime>(app: &AppHandle<R>) -> f64 {
    app.store(STORE_FILE)
        .ok()
        .and_then(|s| s.get("zoom"))
        .and_then(|v| v.as_f64())
        .filter(|z| (crate::ZOOM_MIN..=crate::ZOOM_MAX).contains(z))
        .unwrap_or(1.0)
}

pub fn set_zoom<R: Runtime>(app: &AppHandle<R>, zoom: f64) {
    if let Ok(store) = app.store(STORE_FILE) {
        store.set("zoom", json!(zoom));
        let _ = store.save();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn r(host: &str, t: u64) -> Recent {
        Recent {
            host: host.into(),
            kind: CenterKind::Tenant,
            slug: None,
            name_ar: None,
            name_en: None,
            last_used: t,
            entry: Entry::Staff,
            logo: None,
        }
    }
    fn p(host: &str, t: u64) -> Recent {
        Recent { kind: CenterKind::Platform, ..r(host, t) }
    }
    fn hosts(list: &[Recent]) -> Vec<&str> {
        list.iter().map(|x| x.host.as_str()).collect()
    }

    #[test]
    fn newest_first_without_duplicates() {
        let list = push(vec![r("a.com", 1), r("b.com", 2)], r("b.com", 3));
        assert_eq!(hosts(&list), ["b.com", "a.com"]);
        assert_eq!(list[0].last_used, 3);
    }

    #[test]
    fn keeps_at_most_eight() {
        let mut list = Vec::new();
        for i in 0..12 {
            list = push(list, r(&format!("c{i}.com"), i));
        }
        assert_eq!(list.len(), MAX_RECENT);
        assert_eq!(list[0].host, "c11.com");
        assert_eq!(list[7].host, "c4.com");
    }

    #[test]
    fn reads_older_entries_without_optional_fields() {
        let v: Recent = serde_json::from_str(r#"{"host":"x.com","kind":"platform"}"#).unwrap();
        assert_eq!(v.kind, CenterKind::Platform);
        assert_eq!(v.last_used, 0);
        assert_eq!(v.entry, Entry::Staff);
        let v: Recent = serde_json::from_str(r#"{"host":"x.com","kind":"tenant","entry":"students"}"#).unwrap();
        assert_eq!(v.entry, Entry::Students);
    }

    #[test]
    fn a_0_1_0_console_entry_moves_to_the_console_host() {
        // what 0.1.0 wrote (`centers.json`: recent + current, no version)
        let v1: Vec<Recent> = serde_json::from_str(
            r#"[{"host":"demo.ecms.tadreb.live","kind":"tenant","slug":"demo","nameAr":"مركز النور","nameEn":null,"lastUsed":20},
                {"host":"ecms.tadreb.live","kind":"platform","slug":null,"nameAr":null,"nameEn":null,"lastUsed":10}]"#,
        )
        .unwrap();
        let (list, current) = migrate_v1(v1, Some("ecms.tadreb.live".into()));
        assert_eq!(hosts(&list), ["demo.ecms.tadreb.live", "admin.ecms.tadreb.live"]);
        assert_eq!(list[1].kind, CenterKind::Platform);
        assert_eq!(list[1].last_used, 10);
        assert_eq!(current.as_deref(), Some("admin.ecms.tadreb.live"));
    }

    #[test]
    fn the_migration_merges_duplicates_and_keeps_the_rest() {
        // the console already added by hand on its new host (newer), and the old entry further down
        let (list, current) =
            migrate_v1(vec![p("admin.ecms.tadreb.live", 5), r("a.com", 4), p("ecms.tadreb.live", 9)], Some("a.com".into()));
        assert_eq!(hosts(&list), ["admin.ecms.tadreb.live", "a.com"]);
        assert_eq!(list[0].last_used, 9);
        assert_eq!(current.as_deref(), Some("a.com"));
        // a center entry on the marketing host (never written by 0.1.0) is left alone, and so is `current`
        let (list, current) = migrate_v1(vec![r("ecms.tadreb.live", 1)], Some("ecms.tadreb.live".into()));
        assert_eq!(hosts(&list), ["ecms.tadreb.live"]);
        assert_eq!(current.as_deref(), Some("ecms.tadreb.live"));
        // nothing to move: unchanged
        let before = vec![r("a.com", 2), p("admin.ecms.tadreb.live", 1)];
        assert_eq!(migrate_v1(before.clone(), None), (before, None));
    }
}
