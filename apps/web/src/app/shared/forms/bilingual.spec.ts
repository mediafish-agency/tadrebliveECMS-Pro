/** The `bilingual` json field's form validator (same rules as the API: @ecms/shared json-widgets.ts). */
import { describe, expect, it } from 'vitest';
import type { AbstractControl, ValidatorFn } from '@angular/forms';
import type { FieldDef } from '@ecms/shared';
import { bilingualValidator, validatorsFor } from './validators';

const NAME: FieldDef = { type: 'json', widget: 'bilingual', required: true, maxLen: 5, label: { ar: 'الاسم', en: 'Name' } };
const run = (validators: ValidatorFn[], value: unknown) =>
  validators.map((v) => v({ value } as AbstractControl)).find((e) => e !== null) ?? null;
const errorsOf = (value: unknown) => run(validatorsFor(NAME), value);

describe('bilingual validator', () => {
  it('requires the Arabic text and limits each language', () => {
    expect(validatorsFor(NAME)).toHaveLength(1); // not the generic required / maxLen (they expect strings)
    expect(errorsOf({ ar: 'باقة', en: '' })).toBeNull();
    expect(errorsOf(null)).toEqual({ required: true });
    expect(errorsOf({ ar: '  ', en: 'Plan' })).toEqual({ required: true });
    expect(errorsOf({ ar: 'باقة', en: 'Professional' })).toEqual({ maxlength: { requiredLength: 5 } });
    expect(errorsOf('x')).toEqual({ invalid: true });
  });
  it('lets an optional field stay empty', () => {
    expect(run([bilingualValidator(false)], null)).toBeNull();
    expect(run([bilingualValidator(false)], { ar: '', en: '' })).toBeNull();
  });
});
