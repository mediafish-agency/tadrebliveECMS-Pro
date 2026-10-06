# ECMS Pro: Angular 22 frontend spec

> **Arabic copy:** the Arabic examples in this file predate `docs/ARABIC-STYLE.md` (owner's rule, 2026-10-05), and some are colloquial. All Arabic is now Modern Standard Arabic with Egyptian terms; where an example here disagrees, the style guide and its glossary win.

## 0. Verified stack and UI kit decision

- **@angular/\* 22.2.1** (22.0.0 published 2026-06-03): zoneless is the default (`zone.js` is now an optional peer) and OnPush is the default (the old default is renamed `Eager`). `resource`, `httpResource` and Signal Forms are stable. It needs TypeScript 6.0.x and Node 22 or newer (local 22.22 and VPS 22.22.1 both work). Use `@angular/build` (esbuild), because webpack is deprecated.
- **@angular/material + @angular/cdk 22.2.1** move in lockstep with core. In cdk 22.2.1 source, `Directionality.valueSignal` is a writable `signal` and `change` is an `EventEmitter`. That allows a runtime RTL/LTR switch without a page reload.
- **@jsverse/transloco 8.4.0** has the peer `@angular/core >=16`, so it installs cleanly. Do not use 9.0.0-alpha.
- **primeng 22.1.2** has compatible peers, but RTL only arrived in v18 (issue #16793) and is still uneven per component and per theme.
- **Decision: Angular Material 22 (M3) + CDK only, no PrimeNG.**
  - Its versions match core exactly.
  - Bidi is tested in every component and overlay.
  - It has one token system and supports `light-dark()`.
  - PrimeNG's main advantage is its DataTable, and we don't need it because the Odoo-like list is custom anyway.
  - Two UI kits would mean twice the CSS and twice the RTL bugs.
- **Extras:**
  - `@angular/material-date-fns-adapter` 22.2.1 with `date-fns` 4.4.0 (peer `>2.20 <5`), for dd/MM/yyyy parsing.
  - `@fontsource-variable/cairo` 5.3.0 (family name `'Cairo Variable'`; its unicode-range subsets mean only the Arabic and Latin files download).
  - Material Symbols Rounded as a static instance from Google Fonts.
- **Rejected:**
  - `ngx-mask` 22.2.1: it breaks Arabic-Indic digits. We use a custom phone CVA instead.
  - `xlsx` 0.18.5 on npm: stale. The client never parses Excel; the server uses exceljs.
- **Forms:** use typed Reactive Forms (`FormRecord`), not Signal Forms. Metadata maps directly onto a `FormRecord`, and the Signal Forms API names changed during 21.x, so parallel agents are likely to guess wrong ones.
- **Agent conventions:**
  - Standalone components only.
  - `input()/output()/model()/viewChild()`.
  - `@if/@for(track)`.
  - Signals for all state.
  - `httpResource` for reads, `HttpClient` for writes.
  - `@Injectable({providedIn:'root'})`; don't mix in the new `@Service()`.
  - No zone.js, no NgModules.
  - angular.json budgets: initial warn at 1.5 MB, error at 3 MB, so a budget can never block a deploy.

## 1. apps/web structure

```
apps/web/
  proxy.conf.json            /api → localhost:3000
  tsconfig.json              paths: "@ecms/shared": ["../../packages/shared/src/index.ts"]  (pure TS, no Node/Angular imports)
  public/i18n/{ar,en}.json   core strings only
  public/i18n/<scope>/{ar,en}.json   scopes: students, attendance, payments, settings, platform, dashboard, import
                                     (one scope per feature agent = no merge conflicts)
  src/index.html             inline script: localStorage 'ecms.prefs' → <html lang dir class> before bootstrap
  src/styles/                styles.scss _theme.scss _brands.scss _rtl.scss _print.scss
  src/app/
    app.config.ts  app.ts  tenant.routes.ts  platform.routes.ts
    core/
      context/   app-context.ts   GET /api/public/context → {kind:'tenant'|'platform', tenant:{slug,name,logo,brand,status}}
      auth/      auth.service.ts auth.guard.ts perm.guard.ts can.directive.ts login.page.ts
      http/      api.interceptor.ts error.interceptor.ts loading.interceptor.ts
      i18n/      transloco.ts i18n.service.ts eg-date-adapter.ts intl.ts pipes/{money,num,date,phone}.pipe.ts
      prefs/     user-prefs.service.ts
      layout/    shell.ts sidebar.ts topbar.ts user-menu.ts breadcrumbs.service.ts menu.ts
      hotkeys/   hotkeys.service.ts
      feedback/  toast.service.ts confirm.dialog.ts unsaved.guard.ts
    shared/ui/   phone-input national-id-input m2o-autocomplete money-input status-badge kpi-card
                 empty-state file-drop sticky-action-bar skeleton bar-sparkline
    engine/
      engine-api.ts      ENGINE_API_BASE token ('/api' tenant | '/api/platform')
      meta/              meta.service.ts (cached per model)
      domain/            facets.ts domain.ts period.ts url-state.ts
      control-panel/     control-panel search-bar suggestions filter-menu groupby-menu favorites-menu
                         custom-filter.dialog pager column-chooser
      list/              list-store list-view list-table group-rows cell mobile-cards bulk-bar
      form/              form-store form-view form-shell field form-builder statusbar record-pager
                         o2m-list stat-button
      import/            import-wizard.page step-upload step-mapping step-validate step-done
      export/            export.dialog export.service
      view-registry.ts   { students: { form: () => import('…/student-form').then(m => m.StudentForm) }, … }
      model-host.ts      route component: loads the override or the generic view
    features/  dashboard students guardians teachers groups sessions attendance payments
               payment-plans settings platform-admin
```

**Tenant routes:**
- `/` dashboard
- `/m/:model`, `/m/:model/new`, `/m/:model/:id`, `/m/:model/import`
- `/attendance`, `/attendance/:sessionId`
- `/settings/me`, `/settings/center/:section`
- `/print/receipt/:id` (no shell)
- `/r/:token` (public receipt behind a printed QR: no guard, no shell, no session restore)
- `/login`

**Platform routes:** `/centers`, `/centers/new`, `/centers/:id`, `/admins`.

**Bootstrap:** `provideAppInitializer` waits for the context, then tries a silent `/api/auth/refresh`, then picks the route tree. One build serves every host.

**Providers:** `provideHttpClient(withFetch(), withInterceptors([api, error, loading]))`, `provideTransloco`, `provideDateFnsAdapter` with the `EgDateAdapter` subclass, and `provideBrowserGlobalErrorListeners()`.

## 2. Control panel (Odoo-like)

**Row 1:** breadcrumbs (`الطلاب / أحمد محمد`), the **جديد** button, and a ⋮ menu (استيراد, تصدير).

**Row 2:**
- A search box that holds facet chips.
- A ▾ button that opens one panel with three columns: **فلاتر | تجميع حسب | المفضلة**.
- The pager `1-80 / 230`.
- A list/cards toggle and the column chooser.

**Search:**
- Typing `أحمد` shows one suggestion per `meta.searchFields`:
  - `دوّر في الاسم على: أحمد`
  - `دوّر في الموبايل على: …`
  - `دوّر في الكود على: …`
- A many-to-one search field has a ▸ that expands its top 8 `name_search` matches, so the user can filter by exact id.
- Digit input is normalized first (Arabic-Indic to Latin), and then phone and code suggestions are listed first.
- Keys: Enter picks the first suggestion, ↑/↓ move, Backspace on an empty box removes the last facet.
- Values for the same field merge into one facet with OR (`الاسم: أحمد أو محمود`). Different facets combine with AND.

**Filters:**
- Predefined filter groups come from `meta.filters`. Filters in the same group combine with OR; groups combine with AND.
- Date filters have a period submenu: الشهر ده, الشهر اللي فات, الربع ده, السنة دي.
- Periods are sent as relative tokens (`{$period:'month', offset:-1}`) and the server resolves them in Africa/Cairo. That way saved favorites stay relative.
- **إضافة فلتر مخصص** opens a builder dialog. Each row has a field, an operator that depends on the field type, and a value widget. A switch chooses "match all" or "match any".

**Group-by:**
- Groupable fields come from meta. Date fields also take an interval (يوم/شهر/سنة).
- Multi-level grouping follows the order the user picked fields.
- Groups show as collapsible header rows with the label, the count, and sums of the fields marked `meta.aggregate`.
- Expanding a group lazily fetches the next level or its records. Each group has its own mini pager.

**Favorites:**
- **حفظ البحث الحالي** asks for a name, has a "default for me" option, and has "share with center" if the user has permission. Favorites are stored in user_settings.
- When a list opens: URL state comes first, then the default favorite, then `meta.defaultFilters` (for example نشط).

**Pager:** `<bdi>١-٨٠ / ٢٣٠</bdi>`. Clicking it lets the user edit the range (for example `1-200`). The page size comes from user prefs.

**Column chooser:** columns that meta marks `list:'hide'|'show'` are optional. The choice is saved per user and per model.

**URL state:** `?q=<base64url(UTF-8 JSON facets)>&o=-created_at&p=1&ps=80&v=list`, written with `replaceUrl`. Links can be shared, and back/forward work.

**Shortcuts:** match on `event.code`, not `event.key`, because an Arabic keyboard layout changes `key`.
- `/` focuses search
- Alt+N new
- Alt+S save
- Esc discards or closes
- Alt+←/→ go to the previous/next page or record (mirrored in RTL)
- Alt+I import
- Shift+click selects a range

**Mobile (<600 px):** search is full width, the filters, group-by and favorites panel opens as a `MatBottomSheet`, and chips scroll sideways.

## 3. List, form and feature screens

**List:**
- Use a native `<table>`, not mat-table, because group rows are simpler. It has a sticky header, sort on header click (Shift for multi-column sort), row height 44 px (36 in compact), and a checkbox column.
- Cell rendering by type:
  - Money: EGP, `tabular-nums`, aligned to the end.
  - Phone: `dir=ltr` plus a wa.me icon.
  - Selection: a status badge using the color from meta.
  - Many-to-one: the display name.
- Opening a row stores the list's ids, which feeds the form's record pager (`3 / 230`).
- On mobile the list becomes cards: the record name, two secondary fields and a badge.

**Selection and bulk actions:**
- Selecting rows swaps the action bar to: `اخترت 5 · اختار كل الـ230`. Choosing "all 230" switches the selection to the current domain.
- Bulk menu: أرشفة, حذف, تصدير, plus `meta.actions` (for example إضافة لمجموعة). The request sends either `{ids}` or `{domain}`.

**Empty state:** `لسه مفيش طلاب` with two buttons, [إضافة طالب] and [استيراد من Excel].

**Form:**
- An Odoo-style "sheet": max width 1100 px, centered.
- The statusbar is driven by `meta.statusField`. The header has stat buttons.
- Fields come from the `meta.form` layout (sections and tabs; 2 columns, 1 on mobile).
- `form-builder` builds a `FormRecord` with validators from meta: required, max, `egPhone`, `nationalId`.
- A 422 response is mapped onto the matching controls.
- Saving PATCHes only the changed fields.
- Leaving with changes is blocked by an unsaved guard: `عندك تعديلات مش محفوظة. تخرج برضه؟`.

**Overrides:** a custom form only does layout and reuses the engine pieces:
- `<ecms-form-shell model="students">` gives breadcrumbs, save/discard, the record pager and the statusbar.
- `<ecms-field name="phone"/>` renders the widget, label and errors from meta.
- `<ecms-o2m-list model="enrollments" [domain]="[['student_id','=',id()]]"/>` embeds a related list.

**Student form:**
- **Header:** avatar, name, code, status (نشط/موقوف/خريج), and stat buttons: المجموعات 3 · الحضور 92% · المستحق 450 ج.م.
- **Tabs:**
  1. **البيانات الأساسية:** الاسم, الموبايل, النوع, تاريخ الميلاد, الرقم القومي (fills in birth date and gender automatically), المرحلة/الصف, المدرسة, المحافظة, ملاحظات.
  2. **ولي الأمر:** guardians, created inline. Each has a relationship (أب/أم/…), a phone, and a "واتساب نفس الرقم" option.
  3. **المجموعات:** the enrollments list, plus an "إضافة لمجموعة" dialog that shows capacity (`18/25`).
  4. **الحضور:** count chips (حاضر/غايب/متأخر/بعذر) and a list filtered by month.
  5. **خطة الدفع والمدفوعات:**
     - A plan card: type (شهري/بالحصة/ترم/كورس بالأقساط), total, discount (خصم أخوات/منحة), paid, remaining, next due date.
     - An installments table with statuses مدفوع/جزئي/مستحق/متأخر, and a payments table.
     - Buttons:
       - **تعيين خطة**: pick a template, a start date and a discount, then preview the generated installments and edit them before confirming.
       - **تحصيل دفعة**.
       - **كشف حساب**.

**Attendance:**
- **`/attendance`:** today's sessions as cards (جاية/شغالة دلوقتي/خلصت) with a progress count, and day navigation with mirrored arrows.
- **`/attendance/:id`:**
  - **Header:** the group, teacher, time, room, and live counts.
  - **Scan box:** an always-focused field, `امسح كارت الطالب أو اكتب الكود`. A USB or QR scanner types the code, which marks that student حاضر.
  - **Rows:** each student row is a card with the student's name and code, plus a red badge if they owe money (for example `عليه 300 ج.م`) so staff can check at the door.
  - **Marking buttons:** four segmented buttons (at least 48 px tall): حاضر (green), متأخر (amber), بعذر (blue), غايب (red). Keys 1–4 also work.
  - **Bulk buttons:** **الكل حاضر** and **الباقي غايب**.
  - **Guest students:** **إضافة طالب من خارج المجموعة** (حصة تعويضية).
  - **Saving:** autosave after 1 s sends one batch `PUT` with `{marks:[…]}`. A sticky bottom bar shows "اتحفظ" or the number of unsaved changes.

**Receive payment dialog:**
- **Student:** prefilled, or found by autocomplete on name, phone or code.
- **Amount:** a large field. The amount is allocated to the student's open installments, oldest first (FIFO), and the user can edit that allocation.
- **Other fields:**
  - Method: كاش, فودافون كاش, انستاباي, تحويل بنكي, فوري.
  - A reference number for non-cash methods.
  - The date (today by default) and notes.
  - A live line: `الباقي بعد الدفع`.
- **Submit:** sends an `Idempotency-Key` UUID header and disables the button while pending, so a double click or retry over high latency can't charge twice.
- **After saving:** two options, **اطبع الإيصال** and **تحصيل لطالب تاني**.

**Receipt (`/print/receipt/:id` for staff, `/r/:token` public; no shell):** `features/payments/receipt-document`.
- **Paper sizes** (center settings): A5, 80 mm or 58 mm thermal.
  - A5: `@page { size: A5 portrait; margin: 0 }` and 10 mm padding on the receipt (repeated on a second page with
    `box-decoration-break: clone`). The zero margin also drops the browser's URL / date header.
  - Rolls: `@page { margin: 0 }` with **no size** (the printer's roll setting decides the length: a fixed length feeds
    blank paper or splits a long receipt; `auto` is not a valid size). Content is 72 mm wide on 80 mm paper and 48 mm on
    58 mm (the printable band), centred. Settings tell the user to set the roll width and «بلا» margins in the printer.
  - `_print.scss` removes every screen height in print (`html, body`, `ecms-root`, `tui-root`, `.t-root-content`), Taiga's
    root background outset, scrollbar and popups: the document ends where the receipt ends.
- **Contents:**
  - The uploaded center logo (centred, ≤ 16 × 40 mm on rolls; beside the name on A5), center name, phone (the hint under
    the settings field says it is printed), address.
  - Title per method: cash «إيصال استلام نقدية», any other method «إيصال سداد»; receipt number.
  - Date and time (Cairo), method and reference, the student and their code; the lines (a month appears once: the
    client compares on Latin digits without bidi marks); the amount in figures and in Arabic words (always Arabic).
  - «المستحق بعد هذه الدفعة» from the balance stored at collect time (older or voided payments: «المستحق على الطالب حتى
    اليوم», live), the student's credit, the cashier (staff only), notes, the signature line.
  - A QR (lean-qr, level M or higher, 4-module quiet zone, SVG data URL; 25 / 22 / 28 mm on 80 / 58 mm / A5) with
    «امسح الرمز لعرض الإيصال»: it opens `https://<slug>.<base>/r/<token>`.
  - The footer, then «Powered by» on its own line above the 22 px tadreb.live mark.
  - A voided payment: a «هذا الإيصال ملغى» banner (and the «ملغى» stamp on A5).
- **Thermal styling:** pure black text, solid rules, no grey, red or opacity, bold amounts, `filter: grayscale(1)` on images.
  `break-inside: avoid` on the header, totals, QR and footer blocks.
- **Numbers** stay left to right (`money` / `appDate` / `phone` pipes use `ltrNumber`); user text (names, address, notes,
  footer) is `dir="auto"` / `<bdi>`.
- **Printing** (`receipt-print.ts` `printWhenReady`): after the next render, `document.fonts.ready` (3 s cap), every
  `<img>` of the receipt decoded (3 s cap each, failures ignored), one frame, then `window.print()`. The staff page
  prints itself once (`?autoprint=0` to skip) and fetches the receipt again when the language changes.
- **Public page** `/r/:token`: no guard, no shell, no session restore (so no refresh, notification stream or LMS call),
  `<meta name="robots" content="noindex, nofollow">`, print and language buttons only, a friendly not-found state; the
  signature line and the QR show only on paper. The API answers no-store / noindex / no-referrer and is throttled.
  `index.html` sets `<meta name="referrer" content="strict-origin">` (not `no-referrer`: same-origin POSTs must keep their
  Origin for the refresh / logout CSRF check).

## 4. Import wizard (`/m/:model/import`, linear `mat-stepper`)

**Step 1, رفع الملف:**
- Drag-and-drop for .xlsx or .csv, up to 5 MB and 10k rows.
- A button **نزّل نموذج Excel**: a server-made template with Arabic headers, an example row and dropdown lists.
- Choose a saved mapping template.
- Calls `POST …/import/upload`, which returns `{importId, sheets, headers, sample(5 rows), rowCount, suggested, templates}`.
- Pick the sheet and the header row.

**Step 2, ربط الأعمدة** (one row per file column):
- Columns: the file header, 3 sample values, a mirrored arrow, a field `mat-select` with a search box, and a status icon.
  - The select lists required fields first and has a `تجاهل العمود ده` option.
  - Relation fields offer "by name" or "by code".
- A field already mapped to one column is disabled in the other columns.
- Red chips list missing required fields: `حقول مطلوبة لسه ما اتربطتش: الاسم، الموبايل`.
- Options:
  - Create only, or update existing records matched on code or phone.
  - The date format (dd/MM/yyyy by default).
- **حفظ كقالب** saves the mapping as a template.
- Auto-suggest is `suggestMapping()` in shared. It normalizes Arabic (alef forms, ى/ي, ة/ه, removes tashkeel) and scores headers against the field name, `label.ar`, `label.en` and `meta.importAliases`, for example `['موبايل','تليفون','رقم الموبايل','mobile']`.

**Step 3, المراجعة (dry run):**
- Calls `POST …/validate`.
- Summary cards: `٢٣٠ صف سليم · ١٢ فيهم أخطاء`.
- An errors table (row, column, value, message) with a column filter. Example message: `رقم الموبايل مش صحيح — لازم 11 رقم ويبدأ بـ 010/011/012/015`.
- Buttons:
  - **نزّل الأخطاء Excel**: the original rows plus an error column.
  - **ارجع للربط**.
  - **استورد السليم بس**, or **استورد** when there are no errors.

**Step 4, Done:**
- Shows how many records were created, updated and skipped.
- **عرض السجلات المستوردة** opens the list with the facet `استيراد #id`.

**Export dialog:**
- **Scope:** selected rows (5), or all matches (230).
- **Fields:** two lists with CDK drag-drop to reorder. The default is the list's visible columns.
- **Mode:** "readable" (Arabic headers, labels) or "import-compatible" (field names, raw codes).
- **Format and request:** xlsx or csv. It POSTs `{domain|ids, fields, lang}` and downloads the blob, taking the filename from `Content-Disposition`.
- **Server-side:** sheet direction is `rightToLeft` when `lang=ar`.

## 5. i18n, RTL and Egypt formatting

**Transloco:**
- `availableLangs ['ar','en']`, default and fallback `ar`, `reRenderOnLangChange: true`, `missingHandler.useFallbackTranslation`.
- Each feature lazy-loads its own scope through `provideTranslocoScope('attendance')`.
- Field and model labels are **not** in the translation files; they come from `/meta` as `{ar,en}`.
- Avoid plurals (Arabic has 6 forms). Write the copy so the count works in any form: `الطلاب المختارين: {{n}}`.

**Tone:** Egyptian Modern Standard Arabic everywhere, labels and messages alike; no colloquial. Rules and glossary: `docs/ARABIC-STYLE.md`.
- Labels and menus: الطلاب, المجموعات, الحضور, المدفوعات.
- Short messages, for example:
  - Search placeholder: `اكتب الاسم أو رقم المحمول أو الكود للبحث…`
  - No results: `لا توجد نتائج مطابقة`
  - Saved: `تم الحفظ`
  - Generic error: `حدث خطأ. حاول مرة أخرى.`
  - Session expired: `انتهت الجلسة. سجّل الدخول مرة أخرى.`
  - Delete confirm: `هل تريد حذف {{n}} من السجلات؟ لا يمكن التراجع عن الحذف.`
  - Required field: `هذا الحقل مطلوب`

**Direction switch:**
- `I18nService` updates `<html lang dir>`, the root CDK `Directionality` (`valueSignal.set` + `change.emit`), Transloco and the DateAdapter locale.
- Any overlay created after that uses the new direction.

**CSS:**
- Logical properties only (`margin-inline-start`, `inset-inline-end`, `text-align:start`). CI greps for `left:|right:|margin-left|padding-right` to catch mistakes.
- Arrows and chevrons get `.rtl-flip` (`[dir=rtl] .rtl-flip{transform:scaleX(-1)}`).
- Phone, code and email fields are always `dir="ltr"`. Mixed numbers go inside `<bdi>`.

**Theme:**
- `html{ @include mat.theme((color:(primary:$brand-primary, tertiary:$brand-tertiary, theme-type:color-scheme), typography:'Cairo Variable', density:0)) }`.
- Dark mode is `html.dark{color-scheme:dark}`. Compact density is `html.compact{@include mat.theme((density:-2))}`.
- Six brand palettes are precompiled (`ng g @angular/material:theme-color`) as `.brand-*` classes, and the center chooses one. The default is Nile blue `#1B4F8A` with amber `#B7791F` as tertiary.
- Arabic line-height is 1.6, and the body text size is 14 px.

**Numbers and dates:**
- Intl locales are `ar-EG-u-nu-latn` or `ar-EG-u-nu-arab` (the user setting; the default is **latn** for phones, receipts and Excel), and `en-GB` for English (day-first).
- Formatters are cached per locale and options in `intl.ts`.
- The pipes `money` (EGP, 0 decimals unless the center enables piasters), `num`, `appDate` (`timeZone:'Africa/Cairo'`) and `phone` are impure but cheap, so they update immediately when the language changes.
- Date-only fields are sent as `YYYY-MM-DD` strings so the date can't shift by a day because of DST.

**`EgDateAdapter`** (extends `DateFnsAdapter`):
- `parse()` converts Arabic-Indic digits to Latin first.
- `format()` uses Intl and respects the digits preference.
- `getFirstDayOfWeek()` returns 6 (Saturday) by default; centers can change it.

**`<ecms-phone-input>`** (CVA + Validator):
- Attributes: `dir=ltr`, right-aligned in RTL, `inputmode=tel`, with a fixed `+20` adornment.
- Input handling: converts ٠-٩ and ۰-۹ to Latin, strips everything else, and accepts pasted `+20…` or `0020…`. It allows at most 11 digits and displays them as `010 1234 5678`.
- The model value is E.164 (`+201012345678`).
- Mobile numbers must match `^01[0125]\d{8}$`. With `allowLandline`, it accepts 9–10 digits starting with `0[2-9]`.

**`<ecms-national-id-input>`:** checks 14 digits, the century digit 2 or 3, a valid YYMMDD date and the governorate code, then derives birth date and gender. The validators live in `@ecms/shared`.

## 6. Settings and platform console

**User preferences (`/settings/me`):**
- Language, digits (`123` or `١٢٣`), theme (فاتح/غامق/حسب الجهاز), density, page size (20/40/80/200).
- Landing page: dashboard, attendance today, or students.
- Sidebar collapsed or open.
- Notifications: a daily digest of overdue installments, and absence alerts. WhatsApp/SMS is a placeholder for now.
- Change password.
- Changes are PATCHed to `/api/me/settings` and mirrored to localStorage, so they can be applied before bootstrap.

**Center settings (`/settings/center/:section`, vertical tabs):**
- **الهوية:** names in Arabic and English; the logo is uploaded (PNG / JPEG / WebP, scaled to 512 px in the browser,
  ≤ 300 KB), previewed and removable; an old logo link shows a notice to upload the image instead.
- **التواصل:** phones, WhatsApp, address, governorate (27).
- **المالية:**
  - EGP (read-only), piasters on/off.
  - Receipt prefix, next number, footer, paper size (A5 / حراري 80 مم / حراري 58 مم, with the printer-setup hint for rolls).
  - Default payment plan, grace days before overdue, which payment methods are enabled.
- **الدراسة:** academic year (start/end, for example 2026/2027), working days (default Sat–Thu), default session length (90/120 min), late threshold in minutes, first day of the week.
- **الدومين:**
  - The read-only `slug.ecms.tadreb.live`, plus a custom domain field.
  - A status chip: مستني DNS / بيتحقق / شغال.
  - A CNAME instruction and a **تحقق** button.
- **المستخدمين والصلاحيات:** a generic users list, and a role permission matrix (models × read/create/update/delete/import/export).

**Platform console (on `ecms.tadreb.live`):**
- **Shell and API:** the same shell with a distinct accent and the title `لوحة تحكم المنصة`. The engine runs with `ENGINE_API_BASE='/api/platform'`.
- **Centers list:** columns are name, slug, domain, status badge (نشط/موقوف/جاري التجهيز/فشل), plan, student count and created date. Filter and group-by on status and plan.
- **Create center wizard:**
  1. **بيانات السنتر:** names, and a slug generated from the English name with a live availability check.
  2. **المدير:** name, phone/email, and a generated temporary password.
  3. **الخطة.**
  4. **التجهيز:** a live checklist polled every second: إنشاء قاعدة البيانات → الترحيلات → المدير والصلاحيات → الدومين. On failure it shows the error and a retry button.
  5. **Done:** a link to open the center and a button to copy the credentials.
- **Center detail page:**
  - Suspend or activate, confirmed by typing the slug.
  - Domains: add, verify, remove.
  - Run migrations, and an audit tab.

## 7. Visual direction

**Shell:**
- **Sidebar:** a `mat-sidenav` with `position="start"`, so it sits on the right in RTL. It is 256 px wide and collapses to a 72 px icon rail with tooltips. On mobile it becomes an overlay.
- **Top bar (56 px):** menu toggle, center logo and name, the `ع/EN` language toggle, theme toggle, a bell with the overdue count, and the user menu (إعداداتي, إعدادات السنتر, خروج).
- **Background:** `surface-container-low`. Cards are `surface` with a subtle outline instead of heavy shadows.
- **Status colors:** green for present/paid, amber for late/partial, red for absent/overdue, blue-gray for excused.

**Menu:**
- الرئيسية
- الطلاب: الطلاب, أولياء الأمور
- المجموعات: المجموعات, الحصص, تسجيل الحضور
- الحسابات: المدفوعات, الأقساط, خطط الدفع
- البيانات الأساسية: المدرسين, المواد, المراحل, القاعات
- الإعدادات

**Dashboard (one call to `GET /api/dashboard`):**
- Five KPI cards: الطلاب النشطين, حصص النهارده, نسبة الحضور (7 days), المحصّل الشهر ده, المتأخرات (amount and count).
- A list of today's sessions, each with a **سجّل الحضور** button.
- The top 10 overdue students, each with a **تحصيل** button.
- An inline SVG bar chart of collections over 6 months (no chart library).

**Responsive:** there is never horizontal scrolling of the page. Tables scroll inside their own container; on phones they become cards.

## 8. Code skeletons

```ts
// shared/domain.ts
export type Op = '='|'!='|'>'|'>='|'<'|'<='|'ilike'|'in'|'not in'|'between'|'is null'|'is not null';
export type Rel = { $period: 'day'|'week'|'month'|'year'; offset: number; edge: 'start'|'end' };
export type Cond = [field: string, op: Op, value?: unknown | Rel];
export type Domain = Array<Cond | { or: Domain[] }>;            // top level = AND

// engine/domain/facets.ts
export type Facet =
 | { kind:'field'; field:string; label:string; values:{label:string; value:string|number; op:'ilike'|'='}[] }
 | { kind:'filter'; group:string; label:string; items:{id:string; label:string; domain:Domain}[] }
 | { kind:'groupBy'; label:string; fields:{field:string; interval?:'day'|'month'|'year'}[] };

export function facetsToDomain(facets: Facet[]): Domain {
  const out: Domain = [];
  for (const f of facets) {
    if (f.kind === 'field') {
      const c = f.values.map(v => [f.field, v.op, v.value] as Cond);
      out.push(c.length === 1 ? c[0] : { or: c.map(x => [x]) });
    } else if (f.kind === 'filter') {
      const ds = f.items.map(i => i.domain);
      ds.length === 1 ? out.push(...ds[0]) : out.push({ or: ds });
    }
  }
  return out;
}
```

```ts
// engine/list/list-store.ts — provided per list route
@Injectable()
export class ListStore {
  private base = inject(ENGINE_API_BASE);
  readonly model = signal('');
  readonly facets = signal<Facet[]>([]);
  readonly order = signal<string[]>(['-id']);
  readonly offset = signal(0);
  readonly limit = signal(inject(UserPrefs).pageSize());
  readonly visible = signal<string[]>([]);
  readonly selection = signal<ReadonlySet<number>>(new Set());
  readonly allMatching = signal(false);

  readonly domain  = computed(() => facetsToDomain(this.facets()));
  readonly groupBy = computed(() => this.facets().flatMap(f => f.kind === 'groupBy'
                       ? f.fields.map(g => g.interval ? `${g.field}:${g.interval}` : g.field) : []));
  readonly request = computed(() => ({ domain: this.domain(), groupBy: this.groupBy(), order: this.order(),
                       offset: this.offset(), limit: this.limit(), fields: this.visible() }));
  readonly result  = httpResource<ListResponse>(() => this.model()
                       ? { url: `${this.base}/m/${this.model()}/search`, method: 'POST', body: this.request() }
                       : undefined);
  readonly total   = computed(() => this.result.value()?.total ?? 0);
  readonly range   = computed(() =>
    `${Math.min(this.offset() + 1, this.total())}-${Math.min(this.offset() + this.limit(), this.total())} / ${this.total()}`);

  addFieldValue(field: string, label: string, v: Facet & { kind: 'field' } extends { values: (infer V)[] } ? V : never) {
    this.facets.update(fs => {
      const i = fs.findIndex(f => f.kind === 'field' && f.field === field);
      if (i < 0) return [...fs, { kind: 'field', field, label, values: [v] }];
      const f = fs[i] as Extract<Facet, { kind: 'field' }>;
      return fs.with(i, { ...f, values: [...f.values, v] });
    });
    this.offset.set(0);
  }
  removeLast() { this.facets.update(fs => fs.slice(0, -1)); this.offset.set(0); }
}
// url-state.ts: an effect() writes q/o/p/ps with router.navigate([], {queryParams, replaceUrl:true})
// only when the serialized value changed. Initial read: URL → default favorite → meta.defaultFilters.
```

```ts
// core/i18n/i18n.service.ts
export type Lang = 'ar' | 'en';
@Injectable({ providedIn: 'root' })
export class I18nService {
  private t = inject(TranslocoService); private bidi = inject(Directionality);
  private dates = inject(DateAdapter); private doc = inject(DOCUMENT);
  readonly lang   = signal<Lang>(readPref('lang') ?? 'ar');
  readonly digits = signal<'latn' | 'arab'>(readPref('digits') ?? 'latn');
  readonly dir    = computed<Direction>(() => this.lang() === 'ar' ? 'rtl' : 'ltr');
  readonly locale = computed(() => `${this.lang() === 'ar' ? 'ar-EG' : 'en-GB'}-u-nu-${this.digits()}`);

  constructor() {
    effect(() => {
      const lang = this.lang(), dir = this.dir(), html = this.doc.documentElement;
      html.lang = lang === 'ar' ? 'ar-EG' : 'en'; html.dir = dir;
      if (this.bidi.value !== dir) { this.bidi.valueSignal.set(dir); this.bidi.change.emit(dir); }
      this.t.setActiveLang(lang);
      this.dates.setLocale(lang === 'ar' ? arEG : enGB);
      writePref({ lang, digits: this.digits() });               // try/catch localStorage
    });
  }
  setLang(l: Lang) { this.lang.set(l); inject(UserPrefs, {}).save({ lang: l }); }
}
```

```ts
// core/http/api.interceptor.ts — same origin; the server resolves the tenant from Host
export const apiInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api')) return next(req);
  const auth = inject(AuthService), i18n = inject(I18nService), ctx = inject(AppContext);
  let h = req.headers.set('Accept-Language', i18n.lang());
  if (!environment.production && ctx.devTenant()) h = h.set('X-Tenant-Slug', ctx.devTenant()!); // dev only
  const send = (tok: string | null) => next(req.clone({ headers: tok ? h.set('Authorization', `Bearer ${tok}`) : h }));
  return send(auth.accessToken()).pipe(catchError((e: HttpErrorResponse) => {
    if (e.status !== 401 || req.url.startsWith('/api/auth/')) return throwError(() => e);
    return auth.refreshOnce().pipe(
      switchMap(tok => send(tok)),
      catchError(err => { auth.expire(); return throwError(() => err); }));   // → /login?returnUrl
  }));
};
// AuthService: the access token lives only in a memory signal; refresh is an httpOnly host-only cookie
// (isolated per tenant automatically).
// refreshOnce(): this.inflight ??= http.post('/api/auth/refresh', {}).pipe(
//   map(r => (this.accessToken.set(r.accessToken), r.accessToken)),
//   finalize(() => this.inflight = null), shareReplay(1));
```

## 9. What the frontend needs from the backend, and the agent split

**Backend contract asks:**
- `POST /api/m/:model/search` (the domain body can include Arabic text and long `in` lists).
- `GET /meta` must include `searchFields`, `filters`, `defaultFilters`, `aggregate`, `importAliases`, `list` visibility, `form` layout and `perms`.
- Server-side resolution of `$period` tokens in Africa/Cairo.
- Name search with Arabic normalization: a normalized search column on the server.
- `name_search` endpoint.
- `/api/public/context`.
- `/api/me/settings` and favorites.
- Idempotency-Key on payments.
- RTL sheets in exports.
- `X-Tenant-Slug` honored outside production only.
- The JWT `tid` must match the Host.

**Parallel agents (folder ownership is exclusive):**
- **A:** core (context, auth, http, i18n, prefs, layout, theme)
- **B:** engine control panel and list
- **C:** engine form, field widgets, phone/national-ID inputs
- **D:** import and export
- **E:** attendance, payments, receipt, dashboard
- **F:** settings and platform admin

Freeze `packages/shared` (meta, domain and list types) before any agent starts.

**P1 (can ship after the first release):**
- Multi-level group-by (one level ships first).
- The custom filter builder.
- Server-side persistence of column-chooser choices.
- The command palette.
- The dashboard chart.
- The custom-domain verification UI.

Sources: [InfoQ: Angular v22 released](https://www.infoq.com/news/2026/08/angular-v22-released/), [Angular 22 overview (codewithahsan)](https://blog.codewithahsan.dev/whats-new-angular-v22/), [PrimeNG RTL issue #16793](https://github.com/primefaces/primeng/issues/16793), [cdk 22.2.1 bidi source (unpkg)](https://unpkg.com/@angular/cdk@22.2.1/fesm2022/_directionality-chunk.mjs)