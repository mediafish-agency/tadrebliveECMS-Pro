/**
 * Review finding 6: the email check must run in linear time and cap the length before any regex runs
 * (the old pattern backtracked quadratically: 'a@' + 40k dots + '@' blocked the event loop ~3 s).
 */
import { describe, expect, it } from 'vitest';
import type { FieldDef } from '@ecms/shared';
import { EMAIL_MAX_LEN, EMAIL_RE, coerceWriteValue } from '../../src/registry/write/coerce.js';
import { validateWrite } from '../../src/registry/write/validator.js';
import { binding } from './helpers.js';

const EMAIL: FieldDef = { type: 'email', label: { ar: 'البريد', en: 'Email' } };

function timed<T>(fn: () => T): { value: T; ms: number } {
  const t = performance.now();
  const value = fn();
  return { value, ms: performance.now() - t };
}

describe('email validation (linear time)', () => {
  it('rejects a pathological 50k-dot address fast', () => {
    const evil = 'a@' + '.'.repeat(50_000) + '@';
    const r = timed(() => coerceWriteValue('email', EMAIL, evil));
    expect(r.value).toEqual({ ok: false, code: 'too_long' });
    expect(r.ms).toBeLessThan(100);
  });

  it('a 1 MB body through the generic user validator answers 422 at once', () => {
    const evil = 'a@' + '.'.repeat(1_000_000) + '@';
    const r = timed(() => {
      try {
        validateWrite(binding('user'), { email: evil }, 'update');
        return null;
      } catch (e) {
        return (e as { getResponse: () => { issues: { path: string; code: string }[] } }).getResponse().issues;
      }
    });
    expect(r.value).toEqual([expect.objectContaining({ path: 'email', code: 'too_long' })]);
    expect(r.ms).toBeLessThan(200);
  });

  it('the pattern itself stays linear on long inputs (no length cap involved)', () => {
    for (const evil of ['a@' + 'b.'.repeat(200_000) + '@', 'a@' + '.'.repeat(400_000) + '@', 'x'.repeat(400_000) + '@b']) {
      const r = timed(() => EMAIL_RE.test(evil));
      expect(r.value).toBe(false);
      expect(r.ms).toBeLessThan(100);
    }
  });

  it('keeps accepting real addresses and rejecting malformed ones', () => {
    for (const ok of ['a@b.co', 'First.Last@Sub.Example.COM', 'x+tag@d-e.org', 'ahmed_99@gmail.com']) {
      expect(coerceWriteValue('email', EMAIL, ` ${ok} `)).toEqual({ ok: true, value: ok.toLowerCase() });
    }
    for (const bad of ['a@b', 'a@b.c', 'a@.com', 'a b@c.com', 'a@b..com', 'a@b.com.', '@b.com', 'a@@b.com']) {
      expect(coerceWriteValue('email', EMAIL, bad)).toEqual({ ok: false, code: 'invalid_email' });
    }
  });

  it('accepts exactly 254 characters and rejects 255', () => {
    const at254 = 'a'.repeat(EMAIL_MAX_LEN - '@example.com'.length) + '@example.com';
    expect(at254).toHaveLength(254);
    expect(coerceWriteValue('email', EMAIL, at254)).toEqual({ ok: true, value: at254 });
    expect(coerceWriteValue('email', EMAIL, 'a' + at254)).toEqual({ ok: false, code: 'too_long' });
  });
});
