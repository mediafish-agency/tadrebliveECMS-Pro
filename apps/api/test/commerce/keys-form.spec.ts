/**
 * The commerce keys (HKDF) and the public forms' bot filters: the phone hash is stable, the ip hash rotates with the
 * Cairo day, the code HMAC binds the challenge, the signed time trap and the honeypot.
 */
import '../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';

process.env.ECMS_SECRET_KEY = randomBytes(32).toString('base64');

const { ipHash, otpCodeHmac, phoneHash, sameHex } = await import('../../src/commerce/common/keys.js');
const { assertHuman, checkFormToken, FORM_TOKEN_MAX_AGE_SEC, FORM_TOKEN_MIN_SEC, honeypotFilled, issueFormToken } = await import('../../src/commerce/common/form-guard.js');

describe('commerce keys', () => {
  it('phone hashes are stable HMACs (never the phone)', () => {
    const a = phoneHash('+201012345678');
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(phoneHash('+201012345678')).toBe(a);
    expect(phoneHash('+201012345679')).not.toBe(a);
    expect(a).not.toContain('1012345678');
  });

  it('ip hashes rotate with the Cairo day (unlinkable across days)', () => {
    const d1 = new Date('2026-10-08T10:00:00Z');
    const sameDay = new Date('2026-10-08T20:30:00Z'); // 23:30 in Cairo (+03:00)
    const nextDay = new Date('2026-10-08T21:30:00Z'); // 00:30 on the 9th in Cairo
    expect(ipHash('203.0.113.9', d1)).toBe(ipHash('203.0.113.9', sameDay));
    expect(ipHash('203.0.113.9', d1)).not.toBe(ipHash('203.0.113.9', nextDay));
    expect(ipHash(null)).toBeNull();
  });

  it('the code HMAC binds the challenge id; comparison is constant-time and length-safe', () => {
    const h = otpCodeHmac('c1', '123456');
    expect(otpCodeHmac('c2', '123456')).not.toBe(h);
    expect(sameHex(h, otpCodeHmac('c1', '123456'))).toBe(true);
    expect(sameHex(h, otpCodeHmac('c1', '123457'))).toBe(false);
    expect(sameHex(h, h.slice(0, 10))).toBe(false);
    expect(sameHex('', '')).toBe(false);
  });
});

describe('form guard', () => {
  const at = (sec: number) => new Date(Date.UTC(2026, 9, 8, 10, 0, sec));

  it('the time trap: signed, at least a few seconds old, at most two hours', () => {
    const t = issueFormToken(at(0));
    expect(t).toMatch(/^v1\.\d+\.[A-Za-z0-9_-]{12}\.[0-9a-f]{32}$/);
    expect(checkFormToken(t, at(1))).toBe('too_fast');
    expect(checkFormToken(t, at(FORM_TOKEN_MIN_SEC))).toBe('ok');
    expect(checkFormToken(t, new Date(at(0).getTime() + (FORM_TOKEN_MAX_AGE_SEC + 1) * 1000))).toBe('expired');
    expect(checkFormToken(t.replace(/\.(\d+)\./, (_m, s: string) => `.${Number(s) - 60}.`), at(30))).toBe('invalid');
    expect(checkFormToken(`${t.slice(0, -1)}${t.endsWith('0') ? '1' : '0'}`, at(30))).toBe('invalid');
    expect(checkFormToken(undefined)).toBe('missing');
    expect(checkFormToken('')).toBe('missing');
  });

  it('assertHuman: a filled honeypot or a bad token is refused, a missing token is accepted', () => {
    const code = (f: () => void) => {
      try {
        f();
        return null;
      } catch (e) {
        return (e as HttpException).getResponse() as { code: string };
      }
    };
    expect(honeypotFilled('  ')).toBe(false);
    expect(honeypotFilled('http://spam')).toBe(true);
    expect(code(() => assertHuman({ website: 'x' }))?.code).toBe('form_rejected');
    expect(code(() => assertHuman({ formToken: 'v1.1.abc.def' }))?.code).toBe('form_rejected');
    expect(code(() => assertHuman({ formToken: issueFormToken(at(0)) }, at(1)))).toMatchObject({ code: 'form_rejected' });
    expect(code(() => assertHuman({}))).toBeNull();
    expect(code(() => assertHuman({ formToken: issueFormToken(at(0)) }, at(10)))).toBeNull();
  });
});
