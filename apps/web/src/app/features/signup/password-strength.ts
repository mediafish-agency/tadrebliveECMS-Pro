/**
 * The owner password of step 3 «بيانات مركزك»: rules and the strength meter (pure; password-strength.spec.ts).
 * The server's rule is only the length (SIGNUP_LIMITS, as in CreateTenantSchema); the wizard also refuses a password
 * that is easy to guess (a run like 12345678, one repeated character, a well-known password, the owner's own mobile
 * number or the center's slug). The meter itself never blocks: «ضعيفة» is allowed when it is not guessable.
 */
import { SIGNUP_LIMITS, toLatinDigits } from '@ecms/shared';

export type PasswordLevel = 'weak' | 'fair' | 'strong';

export interface PasswordCheck {
  /** null for an empty password */
  level: PasswordLevel | null;
  /** 0 (empty) … 3 (strong): the meter's filled bars */
  score: 0 | 1 | 2 | 3;
  /** what blocks the form: `short` (< 8), `long` (> 200), `guessable` */
  problem: 'short' | 'long' | 'guessable' | null;
}

/** The well-known passwords people still type (compared case-insensitively, digits folded to Latin). */
const COMMON = new Set([
  'password', 'password1', 'password123', 'passw0rd', 'p@ssw0rd', 'qwerty123', 'qwertyuiop', 'abcd1234', 'abc12345', 'abcdefgh',
  'iloveyou', 'admin123', 'administrator', 'welcome1', 'letmein1', '1q2w3e4r', '1qaz2wsx', 'asdfghjk', 'zxcvbnm1', 'ecmspro',
  'ecmspro1', 'ecms1234', 'tadreb123', 'egypt123', 'misr1234', 'center123',
]);

/** One character repeated, or a run of consecutive characters up or down (12345678, 98765432, abcdefgh). */
function isRunOrRepeat(s: string): boolean {
  if (/^(.)\1+$/.test(s)) return true;
  const codes = [...s].map((c) => c.charCodeAt(0));
  const step = codes[1]! - codes[0]!;
  if (Math.abs(step) !== 1) return false;
  return codes.every((c, i) => i === 0 || c - codes[i - 1]! === step);
}

/** A short pattern repeated to fill the password (12121212, abcabcab). */
function isRepeatedPattern(s: string): boolean {
  for (let n = 2; n <= 4; n++) {
    const unit = s.slice(0, n);
    if (unit.repeat(Math.ceil(s.length / n)).slice(0, s.length) === s) return true;
  }
  return false;
}

/** The character classes a password uses: lower, upper, digit, other (symbols and non-Latin letters). */
function classes(s: string): number {
  let n = 0;
  if (/[a-z]/.test(s)) n++;
  if (/[A-Z]/.test(s)) n++;
  if (/[0-9]/.test(s)) n++;
  if (/[^a-zA-Z0-9]/.test(s)) n++;
  return n;
}

/**
 * `context` = what an attacker would try first: the owner's mobile (any spelling: its digits are compared) and the
 * slug of the center being created.
 */
export function checkPassword(raw: string, context: { phone?: string | null; slug?: string | null } = {}): PasswordCheck {
  if (!raw) return { level: null, score: 0, problem: null };
  const pw = toLatinDigits(raw);
  if (pw.length > SIGNUP_LIMITS.passwordMax) return { level: 'weak', score: 1, problem: 'long' };
  if (pw.length < SIGNUP_LIMITS.passwordMin) return { level: 'weak', score: 1, problem: 'short' };

  const lower = pw.toLowerCase();
  const phoneDigits = (context.phone ?? '').replace(/\D/g, '').replace(/^20/, '0');
  const localPhone = phoneDigits.length >= 10 ? phoneDigits.slice(-10) : '';
  const slug = (context.slug ?? '').toLowerCase();
  const guessable =
    COMMON.has(lower) ||
    isRunOrRepeat(lower) ||
    isRepeatedPattern(lower) ||
    (!!localPhone && lower.replace(/\D/g, '').includes(localPhone)) ||
    (slug.length >= 3 && lower.replace(/[^a-z0-9]/g, '').startsWith(slug.replace(/-/g, '')) && lower.length - slug.length < 4);
  if (guessable) return { level: 'weak', score: 1, problem: 'guessable' };

  const kinds = classes(pw);
  if ((pw.length >= 12 && kinds >= 3) || pw.length >= 16) return { level: 'strong', score: 3, problem: null };
  if (pw.length >= 10 || kinds >= 2) return { level: 'fair', score: 2, problem: null };
  return { level: 'weak', score: 1, problem: null };
}
