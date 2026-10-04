import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { isValidNationalId, normalizeEgMobile, normalizeEgPhone, type FieldDef } from '@ecms/shared';
import { TIME24_RE } from './time12';

const empty = (v: unknown) => v === null || v === undefined || v === '';

/** Egyptian mobile (01[0125] + 8 digits). Error key: phone_eg */
export const egMobileValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || normalizeEgMobile(c.value) ? null : { phone_eg: true };

/** Egyptian mobile or landline. Error key: phone_eg */
export const egPhoneValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || normalizeEgPhone(c.value) ? null : { phone_eg: true };

/** Egyptian national ID (14 digits, century, date, governorate). Error key: nid_eg */
export const egNidValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || isValidNationalId(c.value) ? null : { nid_eg: true };

/** A time of day 'HH:mm' (24h; the API's 'HH:mm:ss' passes), e.g. from <ecms-time-input>. Error key: time */
export const time24Validator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || TIME24_RE.test(String(c.value)) ? null : { time: true };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
export const emailValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || EMAIL_RE.test(String(c.value).trim()) ? null : { email: true };

/** Required that also rejects empty arrays (tags) and whitespace-only strings. */
export const requiredValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null => {
  const v = c.value as unknown;
  if (empty(v) || (typeof v === 'string' && !v.trim()) || (Array.isArray(v) && !v.length)) return { required: true };
  return null;
};

/** Validators derived from a registry field definition. */
export function validatorsFor(f: FieldDef): ValidatorFn[] {
  const out: ValidatorFn[] = [];
  if (f.required && f.type !== 'bool') out.push(requiredValidator);
  const v = f.validator ?? (f.type === 'nid' ? 'egNid' : f.type === 'email' ? 'email' : f.type === 'phone' ? 'egPhone' : undefined);
  if (v === 'egMobile') out.push(egMobileValidator);
  else if (v === 'egPhone') out.push(egPhoneValidator);
  else if (v === 'egNid') out.push(egNidValidator);
  else if (v === 'email') out.push(emailValidator);
  if (f.type === 'time') out.push(time24Validator);
  if (f.maxLen) {
    const max = f.maxLen;
    out.push((c) => (typeof c.value === 'string' && c.value.length > max ? { maxlength: { requiredLength: max } } : null));
  }
  if (f.min !== undefined) {
    const min = f.min;
    out.push((c) => (typeof c.value === 'number' && c.value < min ? { min: { min } } : null));
  }
  if (f.max !== undefined) {
    const max = f.max;
    out.push((c) => (typeof c.value === 'number' && c.value > max ? { max: { max } } : null));
  }
  return out;
}
