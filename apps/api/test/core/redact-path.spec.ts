/** redactPath: a receipt link's token never reaches the access or error logs. */
import { describe, expect, it } from 'vitest';
import { redactPath } from '../../src/core/http/request-log.js';

const TOKEN = 'AbCdEfGhIjKlMnOpQrSt_-';

describe('redactPath', () => {
  it('hides the token of the web route and of the API', () => {
    expect(redactPath(`/r/${TOKEN}`)).toBe('/r/:token');
    expect(redactPath(`/api/public/receipts/${TOKEN}`)).toBe('/api/public/receipts/:token');
  });

  it('hides any token-like segment there (malformed ones too), keeping what follows', () => {
    expect(redactPath('/r/short')).toBe('/r/:token');
    expect(redactPath(`/api/public/receipts/${TOKEN}/extra?lang=en`)).toBe('/api/public/receipts/:token/extra?lang=en');
    expect(redactPath(`/r/${TOKEN}?utm=x#top`)).toBe('/r/:token?utm=x#top');
    expect(redactPath(`//api//public/receipts/${TOKEN}`)).toBe('//api//public/receipts/:token');
    expect(redactPath(`/R/${TOKEN}`)).toBe('/R/:token');
  });

  it('leaves every other path alone', () => {
    for (const p of ['/api/payments/12/receipt', '/reminders', '/api/public/health', '/api/public/center-logo?v=abc', '/print/receipt/7', '/']) {
      expect(redactPath(p)).toBe(p);
    }
  });
});
