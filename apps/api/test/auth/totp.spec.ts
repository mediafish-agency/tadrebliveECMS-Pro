/**
 * auth/totp.ts (A4): the RFC 4226 / RFC 6238 vectors (SHA-1; the RFC's 8-digit TOTP values cut to our 6 digits —
 * the truncation is `mod 10^digits`, so the 6-digit code is the last 6 digits of the 8-digit one), base32, the ±1 step
 * window and replay, the otpauth URI, what the member types (Arabic-Indic digits, spaces, a recovery code with or
 * without its dash), the recovery codes (single format, scrypt hashes, matched without telling which) and the sealed
 * state (bound to the member, opens with an old key and asks for a reseal, never opens without a key).
 */
import { describe, expect, it } from 'vitest';
import { createSecretBox } from '../../src/core/crypto/secret-box.js';
import {
  RECOVERY_CODE_COUNT, base32Decode, base32Encode, hashRecoveryCodes, hotp, matchRecoveryCode, newRecoveryCodes, newTotpSecret, openTotpState, otpauthUrl,
  parseSecondFactor, sealTotpState, totpCode, totpSecretAad, totpStep, verifyTotp,
} from '../../src/auth/totp.js';

/** RFC 4226 Appendix D / RFC 6238 Appendix B (SHA-1): the ASCII secret "12345678901234567890" */
const RFC_KEY = Buffer.from('12345678901234567890', 'ascii');
const RFC_SECRET = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';

describe('base32 (RFC 4648 §10)', () => {
  it('encodes and decodes the RFC vectors and the RFC 6238 key', () => {
    const vectors: [string, string][] = [['', ''], ['f', 'MY'], ['fo', 'MZXQ'], ['foo', 'MZXW6'], ['foob', 'MZXW6YQ'], ['fooba', 'MZXW6YTB'], ['foobar', 'MZXW6YTBOI']];
    for (const [plain, b32] of vectors) {
      expect(base32Encode(Buffer.from(plain))).toBe(b32);
      if (b32) expect(base32Decode(b32)!.toString()).toBe(plain);
    }
    expect(base32Encode(RFC_KEY)).toBe(RFC_SECRET);
    expect(base32Decode('gezd gnbv-gy3t qojq gezdgnbvgy3tqojq====')!.equals(RFC_KEY)).toBe(true);
    expect(base32Decode('NOT BASE32 1890')).toBeNull();
    expect(base32Decode('')).toBeNull();
  });

  it('a new secret is 20 random bytes (32 base32 characters)', () => {
    const a = newTotpSecret();
    expect(a).toMatch(/^[A-Z2-7]{32}$/);
    expect(base32Decode(a)!.length).toBe(20);
    expect(newTotpSecret()).not.toBe(a);
  });
});

describe('HOTP / TOTP vectors', () => {
  it('RFC 4226 Appendix D: HOTP counters 0…9', () => {
    const expected = ['755224', '287082', '359152', '969429', '338314', '254676', '287922', '162583', '399871', '520489'];
    expected.forEach((code, counter) => expect(hotp(RFC_KEY, counter)).toBe(code));
  });

  it('RFC 6238 Appendix B (SHA-1), cut to 6 digits', () => {
    const vectors: [number, string][] = [
      [59, '94287082'], [1111111109, '07081804'], [1111111111, '14050471'], [1234567890, '89005924'], [2000000000, '69279037'], [20000000000, '65353130'],
    ];
    for (const [t, eight] of vectors) {
      expect(hotp(RFC_KEY, totpStep(t * 1000), 8)).toBe(eight);
      expect(totpCode(RFC_SECRET, t * 1000)).toBe(eight.slice(-6));
    }
  });
});

describe('verifyTotp: ±1 step window and replay', () => {
  const t = 1_234_567_890_000;
  const step = totpStep(t);

  it('accepts the current step and one on each side, refuses two away', () => {
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t), t, null)).toEqual({ ok: true, step });
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t - 30_000), t, null)).toEqual({ ok: true, step: step - 1 });
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t + 30_000), t, null)).toEqual({ ok: true, step: step + 1 });
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t - 60_000), t, null)).toEqual({ ok: false, reason: 'invalid' });
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t + 60_000), t, null)).toEqual({ ok: false, reason: 'invalid' });
  });

  it('refuses a code of the last accepted step or an earlier one (replay)', () => {
    const code = totpCode(RFC_SECRET, t);
    expect(verifyTotp(RFC_SECRET, code, t, step)).toEqual({ ok: false, reason: 'replayed' });
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t - 30_000), t, step)).toEqual({ ok: false, reason: 'replayed' });
    // the next step's code is still fine after this one was used
    expect(verifyTotp(RFC_SECRET, totpCode(RFC_SECRET, t + 30_000), t, step)).toEqual({ ok: true, step: step + 1 });
    // a later step used (a fast clock): the current code is now a replay too
    expect(verifyTotp(RFC_SECRET, code, t, step + 1)).toEqual({ ok: false, reason: 'replayed' });
  });

  it('refuses malformed input without throwing', () => {
    expect(verifyTotp(RFC_SECRET, '12345', t, null).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, '1234567', t, null).ok).toBe(false);
    expect(verifyTotp(RFC_SECRET, 'abcdef', t, null).ok).toBe(false);
    expect(verifyTotp('not base32!', '123456', t, null).ok).toBe(false);
  });
});

describe('the otpauth URI', () => {
  it('names the issuer and the account, carries the secret and the parameters', () => {
    const u = otpauthUrl('owner+1@ecms.test', RFC_SECRET);
    expect(u).toBe(`otpauth://totp/ECMS%20Pro:owner%2B1%40ecms.test?secret=${RFC_SECRET}&issuer=ECMS%20Pro&algorithm=SHA1&digits=6&period=30`);
    const url = new URL(u);
    expect(url.searchParams.get('secret')).toBe(RFC_SECRET);
    expect(url.searchParams.get('issuer')).toBe('ECMS Pro');
  });
});

describe('parseSecondFactor: what the member typed', () => {
  it('six digits (Latin or Arabic-Indic, spaces ignored) are a TOTP code', () => {
    expect(parseSecondFactor('123456')).toEqual({ kind: 'totp', code: '123456' });
    expect(parseSecondFactor(' 123 456 ')).toEqual({ kind: 'totp', code: '123456' });
    expect(parseSecondFactor('١٢٣٤٥٦')).toEqual({ kind: 'totp', code: '123456' });
    expect(parseSecondFactor('۱۲۳۴۵۶')).toEqual({ kind: 'totp', code: '123456' });
  });

  it('eight characters of the alphabet (dash, case and spaces ignored) are a recovery code', () => {
    expect(parseSecondFactor('abcd-ef23')).toEqual({ kind: 'recovery', code: 'abcdef23' });
    expect(parseSecondFactor('ABCD EF23')).toEqual({ kind: 'recovery', code: 'abcdef23' });
    expect(parseSecondFactor('abcdef23')).toEqual({ kind: 'recovery', code: 'abcdef23' });
  });

  it('anything else is nothing', () => {
    for (const x of ['', '   ', '12345', '1234567', '12345678', 'abcd-ef2', 'abcd-ef01', 'ab-cd-ef-gh-ij', null, undefined]) expect(parseSecondFactor(x)).toBeNull();
  });
});

describe('recovery codes', () => {
  it('10 distinct codes xxxx-xxxx without look-alike characters, each a recovery code', () => {
    const codes = newRecoveryCodes();
    expect(codes).toHaveLength(RECOVERY_CODE_COUNT);
    expect(new Set(codes).size).toBe(RECOVERY_CODE_COUNT);
    for (const c of codes) {
      expect(c).toMatch(/^[a-hjkmnp-z2-9]{4}-[a-hjkmnp-z2-9]{4}$/);
      expect(parseSecondFactor(c)?.kind).toBe('recovery');
    }
  });

  it('are stored as salted scrypt hashes and matched in constant work', async () => {
    const codes = newRecoveryCodes(3);
    const hashes = await hashRecoveryCodes(codes);
    expect(hashes).toHaveLength(3);
    for (const [i, h] of hashes.entries()) {
      expect(h).toMatch(/^scrypt\$/);
      expect(h).not.toContain(codes[i]!.replace('-', ''));
    }
    // the same code hashes differently twice (salt)
    expect((await hashRecoveryCodes([codes[0]!]))[0]).not.toBe(hashes[0]);
    expect(await matchRecoveryCode(parseSecondFactor(codes[1]!)!.code, hashes)).toBe(hashes[1]);
    expect(await matchRecoveryCode(parseSecondFactor(codes[1]!.toUpperCase())!.code, hashes)).toBe(hashes[1]);
    expect(await matchRecoveryCode('zzzzzzzz', hashes)).toBeNull();
    expect(await matchRecoveryCode('zzzzzzzz', null)).toBeNull();
  });
});

describe('the sealed state', () => {
  const KEY = Buffer.alloc(32, 3).toString('base64');
  const NEW_KEY = Buffer.alloc(32, 4).toString('base64');
  const state = { v: 1 as const, secret: RFC_SECRET, lastStep: 41152263 };

  it('is bound to the member (AAD ecms:totp-secret:<id>) and never holds the secret in clear', () => {
    const box = createSecretBox(KEY);
    const sealed = sealTotpState(box, 7, state);
    expect(sealed).toMatch(/^v1\.[0-9a-f]{8}\./);
    expect(sealed).not.toContain(RFC_SECRET);
    expect(totpSecretAad(7)).toBe('ecms:totp-secret:7');
    expect(openTotpState(box, 7, sealed)).toEqual({ state, needsReseal: false });
    // copied onto another member's row: does not open
    expect(openTotpState(box, 8, sealed)).toBeNull();
    // tampered
    expect(openTotpState(box, 7, sealed.slice(0, -2) + (sealed.endsWith('A') ? 'BB' : 'AA'))).toBeNull();
    expect(openTotpState(box, 7, null)).toBeNull();
  });

  it('opens with an old key (and asks for a reseal); never without a key', () => {
    const sealed = sealTotpState(createSecretBox(KEY), 7, state);
    expect(openTotpState(createSecretBox(NEW_KEY, [KEY]), 7, sealed)).toEqual({ state, needsReseal: true });
    expect(openTotpState(createSecretBox(NEW_KEY), 7, sealed)).toBeNull();
    expect(openTotpState(createSecretBox(null), 7, sealed)).toBeNull();
    expect(() => sealTotpState(createSecretBox(null), 7, state)).toThrow();
  });

  it('a malformed state does not open', () => {
    const box = createSecretBox(KEY);
    expect(openTotpState(box, 7, box.seal('{"v":2,"secret":"AAAA"}', totpSecretAad(7)))).toBeNull();
    expect(openTotpState(box, 7, box.seal('not json', totpSecretAad(7)))).toBeNull();
    expect(openTotpState(box, 7, box.seal('{"v":1,"secret":"!!"}', totpSecretAad(7)))).toBeNull();
    expect(openTotpState(box, 7, box.seal('{"v":1,"secret":"GEZDGNBV","lastStep":"x"}', totpSecretAad(7)))).toEqual({ state: { v: 1, secret: 'GEZDGNBV', lastStep: null }, needsReseal: false });
  });
});
