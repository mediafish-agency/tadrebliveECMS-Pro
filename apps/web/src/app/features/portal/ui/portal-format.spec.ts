import '@angular/compiler'; // JIT for the partially compiled Angular packages (no TestBed in these node tests)
import { describe, expect, it } from 'vitest';
import { MARK_RATINGS } from '@ecms/shared';
import { RATING_TONE, initials, monthDate } from '@ecms/client/portal/portal-format';
import { localDigits } from './portal-phone-mask';
import { codeDigits, secondsUntil } from './portal-otp-input';

describe('the portal\'s display helpers', () => {
  it('avatar letters, months', () => {
    expect(initials('أحمد محمد علي')).toBe('أم');
    expect(initials('  Sara ')).toBe('S');
    expect(initials('')).toBe('');
    expect(monthDate('2026-10')).toBe('2026-10-01');
    expect(monthDate('2026-10-05')).toBe('2026-10-05');
  });

  it('the rating colours mirror @ecms/shared MARK_RATINGS', () => {
    expect(RATING_TONE).toEqual(Object.fromEntries(MARK_RATINGS.map((r) => [r.key, r.color])));
  });

  it('the mobile field reads any Egyptian format and Arabic digits', () => {
    expect(localDigits('+201012345678')).toBe('01012345678');
    expect(localDigits('00201012345678')).toBe('01012345678');
    expect(localDigits('1012345678')).toBe('01012345678');
    expect(localDigits('٠١٠١٢٣٤٥٦٧٨')).toBe('01012345678');
    expect(localDigits('010 1234 5678 99')).toBe('01012345678');
  });

  it('the code boxes: digits only (Arabic-Indic too), the countdown in whole seconds', () => {
    expect(codeDigits('١٢٣ 456x7', 6)).toBe('123456');
    expect(secondsUntil(10_500, 10_000)).toBe(1);
    expect(secondsUntil(5_000, 10_000)).toBe(0);
  });
});
