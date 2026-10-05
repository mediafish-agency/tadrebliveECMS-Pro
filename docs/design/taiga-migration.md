# Angular Material 22 → Taiga UI 5.26: migration reference for ECMS Pro (Arabic RTL with live English switch)

I checked everything below against the 5.26.0 packages themselves: `npm view` metadata, the tarballs read straight to stdout (no files written), and the version-matched docs at `taiga-ui.dev/*.md` / `llms.txt`. Anything I couldn't confirm is marked **(unverified)**.

---

## 1. Install and root setup

### 1.1 Packages (peer ranges checked; all accept Angular 22)

```bash
npm i -w @ecms/web \
  @taiga-ui/cdk@5.26.0 @taiga-ui/core@5.26.0 @taiga-ui/kit@5.26.0 @taiga-ui/layout@5.26.0 \
  @taiga-ui/addon-table@5.26.0 @taiga-ui/addon-mobile@5.26.0 @taiga-ui/icons@5.26.0 \
  @taiga-ui/styles@5.26.0 @taiga-ui/i18n@5.26.0 \
  @taiga-ui/event-plugins@5.1.0 @taiga-ui/polymorpheus@5.0.1 \
  @taiga-ui/design-tokens@0.320.0 @taiga-ui/font-watcher@0.6.0 \
  @ng-web-apis/common@5.4.0 @ng-web-apis/platform@5.4.0 @ng-web-apis/resize-observer@5.4.0 \
  @ng-web-apis/mutation-observer@5.4.0 @ng-web-apis/intersection-observer@5.4.0 \
  @ng-web-apis/screen-orientation@5.4.0 \
  @maskito/core@5.6.0 @maskito/kit@5.6.0 @maskito/angular@5.6.0 @maskito/phone@5.6.0 \
  libphonenumber-js@1.13.14 @fontsource-variable/rubik@5.3.0
npm i -D -w @ecms/web less@4.9.1 @types/dom-speech-recognition@0.0.12
npm rm -w @ecms/web @angular/material @angular/material-date-fns-adapter @fontsource-variable/cairo
```

A few of these need explaining:
- **`@taiga-ui/design-tokens@0.320.0` must be pinned.** `@taiga-ui/styles@5.26.0` requires `~0.320.0`, but npm's `latest` is 0.325.0, so a plain install fails with ERESOLVE.
- **`less`:** Taiga ships its global theme as `.less`. In `@angular/build@22.2.1`, `less` is only an optional peer, so it has to be installed explicitly.
- **`@types/dom-speech-recognition`** is a required (not optional) peer of `@ng-web-apis/common`.
- **`libphonenumber-js`** is a peer of `@maskito/phone`, which kit imports.
- **`@taiga-ui/dompurify` is not needed.** None of cdk, core, kit, layout, addon-table, addon-mobile or i18n import it. Install it with `dompurify@^3.2.7` only if you later add a sanitizer.
- **`@ng-web-apis/universal`** is only needed for SSR, which is off here.
- **`@angular/animations`:** no Taiga 5.26 package imports it (grep count 0). Remove it once nothing else uses it.
- **Keep:** `@angular/cdk` (Taiga cdk peer, plus drag-drop and bidi), `material-symbols` (the icon font) and `date-fns`.

### 1.2 `apps/web/angular.json`

```json
"styles": ["@taiga-ui/styles/taiga-ui-theme.less", "src/styles.scss"],
"assets": [
  { "glob": "**/*", "input": "public" },
  { "glob": "**/*", "input": "../../node_modules/@taiga-ui/icons/src", "output": "assets/taiga-ui/icons" }
]
```

- **Don't add `taiga-ui-fonts.less`.** It pulls Manrope from Google Fonts. Rubik replaces it.
- **Icon assets path:** npm workspaces hoist packages to the repo root, which is why the input is `../../node_modules`. Check that Angular accepts an asset input outside the project root **(unverified)**.
- **Load order:** `styles.scss` must come after the Taiga theme so your overrides win.
- **Optional:** `@taiga-ui/addon-mobile/styles/taiga-ui-mobile.less` adds iOS/Android platform skins. An admin app doesn't need it.

### 1.3 Providers (`app.config.ts`)

```ts
import { computed, inject, signal } from '@angular/core';
import { TuiDay, TuiDayOfWeek, TuiTime } from '@taiga-ui/cdk';
import { provideTaiga, tuiCalendarOptionsProvider, tuiDateFormatProvider, tuiNumberFormatProvider,
         tuiValidationErrorsProvider, tuiButtonOptionsProvider, TUI_TEXTFIELD_OPTIONS } from '@taiga-ui/core';
import { tuiInputDateOptionsProvider, tuiInputTimeOptionsProvider } from '@taiga-ui/kit';
import { TUI_LANGUAGE, type TuiLanguage } from '@taiga-ui/i18n';
import { TUI_ARABIC_LANGUAGE } from '@taiga-ui/i18n/languages/arabic';
import { TUI_ENGLISH_LANGUAGE } from '@taiga-ui/i18n/languages/english';

providers: [
  provideTaiga(),   // includes provideEventPlugins() (old NG_EVENT_PLUGINS); options: {mode?, fontScaling, scrollbars, apis}
  { provide: TUI_LANGUAGE, useFactory: () => {
      const i18n = inject(I18nService);
      return computed<TuiLanguage>(() => (i18n.lang() === 'ar' ? TUI_AR : TUI_ENGLISH_LANGUAGE));
  } },
  tuiDateFormatProvider({ mode: 'dd/mm/yyyy', separator: '/' }),
  tuiCalendarOptionsProvider({
    weekStart: signal(TuiDayOfWeek.Saturday),
    dayType: (d: TuiDay) => ([5, 6].includes(d.dayOfWeek(false)) ? 'weekend' : 'weekday'), // Fri+Sat
  }),
  tuiNumberFormatProvider({ thousandSeparator: ',', decimalSeparator: '.' }), // default thousands = NBSP
  tuiInputDateOptionsProvider({
    icon: '@font.calendar_month',
    valueTransformer: {                                  // control value stays 'YYYY-MM-DD'
      fromControlValue: (v: string | null | false) => (v ? TuiDay.jsonParse(v) : null), // jsonParse throws on bad input
      toControlValue: (d: TuiDay | null) => d?.toJSON() ?? null,
    },
  }),
  tuiInputTimeOptionsProvider({
    mode: 'HH:MM',
    valueTransformer: {
      fromControlValue: (v: string | null) => (v ? TuiTime.fromString(v) : null),
      toControlValue: (t: TuiTime | null) => t?.toString('HH:MM') ?? null,
    },
  }),
  { provide: TUI_TEXTFIELD_OPTIONS, useFactory: () => {      // default size is 'l' (56px), cleaner on
      const theme = inject(ThemeService);
      return { appearance: signal('textfield'), cleaner: signal(false),
               size: computed(() => (theme.density() === 'compact' ? 's' : 'm')) };
  } },
  tuiButtonOptionsProvider({ size: 'm' }),
  tuiValidationErrorsProvider(() => {                        // factory runs in DI context; values may be Signals
    const i18n = inject(I18nService);
    return {
      required: computed(() => i18n.t('errors.required')),
      minlength: computed(() => ({ requiredLength }: { requiredLength: number }) =>
        i18n.t('errors.minlength', { n: requiredLength })),
      email: computed(() => i18n.t('errors.email')),
    };
  }),
]
```

Then:
- Delete `provideDateFnsAdapter` and `MAT_DATE_LOCALE`.
- In `I18nService`, remove the `DateAdapter` injection and the `setLocale` call.

### 1.4 Root template

```html
<tui-root>
  <router-outlet />
  <ng-container ngProjectAs="tuiOverContent"><!-- optional global overlays --></ng-container>
</tui-root>
```

- Import `TuiRoot` from `@taiga-ui/core`. Every dialog, dropdown, hint and alert portal renders inside `<tui-popups>` within the root.
- `tui-root` sets `font: var(--tui-typography-body-s)` (14px).
- Remove `class="mat-typography"` from `<body>`.

### 1.5 Icons

**Built-in icons.** Taiga's own icons are Lucide SVGs named `@tui.*` (for example `@tui.chevron-down`, `@tui.x`, `@tui.calendar`). They load lazily as CSS masks from `assets/taiga-ui/icons/<name>.svg`, so the asset glob is still needed even if you never write `@tui.` yourself. Alternatives: `tuiIconsProvider({...})` bundles specific icons; `tuiAssetsPathProvider` or `tuiIconResolverProvider` change how names resolve.

**Your Material Symbols icons keep working with no custom resolver.** The core resolver treats an `@font.<text>` prefix as a font icon: the text goes into a `::before { content: '<text>' }` rendered with `var(--tui-font-icon)`. I confirmed this in the core source, and the docs demo it with Material Symbols. Keep `@use 'material-symbols/rounded'` and set:

```scss
:root { --tui-font-icon: 'Material Symbols Rounded'; }
[tuiIcons][data-icon-start='font']::before, [tuiIcons][data-icon-end='font']::after {
  font-feature-settings: 'liga'; font-variation-settings: 'FILL' 0, 'wght' 400, 'opsz' 24;
}
```

Bare names don't work: the mode comes from the prefix, so every name needs `@font.`. Codemod pattern:
- `<mat-icon>edit</mat-icon>` → `<tui-icon icon="@font.edit" />`
- `{{expr}}` inside `mat-icon` → `[icon]="'@font.' + expr"`
- The same works on any `iconStart`/`iconEnd` (buttons, options, textfields, notifications).

### 1.6 Animations

Taiga 5.26 needs neither `provideAnimations()` nor `@angular/animations`; its animations are pure CSS. `TUI_REDUCED_MOTION` follows `prefers-reduced-motion`.

---

## 2. Theming (charcoal #444444, signal red #DC0022, Rubik)

**How dark mode works in v5.**
- `TUI_DARK_MODE` is a `WritableSignal<boolean> & {reset()}`. It starts from `localStorage['tuiDark']`, or the OS `prefers-color-scheme` if nothing is saved.
- `provideTaiga()` runs an effect that sets or removes `tuiTheme="dark"` on `<body>`.
- Taiga's palette is defined on `:root, [tuiTheme='light']` and `[tuiTheme='dark']` inside `@media screen`. Print is forced to light.
- Dropdowns copy the nearest `[tuiTheme]` onto the portal.
- The Navigation header and aside are always `tuiTheme="dark"` and use `--tui-theme-color` (default `#000`) as their background.

**Recommended colour split.** Use charcoal as `accent-1` and red as `accent-2`.
- `accent-1` drives primary buttons, checked controls and the textfield focus outline.
- The invalid outline is `--tui-status-negative`, which is also red. A red `accent-1` would make "focused" look the same as "invalid".
- With this split, red becomes the "signal": `appearance="accent"` CTAs, links and badges.
- To make red the primary colour instead, swap the two blocks.

```scss
// styles.scss, after @use '@fontsource-variable/rubik'; (family name: 'Rubik Variable', includes Arabic subset)
:root {
  --tui-typography-family-text: 'Rubik Variable', system-ui, sans-serif;     // must be on :root (other
  --tui-typography-family-display: 'Rubik Variable', system-ui, sans-serif;  // --tui-typography-* compute there)
  --tui-font-icon: 'Material Symbols Rounded';
  --tui-theme-color: #444444;            // Navigation header/aside
  --tui-radius-s: .5rem; --tui-radius-m: .625rem; --tui-radius-l: .75rem;
}
@media screen {
  :root, [tuiTheme='light'] {
    --tui-background-base: #fff;
    --tui-background-base-alt: #f5f5f5;
    --tui-background-accent-1: #444444;  --tui-background-accent-1-hover: #555555;
    --tui-background-accent-1-pressed: #2e2e2e;  --tui-text-primary-on-accent-1: #fff;
    --tui-background-accent-2: #dc0022;  --tui-background-accent-2-hover: #c4001f;   // darker hover keeps 5:1+
    --tui-background-accent-2-pressed: #a3001a;  --tui-text-primary-on-accent-2: #fff;
    --tui-background-accent-opposite: #2b2b2b;   // appearance="primary-grayscale"
    --tui-text-primary: #2b2b2b;
    --tui-text-secondary: rgba(43, 43, 43, .72);
    --tui-text-tertiary: rgba(43, 43, 43, .5);
    --tui-text-action: #c4001f;  --tui-text-action-hover: #dc0022;   // links (6.2:1 on white)
    --tui-border-normal: rgba(68, 68, 68, .14);
    --tui-border-hover: rgba(68, 68, 68, .24);
    --tui-border-focus: rgba(68, 68, 68, .64);
    --tui-service-selection-background: rgba(220, 0, 34, .12);
    // statuses: keep Taiga defaults (--tui-status-negative #ff291a, -positive, -warning, -info + *-pale)
  }
  [tuiTheme='dark'] {   // Taiga's dark palette does NOT define accent-1/2: you must
    --tui-background-base: #1e1e1e;  --tui-background-base-alt: #2a2a2a;
    --tui-background-elevation-1: #262626; --tui-background-elevation-2: #2c2c2c; --tui-background-elevation-3: #333;
    --tui-background-accent-1: #ececec;  --tui-background-accent-1-hover: #fff;
    --tui-background-accent-1-pressed: #d0d0d0;  --tui-text-primary-on-accent-1: #1e1e1e;
    --tui-background-accent-2: #dc0022;  --tui-background-accent-2-hover: #f0294a;
    --tui-background-accent-2-pressed: #b5001c;  --tui-text-primary-on-accent-2: #fff;
    --tui-text-action: #ff5a6e;  --tui-text-action-hover: #ff8090;
    --tui-theme-color: #2b2b2b;
  }
}
```

Other tokens you can adjust:
- **Type scale:** `--tui-typography-heading-h1…h6`, `--tui-typography-body-l/m/s/xs`, `--tui-typography-ui-l/m/s/xs/2xs`.
- **Sizes:** `--tui-height-xs/s/m/l`, `--tui-padding-s/m/l`.
- **Other:** `--tui-stroke-width`, `--tui-disabled-opacity`.

**Syncing your ThemeService.** It owns light/dark/system. Mirror it into Taiga, or the body attribute will follow the OS:

```ts
// ThemeService constructor (replaces the MatIconRegistry line)
const tuiDark = inject(TUI_DARK_MODE);
effect(() => tuiDark.set(this.isDark()));   // set() also writes localStorage 'tuiDark' (harmless mirror)
```

To avoid a flash of the wrong theme, add the pre-boot check as the first element inside `<body>`. Your existing script runs in `<head>`, where `body` doesn't exist yet:

```html
<body><script>try{var p=JSON.parse(localStorage.getItem('ecms.prefs')||'{}');if(p.theme==='dark'||(p.theme==='system'&&matchMedia('(prefers-color-scheme: dark)').matches))document.body.setAttribute('tuiTheme','dark')}catch(e){}</script>
```

---

## 3. RTL

**How Taiga detects direction.** It never uses CDK `Directionality` (0 references in any package). RTL comes from the DOM `dir` attribute:
- **CSS:** `@taiga-ui/styles` sets `[dir='rtl'] { --tui-inline-start: right; --tui-inline-end: left; --tui-inline: -1 }`, and components use logical properties.
- **JS positioning:** the dropdown (`getAlign`), hint (`adjust`), input-chip and range check `el.matches('[dir="rtl"] :scope')` every time they position.

**What you need to do.** Your `I18nService` already sets `<html dir>`, so live switching works with no provider. Keep the CDK `Directionality` sync for `cdkDrag`.

**Known gaps and caveats:**
- **Icon mirroring is manual.** This applies to Material Symbols `arrow_*`/`chevron_*` and to Lucide icons. Add `[dir='rtl'] .flip-rtl { transform: scaleX(-1) }`, or use `scaleX(var(--tui-inline))` as the RTL docs show.
- **Dropdown, hint and segmented RTL bugs** were fixed in 2025–2026 (issues #11169–#11185, #11661, #13550, #14345, #14377). Stay on ≥ 5.26.
- **Phone and number inputs.** `InputPhone`/`InputNumber` have no RTL-specific logic. Put `dir="ltr"` on phone inputs. Test caret behaviour with an Arabic postfix such as `' ج.م'` **(unverified)**.
- **Arabic-Indic digits** (your `numerals='arab'` setting) in Maskito-masked inputs: **unverified**. Assume Latin digits in inputs.
- **One open issue:** Slider with vertical writing-mode (#13285). Not relevant to you.

---

## 4. i18n

**Arabic is included.** `@taiga-ui/i18n@5.26.0` exports 23 languages: arabic, belarusian, chinese, dutch, english, french, german, greek, hebrew, italian, japanese, kazakh, korean, lithuanian, malay, polish, portuguese, russian, spanish, tajik, turkish, ukrainian, vietnamese.

`TUI_ARABIC_LANGUAGE` covers core, kit, layout, addon-table, addon-commerce and countries, and uses يناير…ديسمبر month names.

**Switching at runtime.** `TUI_LANGUAGE` is `InjectionToken<Signal<TuiLanguage>>`, and every consumer reads it through `computed()`. The `computed` factory in §1.3 therefore switches live with `I18nService.lang()`.
- I don't recommend `tuiLanguageSwitcher`/`TuiLanguageSwitcherService`. They keep a separate `localStorage['tuiLanguage']` and lazy-load chunks.

**Partial override** (the app's wording, `docs/ARABIC-STYLE.md`; type `TuiLanguage` is flat):

```ts
const TUI_AR: TuiLanguage = {
  ...TUI_ARABIC_LANGUAGE,
  nothingFoundMessage: 'لا توجد نتائج',
  inputFileTexts: { ...TUI_ARABIC_LANGUAGE.inputFileTexts, drop: 'اسحب الملف هنا' },
};
```

---

## 5. Component mapping

Unless noted, `core` = `@taiga-ui/core`, `kit` = `@taiga-ui/kit`, `layout` = `@taiga-ui/layout`.

| Material | Taiga v5 (selector · import) |
|---|---|
| mat-form-field + label + error | `tui-textfield` + `label[tuiLabel]` + `input[tuiInput]` · `TuiInput` (core); `tui-error[formControlName]` · `TuiError` (core) |
| mat-hint | No built-in equivalent. Use a styled `<small>` under the field, or `tui-icon[tuiTooltip]` inside it (`TuiTooltip`, kit) |
| mat-select | `input[tuiSelect]` or `select[tuiSelect]` (native) · `TuiSelect`, `TuiChevron` (kit) + `TuiDataList` (core) |
| select with search | `input[tuiComboBox]` + `tuiFilterByInput` · `TuiComboBox`, `TuiDataListWrapper` (kit), `TuiFilterByInputPipe` (core) |
| mat-select multiple | `tui-textfield[multi]` + `input[tuiInputChip][tuiSelectLike]` + `[tuiMultiSelectGroup]` · `TuiInputChip`, `TuiMultiSelect` (kit), `TuiSelectLike` (core) |
| mat-autocomplete | `input[tuiComboBox]` (strict by default) |
| mat-datepicker | `input[tuiInputDate]` + `<tui-calendar *tuiDropdown/>` · `TuiInputDate` (kit) |
| time | `input[tuiInputTime]` · `TuiInputTime` (kit) |
| number / money | `input[tuiInputNumber]` with `[prefix]`/`[postfix]`/`[min]`/`[step]` · `TuiInputNumber` (kit), `TuiNumberFormat` (core) |
| phone | `input[tuiInputPhone][mask]` · `TuiInputPhone` (kit); or `[maskito]` · `MaskitoDirective` (`@maskito/angular`) |
| mat-checkbox / mat-slide-toggle / mat-radio | `input[type=checkbox][tuiCheckbox]` (core) / `input[type=checkbox][tuiSwitch]` (`TuiSwitch`, kit) / `input[type=radio][tuiRadio]` (core) |
| mat-button-toggle-group | `tui-segmented` · `TuiSegmented` (kit). Multi-select: `label[tuiChip]` with checkboxes |
| mat-tab-group | `tui-tabs` + `button[tuiTab]` or `a[tuiTab][routerLink][routerLinkActive]` · `TuiTabs` (kit). Navigation only, no content container |
| mat-stepper | `tui-stepper` + `button[tuiStep][stepState]` · `TuiStepper` (kit). Navigation only, no linear validation |
| MatDialog | `TuiDialogService` / `tuiDialog()` (core) + `injectContext` (`@taiga-ui/polymorpheus`); confirm: `TUI_CONFIRM` (kit) |
| MatSnackBar | `TuiNotificationService` (core, `role="alert"`); `TuiToastService` (kit, `role="status"`) |
| mat-menu | `[tuiDropdown]` + `[(tuiDropdownOpen)]` + `tui-data-list` / `button[tuiOption]` · `TuiDropdown`, `TuiDataList` (core) |
| MatBottomSheet | `TuiSheetDialogService` or `TuiResponsiveDialogService` (`@taiga-ui/addon-mobile`). `tui-bottom-sheet` is non-modal |
| mat-chips | `[tuiChip]` (kit). Tag entry: `TuiInputChip` |
| badge / status | `[tuiBadge]` + `[tuiStatus]` · `TuiBadge`, `TuiStatus` (kit) |
| progress bar / spinner | `progress[tuiProgressBar]` · `TuiProgress` (kit); `tui-loader` · `TuiLoader` (core) |
| skeleton / avatar | `[tuiSkeleton]` · `TuiSkeleton`; `[tuiAvatar]` + `tuiInitials` · `TuiAvatar`, `TuiInitialsPipe` (all kit) |
| mat-sidenav shell | `TuiNavigation` (layout): `header[tuiNavigationHeader]`, `aside[tuiNavigationAside]`, `[tuiAsideItem]`, `tui-aside-group`, `main[tuiNavigationMain]`, `[tuiNavigationDrawer]`. Side sheet: `tui-drawer` (kit) |
| table, sort, paginator | `table[tuiTable]`, `th[tuiTh][tuiSortable]`, `[tuiSortBy]`/`(tuiSortChange)`, `tui-table-pagination` · `TuiTable`, `TuiTablePagination` (`@taiga-ui/addon-table`); standalone `tui-pagination` · `TuiPagination` (kit) |
| file input | `label[tuiInputFiles]` > `input[tuiInputFiles]`, `tui-files`/`tui-file` · `TuiFiles` (kit) |
| matTooltip | `[tuiHint]` + `tuiHintDirection` · `TuiHint` (core) |
| mat-icon-button | `button[tuiIconButton][iconStart]`. The text content is the accessible label and is visually hidden |
| loading button | `[tuiButton][loading]` · `TuiButtonLoading` (kit) |
| cdkDrag field picker | Keep CDK, or use `tui-reorder [(items)] [(enabled)]` · `TuiReorder` (addon-table), which already does reorder plus show/hide |

### Snippets

**Text field with label and error**

```html
<tui-textfield>
  <label tuiLabel>{{ i18n.t('student.name') }}</label>
  <input tuiInput formControlName="name" data-testid="student-name" />
</tui-textfield>
<tui-error formControlName="name" />   <!-- [order]="['required','minlength']" picks priority -->
```

**Select with an id value** (an option's `[value]` can be any type; `stringify` labels it)

```html
<tui-textfield tuiChevron [stringify]="centerName">
  <label tuiLabel>المركز</label>
  <input tuiSelect formControlName="centerId" />
  <tui-data-list *tuiDropdown>
    @for (c of centers(); track c.id) { <button tuiOption [value]="c.id">{{ c.name }}</button> }
  </tui-data-list>
</tui-textfield>
```
```ts
centerName: TuiStringHandler<number> = (id) => this.centers().find((c) => c.id === id)?.name ?? '';
```

**Searchable select** (the value is the object; map to the id if the form needs an id)

```html
<tui-textfield tuiChevron [stringify]="byName" [identityMatcher]="byId">
  <input tuiComboBox formControlName="subject" />
  <tui-data-list-wrapper *tuiDropdown [items]="subjects() | tuiFilterByInput" />
</tui-textfield>
```

**Multi-select**

```html
<tui-textfield multi tuiChevron [stringify]="byName" [identityMatcher]="byId">
  <label tuiLabel>المجموعات</label>
  <input tuiInputChip tuiSelectLike formControlName="groups" />
  <tui-input-chip *tuiItem />
  <tui-data-list-wrapper *tuiDropdown tuiMultiSelectGroup [items]="groups()" />
</tui-textfield>
```
For a searchable version, drop `tuiSelectLike` and use `[items]="groups() | tuiHideSelected | tuiFilterByInput"`.

**many2one with server search (`name_search`)**

```ts
readonly q = signal('');
readonly opts = toSignal(toObservable(this.q).pipe(debounceTime(250), distinctUntilChanged(),
  switchMap((s) => (s.length < 2 ? of([]) : this.api.nameSearch(this.model(), s)))), { initialValue: [] });
byName = (r: Ref) => r.name;
byId = (a: Ref, b: Ref) => a.id === b.id;
```
```html
<tui-textfield tuiChevron [stringify]="byName" [identityMatcher]="byId">
  <label tuiLabel>{{ label() }}</label>
  <input tuiComboBox formControlName="partner" (input)="q.set($any($event.target).value)" />
  <tui-data-list-wrapper *tuiDropdown [items]="opts()" [emptyContent]="i18n.t('common.noResults')" />
</tui-textfield>
```
The docs skip the request once a value is picked (`filter(() => !this.value)`). Odoo sends `false` for empty values, so guard for it in a transformer.

**Date** (control stays `FormControl<string|null>` via the root transformer)

```html
<tui-textfield>
  <label tuiLabel>تاريخ الميلاد</label>
  <input tuiInputDate formControlName="birthDate" [max]="today" />   <!-- min/max are TuiDay -->
  <tui-calendar *tuiDropdown />
</tui-textfield>
```

**Time and money**

```html
<tui-textfield><input tuiInputTime formControlName="startsAt" /></tui-textfield>
<tui-textfield>
  <label tuiLabel>الرسوم</label>
  <input tuiInputNumber formControlName="fee" [min]="0" postfix=" ج.م" [tuiNumberFormat]="{ precision: 2 }" />
</tui-textfield>
```

**Phone** — `tuiInputPhone` stores `+201012345678`:

```html
<tui-textfield>
  <label tuiLabel>الموبايل</label>
  <input tuiInputPhone mask="+20 ## #### ####" formControlName="mobile" dir="ltr" autocomplete="tel" />
</tui-textfield>
```
To store the local `01…` form instead, either add `tuiInputPhoneOptionsProvider({ valueTransformer })`, or use:
`<input tuiInput [maskito]="{ mask: [/0/, /1/, /[0125]/, ...Array(8).fill(/\d/)] }" …>` with `Validators.pattern(/^01[0125]\d{8}$/)`.

**Checkbox, switch, radio, segmented**

```html
<label tuiLabel><input tuiCheckbox type="checkbox" formControlName="active" /> نشط</label>
<label tuiLabel><input tuiSwitch type="checkbox" formControlName="notify" /> إشعارات</label>
<label tuiLabel><input tuiRadio type="radio" formControlName="gender" value="m" /> ذكر</label>
<tui-segmented>  <!-- radios inside are auto-hidden (docs "Content" example); formControlName usage (unverified) -->
  <label><input type="radio" formControlName="view" value="list" /> قائمة</label>
  <label><input type="radio" formControlName="view" value="grid" /> شبكة</label>
</tui-segmented>
```

**Tabs and stepper** (`activeItemIndex` is a model signal)

```html
<tui-tabs [(activeItemIndex)]="tab">
  <button tuiTab type="button">البيانات</button>
  <button tuiTab type="button">المدفوعات</button>
</tui-tabs>
@switch (tab()) { @case (0) { … } @case (1) { … } }

<tui-stepper [(activeItemIndex)]="step">
  <button tuiStep [stepState]="fileOk() ? 'pass' : 'normal'">الملف</button>
  <button tuiStep [disabled]="!fileOk()">المطابقة</button>
  <button tuiStep [disabled]="!mapOk()">المراجعة</button>
</tui-stepper>
@switch (step()) { … }
```

**Dialog** (replaces MatDialog: typed data in, result out)

```ts
@Component({ imports: [TuiButton], template: `…
  <footer>
    <button tuiButton appearance="secondary" (click)="ctx.$implicit.complete()">إلغاء</button>
    <button tuiButton (click)="ctx.completeWith(form.getRawValue())">حفظ</button>
  </footer>` })
export class EditStudentDialog {
  readonly ctx = injectContext<TuiDialogContext<StudentDto, { id: number }>>();  // ctx.data.id
}

// opener: field initializer (needs injection context); uses the caller's injector
private readonly editStudent = tuiDialog(EditStudentDialog, { size: 'l', dismissible: false });
async edit(id: number) {
  const saved = await firstValueFrom(this.editStudent({ id }), { defaultValue: null }); // dismiss = complete without a value
}

// confirm
this.dialogs.open<boolean>(TUI_CONFIRM, { label: 'حذف؟', size: 's',
  data: { content: '…', yes: 'حذف', no: 'إلغاء', appearance: 'primary-destructive' } });
```
`tuiDialog` options are fixed when the field is created. For a label that follows the current language, call `inject(TuiDialogService).open(new PolymorpheusComponent(C, injector), { label: i18n.t(...), data })`.

**Notifications and toasts** (both return cold observables, so you must subscribe)

```ts
inject(TuiNotificationService).open(i18n.t('saved'), { appearance: 'positive', autoClose: 3000 }).subscribe();
// appearances: info | positive | negative | warning | neutral; position block 'start', inline 'end'
inject(TuiToastService).open('تم الحفظ').subscribe();   // bottom-centre, snackbar-like, autoClose 5000
```

**Menu**

```html
<button tuiIconButton appearance="flat" iconStart="@font.more_vert" [tuiDropdown]="menu" [(tuiDropdownOpen)]="open">المزيد</button>
<ng-template #menu let-close>
  <tui-data-list>
    <button tuiOption iconStart="@font.edit" (click)="edit(); close()">تعديل</button>
  </tui-data-list>
</ng-template>
```

**Mobile sheet**
- Call `inject(TuiSheetDialogService).open(new PolymorpheusComponent(FilterPanel, injector), { label: 'تصفية', data })`.
- Or add `providers: [{ provide: TuiDialogService, useExisting: TuiResponsiveDialogService }]` so `tuiDialog()` becomes a sheet on mobile. "Mobile" here is detected from the user agent (`WA_IS_MOBILE`), not the viewport width.

**Chips, badges, status, loading states**

```html
<span tuiChip appearance="info">رياضيات <button tuiIconButton iconStart="@font.close" size="xs" (click.stop)="remove()">حذف</button></span>
<span tuiBadge tuiStatus appearance="positive">مدفوع</span>
<progress tuiProgressBar max="100" [value]="pct()"></progress>   <!-- omit value for indeterminate -->
<tui-loader [loading]="busy()" [overlay]="true">…</tui-loader>
<span [tuiSkeleton]="loading()">…</span>
<span tuiAvatar size="s">{{ name | tuiInitials }}</span>
<button tuiButton [loading]="saving()" type="submit">حفظ</button>
<button tuiIconButton iconStart="@font.delete" [tuiHint]="i18n.t('delete')">حذف</button>
```

**Shell** (header and aside backgrounds come from `--tui-theme-color`; `tuiAsideItem` gets `RouterLinkActive` automatically)

```html
<header tuiNavigationHeader>
  <button tuiIconButton tuiNavigationDrawer iconStart="@font.menu" [(open)]="drawer">القائمة
    <tui-data-list>…</tui-data-list></button>
  <span tuiNavigationLogo><img src="logo.svg" alt="" /></span>
  <hr />
  <button tuiIconButton iconStart="@font.translate" (click)="i18n.toggle()">EN</button>
</header>
<div class="shell">
  <aside [tuiNavigationAside]="expanded()">
    <a tuiAsideItem iconStart="@font.school" routerLink="/students">الطلاب</a>
    <tui-aside-group>
      <button tuiAsideItem tuiChevron iconStart="@font.settings">الإعدادات
        <ng-template><a tuiAsideItem routerLink="/settings/users">المستخدمون</a></ng-template>
      </button>
    </tui-aside-group>
    <footer><button tuiAsideItem iconStart="@font.dock_to_right" (click)="expanded.update((v) => !v)">طي</button></footer>
  </aside>
  <main tuiNavigationMain><router-outlet /></main>
</div>
```
How the aside behaves on mobile is **unverified**. Test it, and fall back to `tui-drawer *tuiPopup` if needed.

**Table with server sort and paging** (works on your native `<table>`, so migration is mostly adding attributes)

```html
<table tuiTable [columns]="cols" [tuiSortBy]="sortKey()" [direction]="sortDir()" (tuiSortChange)="onSort($event)">
  <thead><tr tuiThGroup>
    <th *tuiHead="'name'" tuiTh tuiSortable>الاسم</th>
    <th *tuiHead="'balance'" tuiTh tuiSortable>الرصيد</th>
  </tr></thead>
  <tbody tuiTbody [data]="rows()">
    @for (r of rows(); track r.id) {
      <tr tuiTr><td *tuiCell="'name'" tuiTd>{{ r.name }}</td><td *tuiCell="'balance'" tuiTd>{{ r.balance }}</td></tr>
    }
  </tbody>
</table>
<tui-table-pagination [total]="total()" [page]="page()" [size]="size()" (paginationChange)="onPage($event)" />
```
`TuiSortChange` is `{sortKey, sortDirection: 1 | -1}`. For client-side sorting, use the `tuiTableSort` pipe instead. Keep plain native tables wherever the current styling is heavily customised.

**Files**

```html
<label tuiInputFiles><input tuiInputFiles accept=".xlsx,.csv" formControlName="file" /></label>
<tui-files>@if (form.value.file; as f) { <tui-file [file]="f" (remove)="clearFile()" /> }</tui-files>
```

---

## 6. Pitfalls

**Zoneless and change detection.**
- The components are signal and OnPush based, and the event plugins include `.zoneless` modifiers.
- Recent NG0953 "output after destroy" fixes landed in 5.21+ (#14921, #14949), so stay on ≥ 5.26.

**Value accessors and validation.**
- `input[tuiSelect]`, `tuiComboBox`, `tuiInputDate` and the others extend `TuiControl`, a value accessor that takes priority over `DefaultValueAccessor`.
- Typed forms: the Select value is whatever the option's `[value]` is. ComboBox values are objects.
- Signal Forms are supported through `tui-error[formField]`.

**Portals and services.**
- Dialogs, alerts and toasts are **cold observables**: nothing opens until you subscribe, and unsubscribing closes them. `takeUntilDestroyed` will close a dialog when its opener is destroyed.
- `TuiDialogService.open()` builds content with the root injector. Use `tuiDialog()` or `new PolymorpheusComponent(C, injector)` so the dialog can see component-scoped providers.
- `provideTaiga()` with no `mode` follows the OS theme, and `scrollbars: 'custom'` adds `tui-zero-scrollbar` to `<html>`. Pass `{ scrollbars: 'native' }` if custom scrollbars clash with sticky tables. `fontScaling` (default on) follows OS text size; turn it off for fixed admin density.

**v4 → v5 changes that break old tutorials:**
- Animations: `provideAnimations()` / `@angular/animations` → not needed.
- Event plugins: `NG_EVENT_PLUGINS` → included in `provideTaiga()`.
- Theme stylesheet: `@taiga-ui/core/styles/taiga-ui-theme.less` → `@taiga-ui/styles/taiga-ui-theme.less`.
- Text input: `input[tuiTextfield]` → `input[tuiInput]`.
- Alerts: `TuiAlertService` is now an abstract base → use `TuiNotificationService`.
- Overlays: dialog, dropdown, hint and alert now live under `@taiga-ui/core/portals/*` (still re-exported from `@taiga-ui/core`).
- Dark mode: built in via `TUI_DARK_MODE`.
- `@taiga-ui/legacy` 5.26 no longer has `tui-input`, `tui-select`, `tui-input-date` and friends. It only keeps `tui-dialog-legacy`, `tui-mobile-dialog`, carousel and pdf-viewer.
- v5 requires Angular ≥ 19.

**Bundle size.**
- Every entry point is `sideEffects: false`. Deep imports (`@taiga-ui/i18n/languages/arabic`) avoid pulling every language into the graph.
- Lucide icons load as assets on demand. Don't bulk-register them with `tuiIconsProvider`.
- Skip `taiga-ui-fonts.less` and the mobile less.
- Re-check the 1.5 MB initial-bundle warning budget after migrating. I didn't measure it.

**Playwright.**
- Attributes on native hosts pass through, so put `data-testid` on the `<input>`, not on `tui-textfield`.
- Overlays render under `tui-root > tui-popups`, so locate them from `page`:
  - options: `getByRole('option')` inside `role="listbox"`
  - dialogs: `getByRole('dialog')` (`aria-modal`)
  - notifications: `role="alert"`; toasts: `role="status"`
- `tuiSelect` is select-like: click it to open; `fill()` doesn't work on it.
- Masked inputs (date, phone, number): use `pressSequentially` if `fill()` doesn't trigger formatting **(unverified)**.
- Set `use.contextOptions.reducedMotion: 'reduce'` (Taiga's recommendation).
- Only three `mat-select`/`mat-autocomplete` references in `e2e/` need rewriting.

### Critical files for implementation
- /mnt/D/tadrebliveECMS-Pro/apps/web/angular.json
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/app/app.config.ts
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/styles.scss (and /mnt/D/tadrebliveECMS-Pro/apps/web/src/styles/_theme.scss)
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/app/core/i18n/i18n.service.ts
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/app/core/theme/theme.service.ts
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/app/core/layout/shell.ts
- /mnt/D/tadrebliveECMS-Pro/apps/web/src/index.html