# ECMS Pro Desktop

A thin desktop shell for ECMS Pro, built with Tauri 2. It opens a center's web app in its own window. The center's data and logic stay on the server; the app only adds a center picker, a native menu, automatic updates and a locked-down window.

برنامج ECMS Pro للكمبيوتر: نافذة خفيفة تفتح نظام المركز على الإنترنت. البيانات والعمل كله على الخادم؛ يضيف البرنامج شاشة اختيار المركز وقائمة البرنامج والتحديث التلقائي وحماية النافذة.

Version **0.2.0** (docs/PHASE8-APPS-PLAN.md §5). Windows 10 and later, macOS 13 and later, Linux (`.deb` and AppImage).

---

## بالعربية

### الاستخدام
- **أول مرة:** اكتب اسم المركز (مثل `demo`) أو عنوانه (مثل `center.com` أو `https://demo.ecms.tadreb.live`)، ثم اضغط «دخول».
  - يتحقق البرنامج من المركز أولًا، ثم يفتح نظام الموظفين على `/admin`.
  - **«دخول الطلاب»:** يفتح صفحة تسجيل الدخول إلى بوابة المركز (`/portal/login`) للطلاب وأولياء الأمور، ومنها الدخول بكود الطالب عندما يكون «التعلّم» مفعّلًا. يظهر خطأ واضح إذا لم تكن البوابة مفعّلة في المركز.
  - **لوحة تحكم المنصة** على عنوانها الخاص `admin.ecms.tadreb.live`. كتابة `admin` أو `ecms.tadreb.live` تفتحها أيضًا، وتظهر في القائمة باسم «لوحة تحكم المنصة».
- **المرات التالية:** يفتح البرنامج آخر مركز مباشرة، بالصفحة نفسها (الموظفون أو الطلاب).
  - لاختيار مركز آخر: اضغط **Shift** أثناء فتح البرنامج، أو اختر **تغيير المركز** من القائمة (`Ctrl+Shift+O`).
- **المراكز الأخيرة:** يتذكر البرنامج آخر 8 مراكز. يمكنك إزالة أي مركز من القائمة بزر ×. يظهر وسم «الطلاب» على المركز الذي فُتح بـ«دخول الطلاب».
  - عند التحديث من 0.1.0: يُنقل «لوحة تحكم المنصة» المحفوظ على `ecms.tadreb.live` إلى `admin.ecms.tadreb.live` تلقائيًا، ويبقى التكبير كما هو.
- **القائمة:** تغيير المركز، إعادة تحميل (`Ctrl+R`)، تكبير (`Ctrl+=`)، تصغير (`Ctrl+-`)، الحجم الطبيعي (`Ctrl+0`)، التحقق من التحديثات، خروج (`Ctrl+Q`)، مساعدة ← عن ECMS Pro. تظهر القائمة بالعربية إذا كانت لغة النظام عربية.
- **الروابط الخارجية:** روابط واتساب (`wa.me`) والهاتف والبريد وأي موقع آخر تُفتح في المتصفح أو البرنامج المناسب، لا داخل ECMS Pro.
- **الدفع بالبطاقة (اشتراك المركز):** عند الانتقال إلى صفحة Fawry يبقى الدفع داخل النافذة، ومعه صفحات التحقق من البنك (3DS)، ويظهر اسم الموقع في عنوان النافذة. ينتهي ذلك عند العودة إلى المركز أو بعد 15 دقيقة.
- **الإيصالات:** يُفتح الإيصال في نافذة جديدة داخل البرنامج، بتسجيل الدخول نفسه.
- **ملفات إكسل:** تُحفظ الملفات المصدّرة في مجلد التنزيلات (Downloads)، ويُفتح المجلد تلقائيًا.

### التحديث التلقائي
- يتحقق البرنامج من وجود إصدار جديد بعد 10 ثوانٍ من فتحه، ثم كل 6 ساعات، ومن القائمة «التحقق من التحديثات».
- يُنزَّل الإصدار الجديد في الخلفية، ثم تظهر رسالة: «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» مع «إعادة التشغيل الآن» و«لاحقًا».
- لا يُثبَّت أي ملف إلا بعد التحقق من توقيعه بمفتاح التحديث.
- مستخدمو `.deb` على لينكس: يطلب التثبيت كلمة مرور المسؤول (pkexec). إذا لم يُنشر توقيع لملف `.deb` فالتحديث من صفحة «تطبيق الكمبيوتر».

### الحماية
- شاشة اختيار المركز وحدها تستطيع مخاطبة البرنامج (IPC). صفحات المركز نفسها ليست لها أي صلاحيات، ولا يُضاف إليها أي سكربت.
- النافذة تفتح عنوان المركز الذي اخترته فقط، وعلى HTTPS فقط (إلا أثناء الدفع بالبطاقة، كما سبق).
- أدوات المطوّر (DevTools) مغلقة في النسخة النهائية.

### تنبيه التوقيع
النسخ **غير موقّعة رقميًا** حتى يضيف مالك المنصة شهادات التوقيع إلى بيئة `release` في GitHub:
- **ويندوز:** ستظهر رسالة SmartScreen. اختر «More info» ثم «Run anyway».
- **ماك:** في المرة الأولى، انقر بزر الفأرة الأيمن على البرنامج واختر «Open».

---

## English

### Using it
- **First launch:** type a center name (`demo`), a domain (`center.com`) or a full URL, then press **Open**.
  - The address is normalized to a host and validated against `https://<host>/api/boot` before it opens. A center opens its staff app at **`/admin`** (a center whose website is on serves the site at `/`).
  - **Students sign-in («دخول الطلاب»)** opens the center's `/portal/login` (students and guardians; the student-code sign-in when learning is on). A center whose portal and learner area are both off answers `no_students`.
  - The **platform console** lives on its own host, `admin.ecms.tadreb.live` (Phase 7). `admin` and `ecms.tadreb.live` (now the marketing site) both open it; a boot that says `surface: "site"` is followed once to its `consoleOrigin`, which must answer as the console. It is listed as "Platform console".
- **Later launches:** the last center reopens automatically, on the same page (staff or students).
  - To choose another center, hold **Shift** while starting the app, use **Switch center** in the menu (`Ctrl+Shift+O`), or start it with `--picker`.
- **Recent centers:** up to 8 are kept, newest first. Remove one with ×. A students entry shows a «الطلاب» tag.
  - The store has a `version` (2). Upgrading from 0.1.0 moves a saved console entry from `ecms.tadreb.live` to `admin.ecms.tadreb.live` (and the current center with it), merges duplicates and keeps the zoom.
- **Menu:** Switch center, Reload, Zoom in/out/reset, Check for updates, Quit, and Help › About. Labels are Arabic when the OS language is Arabic.
- **Links:** WhatsApp (`wa.me`), `tel:`, `mailto:` and any other site open in the system browser or app, never inside ECMS Pro.
- **Payment mode:** when a center page navigates to Fawry (an https host of `FAWRY_REDIRECT_HOSTS`, the same list as `@ecms/shared`), the window follows the payment in-app: any https page (the bank's 3DS) stays in the window, the title shows the host, and the mode ends when the center loads again or after 15 minutes.
- **Receipts:** same-center pop-ups such as `/print/receipt/:id` open in an extra in-app window that shares the session.
- **Exports:** files are saved to the Downloads folder, which is then shown in the file manager.
- **Background:** windows are never throttled in the background (`backgroundThrottling: disabled`), so the live updates (SSE) and timers keep running on macOS 14+.

### Automatic updates (`src/update.rs`)
- `tauri-plugin-updater` 2.13.2, **driven from Rust only**: no page gets the updater's commands (the picker's capability is unchanged; center pages have none).
- The first check runs 10 s after launch, then every 6 hours (wall-clock time), and from **Check for updates**. It reads `plugins.updater.endpoints` = `https://ecms.tadreb.live/downloads/latest.json`; a **204** (nothing published, `deploy/caddy/files.caddy`) means "no update".
- A new version downloads in the background and is verified against `plugins.updater.pubkey` (minisign), then a native dialog asks «تم تنزيل الإصدار X. إعادة التشغيل الآن؟» — **Restart now** installs and restarts (Windows: the passive installer closes the app, so it runs only after the user accepts); **Later** keeps the download and the next check asks again.
- A `.deb` install updates only from `linux-<arch>-deb` and an MSI install only from `windows-<arch>-msi` (never the AppImage or the per-user NSIS setup through the `{os}-{arch}` fallback).
- The dialog is a native message box from `rfd` (the backend of `tauri-plugin-dialog`). The plugin itself is not used: it injects a script into **every** webview that replaces `window.alert` / `window.confirm` with IPC calls a center page may not make.
- **Off** in debug builds and while `plugins.updater.pubkey` is the placeholder `UPDATER_PUBLIC_KEY_NOT_SET` — the committed value until the owner generates the updater key (below).

### Security model
- **IPC:** `capabilities/picker.json` grants the four app commands (`startup`, `check_center`, `open_center`, `forget_center`) to the local picker in window `main` only.
  - It has no `remote` block, so pages served from a center get no Tauri API.
  - `build.rs` declares an app manifest, so the commands are ACL-checked even for local pages.
- **No script in center pages:** the opener plugin's link-hijack script is disabled, no plugin with an init script is loaded (`scripts/test/desktop-picker.spec.ts` pins both), and the updater runs in Rust.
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

### Layout
| Path | What |
|---|---|
| `ui/` | Center picker. Plain HTML, CSS and ES modules (`app.js`, `strings.js`: the texts, Egyptian MSA and English), no build step, AR (RTL) by default with an EN toggle. Uses Rubik and the tadreb.live brand assets |
| `src-tauri/src/lib.rs` | Window, plugins, commands, menu wiring, pop-ups, downloads, payment mode per window |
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
npm test               # cargo test (unit + live /api/boot checks; ECMS_SKIP_LIVE=1 to skip live)
npm run lint           # cargo clippy --all-targets -D warnings
npm run icons          # regenerate src-tauri/icons from apps/web/public/brand/mark-1024.png
npm run build:linux    # .deb + AppImage → src-tauri/target/release/bundle/ (unsigned, no updater artifacts:
                       # src-tauri/unsigned.conf.json; a bare `tauri build` stops at the end without the updater key)
```

Linux build prerequisites (Debian/Ubuntu): `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf`, plus Rust stable (1.80+).

The version lives in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json` (+ the crate's `Cargo.lock` entry): change it only with `node scripts/desktop-version.mjs <x.y.z>`; `--check [<tag>]` is what CI runs.

### Release (`.github/workflows/desktop.yml`)
It never runs on its own:
- **Actions → "Desktop build" → Run workflow:** unsigned Windows (NSIS `.exe` + `.msi`), macOS (universal `.app` + `.dmg`) and Linux (`.deb` + AppImage, built on Ubuntu 22.04) installers as run artifacts. No secret is read and no updater artifact is made.
- **Tag `desktop-v<x.y.z>`:** the jobs run in the **`release` environment** (required reviewers approve them). The versions must equal the tag and the updater public key must be set (`desktop-version.mjs --check <tag> --release`). The updater artifacts (`*.sig`, `*.app.tar.gz`) are built with `TAURI_SIGNING_PRIVATE_KEY`; Windows is signed through Azure Trusted Signing when its secrets exist, macOS with the Developer ID and notarized when the Apple secrets exist. Everything also goes to a **draft** GitHub release whose text says «موقّع» per OS when signed.

**What the owner provides (docs/PHASE8-APPS-PLAN.md §10, CONTRACTS «For the owner» item 5):**
- **The updater key:** `tauri signer generate -w ~/.ecms-secrets/desktop/updater.key` with a password. The **public** key replaces `UPDATER_PUBLIC_KEY_NOT_SET` in `src-tauri/tauri.conf.json` (`plugins.updater.pubkey`, committed); the private key and its password become the `release` environment's secrets `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`. Keep two offline copies (a password manager and an encrypted USB key): **losing the key ends auto-update for every installed copy.**
- **Windows signing:** Azure Trusted Signing (preferred; eligibility for the company is the owner's check): secrets `AZURE_CLIENT_ID`, `AZURE_CLIENT_SECRET`, `AZURE_TENANT_ID`, variables `AZURE_TRUSTED_SIGNING_ENDPOINT`, `_ACCOUNT`, `_PROFILE`. The fallback, an OV certificate with cloud signing (SSL.com eSigner or Certum), replaces the workflow's signing step and `signCommand`.
- **macOS signing:** a Developer ID Application certificate and an App Store Connect API key: secrets `APPLE_CERTIFICATE` (base64 `.p12`), `APPLE_CERTIFICATE_PASSWORD`, `APPLE_SIGNING_IDENTITY`, `APPLE_TEAM_ID`, `APPLE_API_ISSUER`, `APPLE_API_KEY`, `APPLE_API_KEY_P8`.
- **Linux:** unsigned; `SHA256SUMS` is published next to the files.

### Publish (download page and updates)
1. Download the tag's three artifacts into one folder, `dist-desktop/<version>/` (never the older versions' files).
2. `bash scripts/publish-desktop.sh dist-desktop/<version> --dry-run` stages ASCII names (`ecms-pro-<version>-<arch>…`), `SHA256SUMS`, `manifest.json` and — when the folder has `.sig` files — `latest.json` (scripts/desktop-manifest.mjs `--updater`: `{os}-{arch}` and the per-installer keys, each `signature` read from its `.sig`; the `.sig` files themselves are never published) in `.deploy-downloads/`, and prints the upload plan. A `STAGE_DIR` that holds anything else is refused, and every upload is filtered to those names.
3. `--yes` uploads to `/srv/ecms/downloads` on the VPS, in order: installers + updater artifacts + `SHA256SUMS`, `latest.json`, `manifest.json`, then the prune of older versions, which **keeps the version live before the upload** (an app that read the old `latest.json` just before the swap still finds its files). Last, it fails unless the live `manifest.json` and `latest.json` announce the version and date just staged.

Caddy serves the folder at `/downloads/*` on every host (`deploy/caddy/files.caddy`): `latest.json` with `Cache-Control: no-cache`, a 204 while it (or `manifest.json`) is missing. The public page `/download` («تطبيق الكمبيوتر») reads `/downloads/manifest.json` and stays hidden from the menus until `DESKTOP_DOWNLOADS_ENABLED` (R2).

**Before announcing a version:** publish it, then the next patch version to a staging folder, and check that the published one updates itself on Windows, macOS and Linux (AppImage) — the 0.2.0 → 0.2.1 rehearsal.

---

Powered by [tadreb.live](https://tadreb.live)
