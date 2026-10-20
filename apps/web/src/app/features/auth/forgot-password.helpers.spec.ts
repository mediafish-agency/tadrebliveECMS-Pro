import { describe, expect, it } from 'vitest';
import { OWNER_RESET_ERRORS } from '@ecms/shared';
import { countdownText, resetFailure } from './forgot-password.helpers';

describe('«نسيت كلمة المرور؟» helpers', () => {
  it('the countdown is m:ss (no counted noun)', () => {
    expect(countdownText(60)).toBe('1:00');
    expect(countdownText(59)).toBe('0:59');
    expect(countdownText(5)).toBe('0:05');
    expect(countdownText(0)).toBe('0:00');
  });

  it('reads the server code, the tries left and the wait of a failure; anything else is null', () => {
    expect(resetFailure({ status: 422, error: { code: 'reset_code_invalid', message: OWNER_RESET_ERRORS.reset_code_invalid.message, details: { attemptsLeft: 3 } } }))
      .toEqual({ code: 'reset_code_invalid', attemptsLeft: 3, retryAfterSec: null, status: 422 });
    expect(resetFailure({ status: 429, error: { code: 'reset_too_soon', details: { retryAfterSec: 42 } } }))
      .toEqual({ code: 'reset_too_soon', attemptsLeft: null, retryAfterSec: 42, status: 429 });
    expect(resetFailure({ status: 0, error: { type: 'error' } })).toEqual({ code: null, attemptsLeft: null, retryAfterSec: null, status: 0 });
    expect(resetFailure(null)).toEqual({ code: null, attemptsLeft: null, retryAfterSec: null, status: 0 });
    expect(resetFailure({ status: 422, error: { code: 'reset_code_invalid', details: { attemptsLeft: '3' } } }).attemptsLeft).toBeNull();
  });

  it('every reset error has a message in both languages and the fixed «تعذّر إرسال الرمز الآن» text', () => {
    for (const e of Object.values(OWNER_RESET_ERRORS)) {
      expect(e.message.ar.length).toBeGreaterThan(5);
      expect(e.message.en.length).toBeGreaterThan(5);
    }
    expect(OWNER_RESET_ERRORS.reset_unavailable).toEqual({ status: 503, message: { ar: 'تعذّر إرسال الرمز الآن؛ حاول بعد قليل.', en: 'The code cannot be sent right now. Please try again shortly.' } });
  });
});
