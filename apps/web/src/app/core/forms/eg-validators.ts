import type { AbstractControl, ValidationErrors, ValidatorFn } from '@angular/forms';
import { SLUG_RE, normalizeEgMobile, normalizeEgPhone, toLatinDigits } from '@ecms/shared';

const empty = (v: unknown) => v === null || v === undefined || String(v).trim() === '';

/** Egyptian mobile (010/011/012/015, Arabic digits, +20/0020 accepted). Error key: `phone_eg`. */
export const egMobileValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || normalizeEgMobile(c.value) ? null : { phone_eg: true };

/** Egyptian mobile or landline. Error key: `phone_eg`. */
export const egPhoneValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || normalizeEgPhone(c.value) ? null : { phone_eg: true };

/** Center slug: lowercase latin, digits and dashes, 3–31 chars, starts with a letter. Error key: `slug`. */
export const slugValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || SLUG_RE.test(String(c.value)) ? null : { slug: true };

/** Domain name like `center.example.com`. Error key: `domain`. */
export const DOMAIN_RE = /^(?=.{4,253}$)(?!-)([a-z0-9-]{1,63}\.)+[a-z]{2,63}$/;
export const domainValidator: ValidatorFn = (c: AbstractControl): ValidationErrors | null =>
  empty(c.value) || DOMAIN_RE.test(cleanDomain(String(c.value))) ? null : { domain: true };

/** Lowercase, strip scheme/path/trailing dot from a typed domain. */
export function cleanDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/\.$/, '');
}

/** Phone input → E.164 (or null when empty/invalid). */
export function toE164(raw: unknown, allowLandline = false): string | null {
  if (empty(raw)) return null;
  return allowLandline ? normalizeEgPhone(raw) : normalizeEgMobile(raw);
}

/** Arabic-Indic → Latin digits + trim (login ids, codes). */
export function cleanDigits(raw: string): string {
  return toLatinDigits(raw).trim();
}

/** Turn an English (or transliterated) name into a slug candidate. */
export function slugify(name: string): string {
  return name
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .replace(/^[^a-z]+/, '')
    .slice(0, 31)
    .replace(/-+$/, '');
}
