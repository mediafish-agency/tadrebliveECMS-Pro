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
- **App mark:** `brand/mark.svg` (red chevron on a charcoal square). Used for the favicon, the boot splash and the desktop icon.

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
  - Outside templates (messages, filter chips, summaries): `formatTime12(hhmm, { lang, arabicDigits })` from `shared/forms/time12.ts`, the one helper behind the pipe. Never `slice(0, 5)` a time for display, never Intl `hour: …` options directly.
  - Input: `<ecms-time-input>` (recipe below). The API's own Arabic texts use the same clock (`arTime12` in `modules/groups/sessions.ts`).
  - **Typing rules** (`shared/forms/time12-mask.ts`, unit-tested in `time12.spec.ts` / `time12-maskito.spec.ts`, keyboard-tested in `e2e/time-input.spec.ts`):
    - Key by key the field is a 12-hour clock, with or without a leading zero: «1:30», «01:30» and «130» → 01:30; «2:00» / «200» → 02:00; «12:15» → 12:15; «9» → 09: (09:00 on leaving); «10:5» → 10:50. The colon is added after a typed «:» (or «.») and after a 2-digit hour; a full field takes no more digits, so a minute digit never becomes an hour digit. Phone number pads have no colon, which is why three digits read as h:mm.
    - Hours that only exist on the 24h clock convert and set the period: 13–23 → م/PM, 00 → 12 ص/AM («16:00» → 04:00 م). Key by key, «16»–«19» convert at once; «13»–«15» and «20»–«23» wait for the next key: «:» or leaving the field takes the 24h hour («13:00» → 01:00 م), a digit takes the 12-hour reading («130» → 01:30).
    - Hours 01–12 never change the period: the ص/م toggle decides (empty field: `[defaultPeriod]`, م).
    - A written period wins: «4:30 pm», «٤ م», «8:30 ص» (pasted or filled), or a/p, ص/م typed into the field.
    - The whole field typed or pasted in one go (`fill`, paste, autofill) follows the same three rules: «21:00» → 09:00 م, «09:00» → 09:00 with the toggle's period, «9:00 am» → 09:00 ص.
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
| Time (`'HH:mm'` value, 12h UI) | `<ecms-time-input formControlName="t" label="من" [required]="true" [testId]="TID…"/>` (`shared/ui/time-input.ts`). An LTR «hh:mm» field (Maskito) + a compact ص \| م / AM \| PM toggle in one textfield; a narrow field (< 130px AR / 170px EN) shows only the active period, a tap flips it. Typing is 12-hour («1:30», «130», «9»); «16:00» / «16» or a pasted «4:00 pm» / «4 م» convert to 04:00 + م (typing rules above); ↑/↓ step `[step]` minutes (5); a/p or ص/م set the period; Arabic-Indic digits work; an empty field starts on `[defaultPeriod]` (م). Adds the `time` validator while it lives (`ControlBridge.init(…, { detachOnDestroy: true })`: a control that outlives it, like a custom-filter row switching to a text field, gets it removed; a validator the form attached itself stays); the ص \| م group is announced as «<label>: صباحًا أو مساءً»; `[showError]="false"` when the host shows its own message (schedule rows); `[readonly]`, disabled via the form. Never `tuiInputTime` or `type="time"` |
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
- `<ecms-time-input>` takes `fill('16:00')` (24h) on its native input and stores `'16:00'`; the field then shows 04:00 + م. Fill with an hour of 13–23 or 00, or set the period explicitly: `fill('09:00')` keeps the toggle's period (21:00 on an empty field). `fillTime(input, 'HH:mm')` (`e2e/helpers/ui.ts`) fills «9:00 am» / «4:00 pm» (a written period wins) and waits for `[data-period]` to match. Read the toggle with auto-waiting assertions: it re-renders after the click/keystroke.
- Screenshot matrix for every changed page: AR/EN × light/dark × 1440 and 390 widths, with no console errors.
