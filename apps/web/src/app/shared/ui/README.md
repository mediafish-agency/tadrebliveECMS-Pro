# shared/ui (OWNER: F2)
Reusable widgets on Taiga UI 5 (standalone, OnPush), styled with the "Signal" tokens (docs/DESIGN.md).
Import from `shared/ui` (barrel `index.ts`) or the file directly.

Form controls are ControlValueAccessors usable with `formControlName` / `[formControl]`. Each renders its own
`<tui-textfield>` (inputs `label`, `hint`, `required`, `testId`), shows the OUTER control's errors in a `<tui-error>`
once the control is touched (messages from `shared/forms/errors.ts`), and adds its own validator to the outer control.
`testId` lands on the native `<input>`. Arabic-Indic digits typed or pasted are converted to Latin digits before the
Taiga/Maskito masks see them (`shared/forms/latin-digits.ts`).

| Selector | File / class | Value | Extras |
|---|---|---|---|
| `<ecms-phone-input>` | `phone-input.ts` `PhoneInput` | E.164 `+201XXXXXXXXX` \| partial digits while typing \| null | Maskito EG mask (`EG_MOBILE_MASK`, `EG_PHONE_MASK` with `[allowLandline]`), shows `010 1234 5678`; `+20`/`0020` paste normalized; LTR digits |
| `<ecms-nid-input>` | `nid-input.ts` `NidInput` | 14-digit string \| null | `(parsed)` → `NationalIdInfo` (birthdate, gender, governorate); shows the parsed birthdate under the field |
| `<ecms-money-input>` | `money-input.ts` `MoneyInput` | number \| null (EGP) | `tuiInputNumber`, postfix ` ج.م` / ` EGP`, `[min]` (default 0) |
| `<ecms-time-input>` | `time-input.ts` `TimeInput` | `'HH:mm'` (24h) \| the typed text when it is not a time \| null | plain LTR text + ص \| م / AM \| PM toggle, **parse on commit** (blur / Enter / toggle / a·p·ص·م keys → `commitTime12` → `parseTime12`, rules in docs/DESIGN.md «Time parsing»: «1430» = 14:30, «130» = 1:30, «16» = 16:00, «4 م» = 16:00, 01–12 keep the toggle); no mask, the text is never rewritten while focused; ↑/↓ `[step]` minutes; 44×44 toggle options on phones; `[defaultPeriod]` (pm), `[readonly]`, `[showError]`; validator `time24Validator` (key `time`); logic in `shared/forms/time12.ts` |
| `<ecms-m2o-autocomplete model="group" [domain]>` | `m2o-autocomplete.ts` `M2oAutocomplete` | id \| null | `TuiComboBox` fed by name_search (250 ms debounce), cleaner when not required, `[initial]` M2O display, `(picked)` M2O \| null; options carry `TID.m2o.option(i)` |

Display widgets:
- `<ecms-status-badge [value] [options]>` — `TuiBadge` + `TuiStatus` colored by the registry option color (ok/warn/bad/info/muted);
  projected content replaces the automatic label.
- `<ecms-empty-state icon title message>` + projected action buttons.
- `<ecms-kpi-card label value icon tone hint>` — showcase KPI tile: big tabular value, short charcoal accent bar
  (red + red value for `tone="bad"`), `value=null` shows a skeleton; projected content under the hint.
- `<ecms-file-drop accept=".xlsx,.csv" [maxSizeMb]="5" [testId] (file)>` — drag & drop / click / keyboard.
- `<ecms-user-avatar [name] [src] size="xs…xl" tone="soft|ink" [label]>` — a staff user's «الصورة الشخصية» (`src` = the stored
  256 px path; 64 px file up to `s`, 256 px from `m`; lazy `<img>`) with the initials (`initialsOf`, @ecms/shared) as the
  fallback, then a person icon. Decorative unless `label` is set.
- `<ecms-provision-checklist [status]>` — a center's live provisioning steps (`ProvisionStatus`: database → migrations →
  seed → domain) and its error; brings the `platform` translation scope. Used by the console and the signup wizard.
- `ConfirmService.ask({title, message, danger})` → `Promise<boolean>` (re-export of `core/feedback/confirm.dialog`).
- `symbolIcon('graduation-cap')` → `'@tui.graduation-cap'` for `<tui-icon [icon]>` / `[iconStart]` (Lucide line icons, Taiga's `@tui.*` set).

Validators for your own controls: `shared/forms/validators.ts` (`egMobileValidator`, `egPhoneValidator`, `egNidValidator`,
`emailValidator`, `validatorsFor(fieldDef)`), messages: `shared/forms/errors.ts` `errorText(errors, i18n)`.
