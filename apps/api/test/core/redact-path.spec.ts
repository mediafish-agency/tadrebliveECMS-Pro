/** redactPath / loggableError: a receipt link's or a results link's token never reaches the access or error logs. */
import { type ArgumentsHost, Logger } from '@nestjs/common';
import { DrizzleQueryError } from 'drizzle-orm';
import { describe, expect, it, vi } from 'vitest';
import { AllExceptionsFilter, loggableError } from '../../src/core/http/all-exceptions.filter.js';
import { redactPath } from '../../src/core/http/request-log.js';

const TOKEN = 'AbCdEfGhIjKlMnOpQrSt_-';

describe('redactPath', () => {
  it('hides the local learning store\'s file token (Phase 9, p9-int: a PDF link, an upload PUT)', () => {
    expect(redactPath('/api/public/learn-files/eyJ2IjoxfQ.abc_DEF-123')).toBe('/api/public/learn-files/:token');
    expect(redactPath('/api/public/learn-files/eyJ2IjoxfQ.abc?x=1')).toBe('/api/public/learn-files/:token?x=1');
  });

  it('hides the token of the web route and of the API', () => {
    expect(redactPath(`/r/${TOKEN}`)).toBe('/r/:token');
    expect(redactPath(`/api/public/receipts/${TOKEN}`)).toBe('/api/public/receipts/:token');
  });

  it('hides the token of a student\'s results link (web route and API)', () => {
    expect(redactPath(`/s/${TOKEN}`)).toBe('/s/:token');
    expect(redactPath(`/api/public/results/${TOKEN}`)).toBe('/api/public/results/:token');
    expect(redactPath(`/api/public/results/${TOKEN}?lang=en`)).toBe('/api/public/results/:token?lang=en');
    expect(redactPath(`//s//${TOKEN}`)).toBe('//s/:token');
    expect(redactPath(`/S/${TOKEN}`)).toBe('/S/:token');
  });

  it('hides any token-like segment there (malformed ones too), keeping what follows', () => {
    expect(redactPath('/r/short')).toBe('/r/:token');
    expect(redactPath(`/api/public/receipts/${TOKEN}/extra?lang=en`)).toBe('/api/public/receipts/:token/extra?lang=en');
    expect(redactPath(`/r/${TOKEN}?utm=x#top`)).toBe('/r/:token?utm=x#top');
    expect(redactPath(`//api//public/receipts/${TOKEN}`)).toBe('//api//public/receipts/:token');
    expect(redactPath(`/R/${TOKEN}`)).toBe('/R/:token');
  });

  it('leaves every other path alone', () => {
    for (const p of [
      '/api/payments/12/receipt', '/reminders', '/api/public/health', '/api/public/center-logo?v=abc', '/print/receipt/7', '/', '/settings/center',
      '/students/5', '/api/students/5/results', '/sessions/7', '/api/sessions/7/sheet',
    ]) {
      expect(redactPath(p)).toBe(p);
    }
  });
});

describe('AllExceptionsFilter log of an unexpected database error', () => {
  it('keeps the query and the driver message, never the bound parameters (message and stack)', () => {
    const cause = Object.assign(new Error('canceling statement due to statement timeout'), { code: '57014' });
    const err = new DrizzleQueryError('select "id" from "payments" where "payments"."public_token" = $1', [TOKEN], cause);
    expect(err.message).toContain(TOKEN); // what drizzle itself would have logged
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const res = { headersSent: false, status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis(), end: vi.fn() };
    const req = { originalUrl: `/api/public/receipts/${TOKEN}` };
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) } as unknown as ArgumentsHost;
    try {
      new AllExceptionsFilter().catch(err, host);
      expect(logged).toHaveBeenCalledTimes(1);
      const entry = logged.mock.calls[0]![0] as { msg: string; stack: string; path: string };
      expect(JSON.stringify(entry)).not.toContain(TOKEN);
      expect(entry.msg).toContain('"payments"."public_token" = $1');
      expect(entry.msg).toContain('statement timeout');
      expect(entry.stack).toMatch(/^Error: Failed query: /);
      expect(entry.path).toBe('/api/public/receipts/:token');
      expect(res.status).toHaveBeenCalledWith(expect.any(Number));
    } finally {
      logged.mockRestore();
    }
  });

  it('never a parameter the driver\'s own message quotes (invalid input syntax), nor any access_token', () => {
    const link = `https://odoo.example/my/invoices/7?access_token=${TOKEN}`;
    const cause = new Error(`invalid input syntax for type integer: "${link}"`);
    const err = new DrizzleQueryError('select $1::int', [link], cause);
    const out = loggableError(err);
    expect(JSON.stringify(out)).not.toContain(TOKEN);
    expect(out.msg).toBe('Failed query: select $1::int (invalid input syntax for type integer: "[param]")');
    const other = loggableError(new DrizzleQueryError('select 1', [], new Error(`bad url ${link}`)));
    expect(other.msg).toContain('access_token=[redacted]');
    expect(JSON.stringify(other)).not.toContain(TOKEN);
  });

  it('logs other errors unchanged', () => {
    const err = new Error('boom');
    expect(loggableError(err)).toEqual({ msg: 'boom', stack: err.stack });
  });
});
