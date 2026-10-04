# ECMS Pro design system: "Signal" (tadreb.live identity, Taiga UI 5, Rubik)

This file is binding for every UI change. The live reference is the dev-only route **`/design`** (`features/design/design-showcase.page.*`). Every recipe below is rendered there in AR/EN and light/dark. When in doubt, copy from the showcase.
Background on the Taiga API: `docs/design/taiga-migration.md`.

## 1. Identity
- **Brand:** the tadreb.live logo colors.
  - **Charcoal** `#444444` (ink `#2B2B2B`).
  - **Signal red** `#DC0022` (hover `#C4001F`, pressed `#A3001A`).
- **Font:** **Rubik Variable** (`@fontsource-variable/rubik`) for everything, Arabic and Latin, UI and print.
  - Headings: weight 600, tracking −0.01em.
  - Body: 14px, line-height 1.6.
  - Numbers: `font-variant-numeric: tabular-nums`.
- **Red is a signal, never wallpaper.** It is allowed only on:
  - the **one** primary CTA per screen (`appearance="accent"`): جديد, حفظ, تحصيل, دخول, استيراد
  - links
  - the active nav item notch, the active row bar, and page-title chevrons (`.signal-title`)
  - KPI accents on money-due or overdue values
  - the stepper's current step
- **Neutral by default.** `appearance="secondary"` and `"flat"` render in charcoal (overridden in `styles/_taiga.scss`).
- **Destructive actions:**
  - Inline delete or archive: `appearance="secondary-destructive"`.
  - The final confirm inside a confirm dialog: `primary-destructive`, which `ConfirmService` handles for you.
- **Canvas:** warm paper `--ecms-canvas` with a faint dot-grid. Add the `.ecms-canvas` class on page roots or the shell main area.
- **Cards:** `--ecms-surface`, 1px `--ecms-border`, radius `--ecms-radius-l` (14px), soft shadow on hover only (`--ecms-elevation-2`).
- **"Powered by tadreb.live"** appears in the sidebar footer, login footer, receipt footer and desktop picker.
  - On light surfaces use `brand/tadreb-live.png`; on dark surfaces use `brand/tadreb-live-light.png`.
  - Show it at 16–20px height, with "Powered by" in `--ecms-text-3` at 12px.
  - The lockup is always `dir="ltr"` («Powered by [tadreb.live]» in English reading order, also in the Arabic UI).
- **App mark:** `brand/mark.svg`: the sharp red `#DC0022` chevron alone, on a transparent background (no tile). It reads on light and charcoal surfaces alike, so it is never boxed, rounded or shadowed. Sizes: 28px in the sidebar, 40px on the login and error pages, 48px on the boot splash. It is a logo, so it is never mirrored in RTL.
  - Rasters: `brand/mark-{192,512,1024}.png` and `favicon.ico` (16/32/48) are transparent; `brand/apple-touch-icon.png` (180) is the chevron on an opaque white tile inside the safe zone.

## 2. Tokens (use only these in component styles; no hex colors, no `--mat-*`)

| Purpose | Token |
|---|---|
| page background | `--ecms-canvas` |
| card / sheet | `--ecms-surface` |
| subtle fill (table header, hover) | `--ecms-surface-2`, `--ecms-surface-3` |
| text | `--ecms-text`, `--ecms-text-2` (secondary), `--ecms-text-3` (hints; 66% ink in light = 4.5:1, AA for 11–12px) |
| borders | `--ecms-border`, `--ecms-border-strong` |
| charcoal emphasis | `--ecms-ink`, `--ecms-on-ink`, `--ecms-ink-soft` |
| red signal | `--ecms-signal`, `--ecms-on-signal`, `--ecms-signal-soft`, `--ecms-signal-ink` |
| links | `--ecms-link` |
| status (always pair with an icon) | `--ecms-{ok,warn,bad,info,muted}` + `-bg` |
| spacing / radius | `--ecms-space-1..7` (4,8,12,16,24,32,48), `--ecms-radius-{s,m,l,pill}` |
| motion | `--ecms-ease`, `--ecms-dur` |
| type | `font: var(--tui-typography-heading-h4…h6 \| body-l/m/s \| ui-m/s)` |

All of these follow dark mode automatically, because they re-resolve on `[tuiTheme]`.

**Migration mapping from Material tokens** (search and replace in component styles):
- `--mat-sys-on-surface-variant` → `--ecms-text-2`
- `--mat-sys-on-surface` → `--ecms-text`
- `--mat-sys-surface` → `--ecms-surface`
- `--mat-sys-surface-container-low` → `--ecms-canvas`
- `--mat-sys-surface-container` → `--ecms-surface-2`
- `--mat-sys-surface-container-high` and `-highest` → `--ecms-surface-3`
- `--mat-sys-outline-variant` → `--ecms-border`
- `--mat-sys-outline` → `--ecms-border-strong`
- `--mat-sys-primary` → `--ecms-signal` for accents, selected and active states; `--ecms-ink` for neutral emphasis
- `--mat-sys-on-primary` → `--ecms-on-signal`
- `--mat-sys-primary-container` → `--ecms-signal-soft`
- `--mat-sys-on-primary-container` → `--ecms-signal-ink`
- `--mat-sys-secondary-container` → `--ecms-ink-soft`
- `--mat-sys-on-secondary-container` → `--ecms-text`
- `--mat-sys-error` → `--ecms-bad`
- `--mat-sys-on-error` → `#fff`
- `--mat-sys-title-*` / `headline-*` / `label-*` → `--tui-typography-heading-h6` / `h5` / `ui-s`

## 3. Layout and motifs (global classes in `styles/_signal.scss`, `_layout.scss`, `_motion.scss`)
- **Page title:** `<h1 class="signal-title">الطلاب</h1>`. It shows a red chevron that mirrors in RTL.
- **Section header underline:** `.signal-underline`.
- **Active nav item:** `.signal-notch`. **Active or hovered table row:** red bar on the inline-start edge (see `.ecms-table` in the showcase).
- **Decorative chevron:** `<span class="chevron" aria-hidden="true"></span>`. Add `.nudge-chevron` to the parent for the hover nudge.
- **Motion:**
  - Page roots: `.enter`.
  - Dashboard tiles and card grids: `.stagger` on the container; children rise with a 55ms step.
  - Nothing else animates beyond Taiga's own transitions. Everything is disabled under reduced motion.
- **Mirroring:** use only logical CSS (`margin-inline-start`, `inset-inline-end`, `text-align: start`, `border-start-start-radius`). For mirrored transforms use `scaleX(var(--tui-inline, 1))`.
- **Direction-neutral values:** phones, codes, receipt numbers and amounts inside text go in `<bdi dir="ltr">`. Inputs for phone, code, email and national ID get `dir="ltr"`.
- **Truncating user data** (names, group titles, m2o values): `<bdi class="trunc">…</bdi>` (global, `styles/_base.scss`). The box shrinks to its text, so it sits on the page's start edge in both languages, and an Arabic name in the English UI is cut at its own logical end («أحمد محمد…», not «…مد محمد علي»). Do not use `unicode-bidi: plaintext; text-align: match-parent` for this: Chromium computes `match-parent` as `start` of the text's own direction, so Arabic data floats to the right in the English UI.
- **Arabic descenders:** the dots under ي ب ج reach about 0.42em below the baseline, below the line box of Taiga's tight line-heights (16/14, 28/24). Single-line ellipsis therefore uses `overflow: clip visible` (x clipped, y visible), never `overflow: hidden`; add `min-inline-size: 0` on flex items (`clip` is not a scroll container). Text inputs get a 1.6 line and a minimum height in `styles/_taiga.scss` (Chrome ignores line-height on a fixed-height input).
- **Dates and times:** always through `appDate` (`dd/mm/yyyy` in both languages, the same order as `tuiInputDate`; the pipe strips the RLM marks Intl ar-EG inserts).
- **Times are 12-hour everywhere, with ص/م in Arabic and AM/PM in English** (user decision, round 3). Values stay `'HH:mm'` (24h) in forms, the API and exports; only what people see and type is 12h.
  - Display: `{{ t | appDate: 'time' }}` → «4:00 م» / «4:00 PM» (no leading zero; Arabic-Indic digits when the user picked them). `appDate: 'datetime'` → «04/10/2026، 4:00 م» / «04/10/2026, 4:00 PM». Ranges: `<bdi>{{ s | appDate: 'time' }} – {{ e | appDate: 'time' }}</bdi>`.
  - Outside templates (messages, WhatsApp texts, filter chips, summaries): `formatTime12(hhmm, { lang, arabicDigits })` from `shared/forms/time12.ts`, the one helper behind the pipe. **Never `slice(0, 5)` a time for display** (that shows «16:00»; `slice` is only for comparing or storing values), never Intl `hour: …` options directly.
  - Input: `<ecms-time-input>` (recipe below). The API's own Arabic texts use the same clock (`arTime12` in `modules/groups/sessions.ts`).
  - **Parse on commit — no live mask.** The field is a plain `dir="ltr"` text input: while it has the focus its text stays exactly as typed (no Maskito, no caret moves, no rewriting per keystroke). Leaving it (blur), Enter, an Alt shortcut (Alt+S saves), pressing the ص/م toggle or typing a/p / ص/م reads the text with ONE pure function, `parseTime12(text, togglePeriod)` (`shared/forms/time12.ts`), and then shows the canonical «hh:mm» (Latin digits, 01–12) + the toggle. Typing, paste and `fill()` take that same path, so the rules are identical for all of them. A live mask was tried in round 3 and kept producing wrong times (RTL caret jumps: «12:15» → 01:21, «1430» → 01:43); do not bring one back.
  - **Time parsing** (`parseTime12`; one unit test per rule in `time12.spec.ts`, keyboard/mouse/clipboard in `e2e/time-input.spec.ts`):
    1. Arabic-Indic (٠–٩) and Persian (۰–۹) digits read as 0–9; invisible direction marks (pasted from a shown «٤:٣٠ م») are dropped.
    2. Separators «:» «.» «٫» « » are optional («4:30» = «4.30» = «4 30» = «430»); one at the very start or end is ignored («4:» = 4:00).
    3. A marker before or after the digits, any case — ص / صباح / صباحا / صباحًا / am / a / a.m. or م / مسا / مساء / مساءً / pm / p / p.m. — wins over the toggle («4 pm» = «٤ م» = «م 4» = 16:00, «12:15 am» = 00:15). Two markers, or any other letters → not a time.
    4. Without a separator: 1–2 digits are the hour (h:00: «4» = 4:00, «16» = 16:00); 3 digits are h:mm («130» = 1:30, «115» = 1:15, «120» = 1:20, «945» = 9:45); 4 digits are hh:mm («1430» = 14:30, «0930» = 09:30); 5 or more → not a time. With a separator: 1–2 hour digits and exactly 2 minute digits («4:3» → not a time); seconds after them are dropped («16:00:00» = 16:00).
    5. Hour 13–23 or 0/00 is the 24-hour clock and sets the period itself («16:00» → 04:00 م, «00:30» → 12:30 ص). A marker that contradicts it («16:00 ص», «00:30 م») → not a time.
    6. Hour 1–12 without a marker is the 12-hour clock in the toggle's current period («09:30» and «0930» → 09:30 ص or 21:30 م; «12:15» → 00:15 ص or 12:15 م). An empty field's toggle starts on `[defaultPeriod]` (م).
    7. Minutes 00–59; «24:00», «12:60», «99» and letters → not a time.
  - **Not a time:** the text stays exactly as typed, the field shows «الوقت مش مظبوط» (the `time` validator: the form value is that text, never a guessed time, so the form cannot be saved until it is fixed). **Empty → null.**
  - **Keys:** ↑/↓ step a valid time by `[step]` minutes (5), across noon and midnight (11:55 ص ↑ → 12:00 م; 11:55 م ↑ → 12:00 ص); on text that is not a time they do nothing. a/p and ص/م (typed or from a phone keyboard) press the toggle — other letters are not typed; the «m» of «pm» is dropped. Pressing the toggle commits the text in the pressed period (a 24-hour hour keeps its own).
- **Logins:** `{{ user.login | login }}` inside `<bdi dir="ltr">` (a mobile number shows as «010 0000 0009», an email as typed).
- **Language switch:** «English» / «العربية» with `@font.translate` everywhere (top bar icon-only on phones).
- **Touch targets (≤ 599px):** at least 44px. Compact icon buttons (`size="xs|s"`) get an invisible hitbox globally; compact text buttons grow to 40px; clustered controls (top bar, pager, filter toggle) use 40px buttons. Inline text links (breadcrumbs `.crumbs a`, `a.more` «كل الحصص», `a.receipt`, `a.host`, `a.url`, `.link-row a`, `[tuiLink]`) get a centred invisible 44px `::after` hitbox globally (`styles/_base.scss`); add a new text link's class there. Other custom small links need their own `::after` hitbox (see `.wa` in `list-cell.ts`).

## 4. Component recipes (Taiga UI 5.26)
**Import rules:**
- Import standalone pieces individually: `TuiButton`, `TuiTextfield`, `TuiInput`, `TuiLabel` and so on.
- `@taiga-ui/core` provides: `TuiButton`, `TuiIcon`, `TuiTextfield`, `TuiInput`, `TuiLabel`, `TuiError`, `TuiDataList`, `TuiDropdown`, `TuiHint`, `TuiLoader`, `TuiCheckbox`, `TuiRadio`, `TuiCalendar`, `TuiFilterByInputPipe`.
- `@taiga-ui/kit` provides: `TuiSelect`, `TuiComboBox`, `TuiChevron`, `TuiDataListWrapper`, `TuiInputDate`, `TuiInputNumber`, `TuiSwitch`, `TuiSegmented`, `TuiTabs`, `TuiStepper`, `TuiPagination`, `TuiBadge`, `TuiStatus`, `TuiChip`, `TuiAvatar`, `TuiSkeleton`, `TuiProgress`, `TuiFiles`, `TuiButtonLoading`, `TuiInputChip`, `TuiTooltip`.
- `@taiga-ui/layout` provides `TuiNavigation`. `@taiga-ui/addon-table` provides `TuiTable` and `TuiReorder`.

| Need | Recipe |
|---|---|
| Primary CTA | `<button tuiButton appearance="accent" iconStart="@font.add">طالب جديد</button>` |
| Secondary / cancel | `appearance="secondary"`, `appearance="flat"` (both charcoal) |
| Delete / archive | `appearance="secondary-destructive"` |
| Icon button | `<button tuiIconButton appearance="flat" iconStart="@font.edit" tuiHint="تعديل">تعديل</button>`. The text is the a11y label |
| Busy button | `[loading]="saving()"` (import `TuiButtonLoading`) |
| Text field + error | `<tui-textfield><label tuiLabel>الاسم</label><input tuiInput formControlName="nameAr"/></tui-textfield><tui-error formControlName="nameAr"/>` |
| Select (ids) | `<tui-textfield tuiChevron [stringify]="labelOf"><label tuiLabel>…</label><input tuiSelect formControlName="x"/><tui-data-list *tuiDropdown>@for(o of opts;track o.id){<button tuiOption [value]="o.id">{{o.name}}</button>}</tui-data-list></tui-textfield>` |
| Searchable / many2one | `<tui-textfield tuiChevron [stringify]="byName" [identityMatcher]="byId"><input tuiComboBox …/><tui-data-list-wrapper *tuiDropdown [items]="items()"/></tui-textfield>`. For server search, feed `items()` from `name_search` with 250ms debounce (shared widget `ecms-m2o-autocomplete`) |
| Date (`'YYYY-MM-DD'` value) | `<tui-textfield><label tuiLabel>…</label><input tuiInputDate formControlName="d"/><tui-calendar *tuiDropdown/></tui-textfield>`. The value transformer is global (`core/ui/taiga.providers.ts`). Weeks start Saturday; format dd/mm/yyyy |
| Time (`'HH:mm'` value, 12h UI) | `<ecms-time-input formControlName="t" label="من" [required]="true" [testId]="TID…"/>` (`shared/ui/time-input.ts`). A plain LTR text field + a ص \| م / AM \| PM toggle in one textfield, **parse on commit** (rules above): the text is never rewritten while focused; blur / Enter / the toggle show «hh:mm» + the period. The toggle is a keyboard radio group named «<label>: صباحًا أو مساءً» (← → switch it); its options are 44×44px touch targets at ≤ 599px (the pill inside stays 28px); a narrow field (< 130px AR / 170px EN; phones < 160 / 200) shows only the active period, a tap flips it and Enter/Space keep the focus on the option that shows up. Adds the `time` validator while it lives (`ControlBridge.init(…, { detachOnDestroy: true })`: a control that outlives it, like a custom-filter row switching to a text field, gets it removed; a validator the form attached itself stays); `[showError]="false"` when the host shows its own message (schedule rows); `[readonly]`, disabled via the form; `[testId]` lands on the native input. Never `tuiInputTime`, `type="time"` or a Maskito time mask |
| Money | `<input tuiInputNumber [min]="0" postfix=" ج.م" formControlName="amount"/>` |
| Egyptian mobile (never `type="tel"` — Taiga then flips the whole field to LTR) | `<input tuiInput dir="ltr" inputmode="tel" [maskito]="EG_MOBILE_MASK" …/>` plus the `egPhone` validator (`normalizeEgMobile`). The stored value is normalized to E.164 by the widget |
| Checkbox / switch / radio | `<label tuiLabel><input tuiCheckbox type="checkbox" …/> نشط</label>`, `tuiSwitch`, `tuiRadio` |
| Segmented | `<tui-segmented size="s"><button type="button">…</button>…</tui-segmented>` (`[(activeItemIndex)]`) |
| Tabs | `<tui-tabs role="tablist" [(activeItemIndex)]="tab"><button tuiTab type="button" role="tab" [attr.aria-selected]="…" aria-controls="…">…</button></tui-tabs>` + `@switch` inside `role="tabpanel"` (Taiga adds no tab ARIA itself) |
| Stepper | `<tui-stepper [(activeItemIndex)]="step"><button tuiStep [stepState]="'pass'">…</button></tui-stepper>` |
| Dropdown menu | `<button tuiButton appearance="secondary" tuiChevron [tuiDropdown]="menu" [(tuiDropdownOpen)]="open">…</button><ng-template #menu><tui-data-list><button tuiOption iconStart="@font.download" (click)="…">…</button></tui-data-list></ng-template>` |
| Status badge | `<span tuiBadge tuiStatus appearance="positive\|negative\|warning\|info\|neutral">مستمر</span>`. Shared: `<ecms-status-badge [value] [options]>`. Registry option colours are for **states** only; an option without a colour (payment method, plan type, grade stage, session kind, center plan, title, gender) renders as a plain neutral chip without the status dot (`packages/shared/test/registry-colors.spec.ts` keeps colours on `status`/`state`/`payStatus` fields only) |
| Chip | `<span tuiChip size="s">رياضيات</span>` |
| Avatar | `<span tuiAvatar size="s">{{ initials }}</span>` |
| Skeleton | `[tuiSkeleton]="loading()"` |
| Loader | `<tui-loader [loading]="busy()" [overlay]="true">…</tui-loader>` |
| Progress | `<progress tuiProgressBar max="100" [value]="pct" size="s"></progress>` |
| Pagination | `<tui-pagination [length]="pages" [(index)]="page"/>` |
| File input | `<label tuiInputFiles><input tuiInputFiles accept=".xlsx,.csv" [formControl]="file"/></label>` |
| Table | Native `<table class="ecms-table">` (sticky header, red start-edge bar on hover/active). Optional `tuiTable` sorting from `@taiga-ui/addon-table` |
| Multi-select chips | `<ecms-check-chips formControlName="workingDays" [options]="…"/>` (`core/ui/check-chips.ts`, toggle chips bound to a string/number array) |
| Side navigation | `TuiNavigation` (`header[tuiNavigationHeader]`, `aside[tuiNavigationAside]`, `[tuiAsideItem]`, `main[tuiNavigationMain]`); aside background is `--tui-theme-color` (charcoal) |

## 5. Dialogs, confirm, notifications (adapters, so never use raw Taiga services in features)
- **Dialog:** `inject(EcmsDialogs).open<Result, Data>(MyDialog, { data, label: i18n.t('…'), size: 's'|'m'|'l', dismissible })` returns `Promise<Result | null>`.
  - Inside the dialog component: `readonly ctx = dialogContext<Data, Result>()`, then `ctx.data`, `ctx.close(result)`, `ctx.dismiss()`.
  - While a request is in flight, open with `dismissible: false`, or guard Esc via the component state.
  - Footer layout: `.actions { display:flex; justify-content:flex-end; gap:8px }`. Cancel is `secondary`; confirm is `accent`, or `primary-destructive` for destructive confirms.
  - Header: one recipe. Pass `label` and let Taiga draw it (h5, 600) with its × (restyled flat charcoal in `styles/_taiga.scss`). A dialog that needs a subtitle or its own close guard (`closable: false`) draws `.dlg-head` (h5 title + optional subtitle) and puts its flat `size="s"` × at `position:absolute; inset-block-start:1rem; inset-inline-end:1rem`, exactly where Taiga's sits. No icon chips in dialog headers.
  - File: `core/ui/dialogs.ts`.
- **Confirm:** `await inject(ConfirmService).ask({ title, message, danger, icon, typeToConfirm })` returns a boolean. Import from `core/feedback/confirm.dialog` (also re-exported from `shared/ui/confirm-dialog`).
- **Busy dialogs:** `ctx.busy(true)` while a request runs blocks Esc, overlay click and ×; `ctx.busy(false)` afterwards. Footers use the global `.dialog-actions` class.
- **Toasts:** `inject(Toast).success(msg) | info(msg) | error(err)`. `error()` understands `ApiError`. File: `core/feedback/toast.service.ts`.

## 5b. Lists
- One add action per screen: an embedded list whose host page has its own add button (student «إضافة لمجموعة», group «تسجيل طلاب») gets `[createAction]="false"`.
- A model created by its own page (centers → `/centers/new`) is listed in `CREATE_ROUTES` (`features/views.ts`), so its list keeps the accent «+ جديد».
- The search placeholder names what the model's search covers: `engine.cp.searchBy.<model>` (falls back to «بحث…»).
- Phones: records render as cards (`mobile-cards.ts`), grouped lists too (group header rows + cards). Wide tables inside cards (student billing) stack into row-cards at ≤ 599px.

## 5c. WhatsApp reminders
- A WhatsApp message is a plain `<a [href]="item.link" target="_blank" rel="noopener noreferrer" (click)="send(item, $event)" (auxclick)="sendAux(item, $event)">`: the browser opens the chat itself (the desktop app hands it to the system browser), so it is never popup-blocked. Record on `click` and on middle-click `auxclick` (`button === 1`, new tab). Never `window.open` several chats at once; walk a list one tap at a time (the «ابعت للي بعده» queue on `/reminders`, whose bar says «الجاي», «خلصت المختارين», «مفيش حد فاضل ينفع نبعتله» or «كله اتبعتله» from `queueStatus`; test ids: `TID.reminders.queue` is the send-next link only, «كمّل الباقي» is `TID.reminders.queueContinue`).
- Build the row with `absenceItem` / `dueItems` (`features/reminders/reminders.model.ts`); the attendance sheet goes through the same builder (`sheetReminderItems` → `absenceItem(sheetAbsenceRow(row, session), center)`), never its own string formatting. Text = `renderTemplate(reminderTemplate(kind, centerTemplate), absenceReminderVars(…) | dueReminderVars(…))` from `@ecms/shared`: Egyptian Arabic defaults, always the Arabic student name (`nameAr`, also in the English UI) and 12h Arabic time. Number = `reminderPhone(guardianPhone, phone, whatsapp)` (guardian mobile first).
- A text over `REMINDER_MESSAGE_MAX` (`reminderTooLong`) gets no link at all (checked before anything opens; the API refuses it with 422 `message_too_long`, it never cuts). The settings preview warns when the sample text is over the limit.
- A row without a link (no mobile number, text too long) is never silently dropped: it shows the `.blocked-hint` (/reminders) / `.wa-blocked` (sheet) line saying why, with «افتح صفحة الطالب» or «تعديل نص الرسايل» (`reminders.noPhoneHint` / `reminders.tooLong`, the sheet loads the `reminders` scope too).
- Record every send with `RemindersApi.log` when `ReminderAccess.canSend()`. The API only records a reminder about something real (the student is absent in that session / owes money now, the number is one of theirs), so the sheet offers WhatsApp for **saved** absent marks only (`AttendanceSheetState.savedAbsent`), and nothing on a cancelled session (`store.locked()`; the API answers 422 `session_cancelled`). A log that fails after the chat opened keeps the row sent, flagged «ماتسجلتش عندنا», with a toast; it is never rolled back to unsent.
- Who may: `canSendReminders` / `canSendDueReminders` from `@ecms/shared` (used by the API guards and `ReminderAccess`): `reminder:send`; money due (the /dues list, the 'due' log, 'due' rows of the history) also needs one of `DUES_READ_PERMS` and is never shown to a teacher-limited user (`isTeacherLimited`).
- Templates are edited at `/settings/center/whatsapp`; a text equal to the default is stored as `null`.

## 6. Icons
- The icon font is a **540 KB static instance** (`styles/fonts/material-symbols-rounded-fill.woff2`, FILL axis kept) generated from `material-symbols`; regenerate with the fonttools command in `styles/_icons.scss` after upgrading the package. **Never** `@use 'material-symbols/rounded'` (it brings back the 5.4 MB variable font that showed ligature words in WebKit).
- `index.html` preloads the font and keeps icon names transparent until `html.icons-ready`; icon names are hidden from accessible names. `.icon-filled` works on `tui-icon` and `iconStart` hosts.
- Material Symbols Rounded through Taiga's font-icon mode. Write `icon="@font.<name>"` and `iconStart="@font.<name>"`.
- Standalone: `<tui-icon icon="@font.school" />` (import `TuiIcon`).
- Directional icons (`arrow_forward`, `chevron_left` and similar) need `class="rtl-flip"`, or use logical chevrons.
- Taiga's own internal icons (`@tui.*`) are copied by `scripts/sync-taiga-icons.mjs`, which runs automatically before build and serve.

## 7. Forms and validation
- Validation messages come from `tuiValidationErrorsProvider`, wired to Transloco: `errors.required`, `email`, `egPhone`, `egNid`, `min`, `max`, `maxlength`, `pattern`.
- Custom validators should return those keys, e.g. `{ egPhone: true }`.
- Server 422 issues are mapped onto controls by `FormStore` (engine). Show them with `<tui-error formControlName="…"/>`.
- Size: `m` everywhere (textfield and button defaults are global). Use `size="s"` only in dense toolbars.

## 8. Testing
- Keep every `data-testid` (shared `TID`). Put it on the native element (`<input>`, `<button>`), not on `tui-textfield`.
- Taiga overlays render under `tui-root`:
  - options: `page.getByRole('option')`
  - dialogs: `getByRole('dialog')`
  - notifications: `role="alert"`
- Playwright contexts use `reducedMotion: 'reduce'`.
- `tuiSelect` opens on click; `fill()` does not work on it. For masked inputs, prefer `pressSequentially`.
- `<ecms-time-input>` reads its text on commit: `fill('16:00')` then `blur()` (or Enter) stores `'16:00'` and shows 04:00 + م. An hour of 01–12 alone takes the toggle's period, so `fillTime(input, 'HH:mm')` (`e2e/helpers/ui.ts`) fills «09:00 am» / «16:00 pm», blurs and waits for the canonical text and `[data-period]`. Read the toggle with auto-waiting assertions: it re-renders after the commit.
- Screenshot matrix for every changed page: AR/EN × light/dark × 1440 and 390 widths, with no console errors.
