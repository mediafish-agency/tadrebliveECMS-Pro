import '@angular/compiler'; // JIT for the partially compiled Angular packages (otp-input is a component file)
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SAAS_ERROR_CODES } from '@ecms/shared';
import { otpDigits, secondsUntil } from './otp-input';
import { HttpErrorResponse } from '@angular/common/http';
import { deliveryFailure, retryAfterSec, signupError } from './signup-errors';

const I18N = resolve(__dirname, '../../../../public/i18n');
const load = (scope: string, lang: string) => JSON.parse(readFileSync(resolve(I18N, scope, `${lang}.json`), 'utf8')) as Record<string, unknown>;

/** Every leaf key of a translation file (`a.b.c`). */
function keys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([k, v]) => (v && typeof v === 'object' ? keys(v as Record<string, unknown>, `${prefix}${k}.`) : [`${prefix}${k}`]));
}
const get = (obj: Record<string, unknown>, path: string): unknown => path.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], obj);

const err = (status: number, error: unknown = null) => ({ status, error });

describe('signupError: the message of a failed call', () => {
  it('every commerce code has its own key', () => {
    for (const code of SAAS_ERROR_CODES) {
      if (code === 'otp_invalid') continue;
      expect(signupError(err(400, { code }))).toEqual({ key: `signup.errors.${code}`, code });
    }
  });

  it('a wrong code says how many attempts are left when the API tells', () => {
    expect(signupError(err(422, { code: 'otp_invalid', details: { attemptsLeft: 2 } }))).toEqual({
      key: 'signup.errors.otp_invalid_left', params: { n: 2 }, code: 'otp_invalid',
    });
    expect(signupError(err(422, { code: 'otp_invalid' }))).toEqual({ key: 'signup.errors.otp_invalid', code: 'otp_invalid' });
  });

  it('one trial per phone: signup_bad_state with reason trial_used has its own text', () => {
    expect(signupError(err(409, { code: 'signup_bad_state', details: { reason: 'trial_used' } }))).toEqual({
      key: 'signup.errors.trial_used', code: 'signup_bad_state',
    });
    expect(signupError(err(409, { code: 'signup_bad_state', details: { reason: 'other' } }))).toEqual({
      key: 'signup.errors.signup_bad_state', code: 'signup_bad_state',
    });
  });

  it('no known code: network, rate limit, validation, anything else', () => {
    expect(signupError(err(0))).toEqual({ key: 'signup.errors.network', code: null });
    expect(signupError(err(429))).toEqual({ key: 'signup.errors.signup_rate_limited', code: null });
    expect(signupError(err(422, { code: 'too_long' }))).toEqual({ key: 'signup.errors.validation', code: null });
    expect(signupError(err(500))).toEqual({ key: 'signup.errors.generic', code: null });
    expect(signupError(new Error('boom'))).toEqual({ key: 'signup.errors.generic', code: null });
    expect(signupError(null)).toEqual({ key: 'signup.errors.generic', code: null });
  });
});

describe('the signup and subscription translation files', () => {
  for (const scope of ['signup', 'subscription']) {
    it(`${scope}: Arabic and English have the same keys, none empty`, () => {
      const ar = load(scope, 'ar');
      const en = load(scope, 'en');
      expect(keys(ar).sort()).toEqual(keys(en).sort());
      for (const k of keys(ar)) {
        expect(String(get(ar, k)).trim(), `ar ${k}`).not.toBe('');
        expect(String(get(en, k)).trim(), `en ${k}`).not.toBe('');
      }
    });
  }

  it('signup: every SAAS_ERROR_CODES entry and every key signupError() can return has a text', () => {
    const ar = load('signup', 'ar');
    for (const code of [...SAAS_ERROR_CODES, 'otp_invalid_left', 'trial_used', 'network', 'validation', 'generic']) {
      expect(typeof get(ar, `errors.${code}`), code).toBe('string');
    }
  });

  it('placeholders match between the languages', () => {
    for (const scope of ['signup', 'subscription']) {
      const ar = load(scope, 'ar');
      const en = load(scope, 'en');
      for (const k of keys(ar)) {
        const vars = (s: unknown) => [...String(s).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();
        expect(vars(get(en, k)), `${scope}.${k}`).toEqual(vars(get(ar, k)));
      }
    }
  });
});

describe('the code field helpers', () => {
  it('otpDigits keeps six Latin digits from anything typed, pasted or autofilled', () => {
    expect(otpDigits('123456')).toBe('123456');
    expect(otpDigits('١٢٣ ٤٥٦')).toBe('123456');
    expect(otpDigits('Your code: 987-654 (valid 5 min)')).toBe('987654');
    expect(otpDigits('12345678')).toBe('123456');
    expect(otpDigits('abc')).toBe('');
  });

  it('secondsUntil counts down whole seconds and never goes below 0', () => {
    expect(secondsUntil(61_000, 1_000)).toBe(60);
    expect(secondsUntil(1_500, 1_000)).toBe(1);
    expect(secondsUntil(1_000, 5_000)).toBe(0);
  });
});

describe('deliveryFailure / retryAfterSec: the details of two refused sends', () => {
  const err = (status: number, code: string, details?: Record<string, unknown>) => new HttpErrorResponse({ status, error: { statusCode: status, code, details } });
  it('502 otp_delivery_failed of step 1 carries the signup to go on with', () => {
    expect(deliveryFailure(err(502, 'otp_delivery_failed', { signupId: 'u-1', resendAfterSec: 45 }))).toEqual({ signupId: 'u-1', resendAfterSec: 45 });
    expect(deliveryFailure(err(502, 'otp_delivery_failed', { signupId: 'u-1' }))).toEqual({ signupId: 'u-1', resendAfterSec: 60 });
    expect(deliveryFailure(err(502, 'otp_delivery_failed'))).toBeNull(); // a resend's failure: no signup in it
    expect(deliveryFailure(err(503, 'otp_not_configured', { signupId: 'u-1' }))).toBeNull();
    expect(deliveryFailure(new Error('x'))).toBeNull();
  });
  it('otp_resend_too_soon: the seconds the API still wants', () => {
    expect(retryAfterSec(err(429, 'otp_resend_too_soon', { retryAfterSec: 19.2 }))).toBe(20);
    expect(retryAfterSec(err(429, 'otp_resend_too_soon'))).toBeNull();
    expect(retryAfterSec(null)).toBeNull();
  });
});
