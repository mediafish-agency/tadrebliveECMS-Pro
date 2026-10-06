import { describe, expect, it } from 'vitest';
import { LOGO_LIMITS, RECEIPT_ERRORS, RECEIPT_TOKEN_RE, renderableLogo } from '../src/receipt.js';

describe('renderableLogo: only a same-origin path is ever rendered', () => {
  it('keeps the uploaded logo path', () => {
    expect(renderableLogo('/api/public/center-logo?v=abc_-123')).toBe('/api/public/center-logo?v=abc_-123');
    expect(renderableLogo('  /brand/logo.png ')).toBe('/brand/logo.png');
  });

  it('drops links to other sites, protocol-relative and backslash tricks, and empty values', () => {
    for (const v of ['https://cdn.example.com/logo.png', 'http://x/y', '//evil.example/logo.png', '/\\evil.example', 'javascript:alert(1)', 'data:image/png;base64,AAAA', '', '   ', null, undefined, '/a b']) {
      expect(renderableLogo(v), String(v)).toBeNull();
    }
  });
});

describe('RECEIPT_TOKEN_RE', () => {
  it('is 22 base64url characters exactly', () => {
    expect(RECEIPT_TOKEN_RE.test('AbCdEfGhIjKlMnOpQrSt_-')).toBe(true);
    for (const v of ['AbCdEfGhIjKlMnOpQrSt_', 'AbCdEfGhIjKlMnOpQrSt_-x', 'AbCdEfGhIjKlMnOpQrSt+/', 'AbCdEfGhIjKlMnOpQrSt=='] ) expect(RECEIPT_TOKEN_RE.test(v), v).toBe(false);
  });
});

describe('logo error messages', () => {
  it('state the limits of LOGO_LIMITS, in both languages', () => {
    for (const lang of ['ar', 'en'] as const) {
      expect(RECEIPT_ERRORS.logo_too_large.message[lang]).toContain(String(LOGO_LIMITS.maxBytes / 1024));
      expect(RECEIPT_ERRORS.logo_too_big_dimensions.message[lang]).toContain(String(LOGO_LIMITS.maxSide));
    }
    expect(RECEIPT_ERRORS.logo_too_large.status).toBe(413);
    expect(RECEIPT_ERRORS.receipt_link_invalid.status).toBe(404);
  });
});
