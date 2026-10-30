//! Native menu. Arabic labels when the OS language is Arabic, English otherwise.
use tauri::menu::{AboutMetadata, Menu, MenuItemBuilder, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Runtime};

pub const SWITCH: &str = "switch-center";
pub const RELOAD: &str = "reload";
pub const ZOOM_IN: &str = "zoom-in";
pub const ZOOM_OUT: &str = "zoom-out";
pub const ZOOM_RESET: &str = "zoom-reset";
pub const QUIT: &str = "quit";
pub const WEBSITE: &str = "website";
pub const CHECK_UPDATES: &str = "check-updates";
pub const ENTRY_RECEPTION: &str = "entry-reception";
pub const ENTRY_STAFF: &str = "entry-staff";
pub const STATION: &str = "station";
pub const FULLSCREEN: &str = "fullscreen";

struct Labels {
    file: &'static str,
    switch: &'static str,
    quit: &'static str,
    edit: &'static str,
    view: &'static str,
    reload: &'static str,
    zoom_in: &'static str,
    zoom_out: &'static str,
    zoom_reset: &'static str,
    help: &'static str,
    about: &'static str,
    website: &'static str,
    window: &'static str,
    check_updates: &'static str,
    entry_reception: &'static str,
    entry_staff: &'static str,
    station: &'static str,
    fullscreen: &'static str,
}

const AR: Labels = Labels {
    file: "الملف",
    switch: "تغيير المركز",
    quit: "خروج",
    edit: "تحرير",
    view: "عرض",
    reload: "إعادة تحميل",
    zoom_in: "تكبير",
    zoom_out: "تصغير",
    zoom_reset: "الحجم الطبيعي",
    help: "مساعدة",
    about: "عن ECMS Pro",
    website: "موقع tadreb.live",
    window: "النافذة",
    check_updates: "التحقق من التحديثات",
    entry_reception: "شاشة الاستقبال",
    entry_staff: "نظام الموظفين",
    station: "إعدادات هذا الجهاز",
    fullscreen: "ملء الشاشة",
};

const EN: Labels = Labels {
    file: "File",
    switch: "Switch center",
    quit: "Quit",
    edit: "Edit",
    view: "View",
    reload: "Reload",
    zoom_in: "Zoom in",
    zoom_out: "Zoom out",
    zoom_reset: "Actual size",
    help: "Help",
    about: "About ECMS Pro",
    website: "tadreb.live website",
    window: "Window",
    check_updates: "Check for updates…",
    entry_reception: "Reception screen",
    entry_staff: "Staff app",
    station: "This PC's settings",
    fullscreen: "Full screen",
};

fn about<R: Runtime>(app: &AppHandle<R>) -> AboutMetadata<'_> {
    AboutMetadata {
        name: Some("ECMS Pro".into()),
        version: Some(app.package_info().version.to_string()),
        comments: Some("Powered by tadreb.live — منصة إدارة المراكز التعليمية".into()),
        copyright: Some("© tadreb.live".into()),
        website: Some("https://tadreb.live".into()),
        website_label: Some("tadreb.live".into()),
        icon: app.default_window_icon().cloned(),
        ..Default::default()
    }
}

pub fn build<R: Runtime>(app: &AppHandle<R>, arabic: bool) -> tauri::Result<Menu<R>> {
    let l = if arabic { &AR } else { &EN };

    let switch = MenuItemBuilder::with_id(SWITCH, l.switch).accelerator("CmdOrCtrl+Shift+O").build(app)?;
    let reload = MenuItemBuilder::with_id(RELOAD, l.reload).accelerator("CmdOrCtrl+R").build(app)?;
    let zoom_in = MenuItemBuilder::with_id(ZOOM_IN, l.zoom_in).accelerator("CmdOrCtrl+=").build(app)?;
    let zoom_out = MenuItemBuilder::with_id(ZOOM_OUT, l.zoom_out).accelerator("CmdOrCtrl+-").build(app)?;
    let zoom_reset = MenuItemBuilder::with_id(ZOOM_RESET, l.zoom_reset).accelerator("CmdOrCtrl+0").build(app)?;
    let entry_reception = MenuItemBuilder::with_id(ENTRY_RECEPTION, l.entry_reception).build(app)?;
    let entry_staff = MenuItemBuilder::with_id(ENTRY_STAFF, l.entry_staff).build(app)?;
    let station = MenuItemBuilder::with_id(STATION, l.station).build(app)?;
    let fullscreen = MenuItemBuilder::with_id(FULLSCREEN, l.fullscreen).accelerator("F11").build(app)?;
    let website = MenuItemBuilder::with_id(WEBSITE, l.website).build(app)?;
    let check_updates = MenuItemBuilder::with_id(CHECK_UPDATES, l.check_updates).build(app)?;
    let about_item = PredefinedMenuItem::about(app, Some(l.about), Some(about(app)))?;
    let sep = || PredefinedMenuItem::separator(app);

    let view = Submenu::with_items(app, l.view, true, &[&reload, &fullscreen, &sep()?, &zoom_in, &zoom_out, &zoom_reset])?;

    #[cfg(target_os = "macos")]
    {
        // macOS: the first menu is the app menu; Edit is required for Cmd+C/V/X/A to reach the page.
        let _ = l.file;
        let app_menu = Submenu::with_items(
            app,
            "ECMS Pro",
            true,
            &[
                &about_item,
                &check_updates,
                &station,
                &sep()?,
                &entry_reception,
                &entry_staff,
                &switch,
                &sep()?,
                &PredefinedMenuItem::hide(app, None)?,
                &PredefinedMenuItem::hide_others(app, None)?,
                &PredefinedMenuItem::show_all(app, None)?,
                &sep()?,
                &PredefinedMenuItem::quit(app, Some(l.quit))?,
            ],
        )?;
        let edit = Submenu::with_items(
            app,
            l.edit,
            true,
            &[
                &PredefinedMenuItem::undo(app, None)?,
                &PredefinedMenuItem::redo(app, None)?,
                &sep()?,
                &PredefinedMenuItem::cut(app, None)?,
                &PredefinedMenuItem::copy(app, None)?,
                &PredefinedMenuItem::paste(app, None)?,
                &PredefinedMenuItem::select_all(app, None)?,
            ],
        )?;
        let window = Submenu::with_items(
            app,
            l.window,
            true,
            &[
                &PredefinedMenuItem::minimize(app, None)?,
                &PredefinedMenuItem::maximize(app, None)?,
                &PredefinedMenuItem::fullscreen(app, None)?,
            ],
        )?;
        let help = Submenu::with_items(app, l.help, true, &[&website])?;
        Menu::with_items(app, &[&app_menu, &edit, &view, &window, &help])
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = (l.edit, l.window);
        let quit = MenuItemBuilder::with_id(QUIT, l.quit).accelerator("CmdOrCtrl+Q").build(app)?;
        let file = Submenu::with_items(app, l.file, true, &[&entry_reception, &entry_staff, &sep()?, &switch, &station, &sep()?, &quit])?;
        let help = Submenu::with_items(app, l.help, true, &[&website, &check_updates, &sep()?, &about_item])?;
        Menu::with_items(app, &[&file, &view, &help])
    }
}
