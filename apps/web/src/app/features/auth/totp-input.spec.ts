import { describe, expect, it } from 'vitest';
import { cleanTotpInput, isRecoveryCode, isTotpCode, isTotpRequired } from './totp-input';

describe('the code step input (A4)', () => {
  it('keeps six Latin digits; Arabic-Indic and Persian digits are converted, anything else dropped', () => {
    expect(cleanTotpInput('123456')).toBe('123456');
    expect(cleanTotpInput('١٢٣٤٥٦')).toBe('123456');
    expect(cleanTotpInput('۱۲۳ ۴۵۶')).toBe('123456');
    expect(cleanTotpInput('12-34 56')).toBe('123456');
    expect(cleanTotpInput('1234567')).toBe('123456');
    expect(cleanTotpInput('abc')).toBe('');
  });

  it('a complete code is six digits; a recovery code eight letters or digits (dash, spaces and case ignored)', () => {
    expect(isTotpCode('123456')).toBe(true);
    expect(isTotpCode('12345')).toBe(false);
    expect(isTotpCode('12345a')).toBe(false);
    expect(isRecoveryCode('abcd-ef23')).toBe(true);
    expect(isRecoveryCode('ABCD EF23')).toBe(true);
    expect(isRecoveryCode('abcd-ef2')).toBe(false);
    expect(isRecoveryCode('abcd-ef23!')).toBe(false);
  });

  it('401 totp_required (and only that) asks for the second step', () => {
    expect(isTotpRequired({ status: 401, error: { code: 'totp_required' } })).toBe(true);
    expect(isTotpRequired({ status: 401, error: { code: 'invalid_credentials' } })).toBe(false);
    expect(isTotpRequired({ status: 401, error: { code: 'totp_invalid' } })).toBe(false);
    expect(isTotpRequired({ status: 403, error: { code: 'totp_required' } })).toBe(false);
    expect(isTotpRequired({ status: 401, error: null })).toBe(false);
    expect(isTotpRequired(null)).toBe(false);
  });
});
