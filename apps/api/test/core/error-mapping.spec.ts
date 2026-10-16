import './test-env.js';
import { ForbiddenException, HttpException, Logger, NotFoundException, type ArgumentsHost } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { saasError } from '../../src/commerce/common/messages.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { MEDIA_STORAGE_ERRORS } from '@ecms/shared';
import { apiError, tableError } from '../../src/core/http/errors.js';
import { fieldFromPgDetail, mapError } from '../../src/core/http/error-mapping.js';
import { attachRequestLog } from '../../src/core/http/request-log.js';
import { portalError } from '../../src/portal/portal-http.js';
import { waError } from '../../src/whatsapp/wa-http.js';

const pgErr = (code: string, extra: Record<string, unknown> = {}) => Object.assign(new Error('db'), { code, severity: 'ERROR', ...extra });

describe('error mapping → ApiError', () => {
  it('keeps structured HttpExceptions', () => {
    const { body } = mapError(apiError(409, 'group_full', { ar: 'المجموعة مكتملة', en: 'Group is full' }, { groupId: 3 }));
    expect(body).toEqual({ statusCode: 409, code: 'group_full', message: { ar: 'المجموعة مكتملة', en: 'Group is full' }, details: { groupId: 3 } });
    expect(mapError(new ForbiddenException({ code: 'forbidden', details: { permission: 'student:read' } })).body)
      .toEqual({ statusCode: 403, code: 'forbidden', details: { permission: 'student:read' } });
  });
  it('derives a code for plain Nest exceptions', () => {
    expect(mapError(new NotFoundException()).body).toMatchObject({ statusCode: 404, code: 'not_found' });
    expect(mapError(new HttpException('ThrottlerException: Too Many Requests', 429)).body).toMatchObject({ code: 'too_many_requests', message: { ar: expect.any(String) } });
  });
  it('maps zod errors to 422 issues', () => {
    const r = z.object({ phone: z.string({ error: 'required' }) }).safeParse({});
    const { body } = mapError(r.error);
    expect(body).toMatchObject({ statusCode: 422, code: 'validation', issues: [{ path: 'phone', code: 'required' }] });
  });
  it('maps postgres errors (also when wrapped by drizzle)', () => {
    const dup = mapError(Object.assign(new Error('Failed query'), { cause: pgErr('23505', { constraint: 'users_phone_uq', detail: 'Key (guardian_phone)=(+201012345678) already exists.' }) }));
    expect(dup.body).toMatchObject({ statusCode: 409, code: 'conflict', details: { constraint: 'users_phone_uq', field: 'guardianPhone' } });
    expect(mapError(pgErr('23503', { constraint: 'students_grade_id_fk' })).body).toMatchObject({ statusCode: 409, code: 'in_use' });
    expect(mapError(pgErr('22P02')).body).toMatchObject({ statusCode: 422, code: 'invalid_value' });
    expect(mapError(pgErr('23502', { column: 'name_ar' })).body).toMatchObject({ statusCode: 422, issues: [{ path: 'nameAr', code: 'required' }] });
  });

  it('a lock that could not be taken in time (55P03, e.g. the refund preview\'s lock_timeout) is a 409 retry, like a deadlock', () => {
    for (const code of ['55P03', '40P01', '40001']) {
      const m = mapError(Object.assign(new Error('Failed query'), { cause: pgErr(code) }));
      expect(m, code).toMatchObject({ unexpected: false, body: { statusCode: 409, code: 'retry', message: { ar: expect.any(String), en: expect.any(String) } } });
    }
  });
  it('hides unknown errors behind 500 internal', () => {
    const r = mapError(new TypeError('x is undefined'));
    expect(r.unexpected).toBe(true);
    expect(r.body).toMatchObject({ statusCode: 500, code: 'internal' });
    expect(JSON.stringify(r.body)).not.toContain('undefined');
  });
  it('parses the conflicting field', () => {
    expect(fieldFromPgDetail('Key (national_id)=(2990101) already exists.')).toBe('nationalId');
    expect(fieldFromPgDetail('Key (group_id, student_id)=(1, 2) already exists.')).toBeUndefined();
    expect(fieldFromPgDetail(undefined)).toBeUndefined();
  });
});

describe('expected 503s: a state of the service, not a fault (Phase 4 final follow-up)', () => {
  afterEach(() => vi.restoreAllMocks());

  /** The filter's answer and log lines for one thrown error, and the request log's line for it. */
  function run(e: unknown): { status: number; body: Record<string, unknown>; error: unknown[][]; warn: unknown[][]; access: 'error' | 'warn' | 'log' | null } {
    vi.restoreAllMocks();
    const error = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const log = vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    let status = 0;
    let body: Record<string, unknown> = {};
    let finish: (() => void) | undefined;
    const res = {
      headersSent: false, statusCode: 200, locals: {} as Record<string, unknown>,
      status(s: number) { this.statusCode = s; status = s; return this; },
      json(b: Record<string, unknown>) { body = b; return this; },
      end() { return this; },
      on(ev: string, fn: () => void) { if (ev === 'finish') finish = fn; return this; },
    };
    const req = { originalUrl: '/api/portal/auth/request', method: 'POST', ecms: { requestId: 'rid-1', kind: 'tenant' } };
    attachRequestLog(req as never, res as never, { requestId: 'rid-1', kind: 'tenant' } as never);
    const host = { switchToHttp: () => ({ getResponse: () => res, getRequest: () => req }) } as unknown as ArgumentsHost;
    new AllExceptionsFilter().catch(e, host);
    const before = { error: error.mock.calls.length, warn: warn.mock.calls.length, log: log.mock.calls.length };
    finish?.();
    const access = error.mock.calls.length > before.error ? 'error' : warn.mock.calls.length > before.warn ? 'warn' : log.mock.calls.length > before.log ? 'log' : null;
    return { status, body, error: error.mock.calls.slice(0, before.error), warn: warn.mock.calls.slice(0, before.warn), access };
  }

  it('portal_otp_unavailable and otp_budget_exhausted map as expected (not unexpected), any other 503 / 500 stays unexpected', () => {
    for (const e of [portalError('portal_otp_unavailable'), saasError('otp_budget_exhausted')]) {
      expect(mapError(e)).toMatchObject({ unexpected: false, expected: true, body: { statusCode: 503 } });
    }
    expect(mapError(apiError(503, 'secret_server_key_missing', { ar: 'x', en: 'x' }))).toMatchObject({ unexpected: true });
    expect(mapError(new TypeError('boom'))).toMatchObject({ unexpected: true });
    expect(mapError(saasError('otp_rate_limited')).expected ?? false).toBe(false);
  });

  it('Phase 5 (Q5-L1): Meta unreachable, no server key, the bucket refusing a write or a delete — expected states, not faults', () => {
    for (const e of [waError('wa_graph_unavailable'), waError('wa_server_key_missing'), tableError(MEDIA_STORAGE_ERRORS, 'media_storage_unavailable'),
      apiError(503, 'media_storage_unavailable', { ar: 'x', en: 'x' })]) {
      expect(mapError(e)).toMatchObject({ unexpected: false, expected: true, body: { statusCode: 503 } });
      const r = run(e);
      expect([r.status, r.error.length, r.access]).toEqual([503, 0, 'warn']);
    }
  });

  it('logged as a warning without a stack (no error line, no request id in the body); an unexpected 503 keeps its error + stack', () => {
    for (const e of [portalError('portal_otp_unavailable'), saasError('otp_budget_exhausted')]) {
      const r = run(e);
      expect(r.status).toBe(503);
      expect(r.error).toEqual([]);
      expect(r.warn).toHaveLength(1);
      const line = r.warn[0]![0] as Record<string, unknown>;
      expect(line).toMatchObject({ code: r.body['code'], path: '/api/portal/auth/request' });
      expect(line).not.toHaveProperty('stack');
      expect(r.body).not.toHaveProperty('details');
      // the request log's line for it: a warning too (it is no server fault)
      expect(r.access).toBe('warn');
    }
    const u = run(apiError(503, 'secret_server_key_missing', { ar: 'x', en: 'x' }));
    expect(u.error).toHaveLength(1);
    expect(u.error[0]![0]).toHaveProperty('stack');
    expect(u.body).toMatchObject({ details: { requestId: 'rid-1' } });
    expect(u.access).toBe('error');
  });
});
