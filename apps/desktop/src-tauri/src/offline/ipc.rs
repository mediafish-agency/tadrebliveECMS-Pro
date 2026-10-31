//! What the bundled reception page may ask of the store. These are the only ways in, and each is held twice: `capabilities/offline.json` grants them to local pages only, so
//! a center's live page in the same window has no way to call them (no `remote` block), and each command checks the caller's own URL ([`is_offline_page`]), because a
//! capability cannot tell the reception page from the picker. Nothing is called on the way to a center: no file is touched and no request made until a page asks.
//!
//! The page names no center: the store is always the open or saved center's, so a page cannot reach another's. It never sees a PIN check or a key.
use std::sync::Mutex;

use serde::Serialize;
use tauri::{AppHandle, Manager, Url, WebviewWindow};
use zeroize::Zeroizing;

use super::snapshot::{self, Answer};
use super::store::{Appended, AppendInput, Identity, OtherDataSet, RefreshReport, SignedIn, Status, Store, UnsentRecord};
use super::{data_root, now_ms, ErrorCode, StoreError};
use crate::Shell;

/// The one writer: two windows and every command go through this.
#[derive(Default)]
pub struct OfflineState {
    store: Mutex<Option<Store>>,
}

/// The bundled reception page: the app's own origin, under `reception/`.
pub fn is_offline_page(url: &Url, local: &Url) -> bool {
    crate::nav::same_origin(url, local) && url.path().starts_with("/reception/")
}

fn page_only(app: &AppHandle, window: &WebviewWindow) -> Result<(), StoreError> {
    let url = window.url().map_err(|e| StoreError::new(ErrorCode::NotThisPage).detail(e.to_string()))?;
    if is_offline_page(&url, &app.state::<Shell>().local) {
        Ok(())
    } else {
        Err(StoreError::new(ErrorCode::NotThisPage))
    }
}

/// The center in question, and whether this PC is approved for it now. A revoked PC has lost its record: its data set is still found on the disk.
fn identity(app: &AppHandle) -> Result<(Identity, bool), StoreError> {
    let shell = app.state::<Shell>();
    let open = shell.center.lock().unwrap().clone();
    let host = open.or_else(|| crate::recent::load(app).current).ok_or_else(|| StoreError::new(ErrorCode::NoCenter))?;
    if let Some(pc) = crate::station::load(app).pc_for(&host) {
        return Ok((Identity::new(&host, pc.device_no)?, true));
    }
    let root = data_root()?;
    match super::store::newest_for_host(&root, &host) {
        Some(id) => Ok((id, false)),
        None => Err(StoreError::new(ErrorCode::NotApproved)),
    }
}

/// The store of `id`, opening it if it is not the one open. Another center's closes first, and its session goes with it.
fn store_of<'a>(slot: &'a mut Option<Store>, id: &Identity, create: bool) -> Result<&'a mut Store, StoreError> {
    if slot.as_ref().is_some_and(|s| s.identity() != id) {
        *slot = None;
    }
    if slot.is_none() {
        *slot = Some(Store::open(&data_root()?, id, create, now_ms())?);
    }
    Ok(slot.as_mut().expect("just set"))
}

/// One thing under the lock, on the current center's store.
fn with_store<T>(app: &AppHandle, f: impl FnOnce(&mut Store) -> Result<T, StoreError>) -> Result<T, StoreError> {
    let (id, _) = identity(app)?;
    let state = app.state::<OfflineState>();
    let mut slot = state.store.lock().unwrap();
    let store = store_of(&mut slot, &id, false)?;
    f(store)
}

/// Everything the screen shows about the store. It always answers: a store that cannot open says why, and creates nothing.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StatusView {
    pub approved: bool,
    pub host: Option<String>,
    /// What stops the store, when something does. `status` is then empty.
    pub error: Option<StoreError>,
    pub status: Option<Status>,
    /// Other data sets in the folder. They are not mixed in, sent or deleted.
    pub others: Vec<OtherDataSet>,
}

#[tauri::command]
pub async fn offline_status(app: AppHandle, window: WebviewWindow) -> Result<StatusView, StoreError> {
    page_only(&app, &window)?;
    let root = data_root()?;
    let (id, approved) = match identity(&app) {
        Ok(found) => found,
        Err(e) => {
            let host = app.state::<Shell>().center.lock().unwrap().clone().or_else(|| crate::recent::load(&app).current);
            return Ok(StatusView { approved: false, host, error: Some(e), status: None, others: super::store::other_data_sets(&root, None) });
        }
    };
    let host = Some(id.host.clone());
    let others = super::store::other_data_sets(&root, Some(&id));
    let state = app.state::<OfflineState>();
    let mut slot = state.store.lock().unwrap();
    let view = match store_of(&mut slot, &id, false) {
        Ok(store) => StatusView { approved, host, error: None, status: Some(store.status()), others },
        Err(e) => StatusView { approved, host, error: Some(e), status: None, others },
    };
    Ok(view)
}

/// The snapshot as JSON, without any PIN check.
#[tauri::command]
pub async fn offline_snapshot(app: AppHandle, window: WebviewWindow) -> Result<tauri::ipc::Response, StoreError> {
    page_only(&app, &window)?;
    let page = with_store(&app, |s| s.snapshot_page())?;
    Ok(tauri::ipc::Response::new(page))
}

/// Download again. Asked for, never by itself. `acceptEpoch`: the epoch an earlier answer named, to go on with it (§5).
#[tauri::command]
pub async fn offline_refresh(app: AppHandle, window: WebviewWindow, accept_epoch: Option<String>) -> Result<RefreshReport, StoreError> {
    page_only(&app, &window)?;
    let (id, approved) = identity(&app)?;
    if !approved {
        return Err(StoreError::new(ErrorCode::NotApproved));
    }
    let token = crate::secure::read(&app, &id.host).ok_or_else(|| StoreError::new(ErrorCode::NotApproved))?;
    let http = app.state::<Shell>().http.clone();
    // made before the network: a key or journal problem says so now, and with no data the folder is ready for the first download
    {
        let state = app.state::<OfflineState>();
        let mut slot = state.store.lock().unwrap();
        store_of(&mut slot, &id, true)?;
    }
    let answer: Answer = snapshot::download(&http, &format!("https://{}", id.host), &token).await;
    let state = app.state::<OfflineState>();
    let mut slot = state.store.lock().unwrap();
    let store = store_of(&mut slot, &id, true)?;
    let report = store.apply_answer(answer, accept_epoch.as_deref(), now_ms())?;
    Ok(report)
}

#[tauri::command]
pub async fn offline_sign_in(app: AppHandle, window: WebviewWindow, staff_id: u64, pin: String) -> Result<SignedIn, StoreError> {
    let pin = Zeroizing::new(pin);
    page_only(&app, &window)?;
    let (id, _) = identity(&app)?;
    let check = {
        let state = app.state::<OfflineState>();
        let mut slot = state.store.lock().unwrap();
        store_of(&mut slot, &id, false)?.begin_sign_in(staff_id, &pin, now_ms())?
    };
    // scrypt, off the lock: another window's append does not wait for it
    let (check, key) = tauri::async_runtime::spawn_blocking(move || {
        let key = check.derive(&pin);
        (check, key)
    })
    .await
    .map_err(|e| StoreError::new(ErrorCode::Io).detail(e.to_string()))?;
    let state = app.state::<OfflineState>();
    let mut slot = state.store.lock().unwrap();
    let store = store_of(&mut slot, &id, false)?;
    let signed_in = store.finish_sign_in(check, key?, now_ms())?;
    Ok(signed_in)
}

#[tauri::command]
pub async fn offline_sign_out(app: AppHandle, window: WebviewWindow) -> Result<(), StoreError> {
    page_only(&app, &window)?;
    with_store(&app, |s| {
        s.sign_out();
        Ok(())
    })
}

/// Returns only after the record is on the disk.
#[tauri::command]
pub async fn offline_append(app: AppHandle, window: WebviewWindow, input: AppendInput) -> Result<Appended, StoreError> {
    page_only(&app, &window)?;
    with_store(&app, |s| s.append(input, now_ms()))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct UnsentList {
    /// All of them, whatever `limit` said.
    pub count: u64,
    pub records: Vec<UnsentRecord>,
}

#[tauri::command]
pub async fn offline_unsent(app: AppHandle, window: WebviewWindow, limit: Option<usize>) -> Result<UnsentList, StoreError> {
    page_only(&app, &window)?;
    with_store(&app, |s| Ok(UnsentList { count: s.unsent_count(), records: s.unsent_for_page(limit)? }))
}
