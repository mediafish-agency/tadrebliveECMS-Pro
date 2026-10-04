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
- **App mark:** `brand/mark.svg` (red chevron on a charcoal square). Used for the favicon, the boot splash and the desktop icon.

## 2. Tokens (use only these in component styles; no hex colors, no `--mat-*`)

| Purpose | Token |
|---|---|
| page background | `--ecms-canvas` |
| card / sheet | `--ecms-surface` |
| subtle fill (table header, hover) | `--ecms-surface-2`, `--ecms-surface-3` |
| text | `--ecms-text`, `--ecms-text-2` (secondary), `--ecms-text-3` (hints) |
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

## 4. Component recipes (Taiga UI 5.26)
**Import rules:**
- Import standalone pieces individually: `TuiButton`, `TuiTextfield`, `TuiInput`, `TuiLabel` and so on.
- `@taiga-ui/core` provides: `TuiButton`, `TuiIcon`, `TuiTextfield`, `TuiInput`, `TuiLabel`, `TuiError`, `TuiDataList`, `TuiDropdown`, `TuiHint`, `TuiLoader`, `TuiCheckbox`, `TuiRadio`, `TuiCalendar`, `TuiFilterByInputPipe`.
- `@taiga-ui/kit` provides: `TuiSelect`, `TuiComboBox`, `TuiChevron`, `TuiDataListWrapper`, `TuiInputDate`, `TuiInputTime`, `TuiInputNumber`, `TuiSwitch`, `TuiSegmented`, `TuiTabs`, `TuiStepper`, `TuiPagination`, `TuiBadge`, `TuiStatus`, `TuiChip`, `TuiAvatar`, `TuiSkeleton`, `TuiProgress`, `TuiFiles`, `TuiButtonLoading`, `TuiInputChip`, `TuiTooltip`.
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
| Time (`'HH:mm'`) | `<input tuiInputTime formControlName="t"/>` inside `tui-textfield` |
| Money | `<input tuiInputNumber [min]="0" postfix=" ج.م" formControlName="amount"/>` |
| Egyptian mobile (never `type="tel"` — Taiga then flips the whole field to LTR) | `<input tuiInput dir="ltr" inputmode="tel" [maskito]="EG_MOBILE_MASK" …/>` plus the `egPhone` validator (`normalizeEgMobile`). The stored value is normalized to E.164 by the widget |
| Checkbox / switch / radio | `<label tuiLabel><input tuiCheckbox type="checkbox" …/> نشط</label>`, `tuiSwitch`, `tuiRadio` |
| Segmented | `<tui-segmented size="s"><button type="button">…</button>…</tui-segmented>` (`[(activeItemIndex)]`) |
| Tabs | `<tui-tabs role="tablist" [(activeItemIndex)]="tab"><button tuiTab type="button" role="tab" [attr.aria-selected]="…" aria-controls="…">…</button></tui-tabs>` + `@switch` inside `role="tabpanel"` (Taiga adds no tab ARIA itself) |
| Stepper | `<tui-stepper [(activeItemIndex)]="step"><button tuiStep [stepState]="'pass'">…</button></tui-stepper>` |
| Dropdown menu | `<button tuiButton appearance="secondary" tuiChevron [tuiDropdown]="menu" [(tuiDropdownOpen)]="open">…</button><ng-template #menu><tui-data-list><button tuiOption iconStart="@font.download" (click)="…">…</button></tui-data-list></ng-template>` |
| Status badge | `<span tuiBadge tuiStatus appearance="positive\|negative\|warning\|info\|neutral">مستمر</span>`. Shared: `<ecms-status-badge [value] [options]>` |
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
  - File: `core/ui/dialogs.ts`.
- **Confirm:** `await inject(ConfirmService).ask({ title, message, danger, icon, typeToConfirm })` returns a boolean. Import from `core/feedback/confirm.dialog` (also re-exported from `shared/ui/confirm-dialog`).
- **Busy dialogs:** `ctx.busy(true)` while a request runs blocks Esc, overlay click and ×; `ctx.busy(false)` afterwards. Footers use the global `.dialog-actions` class.
- **Toasts:** `inject(Toast).success(msg) | info(msg) | error(err)`. `error()` understands `ApiError`. File: `core/feedback/toast.service.ts`.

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
- Screenshot matrix for every changed page: AR/EN × light/dark × 1440 and 390 widths, with no console errors.
