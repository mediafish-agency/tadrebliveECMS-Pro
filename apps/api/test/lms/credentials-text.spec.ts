/** lms-credentials-text.ts: the keys out of a free-text note (synthetic samples; never a real key). */
import { describe, expect, it } from 'vitest';
import { LmsKeysParseError, parseLmsKeys } from '../../src/modules/lms/lms-credentials-text.js';

const PK = 'pk_lmsdev_0a1b2c3d4e5f60718293a4b5';
const SK = 'sk_Zx9-Qw8_Er7Ty6Ui5Op4As3Df2Gh1Jk0Lm';

describe('parseLmsKeys', () => {
  it.each([
    ['the secret on the line after the label', `LMS developer keys\nPublic key: ${PK}\nSecret:\n${SK}\n`],
    ['same line', `public key = ${PK}\nsecret: ${SK}`],
    ['CRLF, BOM and blank lines', `﻿Public key:\r\n${PK}\r\n\r\nSecret:\r\n\r\n  ${SK}  \r\n`],
    ['markdown and quotes', `- **Public key:** \`${PK}\`\n- **Secret key:**\n  "${SK}"\n`],
    ['a remark after the label', `${PK}\nSecret: (shown once, keep it safe)\n${SK}\nEnvironment: test`],
    ['Arabic text around', `مفاتيح المنصة\nالمفتاح العام: ${PK}\nSecret:\n${SK}\nملاحظة: لا تشارك المفتاح`],
  ])('%s', (_name, text) => {
    expect(parseLmsKeys(text)).toEqual({ publicKey: PK, secret: SK });
  });

  it('refuses a note without one of them, and never echoes the input', () => {
    expect(() => parseLmsKeys(`Secret:\n${SK}`)).toThrow(LmsKeysParseError);
    try {
      parseLmsKeys(`Public key: ${PK}\nSecret:\n\nnot a secret value\n`);
      expect.unreachable();
    } catch (e) {
      expect((e as LmsKeysParseError).missing).toBe('secret');
      expect(String(e)).not.toContain(PK);
    }
    // the public key is never taken for the secret
    expect(() => parseLmsKeys(`Secret: ${PK}`)).toThrow(LmsKeysParseError);
  });
});
