# ECMS Pro Desktop

A thin desktop shell for ECMS Pro, built with Tauri 2. It opens a center's web app in its own window. The center's data and logic stay on the server; the app only adds a center picker, a native menu and a locked-down window.

برنامج ECMS Pro للكمبيوتر: نافذة خفيفة بتفتح سيستم السنتر على النت. البيانات والشغل كله على السيرفر؛ البرنامج بيضيف بس شاشة اختيار السنتر، وقائمة البرنامج، وحماية للنافذة.

---

## بالعربي

### الاستخدام
- **أول مرة:** اكتب اسم السنتر (زي `demo`) أو عنوانه (زي `center.com` أو `https://demo.ecms.tadreb.live`)، ودوس «دخول».
  - البرنامج بيتأكد من السنتر الأول، وبعدها بيفتحه.
  - لو العنوان بتاع لوحة تحكم المنصة (`ecms.tadreb.live`)، هيظهر في القائمة باسم «لوحة تحكم المنصة».
- **المرات الجاية:** البرنامج بيفتح آخر سنتر على طول.
  - عشان تختار سنتر تاني، دوس **Shift** وانت بتفتح البرنامج، أو من القائمة اختار **الملف ← تغيير السنتر** (`Ctrl+Shift+O`).
- **آخر السناتر:** البرنامج بيفتكر آخر 8 سناتر فتحتها. تقدر تشيل أي سنتر من القائمة بزرار ×.
- **القائمة:**
  - تغيير السنتر
  - إعادة تحميل (`Ctrl+R`)
  - تكبير (`Ctrl+=`)، تصغير (`Ctrl+-`)، الحجم الطبيعي (`Ctrl+0`)
  - خروج (`Ctrl+Q`)
  - مساعدة ← عن ECMS Pro
  - القائمة بتظهر بالعربي لو لغة الويندوز أو النظام عربي.
- **الروابط الخارجية:** روابط واتساب (`wa.me`) والتليفون والإيميل وأي موقع تاني بتفتح في المتصفح أو البرنامج المناسب، مش جوه ECMS Pro.
- **الإيصالات:** الإيصال بيفتح في نافذة جديدة جوه البرنامج، بنفس تسجيل الدخول.
- **ملفات Excel:** الملفات المصدّرة بتتحفظ في فولدر التنزيلات (Downloads)، والفولدر بيفتح لوحده.

### الحماية
- شاشة اختيار السنتر بس هي اللي تقدر تكلّم البرنامج (IPC). صفحات السنتر نفسها ملهاش أي صلاحيات.
- النافذة بتفتح عنوان السنتر اللي اخترته بس، وعلى HTTPS بس.
- أدوات المطوّر (DevTools) مقفولة في النسخة النهائية.

### تنبيه التوقيع
النسخ دي **مش موقّعة رقميًا** لحد دلوقتي:
- **ويندوز:** هتظهر رسالة SmartScreen. اختار «More info» وبعدين «Run anyway».
- **ماك:** أول مرة، دوس كليك يمين على البرنامج واختار «Open».

---

## English

### Using it
- **First launch:** type a center name (`demo`), a domain (`center.com`) or a full URL, then press **Open**.
  - The address is normalized to a host and validated against `https://<host>/api/boot` before it opens.
  - The platform console (`ecms.tadreb.live`) is allowed too, and is listed as "Platform console".
- **Later launches:** the last center reopens automatically.
  - To choose another center, hold **Shift** while starting the app, use **File › Switch center** (`Ctrl+Shift+O`), or start it with `--picker`.
- **Recent centers:** up to 8 are kept, newest first. Remove one with ×.
- **Menu:** Switch center, Reload, Zoom in/out/reset, Quit, and Help › About.
  - Labels are Arabic when the OS language is Arabic.
- **Links:** WhatsApp (`wa.me`), `tel:`, `mailto:` and any other site open in the system browser or app, never inside ECMS Pro.
- **Receipts:** same-center pop-ups such as `/print/receipt/:id` open in an extra in-app window that shares the session.
- **Exports:** files are saved to the Downloads folder, which is then shown in the file manager.

### Security model
- **IPC:** `capabilities/picker.json` grants the four app commands (`startup`, `check_center`, `open_center`, `forget_center`) to the local picker in window `main` only.
  - It has no `remote` block, so pages served from a center get no Tauri API.
  - `build.rs` declares an app manifest, so the commands are ACL-checked even for local pages.
- **Navigation guard (`src/nav.rs`):**
  - Allowed in-app: the local picker origin, the chosen center over `https:443`, and that center's `blob:` downloads.
  - Handed to the OS opener: `http(s)`, `mailto`, `tel`, `sms` and `whatsapp`.
  - Dropped: everything else, including `file:`, `data:`, `javascript:` and unknown app protocols.
- **`open_center`** refuses hosts that did not pass `check_center` in the same session.
- **Picker hardening:**
  - Strict CSP (`script-src 'self'`, no inline code, IPC-only `connect-src`).
  - `freezePrototype`.
  - The opener plugin's link-hijack script is disabled, so nothing is injected into center pages.
- **Release builds** have no devtools.

### Layout
| Path | What |
|---|---|
| `ui/` | Center picker. Plain HTML, CSS and ES module, no build step, AR (RTL) by default with an EN toggle. Uses Rubik and the tadreb.live brand assets |
| `src-tauri/src/lib.rs` | Window, plugins, commands, menu wiring, pop-ups and downloads |
| `src-tauri/src/center.rs` | Address normalization and `/api/boot` classification, plus unit tests |
| `src-tauri/src/nav.rs` | Navigation policy, plus unit tests |
| `src-tauri/src/recent.rs` | `centers.json` store: current center, recent list (max 8) and zoom |
| `src-tauri/src/menu.rs` | Native menu (AR/EN) |
| `src-tauri/src/platform.rs` | Shift-at-launch detection and OS language |
| `src-tauri/tests/live_boot.rs` | Live checks: demo is a tenant, `ecms.tadreb.live` is the platform, and an unknown slug is "not found" |

Settings are stored in the app data dir under `live.tadreb.ecms/` (`centers.json`, plus `.window-state.json` in the config dir).

### Develop
This package is **not** a root npm workspace. It uses the root's pinned `@tauri-apps/cli` (`npm ci` at the repo root first).

```bash
cd apps/desktop
npm run dev            # tauri dev (debug build, devtools enabled)
npm test               # cargo test (unit + live /api/boot checks; ECMS_SKIP_LIVE=1 to skip live)
npm run lint           # cargo clippy --all-targets -D warnings
npm run icons          # regenerate src-tauri/icons from apps/web/public/brand/mark-1024.png
npm run build:linux    # .deb + AppImage → src-tauri/target/release/bundle/
```

Linux build prerequisites (Debian/Ubuntu): `libwebkit2gtk-4.1-dev libgtk-3-dev librsvg2-dev libayatana-appindicator3-dev patchelf`, plus Rust stable (1.80+).

### Release (Windows / macOS)
`.github/workflows/desktop.yml` builds Windows NSIS `.exe` and `.msi`, plus a macOS universal `.dmg`, with `tauri-apps/tauri-action`.

It never runs on its own. Start it in one of two ways:
- **Actions → "Desktop build" → Run workflow.** The installers are attached to the run as artifacts.
- **Push a tag** such as `git tag desktop-v0.1.0 && git push origin desktop-v0.1.0`. The installers also go to a **draft** release.

Bump `version` in `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `package.json` together.

The builds are unsigned. Add signing certificates (Windows Authenticode, Apple Developer ID plus notarization) to the workflow secrets before a public rollout.

### Publish (download page)
Collect every bundle in one folder (default `/mnt/D/tadrebliveECMS-Pro/dist-desktop/`, plus its `SHA256SUMS`), then:
- `bash scripts/publish-desktop.sh` is a dry run. It stages ASCII names (`ecms-pro-<version>-<arch>…`), `SHA256SUMS` and `manifest.json` in `.deploy-downloads/` and prints the upload plan. A `STAGE_DIR` that holds anything else (a folder, a symlink, any other file) is refused, and every upload is filtered to those names, so `--delete` never touches anything else in the remote folder.
- `bash scripts/publish-desktop.sh --yes` uploads to `/srv/ecms/downloads` on the VPS. Installers go first, then `manifest.json`, then older versions are pruned. Last, it fetches the live `manifest.json` and fails unless it announces the version and `publishedAt` just staged.

Caddy serves the folder at `/downloads/*` on every host (`deploy/Caddyfile`). The public page `/download` («تطبيق الكمبيوتر») reads `/downloads/manifest.json`, picks the installer for the visitor's OS and shows «قريباً» until something is published.

---

Powered by [tadreb.live](https://tadreb.live)
