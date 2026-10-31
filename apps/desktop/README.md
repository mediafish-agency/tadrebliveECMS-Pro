# ECMS Pro Desktop

A thin desktop shell for ECMS Pro, built with Tauri 2. It opens a center's web app in its own window. The center's data and logic stay on the server; the app adds the tie to one center, this PC's approval, silent printing, a native menu, automatic updates and a locked-down window. **Online only in this release (D1)**; offline comes later and nothing here blocks it.

برنامج ECMS Pro للكمبيوتر: نافذة خفيفة تفتح نظام المركز على الإنترنت. البيانات والعمل كله على الخادم؛ يضيف البرنامج الربط بمركز واحد، والموافقة على الجهاز، والطباعة الصامتة، وقائمة البرنامج، والتحديث التلقائي، وحماية النافذة. يعمل هذا الإصدار على الإنترنت فقط.

Version **0.2.0**, never released. **Windows 10 and later is the release path**; the macOS and Linux code stays and builds on request, and is not shipped by default.

**Release steps, keys, signing, rollback:** `docs/OPS.md` §20. **Contracts:** `docs/CONTRACTS.md` «Desktop D1».

---

## بالعربية

### الاستخدام
- **إذا حمّلت البرنامج من عنوان مركزك** (`https://<المركز>.ecms.tadreb.live/download`): يصل الملف باسم المركز، ويفتح البرنامج المركز مباشرةً بعد التحقق منه، دون شاشة اختيار المركز.
- **الموافقة على الجهاز:** في أول مرة تظهر شاشة باسم المركز وشعاره: اكتب كود الموافقة من «إعدادات المركز» ← «أجهزة الكمبيوتر»، أو تابع دونه. **في هذا الإصدار لا تمنع الموافقة أحدًا من العمل**؛ ستحتاج إليها إصدارات العمل دون اتصال القادمة.
- **إعدادات هذا الجهاز** (قائمة «الملف»): طابعة الإيصالات، والطباعة الصامتة، وصفحة تجريبية، والتشغيل مع ويندوز، وحالة الموافقة.
- **شاشة الاستقبال / نظام الموظفين:** من قائمة «الملف». الجهاز الذي وافق عليه المالك بدور «الاستقبال» يفتح على شاشة الاستقبال.
- **إذا لم تُفتح صفحة المركز** تظهر شاشة باسم المركز وشعاره مع «حاول مرة أخرى»، لا صفحة بيضاء.
- **أول مرة دون ملف باسم المركز:** اكتب اسم المركز (مثل `demo`) أو عنوانه (مثل `center.com` أو `https://demo.ecms.tadreb.live`)، ثم اضغط «دخول».
  - يتحقق البرنامج من المركز أولًا، ثم يفتح نظام الموظفين على `/admin`.
  - **«دخول الطلاب»:** يفتح صفحة تسجيل الدخول إلى بوابة المركز (`/portal/login`) للطلاب وأولياء الأمور، ومنها الدخول بكود الطالب عندما يكون «التعلّم» مفعّلًا. يظهر خطأ واضح إذا لم تكن البوابة مفعّلة في المركز.
  - **لوحة تحكم المنصة** على عنوانها الخاص `admin.ecms.tadreb.live`. كتابة `admin` أو `ecms.tadreb.live` تفتحها أيضًا، وتظهر في القائمة باسم «لوحة تحكم المنصة».
- **المرات التالية:** يفتح البرنامج آخر مركز مباشرة، بالصفحة نفسها (الموظفون أو الطلاب).
  - لاختيار مركز آخر: اضغط **Shift** أثناء فتح البرنامج، أو اختر **تغيير المركز** من القائمة (`Ctrl+Shift+O`).
- **المراكز الأخيرة:** يتذكر البرنامج آخر 8 مراكز. يمكنك إزالة أي مركز من القائمة بزر ×. يظهر وسم «الطلاب» على المركز الذي فُتح بـ«دخول الطلاب».
  - عند التحديث من 0.1.0: يُنقل «لوحة تحكم المنصة» المحفوظ على `ecms.tadreb.live` إلى `admin.ecms.tadreb.live` تلقائيًا، ويبقى التكبير كما هو.
- **القائمة:** شاشة الاستقبال، نظام الموظفين، تغيير المركز، إعدادات هذا الجهاز، إعادة تحميل (`Ctrl+R`)، تكبير (`Ctrl+=`)، تصغير (`Ctrl+-`)، الحجم الطبيعي (`Ctrl+0`)، التحقق من التحديثات، خروج (`Ctrl+Q`)، مساعدة ← عن ECMS Pro. تظهر القائمة بالعربية إذا كانت لغة النظام عربية.
- **الروابط الخارجية:** روابط واتساب (`wa.me`) والهاتف والبريد وأي موقع آخر تُفتح في المتصفح أو البرنامج المناسب، لا داخل ECMS Pro.
- **الدفع بالبطاقة (اشتراك المركز):** عند الانتقال إلى صفحة Fawry يبقى الدفع داخل النافذة، ومعه صفحات التحقق من البنك (3DS)، ويظهر اسم الموقع في عنوان النافذة. ينتهي ذلك عند العودة إلى المركز أو بعد 15 دقيقة.
- **الإيصالات:** يُفتح الإيصال في نافذة جديدة داخل البرنامج، بتسجيل الدخول نفسه. وبعد تفعيل «الطباعة الصامتة» يُطبع على الطابعة المختارة دون نافذة الطباعة؛ أما بطاقات الطلاب والملصقات فتفتح نافذة الطباعة دائمًا.
- **ملفات إكسل:** تُحفظ الملفات المصدّرة في مجلد التنزيلات (Downloads)، ويُفتح المجلد تلقائيًا.

### التحديث التلقائي
- يتحقق البرنامج من وجود إصدار جديد بعد 10 ثوانٍ من فتحه، ثم كل 6 ساعات، ومن القائمة «التحقق من التحديثات».
- يُنزَّل الإصدار الجديد في الخلفية، ثم تظهر رسالة: «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» مع «إعادة التشغيل الآن» و«لاحقًا».
- لا يُثبَّت أي ملف إلا بعد التحقق من توقيعه بمفتاح التحديث.
- «لاحقًا» يحتفظ بالتحديث الذي نُزّل، فلا يُنزَّل مرة أخرى حتى بعد إعادة التشغيل.
- يمكن نشر الإصدار على مراحل: تحصل عليه نسبة من الأجهزة أولًا. «التحقق من التحديثات» من القائمة لا يتقيد بذلك.
- إذا حدد مالك المنصة حدًا أدنى للإصدار، فيعرض البرنامج الأقدم «يجب تحديث البرنامج». ولا يؤدي تعذّر الاتصال إلى منع أحد من العمل.

### الحماية
- صفحات البرنامج نفسه وحدها تستطيع مخاطبته (IPC). صفحات المركز ليست لها أي صلاحيات، ولا يُضاف إليها أي سكربت.
- رمز الجهاز محفوظ في Windows Credential Manager، ولا يصل إلى أي صفحة.
- النافذة تفتح عنوان المركز الذي اخترته فقط، وعلى HTTPS فقط (إلا أثناء الدفع بالبطاقة، كما سبق).
- أدوات المطوّر (DevTools) مغلقة في النسخة النهائية.

### تنبيه التوقيع
النسخ **غير موقّعة رقميًا** حتى يضيف مالك المنصة بيانات التوقيع إلى بيئة `release` في GitHub. وصفحة التحميل تحذّر من ذلك فقط إذا كان الملف نفسه غير موقّع:
- **ويندوز:** ستظهر رسالة SmartScreen. اختر «More info» ثم «Run anyway».

---

## English

### Using it
- **Downloaded from your center's address** (`https://<slug>.ecms.tadreb.live/download`): the file arrives named for the center and the app opens it directly once verified, with no picker (§ «The center tie»).
- **First-run page:** the center's name and logo, the approval code, or «Continue without approval». Approval gates nothing online in this release.
- **This PC's settings** (File menu): receipt printer, silent printing, a test page, start with Windows, the approval's state.
- **Reception screen / Staff app** (File menu). A PC approved with the reception profile opens on `/pos`.
- **A center page that fails to load** shows the app's own screen (name, logo, «Try again»), never a white page.
- **First launch without a named file:** type a center name (`demo`), a domain (`center.com`) or a full URL, then press **Open**.
  - The address is normalized to a host and validated against `https://<host>/api/boot` before it opens. A center opens its staff app at **`/admin`** (a center whose website is on serves the site at `/`).
  - **Students sign-in («دخول الطلاب»)** opens the center's `/portal/login` (students and guardians; the student-code sign-in when learning is on). A center whose portal and learner area are both off answers `no_students`.
  - The **platform console** lives on its own host, `admin.ecms.tadreb.live` (Phase 7). `admin` and `ecms.tadreb.live` (now the marketing site) both open it; a boot that says `surface: "site"` is followed once to its `consoleOrigin`, which must answer as the console. It is listed as "Platform console".
- **Later launches:** the last center reopens automatically, on the same page (staff or students).
  - To choose another center, hold **Shift** while starting the app, use **Switch center** in the menu (`Ctrl+Shift+O`), or start it with `--picker`.
- **Recent centers:** up to 8 are kept, newest first. Remove one with ×. A students entry shows a «الطلاب» tag.
  - The store has a `version` (2). Upgrading from 0.1.0 moves a saved console entry from `ecms.tadreb.live` to `admin.ecms.tadreb.live` (and the current center with it), merges duplicates and keeps the zoom.
- **Menu:** Reception screen, Staff app, Switch center, This PC's settings, Reload, Zoom in/out/reset, Check for updates, Quit, and Help › About. Labels are Arabic when the OS language is Arabic.
- **Links:** WhatsApp (`wa.me`), `tel:`, `mailto:` and any other site open in the system browser or app, never inside ECMS Pro.
- **Payment mode:** when a center page navigates to Fawry (an https host of `FAWRY_REDIRECT_HOSTS`, the same list as `@ecms/shared`), the window follows the payment in-app: any https page (the bank's 3DS) stays in the window, the title shows the host, and the mode ends when the center loads again or after 15 minutes.
- **Receipts:** same-center pop-ups such as `/print/receipt/:id` open in an extra in-app window that shares the session.
- **Silent printing** (`src/print.rs`, Windows, off by default): § «Native print».
- **Exports:** files are saved to the Downloads folder, which is then shown in the file manager.
- **Background:** windows are never throttled in the background (`backgroundThrottling: disabled`), so the live updates (SSE) and timers keep running on macOS 14+.

### Automatic updates (`src/update.rs`)
- `tauri-plugin-updater` 2.13.2, **driven from Rust only**: no page gets the updater's commands; center pages have none, and neither do the app's own pages (they can only ask for the same check as the menu).
- The first check runs 10 s after launch, then every 6 hours (wall-clock time), and from **Check for updates**. It reads `plugins.updater.endpoints` = `https://ecms.tadreb.live/downloads/latest.json`; a **204** (nothing published, `deploy/caddy/files.caddy`) means "no update".
- A new version downloads in the background and is verified against `plugins.updater.pubkey` (minisign), then a native dialog asks «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» — **Restart now** installs and restarts (Windows: the passive installer closes the app, so it runs only after the user accepts); **Later** keeps the download (in memory and in the app's cache folder with its checksum, so a restart loses nothing) and the next check asks again without downloading it twice. A kept file is used only while the feed still announces that version.
- **Which file:** the plugin looks for `{os}-{arch}-{bundle type}` in `latest.json`, then falls back to `{os}-{arch}`. The earlier claim here that an install was pinned to its own installer type was wrong: nothing pins it. Windows ships NSIS only since D1, so both keys name the same file and the question does not arise there. On Linux, `scripts/desktop-manifest.mjs` leaves an unsigned `.deb` out of the feed, and such an install would fall back to the AppImage's key: another reason those packages are not on the release path.
- **Staged rollout:** `latest.json` may carry `rollout: N` (1 to 99; `publish-desktop.sh --rollout N`). An automatic check takes the version only when this PC's install id falls in the first N of 100, by `sha256(install id | version)`: the same PCs each time, a different order each version, and widening never drops a PC that was in. The updater ignores unknown fields, so an older app simply takes the version. The menu's check and an update the server requires ignore the rollout.
- **Minimum version:** the platform setting `desktop_release.min` (console «التطبيقات»), read from `GET /api/public/desktop/version` 20 s after launch and every 6 hours (on the center's host, else the platform's). Below it, the main window shows «يجب تحديث البرنامج». **Any failure means no minimum:** an outage can never lock a center out.
- The dialog is a native message box from `rfd` (the backend of `tauri-plugin-dialog`). The plugin itself is not used: it injects a script into **every** webview that replaces `window.alert` / `window.confirm` with IPC calls a center page may not make.
- **Off** in debug builds, inside an MSIX package (the Store updates it) and while `plugins.updater.pubkey` is the placeholder `UPDATER_PUBLIC_KEY_NOT_SET` — the committed value until the owner generates the updater key (`docs/OPS.md` §20).

### Security model
- **IPC:** `capabilities/picker.json` grants the app's commands to the bundled pages in the windows `main` and `station` only.
  - It has no `remote` block, so pages served from a center get no Tauri API. A bundled page in a pop-up (the failure screen) has no IPC either, and needs none.
  - `build.rs` declares an app manifest, so the commands are ACL-checked even for local pages.
  - `capabilities/offline.json` grants the offline store's commands (`src/offline/ipc.rs`) to local pages in `main`, with no `remote` block. A capability cannot tell one bundled page from another, so each command also checks that its caller's URL is on the app's origin under `/reception/`. A normal build has no such page, so nothing can call them yet.
- **The offline store (`src/offline/`, `docs/DESKTOP-OFFLINE-PLAN.md` §10):** in `%USERPROFILE%\ECMS-Pro-Data\d<device>~<host>`.
  - **What the encryption is for:** AES-256-GCM with a random key, wrapped by DPAPI for this Windows user. It protects a copied file. **It does not protect against another program running as the same Windows user,** which can unwrap the key just as it can read the token (below).
  - **The PIN's lockout is the same kind of guard:** it slows a person at the keyboard. Whoever has the snapshot and the key can guess a PIN outside the app, and deleting `lockout.bin` forgets its count. A clock moved forward gets past a running lock.
  - **The PIN** goes straight into scrypt, and is never stored or logged. **Its key** stays in memory only while someone is signed in and is wiped at sign-out. The page never receives a PIN's check. The copies the IPC layer and WebView2 hold of a typed PIN are out of the store's reach.
  - **Nothing deletes a data set or a record.** Uninstalling leaves the folder, on both routes. To retire a PC with its data, delete the folder by hand, after its work is sent.
- **No script in center pages:** the opener plugin's link-hijack script is disabled, no plugin with an init script is loaded, nothing calls `eval` or `ExecuteScript` (`scripts/test/desktop-picker.spec.ts` pins all three), and the updater runs in Rust.
- **The token:** the device token goes from Rust to Windows Credential Manager and never back to a page.
- **User agent:** ` ECMS-Pro-Desktop/<version>`, plus ` np/1` while silent printing is on. A hint between our own app and our own page, never a server trust signal.
- **Navigation guard (`src/nav.rs`):**
  - Allowed in-app: the local picker origin, the chosen center over `https:443`, and that center's `blob:` downloads; during payment mode, any https page for up to 15 minutes.
  - Handed to the OS opener: `http(s)`, `mailto`, `tel`, `sms` and `whatsapp`.
  - Dropped: everything else, including `file:`, `data:`, `javascript:` and unknown app protocols.
- **Protected windows (`src/protect.rs`, Phase 9 seam):** a same-center pop-up whose path starts with `PROTECTED_PATH_PREFIXES = ['/portal/learn/play/']` is built with `content_protected(true)` (Windows, macOS; a no-op on Linux) and a fixed title. Inert until Phase 9 serves that path; the shell decides from the URL alone (no `remote` capability).
- **`open_center`** refuses hosts that did not pass `check_center` in the same session.
- **Picker hardening:** strict CSP (`script-src 'self'`, no inline code, IPC-only `connect-src`), `freezePrototype` (below).
- **Release builds** have no devtools.

### `freezePrototype`
**On (`app.security.freezePrototype: true`), decided by QA on 2026-10-22.** Tauri injects `Object.freeze(Object.prototype)`
into every webview, the center's pages included, so the staff app must run with a frozen prototype. The QA pass ran the
staff app's own browser suites with exactly that script injected first into every page and every context
(Playwright `addInitScript`, Chromium; freezing is plain JavaScript semantics, the same in WebKitGTK, WebView2 and
WKWebView), against a local API and `ng serve`:
- `e2e/full.spec.ts` — sign-in, the Excel import, search, a group and its sessions, attendance, collecting a payment,
  the **Excel export** and the switch to English: passed;
- `e2e/pos.spec.ts` — the reception screen: scan, collect and **print the receipt once**, check-in, marks, exam:
  passed;
- `e2e/chat.spec.ts` part A — **the WhatsApp inbox** (list, every message kind, a reply, attachments, the live stream,
  roles, the phone layout; it also fails on any console error): 7 / 7 passed;
- `e2e/receipt.spec.ts` failed at its logo-upload step **identically without the freeze** (reading an upload's response
  through the dev server's proxy), so it says nothing about the freeze; the receipt print itself is covered by `pos`.

No page error and no breakage met: the protection stays on. If a later release of the web app breaks under it, set it
to `false` here with the reason (the picker has no third-party code, so the loss is small).

### Native print
How a page asks: `docs/CONTRACTS.md` «Desktop D1». Off by default. On the runner a job to a named printer ended `Done` and left a one-page PDF with Windows' «printed» event (307), and a printer that does not exist answered `PrinterUnavailable` in 2 ms. That printer was Microsoft Print to PDF, so a thermal printer's paper handling is still open: see the checklist below.

### The Windows spike's results
Run `41098044855` on commit `8d3d25eb` (2026-10-30), `windows-latest`: Windows Server 2025 Datacenter, build 26100, **elevated**, WebView2 156. It is a server under an administrator, not Windows 10 or 11 under a staff account. All 51 Rust unit tests passed on Windows.

| Check | Result |
|---|---|
| The center's name from the installer's file | Passed: as served, the browsers' ` (1)` and `(2)` renames, another case; the generic file keeps the tie it found |
| Update 0.2.0 → 0.2.1 | Passed: the old uninstaller with `/UPDATE` and the new setup keep the tie and the app's data |
| Uninstall | The exe and the tie go. The app's data stays after a silent uninstall |
| A signed installer, renamed | The signature stays valid and timestamped, and the tie is recorded |
| WebView2 missing | Passed: the silent installer ran the bootstrapper (exit 0, 56 s) and the runtime came back. It leaves the bootstrapper in `%TEMP%` |
| Load failures | 404, 502, a refused connection and a DNS failure all report as failed; a good page does not |
| Credential Manager, DPAPI, autostart value | Passed, in the installed app and in the package |
| Signing wiring (a stand-in for CodeSignTool, a test certificate) | The build asked for two signings, `ecms-pro.exe` and the setup; the setup came out valid and timestamped |

**`signingWiring.appExe` says `NotSigned`, and that does not mean the shipped exe is unsigned.** The spike read `target\release\ecms-pro.exe` after the build, and the bundler restores that file to its unsigned bytes once it has packaged the signed one. `esign.ps1` had already reported that file valid, or the build would have failed. This comes from reading the bundler's source on Tauri's `dev` branch, not the pinned 2.12.1, and the signed setup was not kept, so `docs/OPS.md` §20.3 checks the exe inside the first real setup.

**Not proven by the spike:** the real CodeSignTool (only its download and its help were run), a real certificate, SmartScreen, a staff account without administrator rights, and an update over the real feed.

### The Microsoft Store route
**The owner chose this route on 2026-10-30: the Microsoft partner account, no certificate.** The Store signs only what it distributes, so an installer downloaded from our own site stays unsigned and meets SmartScreen. A manual run with `store: true` builds the package for upload (`docs/OPS.md` §20.8); the upload itself is by hand.

**The app runs from an MSIX package, but D1's main idea does not exist there, and the Store itself is untested.** The package was signed with a test certificate and never uploaded, so Store certification and Microsoft's approval of `runFullTrust` are still open. Inside the package:

| | NSIS | MSIX (the Store) |
|---|---|---|
| Center tie | From the file's name | **None:** one listing for everyone, so the owner types the center in the picker |
| Autostart | Run key | **Hidden** (`can_autostart`): a Run key written inside the package does not reach Windows. The manifest declares a `startupTask`, but no code uses it |
| Updates | Our feed, staged rollout | The Store's; the app's updater is off, and «التحقق من التحديثات» and «تحديث الآن» open the Store's updates page (not run yet: it needs a Store install) |
| Silent print | `Done` | `Done` |
| AppData on uninstall | Stays | **Deleted**, with the centers list and this PC's settings |
| Cost | A certificate | No certificate |

For the offline releases, a database in AppData would die with the package. With `unvirtualizedResources` (a restricted capability, so Microsoft must approve it) the files sat at the real paths and survived. Without it, `%USERPROFILE%\ECMS-Pro-Data` and `%ProgramData%\ECMS-Pro` also survived, measured elevated. **The `excluded` variant proved nothing:** the package installed, but the self-test never writes under `live.tadreb.ecms\data`, the one folder it excludes. Add that write to `ci_selftest.rs` before relying on it.

**On both routes, the device token is not tied to the app.** Credential Manager and DPAPI are per Windows user: another program of that user could read the entry (`dpapiBlobDecryptedOutsideThePackage`), and the entry survived the package's uninstall. The NSIS uninstaller has no step that removes it either. To retire a PC, revoke it in «أجهزة الكمبيوتر». D1's approval gates nothing, so the offline releases must decide this before the token protects any data.

### The real-hardware checklist
The server part must be deployed first (`docs/OPS.md` §20.7) for the steps marked **S**, because the live site does not have it yet. The rest need only the unsigned setup from a manual run, renamed `ECMS-Pro-Setup-<slug>.exe`, which meets SmartScreen because it is unsigned.

1. Windows 10 and Windows 11, on a staff account without administrator rights: install, and the center opens with no picker.
2. Cut the network: the load-failure screen with the center's name, then «حاول مرة أخرى».
3. «التشغيل مع ويندوز», then restart the PC.
4. This PC's settings: choose a printer, turn silent printing on, and print the test page.
5. **S** A real receipt on the **thermal printer**: one paper per job, the 80 mm width, the cut. Then the printer off or unplugged. Student cards and labels must still show the dialog.
   Then two payments within 2 seconds: two papers, each with its own receipt, with the printer on; with it off, a dialog or the message «لم يُطبع أحد الإيصالات», never silence.
6. **S** The **barcode scanner** on the reception screen. Also open a student's attachment in the app: it must download, with no load-failure screen (WebView2's end code for a download is not confirmed).
7. **S** A code from «أجهزة الكمبيوتر»: approve, see the PC reporting in, revoke, and the app goes on working.
8. **S** The minimum version: set one above the app's version, answer «لاحقًا» and go on working, restart, answer «تحديث الآن», see «يجب تحديث البرنامج», clear it.
9. Uninstall, reinstall from a center's file, and F11.
10. The first signed release only: SmartScreen, and `docs/OPS.md` §20.3 steps 5 and 6.

### Layout
| Path | What |
|---|---|
| `ui/` | The app's own pages: picker, first-run approval, load failure, «يجب تحديث البرنامج», this PC's settings. Plain HTML, CSS and ES modules (`app.js`, `strings.js`: the texts, Egyptian MSA and English), no build step, AR (RTL) by default with an EN toggle. Uses Rubik and the tadreb.live brand assets |
| `src-tauri/src/lib.rs` | Window, plugins, commands, menu wiring, pop-ups, downloads, payment mode per window, the WebView2 signals, reporting in |
| `src-tauri/src/tag.rs` | The center tie: the installer's name → a slug, plus unit tests |
| `src-tauri/windows/hooks.nsh` | The NSIS hook that records the installer's name |
| `src-tauri/src/win.rs` | Windows only: registry, package identity, Credential Manager, printers, silent print, how a load ended |
| `src-tauri/src/print.rs` | Silent printing: the request from a page, the fallback to the dialog |
| `src-tauri/src/pc.rs`, `secure.rs`, `station.rs` | The PC's approval on the server, the token's store, this PC's settings |
| `src-tauri/src/offline/` | The offline store: the journal, acks, numbers and their torn-end repair (`journal.rs`, `sealed_log.rs`), the snapshot (`snapshot.rs`), the PIN and lockout (`pin.rs`), the proof (`canon.rs`), the data set (`store.rs`), the page's commands (`ipc.rs`), the tests (`tests.rs`), and `vectors.json`, generated from the server's code by `scripts/test/desktop-offline-vectors.spec.ts` |
| `ci/` | The Windows spike (`windows-spike.ps1`, `spike-server.mjs`), the MSIX wrapper (`make-msix.ps1`), the signing wrapper (`esign.ps1`) |
| `src-tauri/src/center.rs` | Address normalization, the console host, `/api/boot` classification, the entry pages, plus unit tests |
| `src-tauri/src/nav.rs` | Navigation policy and payment mode, plus unit tests |
| `src-tauri/src/protect.rs` | Protected pop-up paths (Phase 9), plus unit tests |
| `src-tauri/src/update.rs` | Automatic updates and their dialogs |
| `src-tauri/src/recent.rs` | `centers.json` store (version 2): current center, recent list (max 8) with entry pages, zoom, the 0.1.0 migration |
| `src-tauri/src/menu.rs` | Native menu (AR/EN) |
| `src-tauri/src/platform.rs` | Shift-at-launch detection and OS language |
| `src-tauri/tests/live_boot.rs` | Live checks: demo is a tenant (`/admin`), the marketing host names the console, the console host is the platform, an unknown slug is "not found" |

Settings are stored in the app data dir under `live.tadreb.ecms/` (`centers.json`, plus `.window-state.json` in the config dir). The bundle identifier stays `live.tadreb.ecms` (the mobile app's is `live.tadreb.ecms.app`).

### Develop
This package is **not** a root npm workspace. It uses the root's pinned `@tauri-apps/cli` (`npm ci` at the repo root first).

```bash
cd apps/desktop
npm run dev            # tauri dev (debug build, devtools enabled; no update checks)
npm test               # cargo test (unit + live /api/boot checks on production; ECMS_SKIP_LIVE=1 to skip live)
npm run lint           # cargo clippy --all-targets -D warnings
npm run icons          # regenerate src-tauri/icons from apps/web/public/brand/mark-1024.png
npm run build:linux    # .deb + AppImage → src-tauri/target/release/bundle/ (unsigned, no updater artifacts:
                       # src-tauri/unsigned.conf.json; a bare `tauri build` stops at the end without the updater key)
```

On a PC with no Rust: Actions → «Desktop build» with `tests_only: true` runs `cargo test --lib --locked` and the desktop's specs on Windows, and builds no installer.

Linux build prerequisites (Debian/Ubuntu): `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf`, plus Rust stable (1.80+).

The version lives in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json` (+ the crate's `Cargo.lock` entry): change it only with `node scripts/desktop-version.mjs <x.y.z>`; `--check [<tag>]` is what CI runs.

### Release (`.github/workflows/desktop.yml`)
It never runs on its own:
- **Actions → "Desktop build" → Run workflow:** an unsigned Windows NSIS installer as a run artifact. No secret is read, nothing is signed and no updater artifact is made. `platforms: all` adds macOS and Linux; `spike: true` runs the Windows spike.
- **Tag `desktop-v<x.y.z>`:** the jobs run in the **`release` environment** (required reviewers approve them). The versions must equal the tag and the updater public key must be set. The updater artifact (`*.sig`) is built with `TAURI_SIGNING_PRIVATE_KEY`; Windows is signed through **SSL.com eSigner** when all four secrets exist, else it stays unsigned and the draft release says so. Everything also goes to a **draft** GitHub release. A tag builds Windows only, unless the repository variable `DESKTOP_RELEASE_ALL_OS` is `true`.

The owner's keys, secrets and every release step are in **`docs/OPS.md` §20**. Each signed release costs two eSigner signings (the app exe and the installer): tag only what you mean to ship, and rehearse on manual runs.

### Publish (download page and updates)
1. Download the tag's artifacts into one folder, `dist-desktop/<version>/` (the script has no default folder and refuses versions below 0.2.0).
2. `bash scripts/publish-desktop.sh dist-desktop/<version> --dry-run` stages ASCII names (`ecms-pro-<version>-<arch>…`), `SHA256SUMS`, `manifest.json` and — when the folder has `.sig` files — `latest.json` (scripts/desktop-manifest.mjs `--updater`: `{os}-{arch}` and the per-installer keys, each `signature` read from its `.sig`; the `.sig` files themselves are never published) in `.deploy-downloads/`, and prints the upload plan. A `STAGE_DIR` that holds anything else is refused, and every upload is filtered to those names.
3. `--yes` uploads to `/srv/ecms/downloads` on the VPS, in order: installers + updater artifacts + `SHA256SUMS`, `latest.json`, `manifest.json`, then the prune of older versions, which **keeps the version live before the upload** (an app that read the old `latest.json` just before the swap still finds its files). Last, it fails unless the live `manifest.json` and `latest.json` announce the version and date just staged.

Caddy serves the folder at `/downloads/*` on every host (`deploy/caddy/files.caddy`): `latest.json` with `Cache-Control: no-cache`, a 204 while it (or `manifest.json`) is missing. The public page `/download` («تطبيق الكمبيوتر») reads `/downloads/manifest.json`, and its links in the menus and on the login page follow the console's switch (`desktop_release.downloads`, off by default).

**Before announcing a version:** publish it, then the next patch version to a staging folder, and check on a real Windows PC that the published one updates itself.

---

Powered by [tadreb.live](https://tadreb.live)
