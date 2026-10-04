//! Remembered centers (`centers.json` in the app config dir, via the store plugin):
//! `current` = host to auto-open at launch, `recent` = up to 8 hosts, newest first, `zoom` = page zoom.
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Runtime};
use tauri_plugin_store::StoreExt;

use crate::center::{CenterInfo, CenterKind};

pub const STORE_FILE: &str = "centers.json";
pub const MAX_RECENT: usize = 8;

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
}

impl Recent {
    pub fn from_info(info: &CenterInfo, now: u64) -> Self {
        Self {
            host: info.host.clone(),
            kind: info.kind,
            slug: info.slug.clone(),
            name_ar: info.name_ar.clone(),
            name_en: info.name_en.clone(),
            last_used: now,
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

#[derive(Debug, Default)]
pub struct Saved {
    pub current: Option<String>,
    pub recent: Vec<Recent>,
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Tolerates a missing or hand-edited file: unreadable entries are skipped, never fatal.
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
    let current = store.get("current").and_then(|v| v.as_str().map(str::to_owned)).filter(|h| recent.iter().any(|r| &r.host == h));
    Saved { current, recent }
}

/// Make `info` the current center and the newest recent entry.
pub fn remember<R: Runtime>(app: &AppHandle<R>, info: &CenterInfo) {
    let Ok(store) = app.store(STORE_FILE) else { return };
    let list = push(load(app).recent, Recent::from_info(info, now()));
    store.set("recent", json!(list));
    store.set("current", json!(info.host));
    let _ = store.save();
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
        Recent { host: host.into(), kind: CenterKind::Tenant, slug: None, name_ar: None, name_en: None, last_used: t }
    }

    #[test]
    fn newest_first_without_duplicates() {
        let list = push(vec![r("a.com", 1), r("b.com", 2)], r("b.com", 3));
        assert_eq!(list.iter().map(|x| x.host.as_str()).collect::<Vec<_>>(), ["b.com", "a.com"]);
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
    }
}
