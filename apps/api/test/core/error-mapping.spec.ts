import { ForbiddenException, HttpException, NotFoundException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { apiError } from '../../src/core/http/errors.js';
import { fieldFromPgDetail, mapError } from '../../src/core/http/error-mapping.js';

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
