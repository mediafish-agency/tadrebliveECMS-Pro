# shared/ui (OWNER: F2)
Reusable widgets. Form controls are ControlValueAccessors usable with formControlName/[formControl]:
- `<ecms-phone-input>` value = E.164 string (+201XXXXXXXXX) | null; displays `010 1234 5678`; accepts Arabic digits/+20/0020. Input `[allowLandline]`.
- `<ecms-nid-input>` value = 14-digit string | null; output `(parsed)` NationalIdInfo when valid.
- `<ecms-money-input>` value = number | null (EGP).
- `<ecms-m2o-autocomplete [model]="'group'" [domain]="…">` value = id number | null; output `(picked)` M2O. Uses name_search.
- `<ecms-status-badge [value] [options]>`, `<ecms-empty-state icon title message>` (+ projected actions), `<ecms-kpi-card label value icon tone hint>`, `<ecms-file-drop accept (file)>`.
