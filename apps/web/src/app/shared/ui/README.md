# shared/ui (OWNER: F2)
Reusable widgets (standalone, OnPush). Import from `shared/ui` (barrel `index.ts`) or the file directly.

Form controls are ControlValueAccessors usable with `formControlName` / `[formControl]`. Each renders its own
`<mat-form-field appearance="outline">` (inputs `label`, `hint`, `required`, `testId`) and shows the OUTER control's errors
(Arabic messages from `shared/forms/errors.ts`). They add their own validator to the outer control.

| Selector | File / class | Value | Extras |
|---|---|---|---|
| `<ecms-phone-input>` | `phone-input.ts` `PhoneInput` | E.164 `+201XXXXXXXXX` \| partial digits while typing \| null | `[allowLandline]`; displays `010 1234 5678`; Arabic digits, `+20`/`0020` paste; dir=ltr |
| `<ecms-nid-input>` | `nid-input.ts` `NidInput` | 14-digit string \| null | `(parsed)` → `NationalIdInfo` (birthdate, gender, governorate) |
| `<ecms-money-input>` | `money-input.ts` `MoneyInput` | number \| null (EGP) | ج.م / EGP suffix, Arabic digits |
| `<ecms-m2o-autocomplete model="group" [domain]>` | `m2o-autocomplete.ts` `M2oAutocomplete` | id \| null | name_search (250 ms debounce), clear button, `[initial]` M2O display, `(picked)` M2O \| null |

Display widgets:
- `<ecms-status-badge [value] [options]>` — pill colored by the registry option color.
- `<ecms-empty-state icon title message>` + projected action buttons.
- `<ecms-kpi-card label value icon tone hint>` — `value=null` shows a skeleton; projected content under the hint.
- `<ecms-file-drop accept=".xlsx,.csv" [maxSizeMb]="5" [testId] (file)>` — drag & drop / click / keyboard.
- `ConfirmService.ask({title, message, danger})` → `Promise<boolean>`.
- `useSymbolIcons()` — call in a component constructor so `<mat-icon>` uses Material Symbols Rounded.

Validators for your own controls: `shared/forms/validators.ts` (`egMobileValidator`, `egPhoneValidator`, `egNidValidator`,
`emailValidator`, `validatorsFor(fieldDef)`), messages: `shared/forms/errors.ts` `errorText(errors, i18n)`.
