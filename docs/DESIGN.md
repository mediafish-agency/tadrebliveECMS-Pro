# ECMS Pro design system: "Signal" (tadreb.live identity, Taiga UI 5, Rubik, Lucide)

This file is binding for every UI change. The live reference is the dev-only route **`/design`** (`features/design/design-showcase.page.*`). Every recipe below is rendered there in AR/EN and light/dark. When in doubt, copy from the showcase.
Background on the Taiga API: `docs/design/taiga-migration.md`.

## 1. Identity
- **Brand:** the tadreb.live logo colors.
  - **Charcoal** `#444444` (ink `#2B2B2B`).
  - **Signal red** `#DC0022` (hover `#C4001F`, pressed `#A3001A`).
- **Font:** **Rubik Variable** (`@fontsource-variable/rubik`) for everything, Arabic and Latin, UI and print.
  - Headings: weight 600; tracking −0.01em in English only (Arabic is never tracked).
  - Body: 14px, line-height 1.6 (1.5 in English).
  - Type scale tokens (use them, not ad-hoc sizes): `--ecms-font-display` 28 · `-title` 22 (page h1) · `-heading` 16 (card/section h2) · `-subheading` 14 · `-body` 14 · `-label` 13/500 (field labels, table headers, KPI labels) · `-caption` 12 · `-overline` 12/500 (sidebar sections) · `-kpi` 28/600. Taiga's `--tui-typography-heading-h1…h6` are re-declared at 600 with ~1.3 lines so Arabic marks never touch.
  - Numbers: `font-variant-numeric: tabular-nums`.
- **Red is a signal, never wallpaper.** Charcoal and neutrals carry the UI; red marks only an **active state**, the **primary CTA** or an **alert**:
  - the **one** primary CTA per screen (`appearance="accent"`): جديد, حفظ, تحصيل, دخول, استيراد
  - links
  - the active nav item notch, the active / hovered row bar, and page-title chevrons (`.signal-title`)
  - money-due or overdue values (KPI `tone="bad"`: red value + red icon tile)
  - the stepper's current step
  - **Not** decoration: the red section underline (`.signal-underline`) is retired (kept as a no-bar class for old markup).
- **Neutral by default.** `appearance="secondary"` and `"flat"` render in charcoal (overridden in `styles/_taiga.scss`).
- **Destructive actions:**
  - Inline delete or archive: `appearance="secondary-destructive"`.
  - The final confirm inside a confirm dialog: `primary-destructive`, which `ConfirmService` handles for you.
- **Layered surfaces:** **base** = warm paper `--ecms-canvas` (calm, no texture; `.ecms-canvas` on page roots / the shell main area) → **raised** = `--ecms-surface` cards → **overlay** = `--ecms-overlay` menus, dialogs, sheets. In dark mode the layers get lighter as they rise (#171717 → #1f1f1f → #2a2a2a).
- **Cards:** `--ecms-surface`, radius `--ecms-radius-l` (**16px**), `box-shadow: var(--ecms-elevation-1)`: the elevation token carries a hairline ring, so a raised card has **no border**. Interactive cards (links) lift to `--ecms-elevation-2` on hover. Boxes *inside* a card keep a 1px `--ecms-border` hairline and `--ecms-radius-m`. Prefer Taiga's `tuiCardLarge` with a `tuiHeader` for new cards (the dashboard panels and `/design` do): `providers: [ECMS_CARD_OPTIONS]` (`core/ui/card-options.ts` = `tuiCardOptionsProvider({ space: 'compact', appearance: 'floating' })`) on the page makes a bare `tuiCardLarge` the app card (kept out of the root providers so Taiga's card module stays out of the initial bundle).
- **Dialogs:** 20px sheet (`--ecms-radius-xl`), 24px padding, `--ecms-elevation-3` (global in `styles/_taiga.scss`).
- **"Powered by tadreb.live"** appears in the login footer, receipt footer and desktop picker. The sidebar footer shows the tadreb.live logo alone, with no «Powered by» text (owner, 2026-10-05); its alt text keeps the credit.
  - On light surfaces use `brand/tadreb-live.png`; on dark surfaces use `brand/tadreb-live-light.png`.
  - Show it at 16–20px height, with "Powered by" in `--ecms-text-3` at 12px.
  - The lockup is always `dir="ltr"` («Powered by [tadreb.live]» in English reading order, also in the Arabic UI).
- **App mark:** `brand/mark.svg`: the sharp red `#DC0022` chevron alone, on a transparent background (no tile). It reads on light and charcoal surfaces alike, so it is never boxed, rounded or shadowed. Sizes: 28px in the sidebar, 40px on the login and error pages, 48px on the boot splash. It is a logo, so it is never mirrored in RTL.
  - Rasters: `brand/mark-{192,512,1024}.png` and `favicon.ico` (16/32/48) are transparent; `brand/apple-touch-icon.png` (180) is the chevron on an opaque white tile inside the safe zone.

## 2. Tokens (use only these in component styles; no hex colors, no `--mat-*`)

| Purpose | Token |
|---|---|
| page background (base) | `--ecms-canvas` |
| card / sheet (raised) | `--ecms-surface` |
| menus, dialogs (overlay) | `--ecms-overlay` |
| subtle fill (table header, hover) | `--ecms-surface-2`, `--ecms-surface-3` |
| text | `--ecms-text`, `--ecms-text-2` (secondary), `--ecms-text-3` (hints; 66% ink in light = 4.5:1, AA for 11–12px) |
| borders | `--ecms-border` (hairline inside cards), `--ecms-border-strong`; controls use Taiga's `--tui-border-normal` |
| elevation | `--ecms-elevation-1` (resting card) · `-2` (hover) · `-3` (overlay), each = `--ecms-ring` + soft shadow; Taiga's `--tui-shadow-*` map onto them |
| focus | `--ecms-focus` (2px ring, 2px offset; charcoal, white-ish in dark — never red) |
| charcoal emphasis | `--ecms-ink`, `--ecms-on-ink`, `--ecms-ink-soft` |
| red signal | `--ecms-signal`, `--ecms-on-signal`, `--ecms-signal-soft`, `--ecms-signal-ink` |
| links | `--ecms-link` |
| status (always pair with an icon) | `--ecms-{ok,warn,bad,info,muted}` + `-bg` |
| spacing (4/8 rhythm) | `--ecms-space-1..7` (4, 8, 12, 16, 24, 32, 48) |
| radius | `--ecms-radius-xs` 6 · `-s` 8 · `-m` 10 (inputs, buttons, tiles) · `-l` 16 (cards) · `-xl` 20 (dialogs, hero sheets) · `-pill` |
| motion | `--ecms-ease`, `--ecms-dur` (200ms) |
| type | `font: var(--ecms-font-display \| title \| heading \| subheading \| body \| label \| caption \| overline \| kpi)`; Taiga's `--tui-typography-*` inside Taiga components |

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
- **Page title:** `<ecms-page-header [title] [subtitle]>actions</ecms-page-header>` (a `tuiHeader` with a `tuiTitle` group and `tuiAccessories`), or `<h1 class="signal-title">الطلاب</h1>` inside custom bars. The red chevron is the app mark's own polygon and mirrors in RTL.
- **Section headers:** `.section-header` (`h2` = `--ecms-font-heading`, optional `.section-icon` tile). No red underline.
- **Active nav item:** a red notch on the row's inline-start edge: `.signal-notch` on plain markup; inside the Taiga side menu a child `<span class="notch">` (§5d). **Active or hovered table row:** red bar on the inline-start edge (see `.ecms-table` in the showcase).
- **Decorative chevron:** `<span class="chevron" aria-hidden="true"></span>`. Add `.nudge-chevron` to the parent for the hover nudge.
- **Motion:**
  - Page roots: `.enter`.
  - Dashboard tiles and card grids: `.stagger` on the container; children rise with a 55ms step.
  - Nothing else animates beyond Taiga's own transitions. Everything is disabled under reduced motion.
- **Mirroring:** use only logical CSS (`margin-inline-start`, `inset-inline-end`, `text-align: start`, `border-start-start-radius`). For mirrored transforms use `scaleX(var(--tui-inline, 1))`.
- **Numbers read left to right, in both languages and with Arabic-Indic digits too** (owner's rule, 2026-10-05): phones «٠١٢ ٧٩٦١ ٩٥٠٦», counters «١-٨٠ / ٢٠٦», amounts «٣٠٠ ج.م.», percentages «٦٧%», «+٢٩». Always show them through the `money` / `num` / `phone` / `login` / `appDate` pipes (or `ltrNumber()` from `core/i18n/ltr-number.ts` for a string built in TS): in the Arabic UI they return a left-to-right isolate with LRM fences between the digit runs. `dir="ltr"` alone is not enough: Arabic-Indic digits are "Arabic numbers" to the bidi algorithm, so the spaces and «-» between them still resolve right to left inside it. Put signs and units inside the number (`num: 0 : 'signed'`, `num: 2 : 'percent'`), never in the template around it. A value made of several numbers («{{ a | num }} / {{ b | num }}») goes in `<bdi dir="ltr">`. Inputs for numbers, phone, code, email and national ID get `dir="ltr"` (right-aligned in the Arabic UI). e2e: compare such text with `expectTextContains()` (`e2e/helpers/ui.ts`), which ignores the bidi marks.
- **Direction-neutral values:** codes and receipt numbers inside text go in `<bdi dir="ltr">`.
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
  - **Not a time:** the text stays exactly as typed, the field shows the `time` error (`errors.time`, `engine` scope; the `time` validator: the form value is that text, never a guessed time, so the form cannot be saved until it is fixed). **Empty → null.**
  - **Keys:** ↑/↓ step a valid time by `[step]` minutes (5), across noon and midnight (11:55 ص ↑ → 12:00 م; 11:55 م ↑ → 12:00 ص); on text that is not a time they do nothing. a/p and ص/م (typed or from a phone keyboard) press the toggle — other letters are not typed; the «m» of «pm» is dropped. Pressing the toggle commits the text in the pressed period (a 24-hour hour keeps its own).
- **Logins:** `{{ user.login | login }}` inside `<bdi dir="ltr">` (a mobile number shows as «010 0000 0009», an email as typed).
- **Language switch:** «English» / «العربية» with `@tui.languages` everywhere (top bar icon-only on phones).
- **Arabic copy is Egyptian Modern Standard Arabic** (owner's rule, 2026-10-05): labels, buttons, messages, empty states, errors, WhatsApp texts, seed data and Excel templates alike; no colloquial (عامية) anywhere. Binding rules and glossary: `docs/ARABIC-STYLE.md` (Egyptian terms such as «رقم المحمول», «الرقم القومي», «المركز», «ولي الأمر»; buttons are verbal nouns «حفظ», «إضافة»; confirmations are questions «هل تريد حذف هذا الطالب؟»; success «تم الحفظ»). Inline Arabic in TS/HTML follows the same guide.
- **Touch targets (≤ 599px):** at least 44px. Compact icon buttons (`size="xs|s"`) get an invisible hitbox globally; compact text buttons grow to 40px; clustered controls (top bar, pager, filter toggle) use 40px buttons. Inline text links (breadcrumbs `.crumbs a`, `a.more` «كل الحصص», `a.receipt`, `a.host`, `a.url`, `.link-row a`, `[tuiLink]`) get a centred invisible 44px `::after` hitbox globally (`styles/_base.scss`); add a new text link's class there. Other custom small links need their own `::after` hitbox (see `.wa` in `list-cell.ts`).

## 4. Component recipes (Taiga UI 5.26)
**Import rules:**
- Import standalone pieces individually: `TuiButton`, `TuiTextfield`, `TuiInput`, `TuiLabel` and so on.
- `@taiga-ui/core` provides: `TuiButton`, `TuiIcon`, `TuiTextfield`, `TuiInput`, `TuiLabel`, `TuiError`, `TuiDataList`, `TuiDropdown`, `TuiHint`, `TuiLoader`, `TuiCheckbox`, `TuiRadio`, `TuiCalendar`, `TuiFilterByInputPipe`.
- `@taiga-ui/kit` provides: `TuiSelect`, `TuiComboBox`, `TuiChevron`, `TuiDataListWrapper`, `TuiInputDate`, `TuiInputNumber`, `TuiSwitch`, `TuiSegmented`, `TuiTabs`, `TuiStepper`, `TuiPagination`, `TuiBadge`, `TuiStatus`, `TuiChip`, `TuiAvatar`, `TuiSkeleton`, `TuiProgress`, `TuiFiles`, `TuiButtonLoading`, `TuiInputChip`, `TuiTooltip`.
- `@taiga-ui/layout` provides `TuiHeader`, `TuiCardLarge`, `TuiBlockStatus`, `TuiNavigation`. `@taiga-ui/addon-table` provides `TuiTable` and `TuiReorder`.
- `@taiga-ui/core` also provides `TuiTitle` and `TuiCell`; `@taiga-ui/kit` also provides `TuiBadgeNotification`.

| Need | Recipe |
|---|---|
| Primary CTA | `<button tuiButton appearance="accent" iconStart="@tui.plus">طالب جديد</button>` |
| Secondary / cancel | `appearance="secondary"`, `appearance="flat"` (both charcoal) |
| Delete / archive | `appearance="secondary-destructive"` |
| Icon button | `<button tuiIconButton appearance="flat" iconStart="@tui.pencil" tuiHint="تعديل">تعديل</button>`. The text is the a11y label |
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
| Dropdown menu | `<button tuiButton appearance="secondary" tuiChevron [tuiDropdown]="menu" [(tuiDropdownOpen)]="open">…</button><ng-template #menu><tui-data-list><button tuiOption iconStart="@tui.download" (click)="…">…</button></tui-data-list></ng-template>` |
| Status badge | `<span tuiBadge tuiStatus appearance="positive\|negative\|warning\|info\|neutral">مستمر</span>`. Shared: `<ecms-status-badge [value] [options]>`. Registry option colours are for **states** only; an option without a colour (payment method, plan type, grade stage, session kind, center plan, title, gender) renders as a plain neutral chip without the status dot (`packages/shared/test/registry-colors.spec.ts` keeps colours on `status`/`state`/`payStatus` fields only) |
| Chip | `<span tuiChip size="s">رياضيات</span>` |
| Avatar | `<span tuiAvatar size="s">{{ initials }}</span>` (people: charcoal `--ecms-ink`); icon tile: `<span [tuiAvatar]="'@tui.banknote'" size="s" [round]="false"></span>` |
| Page / card header | `<header tuiHeader><hgroup tuiTitle><h2>…</h2><p tuiSubtitle>…</p></hgroup><div tuiAccessories>…</div></header>` (`TuiHeader` from layout, `TuiTitle` from core; `tuiSubtitle`/`tuiAccessories` are plain attributes) |
| Content card | `<section tuiCardLarge>` (compact + floating from the page's `ECMS_CARD_OPTIONS` provider) + a `tuiHeader` (16px radius, 20px padding; set `font: var(--ecms-font-body)` on it, Taiga's card text is 16px) |
| KPI tile | `<ecms-kpi-card label value icon tone hint>` (raised card, TuiAvatar icon tile; `tone="bad"` = red value for money due); wrap in a link to make it lift on hover |
| List-style rows | `<a tuiCell>` (size m from the page's `tuiCellOptionsProvider({ size: 'm' })`): `<a tuiCell><span [tuiAvatar]="'@tui.id-card'" size="s" [round]="false"></span><span tuiTitle>عنوان<span tuiSubtitle>وصف</span></span></a>` (settings tabs, the user menu card) |
| Empty / error state | `<ecms-empty-state icon="users" title message>actions</ecms-empty-state>` (Taiga `TuiBlockStatus` with an icon tile in the top slot) |
| Count badge | `<tui-badge-notification size="s">3</tui-badge-notification>` |
| Skeleton | `[tuiSkeleton]="loading()"` |
| Loader | `<tui-loader [loading]="busy()" [overlay]="true">…</tui-loader>` |
| Progress | `<progress tuiProgressBar max="100" [value]="pct" size="s"></progress>` |
| Pagination | `<tui-pagination [length]="pages" [(index)]="page"/>` |
| File input | `<label tuiInputFiles><input tuiInputFiles accept=".xlsx,.csv" [formControl]="file"/></label>` |
| Table | Native `<table class="ecms-table">` (sticky header, red start-edge bar on hover/active). Optional `tuiTable` sorting from `@taiga-ui/addon-table` |
| Multi-select chips | `<ecms-check-chips formControlName="workingDays" [options]="…"/>` (`core/ui/check-chips.ts`, toggle chips bound to a string/number array) |
| Side navigation | Taiga `TuiNavigation` (`aside[tuiNavigationAside]` in `core/layout/sidebar.ts`, behaviour in `shell.ts`): Home and «الإشعارات» on top, one `tui-aside-group` accordion per menu section, Favorites + Collapse + the tadreb.live logo in the footer; a 72px icon rail with hover sub-menus on desktop, the same aside as an inert-when-closed drawer on phones. Recipe, pitfalls and test ids: **§5d** |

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
- A WhatsApp message is a plain `<a [href]="item.link" target="_blank" rel="noopener noreferrer" (click)="send(item, $event)" (auxclick)="sendAux(item, $event)">`: the browser opens the chat itself (the desktop app hands it to the system browser), so it is never popup-blocked. Record on `click` and on middle-click `auxclick` (`button === 1`, new tab). Never `window.open` several chats at once; walk a list one tap at a time (the send-next queue on `/reminders`, whose bar shows one of the `queueStatus` states: next, the selection is done, nobody left to send to, all sent; test ids: `TID.reminders.queue` is the send-next link only, the continue-with-the-rest button is `TID.reminders.queueContinue`).
- Build the row with `absenceItem` / `dueItems` (`features/reminders/reminders.model.ts`); the attendance sheet goes through the same builder (`sheetReminderItems` → `absenceItem(sheetAbsenceRow(row, session), center)`), never its own string formatting. Text = `renderTemplate(reminderTemplate(kind, centerTemplate), absenceReminderVars(…) | dueReminderVars(…))` from `@ecms/shared`: formal Arabic defaults (`docs/ARABIC-STYLE.md`), always the Arabic student name (`nameAr`, also in the English UI) and 12h Arabic time. Number = `reminderPhone(guardianPhone, phone, whatsapp)` (guardian mobile first).
- A text over `REMINDER_MESSAGE_MAX` (`reminderTooLong`) gets no link at all (checked before anything opens; the API refuses it with 422 `message_too_long`, it never cuts). The settings preview warns when the sample text is over the limit.
- A row without a link (no mobile number, text too long) is never silently dropped: it shows the `.blocked-hint` (/reminders) / `.wa-blocked` (sheet) line saying why, with a link to the student page or to the message templates (`reminders.noPhoneHint` / `reminders.tooLong`, the sheet loads the `reminders` scope too).
- Record every send with `RemindersApi.log` when `ReminderAccess.canSend()`. The API only records a reminder about something real (the student is absent in that session / owes money now, the number is one of theirs), so the sheet offers WhatsApp for **saved** absent marks only (`AttendanceSheetState.savedAbsent`), and nothing on a cancelled session (`store.locked()`; the API answers 422 `session_cancelled`). A log that fails after the chat opened keeps the row sent, flagged as not recorded, with a toast; it is never rolled back to unsent.
- Who may: `canSendReminders` / `canSendDueReminders` from `@ecms/shared` (used by the API guards and `ReminderAccess`): `reminder:send`; money due (the /dues list, the 'due' log, 'due' rows of the history) also needs one of `DUES_READ_PERMS` and is never shown to a teacher-limited user (`isTeacherLimited`).
- **Every link shown is one the user may record:** `canLogReminder(user, kind)` decides per kind (absence: `reminder:send` or `result:send`; due: the dues rule; the marks kinds `result` / `result_student` / `exam` / `exam_student`: `result:send`). A user who may not log a kind gets no link for it (an assistant sees none on the sheet), so no chat is ever opened unrecorded.
- **The attendance sheet** (`sheetMessageItems`): one message per student per session — a saved absence gets the absence message (`TID.attendance.whatsapp`); a saved present / late row with marks gets «ولي الأمر» (`result`, `TID.attendance.resultGuardian`) and «الطالب» (`result_student`, `TID.attendance.resultStudent`) as small flat text links, the student's only when they have their own mobile that is not the guardian's (`reminderRecipients`; a guardian landline shows the blocked hint). Sent state = the server's `lastSent` per kind plus what was sent from the page (`data-sent`). The «إرسال للتالي» bar (`TID.attendance.waQueue` / `waQueueNext`) walks every unsent message in row order, one tap each.
- Templates are edited at `/settings/center/whatsapp` (six: `REMINDER_KINDS`, each mapped to its column by `REMINDER_TEMPLATE_FIELD`); a text equal to the default is stored as `null`.

## 5d. Side menu (Taiga Navigation)
- **Structure** (`core/layout/sidebar.ts`, the menu model in `menu.ts`): `<aside [tuiNavigationAside]="expanded()">` is the shell's first column (the `ecms-sidebar` host is `display: contents`; the aside keeps `id="app-sidebar"`, `shell-sidebar` and the inert / aria-hidden of a closed drawer).
  - `<header>`: the brand (mark + «ECMS Pro» + tagline), as tall as the top bar; only the mark shows in the rail.
  - `<nav>`: the untitled section's rows as top-level `a tuiAsideItem` (Home stays first), then one `tui-aside-group` per titled section: `button tuiAsideItem tuiChevron` (the section's `icon`) with its rows in an inner `<ng-template>`. Rows inside a group are text only, aligned with the group label.
  - `<footer>`: the Favorites group («المفضلة», up to `NOTIF_LIMITS.pinsMax` pins, each with a ×; empty: «لا توجد صفحات مثبتة»), the Collapse / Expand row (desktop only, `@tui.panel-left-close/open`, mirrored in RTL; it toggles `UserSettings.sidebarCollapsed` like the top bar toggle) and the tadreb.live logo alone (expanded only; no «Powered by» text, alt "Powered by tadreb.live").
- **Permissions at two levels:** `visibleMenu` drops a section whose `perms` the user lacks, then rows, then empty groups.
- **Accordion state** (`nav-state.ts`): the group of the current page opens by itself (`groupForUrl`, never saved); a group the user opens or closes is saved in `UserSettings.nav.open` (debounced 800ms, `{ nav: { open: { key: bool } } }`).
- **Rail** (desktop, collapsed): 72px; a group opens as Taiga's hover sub-menu (`tui-dropdown[data-appearance='dropdown-navigation']`, titled with the group's text); a top-level row gets Taiga's hint. Footer groups open their sub-menu upwards (`ecmsDropUp`).
- **Phones (< 960px):** the same aside, always expanded, is the off-canvas drawer (its CSS in `sidebar.ts`); `shell.ts` keeps the backdrop, Escape, closing on navigation and on a row click, inert/aria-hidden while closed, focus on the current page's row when it opens and back on `shell-menu-toggle` when it closes. Taiga's own mobile behaviour is not used. Rows are 44px there, 40px on desktop (36px compact).
- **Counts** (`NAV_BADGES`, empty until the notifications store provides it): «الإشعارات» = unread, «تسجيل الحضور» = attendance pending, «المستحقات» = overdue students. A row shows `<tui-badge-notification size="m">` (99+ at most, `ltrNumber`) wherever the row has room (the expanded menu and the rail sub-menus); a rail icon or a group head shows a 6px dot instead, never a number.
- **Colour:** `--tui-theme-color` is declared once, on `<body>`, as `--ecms-sidebar-bg` (`styles/_tokens.scss`), and never on `[tuiTheme]`: the aside and its portalled sub-menus (80/20 mixed with white: #555 light, #414141 dark; white text ≥ 7:1) resolve the same colour.
- **Favorites** (`nav-pins.ts`, `pin-toggle.ts`): `<ecms-pin-toggle [label]>` (`@tui.pin` / `@tui.pin-off`, `aria-pressed`) pins the current URL; `ecms-page-header` shows it in its accessories (`[pinnable]="false"` hides it) and the list control panel next to the title. A list pin is named after the applied saved filter, else after the list and its search bar chips («الطلاب · مستمر، الصف الثالث الثانوي», `listPinLabel`), so two pins of one list read differently; labels are cut at 60 characters with «…», and a row that cuts its label shows it whole in a hint (`tuiHintOverflow`; `contain: inline-size` keeps a long label from widening the menu). Each saved filter in the list's ▾ Favorites column has «تثبيت في القائمة». A list pin keeps its filters (`?q=`, compared in canonical key order: one canonical URL = one pin, so the toggle shows pinned and never adds a second) and opens on page 1.
- **Taiga 5.26 pitfalls** (found in the installed source):
  - `tuiAsideItem` is a `tuiButton`: its icons are its `::before` / `::after`, so the red notch is a child `<span class="notch">`, never `.signal-notch`.
  - `RouterLinkActive` is a host directive of `tuiAsideItem`: never add `routerLinkActive` (NG0309), only `[routerLinkActiveOptions]`. Its `_active` look (any prefix match; a group head is `_active` through its rows) is reset; the row of the current page is the best match (`matchMenuItem`) → `.is-active`, and its group head shows the notch as `.has-active` while that group is closed or in the rail. It also removes any `aria-current` it does not own: `ecmsNavCurrent` (`nav-a11y.ts`) sets its `ariaCurrentWhenActive` on the best match only.
  - Taiga's dropdown a11y removes `aria-expanded` from a group head while the menu is expanded (no sub-menu then): `ecmsNavExpanded` puts the accordion state back after rendering.
  - A rail sub-menu's title is the group button's `textContent`: no number inside a group button.
  - A closed group keeps its rows in the DOM (`tui-expand`, `visibility: hidden`) and the rail sub-menu renders a second copy, so `nav-<key>` can match twice: e2e goes through `navItem(page, key)` (`e2e/helpers/nav.ts`), which opens the group when needed and returns the copy that shows.
  - Taiga's defaults are overridden in the component CSS (its selectors are `:where()`-wrapped, so no `::ng-deep` / `!important`): 3rem / 14.375rem → `--ecms-rail-w` / `--ecms-sidebar-w`; `position: sticky` at 3rem → `relative`; the `::before` joint with `tuiNavigationHeader` and the footer spacer are hidden; size-s 32px rows → 40px; Taiga's physical `--t-padding` → logical `padding-inline-*`. Elements of Taiga's own templates (`tui-expand`, `tui-data-list`) carry no `_ngcontent`, so component selectors never name them.
- **Test ids:** `shell-sidebar`, `nav-<key>`, `nav-group-<section>`, `nav-favorites`, `nav-pin-<i>`, `nav-collapse`, `nav-badge-<key>`, `pin-toggle`. e2e: `e2e/navigation.spec.ts`.

## 5e. Notifications
- **One renderer:** the bell panel, `/notifications`, the live toast and the desktop popup all show `renderNotification(item)` (`core/notifications/notification-text.ts`). A notification stores a `kind` + `params`; its text is `notif.k.<kind>.title` / `.body` (core i18n) in the viewer's language. A merged summary (`params.count` > 1, kinds in `MANY_KINDS`) uses `notif.k.<kind>.many` («دفعات محصّلة: {{count}}») and no body. Announcements show their own `title` / `body`. Counts in titles use «label: n» («طلاب متأخرون في السداد: {{count}}»).
  - Params: an `{ar, en}` label by language; numbers in the user's numerals (an `amount` as money); 'HH:mm' as a 12-hour time; 'YYYY-MM-DD' as dd/mm/yyyy (numbers, times and dates through `ltrNumber` in Arabic). Text (names, group titles, typed announcements) is a bidi isolate (`isolate()`, FSI…PDI), so an Arabic name in the English UI keeps the date after it in English order.
  - Time: «الآن», «منذ 5 دقائق» up to a day (`Intl.RelativeTimeFormat`), then «04/10/2026، 4:00 م» (`relativeTime`).
- **Severity colours** (icon tile = `[tuiAvatar]` with the kind's Lucide icon, `size="s"`, square): `info` → `--ecms-info` on `--ecms-info-bg`, `success` → `--ecms-ok`, `warning` → `--ecms-warn`, `danger` → `--ecms-bad`. **Red only for danger** (a failed import); a payment is green, an overdue digest amber. The unread dot is charcoal (`--ecms-ink`), never red; the bell's count badge is Taiga's `tui-badge-notification` (an alert).
- **Bell** (`core/layout/notification-bell.ts`, in `topbar.ts` between the theme toggle and the separator, centers only): `tuiIconButton @tui.bell` + `tui-badge-notification size="s"` in `tui-badged-content` (99+ at most, `dir="ltr"`, the user's numerals). Desktop: a `tuiDropdown` panel (400px): header «الإشعارات» + «تحديد الكل كمقروء» (flat xs), the 8 latest as `tuiCell` rows (tile, title — bold while unread —, body, time, unread dot at the inline end), an empty state (icon tile + «لا توجد إشعارات» + one line), «عرض كل الإشعارات» (secondary, full width). When desktop alerts are off and not blocked, a one-line offer with «تفعيل» (the permission is asked from that click). Phones (< 600px): the bell opens `/notifications` instead.
- **Live toast** (`Toast.live(item, open)`): only while the tab is visible and the panel is closed, at most 3 per 10 s (the badge still counts the rest); Taiga notification with the kind's icon and the severity's appearance (`info` / `positive` / `warning` / `negative`), the title as the label, the body as text (never HTML) and «عرض» when the item has a link.
- **Desktop popup** (`desktop-notifier.ts`): only while the tab is hidden, the user's «تنبيهات سطح المكتب» is on and the browser granted it; tag `ecms:<slug>:<id>` (one popup per item across tabs), icon `brand/mark-192.png`; at most 3 per 10 s, then one summary «إشعارات جديدة: {{n}}»; a click focuses the tab, opens the link and marks it read. Never for replayed items. Without the Notification API the option is hidden.
- **`/notifications`:** a `narrow` page card: `tui-segmented` «الكل» / «غير المقروءة» (with the unread badge), one category at a time as toggle chips (`tuiChip` buttons, `aria-pressed`), rows bordered like a table (unread rows get a faint fill), the title is the row's button (stretched over the row), «تحديد كمقروء» and «حذف» as flat xs icon buttons, «عرض المزيد» (cursor paging), `ecms-empty-state` (TuiBlockStatus) per filter.
- **«إعداداتي» → «الإشعارات»:** a `tuiSwitch` per mutable category (on = receive), bound through the form; «الحساب» and «الإعلانات» as disabled switches «تصل دائمًا»; «تنبيهات سطح المكتب» asks the browser on the switch's click and shows «غير مسموح من المتصفح» with how to allow it when blocked.
- **Connection:** `NotificationsStore` streams `GET /api/notifications/stream` (SSE over `fetch` with `Authorization`, refreshed before it expires, so no 401 ever reaches the console), backs off 2/4/8/15 s, polls every 60 s when the stream is unavailable. `NAV_BADGES` (side-menu counts) is the store's `navBadges`.

## 5f. LMS integration (`features/lms`, docs/LMS.md)
- **Status badges:** every LMS row status is `<ecms-status-badge [value]="status" [options]="lmsStatusOptions()">` (the tone of `LMS_SYNC_STATUSES` → `LMS_TONE_BADGE`: success green «مشترك» / «مشترك مسبقًا», warning amber for rows waiting for staff, danger red only for «تعذّرت المزامنة», info blue «قيد المزامنة» / «جارٍ الإلغاء», neutral grey for removed / suspended / excluded), with the status `hint` as its tooltip and the reason (`LMS_STATUS_REASONS`, or the LMS's English message inside a `<bdi>`) on a caption line under it. A row in doubt adds «النتيجة لم تتأكد بعد» (hourglass, amber). Test id `TID.lms.status(status)`.
- **Row actions** (`rowActions()` in `lms-summary.ts`): «إعادة المحاولة» follows `lmsCanRetry` (with lms:sync), so a stuck lifecycle row (an unpaid `active` / `removing`, a paid `suspended` / `removing` / `removed`) gets it too, with an info line saying which way it still has to go (`lmsNeedsSync`: «الشهر لم يعد مسددًا، وسيُلغى الاشتراك على المنصة» / «الشهر مسدد، وسيُعاد الاشتراك على المنصة»); «تخطي» follows the server's `canSkip`. When the account is what is missing (`no_account` / `ambiguous`), «بحث في المنصة» is the accent button and the retry secondary.
- **Confirmations the API asks for** go through `ConfirmService`, then the same request is sent again with the flag: a «رقم حساب المنصة» another student holds (409 `lms_account_in_use`: the names and codes from the engine, «استخدامه رغم ذلك» → `force`), an environment / instance change with removals still pending (409 `lms_pending_revocations`, «التغيير رغم ذلك» → `confirmPendingRevocations`), the switch to production (`confirmProduction`). A saved secret that no longer opens (`lms_secret_unreadable`) opens the secret field with a red hint.
- **Summary chips** («اشتراكات المنصة»): toggle `tuiChip` buttons (`role="radio"`, `primary` when on) with a tone dot and a count badge, in the order «الكل», «تحتاج متابعة», «مشترك», then every status that has rows (`summaryChips()` in `lms-summary.ts`); each sets the embedded list's fixed domain (always ANDed with «الإعداد الحالي», `isCurrent`). `?status=` keeps the choice in the URL. On phones the chips scroll sideways in one row.
- **Mapping grid** («ربط الدورات بالصفوف», `lms-mapping.page.*`): a native `<table>` inside a raised `card flush`, scrolling on both axes inside the card (`max-block-size` from the viewport), so the month header row (`position: sticky; inset-block-start: 0`) and the grade column (`inset-inline-start: 0`, logical, so it is on the right in Arabic) never scroll away; phones scroll the months sideways with 132px columns. The current month has a red underline and dot in its header and a faint neutral band (red is never a column fill).
  - A cell is one button filling its column (48px, 44px on phones) with a `data-state`: `mapped` = ink-soft chip with the course's short name (bold) and the LMS group (caption); `none` («بدون دورة») = hatched grey with `@tui.ban`; `unmapped` («اختيار دورة») = dashed outline with `@tui.plus`; `inherited` (a subject row without its own course) = faint «حسب الصف». The waiting count is a `tuiBadge` warning pill on the cell's inline end. Read-only users (lms:sync) get disabled buttons with no hover.
  - A grade expands into «تخصيص حسب المادة» rows (`canvas` background, an `@tui.corner-down-right` branch mirrored in RTL); grades that already have subject overrides start open.
  - The course picker (`course-picker.dialog.ts`, size m): search field + refresh icon button, a bordered radio list of `tuiCell` rows («بدون دورة» first, then the catalog; English names sit on the start edge inside their own `<bdi>`), the course's groups as `tuiChip` radios under the chosen row (required when the course has groups), the scope as `tuiRadio` options with the number of cells each covers, an amber notice «لن تُنقل الاشتراكات الحالية» when changed cells already have subscriptions on the LMS, and «إزالة الربط» as a flat red text button on the footer's start side.

## 5g. Marks «الدرجات» (`features/marks`, the attendance sheet, `@ecms/shared` marks.ts)
- **Score boxes on the sheet** (`ScoreBox`, `features/attendance/score-box.ts`): two compact boxes per row after the status buttons, «تسميع» / «واجب» (only the marks the center keeps on, settings «الدرجات»), a plain native input with the row's maximum as a muted «/ 10» suffix; «8.5 / 10» always reads left to right. Arabic-Indic digits are accepted (`parseNumberText`, `shared/forms/number-text.ts`). Red border + `bad` background when the typed value is out of range or the server refused it (`marksRejected`, with the reason on a line under the row and as the box's title). Disabled on absent / excused / covered rows and without `attendance:mark`. 48px tall; on phones the two boxes wrap under the status buttons, two columns.
- **Keyboard:** the row's status shortcuts (1-4, ↑ ↓) ignore keys typed in a field; in a box Enter and ↓ go to the same box on the next row that takes a score, ↑ to the previous one. Typing a score on an unmarked row checks the student in (present, or late by the scan rule).
- **Saving:** the same 1 s autosave as the statuses; a save carries only the boxes changed on this page (omitted = keep), so another device's marks are never overwritten; the answer's `savedMarks` refreshes every box nobody is editing.
- **Ratings** (`MARK_RATINGS`): ممتاز ≥ 85 · جيد جدًا ≥ 75 · جيد ≥ 65 · مقبول ≥ 50 · ضعيف, as a small pill tinted with the rating's colour (`ok` green for the top two, `info`, `warn`, `bad`); the percentage beside it is truncated to one decimal (`num: 1 : 'percent'`). Averages are Σ scores ÷ Σ maximums, never an average of percentages.
- **Results cards** (`ResultsView`, used by the public page and the student tab): one raised card per subject and teacher — a header (subject, teacher), four KPI tiles (الحضور, التسميع, الواجب, الاختبارات; tinted by the rating), the published exams (score or «غائب»), then «آخر الحصص» as a table that becomes stacked rows on phones (each mark prefixed with its label); «في مجموعة أخرى» is an info tag on a visit to another group.
- **The public results page** `/s/:token` (`PublicResultsPage`): no shell, no session (`SESSION_FREE_PATH`), `usePublicLinkMeta()` (robots noindex; index.html's strict-origin referrer sends the origin only, never the token); the center logo and name, the student's name, code and grade, the period line, the cards, a language toggle and the «Powered by» footer. A token that cannot be one (`RESULTS_TOKEN_RE`) shows the not-found state without a request.
- **Student tab «الدرجات»** (`StudentMarksPanel`): the link panel first (link text in a `<bdi dir="ltr">`, `ecms-copy-button`, «فتح الرابط», and «إنشاء رابط جديد» behind a danger confirm), then the period and the cards, then the embedded `exam-result` list.
- **Settings «الدرجات»**: a switch row per mark with its default maximum (`tuiInputNumber`, 1–1000, two decimals), the note that a saved mark keeps its own maximum, and the rating table.

## 6. Icons
- **Lucide line icons**, Taiga's own `@tui.*` set (user decision, round 4). Write `icon="@tui.<name>"` / `iconStart="@tui.<name>"`; standalone `<tui-icon icon="@tui.graduation-cap" />` (import `TuiIcon`). The SVGs are copied from `@taiga-ui/icons` to `/assets/taiga-ui/icons` by `scripts/sync-taiga-icons.mjs` (before every build and serve) and load as same-origin CSS masks (production CSP `img-src 'self'`). No icon font, no loading gate.
- Registry, menu and icon-map entries store **bare** Lucide names (`icon: 'graduation-cap'`); templates add the prefix (`'@tui.' + item.icon`) or use `symbolIcon(name)` (`shared/ui/icons.ts`).
- Names are chosen by meaning; the reviewed Material → Lucide map is `scripts/codemod-lucide.map.mjs` (student `graduation-cap`, group `users`, attendance `clipboard-check`, payment `banknote`, installment `receipt-text`, plan `hand-coins`, WhatsApp `message-circle`, scan `scan-line` …). After merging an older branch run `node scripts/codemod-lucide.mjs` (`--check` exits 1 if anything is still Material).
- Stroke: `--tui-stroke-width` is 1.75px globally (crisp at 16–24px next to Rubik); an active nav icon goes to 2px. Size with `font-size` (16 in chips and badges, 18–20 in rows and tiles, 24 at most).
- Directional icons (`arrow-left`, `chevron-right`, `log-out`, `send-horizontal`, `panel-left-close` …) mirror in RTL: `class="rtl-flip"` on a `tui-icon` or icon-only button, or `::before { transform: scaleX(var(--tui-inline, 1)) }` for an `iconStart` (`::after` for `iconEnd`). Logos (the app mark) never mirror.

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

## 9. Public sites — Signal Pro

The public surfaces rendered by `ecms-site` (`docs/SAAS-DESIGN.md` §1.1, §5.1, §5.2): the marketing site on
`ecms.tadreb.live` (home, features, pricing, demo, contact, about, blog, help, legal, `/signin`, 404/500) and, from
Phase 3, the center websites' «إشارة» theme. **They do not use Taiga UI.** They use this light CSS layer built on the
same brand, so a visitor who signs up lands in an app that looks like the site they just left. `/signup`,
`/subscription` and `/admin` stay Taiga (sections 1–8) and borrow only the site's hero and button styling.

- **Source of truth:** `docs/design/mock/signal-pro.css` (tokens, layout, blocks) and `docs/design/mock/mock-screens.css`
  (the mock-screen block). S1 ports them to `apps/web/src/site/site.scss`; until then the M1.1 mocks
  (`docs/design/mock/{home,pricing,home-en}.html`; **approved by the owner at M1.1 on 2026-10-08**, with the §9.5.1
  catalog changes accepted in p1-0b) are the reference rendering.
- **Prefix:** every site token is `--sp-*`, so site CSS never collides with the app's `--ecms-*` / `--tui-*`.

### 9.1 Tokens

| Purpose | Token | Value | Notes |
|---|---|---|---|
| ink (text, ink bands) | `--sp-ink` | `#2B2B2B` | the app's `--ecms-ink-strong` and sidebar |
| charcoal | `--sp-charcoal` | `#444444` | icons, secondary emphasis; the app's `--ecms-charcoal` |
| signal red | `--sp-signal` / `-hover` / `-pressed` | `#DC0022` / `#C4001F` / `#A3001A` | the one primary CTA per section and the chevron, nothing else |
| red tint | `--sp-signal-soft` | `rgba(220,0,34,.08)` | rare: a selected state inside a form |
| paper (canvas) | `--sp-paper` | `#F5F4F1` | the app canvas (`--tui-background-base-alt`); hero and alternate bands |
| surface | `--sp-surface` | `#FFFFFF` | white bands, cards, device screens |
| fill inside cards | `--sp-surface-2` | `#F0EFEB` | icon tiles |
| text | `--sp-text` / `-2` / `-3` | `#2B2B2B` / `#5C5C5A` / `#6D6D6A` | `-2` 6.7:1 on white (6.1:1 on paper); `-3` 5.2:1 (4.7:1): captions only |
| lines | `--sp-line` / `-strong` | `rgba(68,68,68,.12)` / `.26` | hairlines inside cards and between rows; control borders |
| ink band | `--sp-on-ink` / `-2`, `--sp-ink-line`, `--sp-ink-raised` | `#FFF` / `#C9C9C6` (8.5:1), `rgba(255,255,255,.12)`, `#363636` | |
| status | `--sp-{ok,warn,bad,info}` + `-bg` | the app's light values (§2) | only in chips, checks and mock screens, always with a word or an icon |
| focus | `--sp-focus` / `--sp-focus-on-ink` | `rgba(43,43,43,.86)` / `#FFF` | 2px outline, 2px offset; never red |
| links | `.link` | ink, underlined (`--sp-line-strong`, `currentColor` on hover); white on ink bands | never red: red is the CTA's and the chevron's |
| radius | `--sp-r-s/m/l/xl/2xl/pill` | 8 / 12 / 16 / 24 / 32 / 999 | buttons 12 (14 for `btn-l`), cards 16, bento tiles 24, the plan card 32 |
| elevation | `--sp-elev-1/2/3`, `--sp-elev-device` | the app's ring + soft shadow scale; device = a long 80px drop | cards rest on `-1`, lift to `-2` on hover; the plan card `-3`; device frames `-device` |
| motion | `--sp-ease`, `--sp-dur` | `cubic-bezier(.2,.7,.2,1)`, 200ms | same as the app |

**Light only (v1), by decision.** The bands already give the page its dark moments, and a light site matches the
screenshots, OG images and printed material. Every colour is set explicitly (`color-scheme: light`, explicit `body`
background), so the page reads the same whatever the OS theme. A dark theme, if ever wanted, is a token swap.

### 9.2 Type

Rubik (variable, self-hosted `./media/rubik-*.woff2`, `font-display: swap`) for Arabic and Latin. The mocks load it
from Google Fonts only because they are standalone files.

| Role | Token | Desktop (1440) | Phone (390) | Weight / line |
|---|---|---|---|---|
| hero `h1` | `--sp-fs-hero` | 72 | 40 | 600 / 1.2 (EN 1.04, −0.03em) |
| page `h1`, CTA band `h2` | `--sp-fs-page` | 56 | 36 | 600 / 1.25 (EN 1.1, −0.02em) |
| section `h2` | `--sp-fs-section` | 40 | 32 | 600 / 1.25 |
| card and step titles | `--sp-fs-title` | 26 | 22 | 600 |
| small card titles, FAQ questions | `--sp-fs-heading` | 19 | 19 | 600 |
| lead | `--sp-fs-lead` | 20 | 18 | 400 / 1.7 |
| body | `--sp-fs-body` | 17 | 17 | 400 / 1.75 (EN 1.6) |
| small, caption | `--sp-fs-small`, `--sp-fs-caption` | 15, 13 | 15, 13 | 400–600 |

- The display tiers interpolate between 390 and 1440 with `clamp()`, so there is no breakpoint jump.
- **Arabic is never letter-spaced**, and its headings keep ≥ 1.2 lines so the dots of ي and ج never touch the next line.
  English display type gets −0.02em to −0.03em.
- Headings `text-wrap: balance`; paragraphs `text-wrap: pretty`; running text ≤ 64ch. Hero headlines are short
  enough for two lines at 72px in a 5/12 column (the hero `h1` of the mock is 4 words).
- No all-caps labels, no tracked "eyebrows" above headings, no single highlighted word in a headline.

### 9.3 Grid, spacing and section rhythm

- **Container:** 1200px of content plus a side gutter of `clamp(16px, 3.2vw, 32px)` (`.wrap`); 12 columns; gaps 16–64px.
- **Spacing scale:** `--sp-1…10` = 4, 8, 12, 16, 24, 32, 48, 64, 96, 128. Use `gap` on flex/grid parents, not
  per-element margins.
- **Bands:** every section is a full-width band with `padding-block: --sp-section` (64px on phones → 112px at 1440).
  The section head (chevron title + lead, ≤ 760px) sits 32–56px above its content.
- **Rhythm rules:**
  - the hero is on paper, and the trust bar closes it on the same paper;
  - white and paper bands alternate; two adjacent bands never share a colour;
  - at most **two ink bands per page**, never adjacent: one content band (the product tour on home) and the final CTA
    band. Pages without a tour have only the CTA band;
  - the footer is white with a hairline on top;
  - an announcement bar (ink, 40–44px) may sit above the header on the home page only.

### 9.4 Red and the chevron

- **One red button per section** (`.btn-primary`): «ابدأ تجربتك المجانية» (or the page's own primary action). The header
  counts as its own section. A second action in the same section is `.btn-secondary` (white with a strong hairline;
  transparent with a white 34% outline on ink).
- **The chevron** is the tadreb.live logo's chevron (`brand/mark.svg` polygon, `clip-path` in `.chev`). It leads every
  section title (`.signal-title`, the site version of the app's page-title chevron), marks a bento tile's "more"
  corner (grey at rest, red on hover), and appears once, huge and tone-on-tone (white 3–7%), in the CTA band.
  Flow separators («مسح البطاقة ‹ تسجيل الحضور ‹ …») use grey chevrons.
- It **mirrors in RTL** (`[dir='rtl'] .chev { transform: scaleX(-1) }`: the site has no Taiga `--tui-inline`), so it
  always points in the reading direction. The app mark in the header and footer is a logo and never mirrors.
- Red is never a background, a band, a gradient wash, an underline under titles, a text link or a text highlight. In
  ink bands it appears only on the CTA button and the title chevron. Links are ink and underlined (`.link`).

### 9.5 Blocks

The third column maps each mock block to the platform catalog of p1-0 (`packages/shared/src/site/blocks.ts`, s-p10
f1fbaa3), so S1 renders exactly these blocks from CMS data. **Bold** = a catalog change of 9.5.1, all in the catalog since
p1-0b (`saas-p1-0b` 6d8dfcc). The CMS seed (`apps/api/src/cms/seed/pages/{home,pricing}.ts`, C1b) writes the home
and pricing pages with exactly these blocks, so a fresh install renders the mock from CMS data.

| Block (site-kit) | Mock class | Catalog type · fields | Rules |
|---|---|---|---|
| `announcement` | `.announce` | `announcement` (global) · `text`, `link` | ink bar, one sentence + one `.link`; the «جديد» pill hides on phones and the word joins the sentence |
| header | `.site-header` | site chrome (`cms_globals` nav), not a block | sticky; paper; a hairline fades in after 120px of scroll (`animation-timeline: scroll(root)`); nav ≥ 1181px, `<details>` menu below (site.js closes it on Escape and on a click outside, and returns focus to the summary); the language switch is a plain link with `lang`/`hreflang` |
| `hero` (split) | `.hero`, `.hero-grid`, `.stage` | `hero` `split` · `title`, `subtitle`, `primary`, `secondary`, `badges` (the three reassurance points), `mock: 'pos'` → **the composed stage; the flow line** | text on the start side (5.2/12), the composition on the end side, one column ≤ 1100px; one primary + one secondary CTA; the stage sits on the app's dotted print-preview canvas, faded radially; see 9.6 for the composition |
| device frames | `.device-browser`, `.device-phone`, `.paper-receipt`, `.card-print` | drawn by site-kit around a `mock` | CSS only (no images); the browser bar carries the real URL shape `alnour.ecms.tadreb.live/...`; the receipt has the zigzag tear and prints pure black like the 80 mm roll |
| `mock-screen` | `.screen` > `.ui` | `mock-screen` · `screen`, `device`, `title`, `caption` | see 9.6 |
| `stats` (trust bar) | `.trust` | `stats` · **text facts, not numbers** | closes the hero on the same paper, under a hairline; 4 facts in hairline cells (2×2 on phones); facts about the product, never invented customer counts |
| `feature-rows` (problem → solution) | `.pairs` | `feature-rows` · **a `pairs` variant** (item `before`) + section `subtitle` (the lead) | paired rows «قبل ECMS Pro» → «مع ECMS Pro» with a red chevron between; stacked with an inline label on phones |
| `feature-bento` | `.bento`, `.tile` | `feature-bento` · `icon`, `title`, `text`, `size` (`l` = 7, `m` = 5, `s` = 4 columns) + **10 items, `link`, `visual`, `soon`** | see 9.7 |
| `product-tour` | `.tour` | `product-tour` · `label`, `title`, `text`, `mock` + **tab `icon`, `bullets` (≤ 3), `link`; screens `kiosk`, `student-account`** | ink band; up to 5 tabs as a radio group (`input` + `label`, no JS); each panel = copy (title, lead, ≤ 3 checks, one link) beside a device frame; the panels share one grid cell, so switching tabs never moves the page |
| `steps` | `.steps` | `steps` · `title`, `text` + **item `visual`** | a real sequence, so numbered «الخطوة 1»; a 2px ink rule over each step; each step may hold one small visual (code boxes, slug field, student card) |
| `testimonials` | `.quotes` | `testimonials` · `quote`, `name`, `role`, `center` (no `photo` → initials) | 3 cards; quote 19px/500; initials avatar; **only real, consented quotes ship** (placeholders carry a review note) |
| `pricing` (teaser on home, the page on /pricing) | `.teaser`, `.plan`, `.period` | `pricing` · `showToggle`, `defaultPeriod`, `planCodes`, `note`; plans and features are data-bound + **a `teaser` variant** (`bullets` beside the card; empty = the plan's features) | see 9.8 |
| `faq` | `.faq`, `.faq-grid` | `faq` `two-columns` · `items`, `jsonLd` + **a `more` link** | `<details>`/`<summary>`; the first item open; question 19px; a down/up chevron (vertical, so physical borders on purpose); FAQPage JSON-LD |
| `cta-band` | `.cta-band` | `cta-band` `contrast` · `title`, `text`, `primary`, `secondary` + **optional `whatsapp` link** | ink; page-size headline; red CTA + outline secondary; optional WhatsApp line (`.link`); the giant tone-on-tone chevron |
| footer | `.site-footer` | site chrome (`cms_globals`) | brand + one line; 4 link columns (product, company, help, legal incl. «إعدادات ملفات تعريف الارتباط»); © line, language switch, «Powered by tadreb.live» lockup (always `dir="ltr"`) |
| /pricing: «كل شيء مشمول» | `.groups` | `feature-grid` · **item `bullets`** | 3 × 2 groups, icon + title + 4 checks |
| /pricing: trial timeline | `.timeline` | `steps` `row` · **item `when` label** | 5 steps, horizontal on desktop, vertical on phones |
| /pricing: payment methods | `.paychips` | `pricing` **`payments` variant** · `title`, `subtitle`, `paymentMethods` (`icon`, `label`, `media`), `note` | see 9.8 |

#### 9.5.1 Catalog changes the mock needs (all accepted in p1-0b, 6d8dfcc; the last column applies only if the owner refuses a row at M1.1)

The owner approves a look S1 must be able to render. Each row is either added to `blocks.ts` (all fields optional or
defaulted, so existing data stays valid) or, if refused, the mock is trimmed as in the last column.

| Block | Change to `blocks.ts` | If refused, the mock becomes |
|---|---|---|
| `feature-bento` | items `max(12)` (the brief's 10 features); item `link: siteLinkSchema.nullable()` (the whole tile is one link, 9.7); item `visual` enum (`attendance`, `receipt`, `months`, `marks`, `notifications`, `lms`, `roles`, `import`, `desktop`, `address`, drawn by site-kit like mock screens) in place of `mock`; item `soon: boolean` («قريبًا») | 8 tiles (desktop app and address move to a `feature-grid` row), tiles without visuals or with the six `MOCK_SCREENS` |
| `stats` | a `facts` variant: items `{ title: lText(40), text: lText(120) }` (or `value` optional plus `title`) | numbers only: «14 يومًا مجانًا»، «6 رسائل جاهزة»، «80 مم / 58 مم»؛ the database fact moves to the bento |
| `MOCK_SCREENS` | add `kiosk` (with the printed card), `student-account`; `kpis` renders the dashboard; `pos` in `hero` `split` renders the composed stage (POS + receipt + guardian's phone + toast) | tour tabs 2 and 3 drop to `attendance` / `pos`; the hero shows the POS alone |
| `product-tour` | tab `icon`, `bullets: z.array(lText(120)).max(3)`, `link: siteLinkSchema.nullable()` | tab copy = title + text only |
| `feature-rows` | a `pairs` variant: item `before: lText(160)` (with `title`, `text`) | five `feature-rows` items without the «قبل» column |
| `steps` | item `visual` enum `otp` / `slug` / `card` / null; item `when: lText(40)` (the pricing timeline) | steps without visuals; the timeline's «when» goes into the title |
| `cta-band` | `whatsapp: siteLinkSchema.nullable()` | the WhatsApp line becomes the `secondary` link |
| `faq` | `more: siteLinkSchema.nullable()` («لم تجد إجابتك؟ تواصل معنا») | the line is dropped |
| `pricing` | a `teaser` variant (features list beside the card, no toggle); `paymentMethods` (chips, 9.8) | the home teaser is the plain `cards` variant |
| `feature-grid` | item `bullets: z.array(lText(80)).max(6)` | each group's text is one sentence |
| `hero` | `flow: z.array(lText(40)).max(4)` (the «مسح البطاقة ‹ …» line) | the flow line is dropped |

`/signin`'s «نسيت رابط مركزك؟» needs no route change: it is a view of `/signin` (`/signin?find=1`), which
`PLATFORM_SITE_PATHS` already covers (`docs/design/copy/signin.md`).

### 9.6 Mock screens

Product pictures are **HTML/CSS reconstructions of the real app**, not bitmaps: they stay sharp, translate with the
page, cost no image bytes and never go stale silently (they are built from the app's own strings and tokens).

- **Scaling:** a screen is designed `--w × --h` em with **1em = 10px** and every size inside is in `em`; a CSS
  transform scales it to its frame (`.screen`, `.paper-receipt`, `.frame`, `.card-print`: size containers, the screen
  their first child): scale = frame width ÷ (`--w` × 10px) × `--z`, computed as `tan(atan2(frame, --w × 10px))` with
  the frame's width registered as a `<length>` (`@property --ui-frame: 100cqi`), and the frame keeps the scaled size
  through the screen's margins (`--h` × the scaled em). `--h` is each drawing's measured height in site-kit
  (`--h-narrow` where the narrow rules drop the side menu or simplify the reception screen); the phone screens and
  the printed card take theirs from their frame's proportions. `--z > 1` zooms in and crops the end side (tour
  screens drop the side menu at ≤ 640px). No script. A browser without what this needs (relative colours stand in for
  `@property`: Chrome 119, Safari 16.4, Firefox 128) keeps the old rule, `.ui { font-size: calc(100cqi / var(--w) *
  var(--z, 1)) }`, the same picture with 1em = frame width / `--w`.
- **Why 10px, not em off the frame:** on a phone the frame makes 1em ≈ 3–7px, and WebKit on iPhones (Safari and every
  in-app browser, WhatsApp's included) drew text that small larger than the boxes laid out around it: words over their
  icons and neighbours, numbers over labels, cut names (owner's report, 2026-10-10). Laid out at ≥ 10px no text is near
  a font-size floor or text autosizing (`.ui { text-size-adjust: none }` as well), and the transform shrinks glyphs and
  boxes together. **No `.ui` text is laid out below 10px.**
- **Keep text ≥ 6px rendered, at every width** (font size × the screen's scale), for legibility. The levers: a
  narrower design width (`--w`, e.g. `--mini-w: 56` for the wide bento lists ≤ 1080px, `--pos-w` for the hero POS),
  `--z`, or dropping a device that cannot be legible at that width (the hero's phone and receipt ≤ 640px, the tour's
  printed card). Anything short and small gets `white-space: nowrap`; a name that can meet a neighbour ends in an
  ellipsis (rows are the screen's width in every engine).
- **The gate:** `scripts/site-shots.mjs` fails when a visible screen is not drawn at its frame's width × `--z`, its
  content outgrows its `--h`, a text is laid out below 10px or rendered below 6px, or a text overlaps another text or an
  icon — at 360, 390, 768, 1101 and 1440 in Chromium and on iPhone / iPad descriptors in WebKit, in every tour tab.
- **Fidelity:** the same layout as the live screen (the side menu on the start side with its red notch, the four
  status buttons, «تسميع / واجب» boxes, the keypad, KPI tiles), the app's labels (`public/i18n/**`), its status words
  («مدفوع»، «مستحق»، «قادم»), money as «350 ج.م», times as «4:00 م», and sample people and the center «مركز النور
  التعليمي» (never a real customer's data).
- **Accessibility:** the frame is a `<figure>` with an `aria-label` (or a visually hidden `<figcaption>`) describing
  what the screen shows; everything inside is `aria-hidden="true"` and nothing inside is focusable. axe still checks
  their contrast, so mock text follows the same contrast rules.
- **Red inside a mock screen** is the app's own (its accent button, the active notch); keep it small, and never let a
  mock's red button share the view with the page's CTA (the hero hides it, below).
- **Composed stages (the hero).** Devices are placed in container units of the stage (`cqi`) from the browser's top,
  so they cover the same screen regions at every width, and **whatever a device covers is hidden** in that instance
  (`visibility: hidden`): the phone sits over the payment column (methods, preview and the red «تحصيل وطباعة»
  button) and the tabs beyond «الحضور»; the receipt over the start column of the money tiles, below the groups.
  A device edge therefore never cuts through a label, and nothing half-covered shows. The toast sits above the
  browser bar (`--stage-top`), clear of the URL. The hero POS is laid out 91em wide (`--pos-w`), one column ≤ 1100px.
- **Phones (≤ 640px):** one simplified screen instead of the composition: the POS at `--pos-w: 50` with the top bar,
  the scan field, the student card, the amount and the payment methods; no phone, no receipt.

### 9.7 Bento grid

- 12 columns, 16px gap. Rows with large visuals alternate **7 + 5** and **5 + 7**; then rows of **4 + 4 + 4** for
  smaller features. Never leave a tile alone in a row and never let a tile stretch over empty space: a framed visual
  grows into the row's height (`.tile .frame { flex: 1 0 auto }`, its screen simply shows more paper), and the small
  tiles centre their content in the frame, so no tile has an empty band between its text and its picture.
- A tile is one link (the whole surface is the target): title (`--sp-fs-title`, 19px on small tiles), one sentence
  ≤ 46ch, one visual aligned to the bottom (it may bleed off the end and bottom edges), the "more" chevron in the
  top-end corner.
- Surface white on a paper band, `--sp-r-xl`, `--sp-elev-1` → `-2` and −2px on hover.
- Unreleased features carry the neutral info tag «قريبًا»; they never get a primary position.
- The receipt tile's paper is capped (`min(70%, 240px)`), so it never grows into a full-height receipt.
- ≤ 1080px: every tile is half width (6 + 6 pairs; the wide lists re-flow at `--mini-w: 56`); ≤ 860px: the 7/5 tiles
  go full width, the 4-tiles stay two per row; ≤ 640px: one column.

### 9.8 Pricing

- The **plan card** (`.plan`): name, one-line promise, price (or «تواصل معنا» until prices exist), «الأسعار شاملة ضريبة
  القيمة المضافة 14%», primary CTA, secondary «احجز عرضًا توضيحيًا», the trial line, then what is included.
- The **period toggle** is two radios placed before everything they control
  (`#period-year:checked ~ * .is-month { display: none }`): it works without JavaScript and with the keyboard.
  The yearly label carries «التوفير: {{n}}%», computed from the two prices, never typed.
- Prices read left to right inside one isolate, currency smaller: `<bdi dir="ltr">1,140<small>ج.م</small></bdi>`.
- Payment methods: the mock draws **neutral text chips with a Lucide icon** (the C1 brief: no third-party logos in
  the mock): «الدفع في منافذ فوري»، «البطاقات البنكية»، «المحافظ الإلكترونية»، «تطبيق myFawry». **Deviation from
  `docs/SAAS-DESIGN.md` §5.1**, which asks for self-hosted payment-method logos on `/pricing`; recorded here as an
  **owner decision**: production shows the marks the Fawry merchant agreement provides (Fawry, Visa, Mastercard, Meeza,
  the wallets it covers), self-hosted SVG from `/files` (`img-src 'self'`), 24px tall, with the method name as `alt`
  and in a visible caption, in the brands' own colours as their guidelines require; the chips stay as the fallback
  until the marks and their usage rules are in hand, and for any method without a mark.
- The trial explanation is a 5-step timeline (a real sequence), horizontal on desktop, vertical on phones.

### 9.9 Motion

- **One orchestrated moment:** on load, the hero's scan line sweeps the student card once, the «تم تسجيل الحضور» toast
  settles, and the receipt slides out of the printer (≈ 2.9 s in all, CSS animations, run once).
- **Scroll-driven reveal** for content below the fold (`.reveal`: pairs rows, bento tiles, tour frames, quotes, the plan
  card): `animation-timeline: view()`, `animation-range: entry 0% entry 70%`, **translate only (32px → 0), never
  opacity**, so every element is complete at rest, in screenshots, thumbnails and browsers without scroll timelines.
  Because the resting state is final, no IntersectionObserver fallback is needed (an older browser simply does not
  animate), and `site.js` stays free of motion code.
- The header hairline uses `animation-timeline: scroll(root)`.
- Hover: 200ms colour/shadow transitions on interactive cards and buttons; the button chevron nudges 3px.
- Everything sits inside `@media (prefers-reduced-motion: no-preference)`; under `reduce` all animations and
  transitions are off.

### 9.10 Direction, numbers and language

- **RTL first, logical CSS only:** `margin-inline-*`, `padding-inline-*`, `inset-inline-*`, `text-align: start`,
  `border-start-end-radius`. Write the Arabic page first; the English page is the same markup with `dir="ltr"`
  (`home-en.html` proves it). Physical properties only where the meaning is physical (the FAQ's up/down chevron).
- **Numbers read left to right** (section 3 of this file, owner's rule): every number goes through `num()`
  (site-kit), which wraps it in `<bdi dir="ltr">`; money is one isolate with its currency («350 ج.م», EN «EGP 350»);
  a range or a score is one isolate («4:00 م – 5:30 م», «18 / 20»); `%` and signs stay inside the number. Times are
  12-hour with ص/م. Inputs for phone numbers, codes and slugs are `dir="ltr"`.
- **Never make a `<bdi>` a flex item:** text that contains a number must be one inline run (wrap it in a `<span>`
  inside `.btn`, `.tag` or any flex parent), or the number detaches from its words.
- Brand words keep their own direction: «ECMS Pro» and «tadreb.live» inside Arabic text need no wrapper; the
  wordmark in the header is `dir="ltr"`; «Powered by tadreb.live» is always LTR.
- Mixed content is marked: the English page shows the guardian's Arabic WhatsApp message with `lang="ar" dir="rtl"`;
  language links carry `lang` and `hreflang`.
- **Copy:** Egyptian Modern Standard Arabic per `docs/ARABIC-STYLE.md`. Marketing CTAs may be imperatives («ابدأ
  تجربتك المجانية»، «احجز عرضًا توضيحيًا»); app-like controls stay verbal nouns («دخول»، «بحث»). The full copy deck is
  `docs/design/copy/`.

### 9.11 Accessibility (WCAG 2.2 AA)

- Landmarks (`header`, `nav` with labels, `main#main`, `footer`), a skip link, one `h1`, headings in order, sections
  labelled by their `h2`.
- Visible focus everywhere (`:focus-visible`, 2px, charcoal or white on ink); focus never relies on red.
- Targets ≥ 44px (§1.7; WCAG 2.5.8's 24px is the legal floor, 44px is ours): buttons 44/48/56px, nav links 44px,
  footer links 44px rows, every inline link a `.link` with a 44px `::after` hit box (the announcement's «تعرّف
  عليها», the CTA band's «واتساب», the FAQ's «تواصل معنا»), FAQ summaries 64px.
- The mobile `<details>` menu closes on Escape and on a click outside (site.js, progressive: without JS the summary
  still toggles it).
- Contrast: body and secondary text ≥ 6:1, captions ≥ 4.7:1, white on red 5.2:1 (6.2:1 on hover), ink-band text ≥ 8.3:1
  (white 14:1), status chips ≥ 4.7:1. Non-text marks ≥ 3:1 (1.4.11): the check ticks are `#18794e` on paper and
  `#a6eac3` on ink (≈ 8:1); axe cannot see pseudo-element backgrounds, so this one is checked by eye.
- Decorative chevrons, mock screens and device frames are `aria-hidden`; their figures carry a text description.
- Tabs and toggles are native radios (arrow keys work), menus are `<details>`, the FAQ is `<details>`: no ARIA
  widget code to get wrong.
- Gate: axe (WCAG 2.0–2.2 A/AA + best practice) reports **0 serious** issues at 390 and 1440 (the M1.1 mocks: 0 of
  any kind).

### 9.12 Performance budgets (`docs/SAAS-DESIGN.md` §1.7)

| Budget | Target | How the design meets it (M1.1 measurements) |
|---|---|---|
| Lighthouse mobile (home, pricing) | Perf ≥ 95, A11y ≥ 95, SEO 100, BP ≥ 95 | no JS needed for any block; no images above the fold |
| LCP | ≤ 2.0 s | the LCP element is the hero `h1` text; preload the one Rubik woff2 subset the page uses |
| CLS | ≤ 0.05 | mock screens size from their container (no late images); fonts use `swap` with a metric-compatible fallback stack |
| INP | ≤ 200 ms | no client rendering; tabs and toggles are radios |
| HTML (gzip) | ≤ 40 KB | home 13 KB, pricing 5 KB (markup without the inlined CSS and icon sprite) |
| CSS (gzip) | ≤ 45 KB | `signal-pro.css` 11.4 KB + `mock-screens.css` 4.6 KB |
| JS (gzip) | ≤ 15 KB | the design needs none; `site.js` holds consent, analytics relay and RUM only |
| Images | `srcset`, explicit size, lazy | the mock pages ship no raster except the 13 KB tadreb.live logo; real screenshots (blog, help) follow §1.7 |

### 9.13 Do and don't

| Do | Don't |
|---|---|
| One red button per section; the second action outlined | Two red buttons side by side, red links next to a red button, red section backgrounds |
| Chevron before section titles, mirrored in RTL | Arrows «→» appended to link text, emoji as section markers, red underlines under titles |
| Product pictures as HTML mock screens with real labels | Stock photos, illustrations of people, screenshots with real student data |
| Facts in the trust bar («قاعدة بيانات مستقلة لكل مركز») | Invented metrics («+10,000 مركز»), fake logos or fake testimonials presented as real |
| `<bdi dir="ltr">14</bdi> يومًا` inside one text run | A number as a separate flex item, a currency placed outside the money isolate |
| Logical properties; test the English page | `left` / `right`, `margin-left`, icons that do not mirror when they point |
| Transform-only reveals, complete at rest | Fade-in from `opacity: 0`, scroll-jacking, parallax, autoplaying video |
| Egyptian MSA copy, «ابدأ تجربتك المجانية» | Colloquial («سجّل دلوقتي»), Gulf terms («الجوال»), all-caps English labels |
| «قريبًا» on unreleased features | Selling the center website or the portal as available before they ship |
| Short headlines that fit two lines | Three-line hero headlines, centred long paragraphs |
| Hide what an overlapping device covers; place devices in `cqi` | A device edge cutting through a label, a sliver of the mock's red button |
| Ink, underlined text links | Red text links |

### 9.14 Center websites (Phase 3)

The «إشارة» theme is exactly these tokens. The other themes («أكاديمي»، «نضارة»، «هادئ») change only the token
values (`--s-primary`, `accent`, `surface`, `ink`, `radius`, `shadow`, the font pair); the blocks, rhythm, motion,
direction and accessibility rules above apply to every theme, and a center's colours never reach the staff app.
