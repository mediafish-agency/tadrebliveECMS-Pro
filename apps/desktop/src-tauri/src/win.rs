//! Windows only: the small OS and WebView2 calls the shell needs. Each takes plain values or raw WebView2 interfaces, so
//! the callers stay readable and this file compiles on its own (`apps/desktop/README.md`, Develop).
#![allow(clippy::missing_safety_doc)]
use std::ffi::c_void;

use webview2_com::Microsoft::Web::WebView2::Win32::{
    GetAvailableCoreWebView2BrowserVersionString, ICoreWebView2, ICoreWebView2Environment, ICoreWebView2Environment6,
    ICoreWebView2NavigationCompletedEventArgs2, ICoreWebView2PrintSettings2, ICoreWebView2Settings2, ICoreWebView2_16,
    COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER, COREWEBVIEW2_PRINT_MEDIA_SIZE_DEFAULT, COREWEBVIEW2_PRINT_STATUS,
    COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED, COREWEBVIEW2_WEB_ERROR_STATUS,
};
use webview2_com::{take_pwstr, NavigationCompletedEventHandler, PrintCompletedHandler, ProcessFailedEventHandler};
use windows::core::{Interface, BOOL, HSTRING, PCWSTR, PWSTR};
use windows::Win32::Foundation::{ERROR_INSUFFICIENT_BUFFER, ERROR_NOT_FOUND, FILETIME};
use windows::Win32::Graphics::Printing::{
    EnumPrintersW, GetDefaultPrinterW, PRINTER_ENUM_CONNECTIONS, PRINTER_ENUM_LOCAL, PRINTER_INFO_4W,
};
use windows::Win32::Security::Credentials::{
    CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_FLAGS, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
};
use windows::Win32::Storage::Packaging::Appx::GetCurrentPackageFullName;
use winreg::enums::{HKEY_CURRENT_USER, KEY_READ, KEY_WRITE};
use winreg::RegKey;

// ------------------------------------------------------------------------------------------------ registry

/// `hooks.nsh` writes it (`ECMS_TIE_KEY`).
const TIE_KEY: &str = r"Software\live.tadreb.ecms";
const TIE_VALUE: &str = "InstallerName";
const RUN_KEY: &str = r"Software\Microsoft\Windows\CurrentVersion\Run";
const RUN_VALUE: &str = "ECMS Pro";

/// The file name the installer ran under, when it carried a center's name.
pub fn installer_name() -> Option<String> {
    RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(TIE_KEY, KEY_READ).ok()?.get_value(TIE_VALUE).ok()
}

/// «التشغيل مع ويندوز»: is this exe the one registered to start at sign-in?
pub fn autostart_enabled() -> bool {
    let Ok(run) = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_KEY, KEY_READ) else { return false };
    run.get_value::<String, _>(RUN_VALUE).is_ok()
}

pub fn set_autostart(on: bool, exe: &std::path::Path) -> std::io::Result<()> {
    let run = RegKey::predef(HKEY_CURRENT_USER).open_subkey_with_flags(RUN_KEY, KEY_READ | KEY_WRITE)?;
    if on {
        run.set_value(RUN_VALUE, &format!("\"{}\"", exe.display()))
    } else {
        match run.delete_value(RUN_VALUE) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e),
            _ => Ok(()),
        }
    }
}

// ------------------------------------------------------------------------------------------------ package identity

/// The full package name when this process runs inside an MSIX package (the Store route): no NSIS, no Tauri updater.
pub fn package_full_name() -> Option<String> {
    let mut len = 0u32;
    // ERROR_INSUFFICIENT_BUFFER = packaged; APPMODEL_ERROR_NO_PACKAGE = not.
    let first = unsafe { GetCurrentPackageFullName(&mut len, None) };
    if first != ERROR_INSUFFICIENT_BUFFER {
        return None;
    }
    let mut buf = vec![0u16; len as usize];
    let second = unsafe { GetCurrentPackageFullName(&mut len, Some(PWSTR(buf.as_mut_ptr()))) };
    second.is_ok().then(|| String::from_utf16_lossy(&buf[..buf.iter().position(|c| *c == 0).unwrap_or(buf.len())]))
}

// ------------------------------------------------------------------------------------------------ WebView2 runtime

/// The installed WebView2 runtime's version, or None when there is none.
pub fn webview2_version() -> Option<String> {
    let mut out = PWSTR::null();
    unsafe { GetAvailableCoreWebView2BrowserVersionString(PCWSTR::null(), &mut out) }.ok()?;
    (!out.is_null()).then(|| take_pwstr(out)).filter(|v| !v.is_empty())
}

// ------------------------------------------------------------------------------------------------ the device token

/// Keep `secret` in Windows Credential Manager (DPAPI-protected for this Windows user), under `target`.
pub fn cred_write(target: &str, secret: &[u8]) -> Result<(), String> {
    let target_w = HSTRING::from(target);
    let user = HSTRING::from("ECMS Pro");
    let cred = CREDENTIALW {
        Flags: CRED_FLAGS(0),
        Type: CRED_TYPE_GENERIC,
        TargetName: PWSTR(target_w.as_ptr().cast_mut()),
        Comment: PWSTR::null(),
        LastWritten: FILETIME::default(),
        CredentialBlobSize: u32::try_from(secret.len()).map_err(|e| e.to_string())?,
        CredentialBlob: secret.as_ptr().cast_mut(),
        Persist: CRED_PERSIST_LOCAL_MACHINE,
        AttributeCount: 0,
        Attributes: std::ptr::null_mut(),
        TargetAlias: PWSTR::null(),
        UserName: PWSTR(user.as_ptr().cast_mut()),
    };
    unsafe { CredWriteW(&cred, 0) }.map_err(|e| e.to_string())
}

pub fn cred_read(target: &str) -> Result<Option<Vec<u8>>, String> {
    let target_w = HSTRING::from(target);
    let mut out: *mut CREDENTIALW = std::ptr::null_mut();
    match unsafe { CredReadW(&target_w, CRED_TYPE_GENERIC, None, &mut out) } {
        Ok(()) => {
            let bytes = unsafe {
                let c = &*out;
                let b = std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec();
                CredFree(out as *const c_void);
                b
            };
            Ok(Some(bytes))
        }
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(None),
        Err(e) => Err(e.to_string()),
    }
}

pub fn cred_delete(target: &str) -> Result<(), String> {
    match unsafe { CredDeleteW(&HSTRING::from(target), CRED_TYPE_GENERIC, None) } {
        Ok(()) => Ok(()),
        Err(e) if e.code() == ERROR_NOT_FOUND.to_hresult() => Ok(()),
        Err(e) => Err(e.to_string()),
    }
}

// ------------------------------------------------------------------------------------------------ printers

/// The printers this Windows user can print to, plus the default one's name.
pub fn printers() -> (Vec<String>, Option<String>) {
    let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
    let (mut needed, mut count) = (0u32, 0u32);
    let _ = unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, None, &mut needed, &mut count) };
    let mut names = Vec::new();
    if needed > 0 {
        let mut buf = vec![0u8; needed as usize];
        if unsafe { EnumPrintersW(flags, PCWSTR::null(), 4, Some(buf.as_mut_slice()), &mut needed, &mut count) }.is_ok() {
            let infos = unsafe { std::slice::from_raw_parts(buf.as_ptr().cast::<PRINTER_INFO_4W>(), count as usize) };
            for info in infos {
                if let Ok(name) = unsafe { info.pPrinterName.to_string() } {
                    names.push(name);
                }
            }
        }
    }
    let mut len = 0u32;
    let _ = unsafe { GetDefaultPrinterW(None, &mut len) };
    let default = (len > 0)
        .then(|| {
            let mut name = vec![0u16; len as usize];
            unsafe { GetDefaultPrinterW(Some(PWSTR(name.as_mut_ptr())), &mut len) }
                .as_bool()
                .then(|| String::from_utf16_lossy(&name[..name.iter().position(|c| *c == 0).unwrap_or(name.len())]))
        })
        .flatten();
    (names, default)
}

/// What a silent print came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Printed {
    Done,
    PrinterUnavailable,
    Failed,
}

fn printed(hr: windows::core::Result<()>, status: COREWEBVIEW2_PRINT_STATUS) -> Printed {
    match (hr.is_ok(), status) {
        (true, COREWEBVIEW2_PRINT_STATUS_SUCCEEDED) => Printed::Done,
        (_, COREWEBVIEW2_PRINT_STATUS_PRINTER_UNAVAILABLE) => Printed::PrinterUnavailable,
        _ => Printed::Failed,
    }
}

/// Print `webview`'s current page, with no dialog, on `printer`: the page's own print CSS, no margin (the documents set
/// their own), no browser header or footer, backgrounds on, the printer's own paper. `done` runs on the UI thread.
pub unsafe fn print_silently(
    webview: &ICoreWebView2,
    env: &ICoreWebView2Environment,
    printer: &str,
    done: impl FnOnce(Printed) + 'static,
) -> windows::core::Result<()> {
    let view: ICoreWebView2_16 = webview.cast()?;
    let settings = env.cast::<ICoreWebView2Environment6>()?.CreatePrintSettings()?;
    settings.SetShouldPrintHeaderAndFooter(false)?;
    settings.SetShouldPrintBackgrounds(true)?;
    settings.SetMarginTop(0.0)?;
    settings.SetMarginBottom(0.0)?;
    settings.SetMarginLeft(0.0)?;
    settings.SetMarginRight(0.0)?;
    let s2: ICoreWebView2PrintSettings2 = settings.cast()?;
    s2.SetPrinterName(&HSTRING::from(printer))?;
    s2.SetMediaSize(COREWEBVIEW2_PRINT_MEDIA_SIZE_DEFAULT)?;
    s2.SetCopies(1)?;
    let handler = PrintCompletedHandler::create(Box::new(move |hr, status| {
        done(printed(hr, status));
        Ok(())
    }));
    view.Print(&settings, &handler)
}

/// The browser's own print dialog: where a silent print is off, or could not find its printer.
pub unsafe fn show_print_dialog(webview: &ICoreWebView2) -> windows::core::Result<()> {
    webview.cast::<ICoreWebView2_16>()?.ShowPrintUI(COREWEBVIEW2_PRINT_DIALOG_KIND_BROWSER)
}

// ------------------------------------------------------------------------------------------------ load failures

/// How a top-level navigation ended.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct NavEnded {
    pub success: bool,
    /// COREWEBVIEW2_WEB_ERROR_STATUS (0 = unknown; CONNECTION_ABORTED = 9, CANNOT_CONNECT = 12, HOST_NAME_NOT_RESOLVED = 13 …)
    pub web_error: i32,
    /// 0 when no answer came.
    pub http_status: i32,
    pub url: String,
}

/// Call `f` when a top-level navigation of `webview` ends. Tauri's page-load event says nothing about failure: on Windows
/// it fires for an error page too, and this is the only signal that tells them apart (README, spike results).
pub unsafe fn on_navigation_ended(webview: &ICoreWebView2, f: impl Fn(NavEnded) + 'static) -> windows::core::Result<()> {
    let mut token = 0i64;
    webview.add_NavigationCompleted(
        &NavigationCompletedEventHandler::create(Box::new(move |view, args| {
            let (Some(view), Some(args)) = (view, args) else { return Ok(()) };
            let mut ok = BOOL(0);
            args.IsSuccess(&mut ok)?;
            let mut status = COREWEBVIEW2_WEB_ERROR_STATUS(0);
            args.WebErrorStatus(&mut status)?;
            let mut http = 0i32;
            if let Ok(a2) = args.cast::<ICoreWebView2NavigationCompletedEventArgs2>() {
                a2.HttpStatusCode(&mut http)?;
            }
            let mut uri = PWSTR::null();
            view.Source(&mut uri)?;
            f(NavEnded { success: ok.as_bool(), web_error: status.0, http_status: http, url: take_pwstr(uri) });
            Ok(())
        })),
        &mut token,
    )
}

/// Call `f` when one of the webview's processes dies (a white page otherwise).
pub unsafe fn on_process_failed(webview: &ICoreWebView2, f: impl Fn(i32) + 'static) -> windows::core::Result<()> {
    let mut token = 0i64;
    webview.add_ProcessFailed(
        &ProcessFailedEventHandler::create(Box::new(move |_, args| {
            if let Some(args) = args {
                let mut kind = Default::default();
                args.ProcessFailedKind(&mut kind)?;
                f(kind.0);
            }
            Ok(())
        })),
        &mut token,
    )
}

// ------------------------------------------------------------------------------------------------ the user agent

/// Replace the webview's user agent (a page sees it from its next navigation on).
pub unsafe fn set_user_agent(webview: &ICoreWebView2, ua: &str) -> windows::core::Result<()> {
    webview.Settings()?.cast::<ICoreWebView2Settings2>()?.SetUserAgent(&HSTRING::from(ua))
}

pub unsafe fn user_agent(webview: &ICoreWebView2) -> windows::core::Result<String> {
    let mut ua = PWSTR::null();
    webview.Settings()?.cast::<ICoreWebView2Settings2>()?.UserAgent(&mut ua)?;
    Ok(take_pwstr(ua))
}

// ------------------------------------------------------------------------------------------------ the offline store's files

/// Replace `to` with `from`, and return only after the rename itself is on the disk. A virus scanner often holds a new file for a moment, so it tries a few times.
pub fn replace_file(from: &std::path::Path, to: &std::path::Path) -> std::io::Result<()> {
    use windows::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_REPLACE_EXISTING, MOVEFILE_WRITE_THROUGH};
    let (from, to) = (HSTRING::from(from.as_os_str()), HSTRING::from(to.as_os_str()));
    let mut tries = 0;
    loop {
        match unsafe { MoveFileExW(&from, &to, MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH) } {
            Ok(()) => return Ok(()),
            Err(_) if tries < 10 => {
                tries += 1;
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
            Err(e) => return Err(std::io::Error::other(e.to_string())),
        }
    }
}

/// DPAPI for this Windows user: encrypt (the offline store's key, `ci_selftest` and the spike's survival check).
pub fn dpapi_protect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptProtectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr().cast_mut() };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe { CryptProtectData(&input, PCWSTR::null(), None, None, None, 0, &mut out) }.map_err(|e| e.to_string())?;
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(Some(HLOCAL(out.pbData.cast()))) };
    Ok(bytes)
}

pub fn dpapi_unprotect(data: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    use windows::Win32::Security::Cryptography::{CryptUnprotectData, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: data.len() as u32, pbData: data.as_ptr().cast_mut() };
    let mut out = CRYPT_INTEGER_BLOB::default();
    unsafe { CryptUnprotectData(&input, None, None, None, None, 0, &mut out) }.map_err(|e| e.to_string())?;
    let bytes = unsafe { std::slice::from_raw_parts(out.pbData, out.cbData as usize).to_vec() };
    unsafe { LocalFree(Some(HLOCAL(out.pbData.cast()))) };
    Ok(bytes)
}
