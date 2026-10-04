//! Small OS queries: is Shift held at launch (skip auto-open), and is the OS language Arabic.

/// `true` when the OS locale is Arabic (any region). Drives the native menu labels.
pub fn os_is_arabic() -> bool {
    sys_locale::get_locales().next().is_some_and(|l| l.to_ascii_lowercase().starts_with("ar"))
}

/// Shift held while ECMS Pro starts = show the center picker instead of reopening the last center.
#[cfg(target_os = "linux")]
pub fn shift_held() -> bool {
    use gtk::gdk;
    // Needs GTK initialised (true inside Tauri's setup hook). On Wayland the state is only known once a
    // window has focus, so this may read "not held"; `--picker` and the menu still reach the picker.
    gdk::Display::default()
        .and_then(|d| gdk::Keymap::for_display(&d))
        .is_some_and(|k| k.modifier_state() & gdk::ModifierType::SHIFT_MASK.bits() != 0)
}

#[cfg(target_os = "windows")]
pub fn shift_held() -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn GetAsyncKeyState(vkey: i32) -> i16;
    }
    const VK_SHIFT: i32 = 0x10;
    // High bit set = key is down right now.
    unsafe { GetAsyncKeyState(VK_SHIFT) < 0 }
}

#[cfg(target_os = "macos")]
pub fn shift_held() -> bool {
    #[link(name = "CoreGraphics", kind = "framework")]
    extern "C" {
        fn CGEventSourceFlagsState(state_id: i32) -> u64;
    }
    const COMBINED_SESSION_STATE: i32 = 0;
    const MASK_SHIFT: u64 = 0x0002_0000;
    unsafe { CGEventSourceFlagsState(COMBINED_SESSION_STATE) & MASK_SHIFT != 0 }
}

#[cfg(not(any(target_os = "linux", target_os = "windows", target_os = "macos")))]
pub fn shift_held() -> bool {
    false
}
