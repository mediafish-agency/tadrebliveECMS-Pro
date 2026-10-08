/**
 * The student money fields (FieldDef.balances: balanceDue, overdueAmount, credit) through the generic engine, against
 * a real tenant DB (ECMS_ENGINE_TEST_DB, default a1). A user who may not see balances (canSeeBalances: never a
 * teacher-limited user) does not get them by default (list, form, read_group sums) and gets 403 field_forbidden for
 * asking — fields, filters (the «لديه مستحقات» filter too), sorts, group-bys, sums, exports. A secretary gets them all.
 */
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { Response } from 'express';
import { SEEDED_ROLES, studentModel, type Domain, type ExportRequest } from '@ecms/shared';
import type { AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { ExportService } from '../../src/registry/export.service.js';
import { devTenantDb, withTenant } from '../helpers/tenant-ctx.js';

const DB_NAME = process.env['ECMS_ENGINE_TEST_DB'] ?? 'a1';
const { db, pool } = devTenantDb(DB_NAME);
const engine = new EngineService();
const exporter = new ExportService();
let ready = false;
let studentId = 0;

const as = (role: string, extra: string[] = [], teacherId: number | null = null): AuthUser => ({
  id: 9700, name: role, kind: 'tenant', isOwner: false, roles: [role], teacherId, tokenVersion: 0,
  perms: new Set([...SEEDED_ROLES.find((r) => r.key === role)!.permissions, ...extra]),
});
const teacher = as('teacher', [], 1);
/** a teacher who was also given payment:collect: still teacher-limited, still no money */
const teacherCashier = as('teacher', ['payment:collect', 'student:export'], 1);
const assistant = as('assistant');
const secretary = as('secretary');
const MONEY = ['balanceDue', 'overdueAmount', 'credit'];

const run = <T>(fn: () => Promise<T>, user: AuthUser) => withTenant(db, fn, user);
const need = (t: TestContext) => { if (!ready) t.skip(); };

async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; field?: unknown }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; details?: { field?: unknown } } };
    return { status: ex.getStatus?.(), code: ex.getResponse?.()?.code, field: ex.getResponse?.()?.details?.field };
  }
  throw new Error('expected a failure');
}

function fakeResponse(): Response {
  const stream = new PassThrough();
  stream.resume();
  const res = Object.assign(stream, { status: () => res, setHeader: () => undefined, removeHeader: () => undefined, headersSent: false });
  return res as unknown as Response;
}

beforeAll(async () => {
  ready = await pool.query('select 1 from students limit 1').then(() => true, () => false);
  if (ready) studentId = ((await pool.query<{ id: number }>("insert into students (code, name_ar) values ('BAL-' || floor(random() * 1e9)::text, 'طالب الخصوصية') returning id")).rows[0]!.id);
});
afterAll(() => pool.end());

describe('balances fields (FieldDef.balances)', () => {
  it('the registry flags exactly the three student money fields', () => {
    expect(Object.entries(studentModel.fields).filter(([, f]) => f.balances).map(([k]) => k)).toEqual(MONEY);
  });

  it('a teacher: left out of the default list fields and the form; 403 when asked for in fields', async (t) => {
    need(t);
    const list = await run(() => engine.search('student', { limit: 5 }), teacher);
    for (const r of list.records) for (const k of MONEY) expect(r, k).not.toHaveProperty(k);
    const rec = await run(() => engine.get('student', studentId), teacher);
    expect(rec).toHaveProperty('nameAr');
    for (const k of MONEY) expect(rec, k).not.toHaveProperty(k);
    for (const k of MONEY) {
      expect(await failure(run(() => engine.search('student', { fields: ['nameAr', k], limit: 5 }), teacher)), k)
        .toEqual({ status: 403, code: 'field_forbidden', field: k });
    }
    expect((await failure(run(() => engine.search('student', { fields: ['balanceDue'] }), teacherCashier))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.search('student', { fields: ['credit'] }), assistant))).code).toBe('field_forbidden');
  });

  it('a teacher: 403 on filters (the «لديه مستحقات» filter too, nested), sorts, group-bys and sums; default sums leave them out', async (t) => {
    need(t);
    const owing = studentModel.filters!.find((f) => f.key === 'owing')!.domain;
    const domains: Domain[] = [owing, ['overdueAmount', '>', 0], { or: [['nameAr', 'ilike', 'x'], ['credit', '>', 0]] }, { not: ['balanceDue', '=', 0] }];
    for (const domain of domains) {
      expect((await failure(run(() => engine.search('student', { domain, limit: 5 }), teacher))).code, JSON.stringify(domain)).toBe('field_forbidden');
    }
    expect((await failure(run(() => engine.nameSearch('student', { q: 'ط', domain: ['balanceDue', '>', 0] }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.search('student', { order: 'balanceDue desc', limit: 5 }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.readGroup('student', { groupBy: ['status'], sums: ['balanceDue'] }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.readGroup('student', { groupBy: ['balanceDue'] }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.bulk('student', { action: 'archive', domain: ['balanceDue', '>', 1e9] }), as('teacher', ['student:update'], 1)))).code).toBe('field_forbidden');
    const groups = await run(() => engine.readGroup('student', { groupBy: ['status'] }), teacher);
    for (const g of groups.groups) for (const k of MONEY) expect(g.sums, k).not.toHaveProperty(k);
  });

  it('a teacher-limited user with export: 403 when the export asks for them, or sorts by them', async (t) => {
    need(t);
    const req = (fields: string[], order?: string): ExportRequest => ({ fields, format: 'csv', lang: 'ar', ...(order ? { order } : {}) });
    expect((await failure(run(() => exporter.export('student', req(['nameAr', 'balanceDue']), fakeResponse()), teacherCashier))).code).toBe('field_forbidden');
    expect((await failure(run(() => exporter.export('student', req(['nameAr'], 'balanceDue asc'), fakeResponse()), teacherCashier))).code).toBe('field_forbidden');
    expect((await failure(run(() => exporter.export('student', { ...req(['nameAr']), domain: ['overdueAmount', '>', 0] }, fakeResponse()), teacherCashier))).code).toBe('field_forbidden');
  });

  it('a secretary (may see balances): defaults, fields, filters, sorts and sums all work', async (t) => {
    need(t);
    const list = await run(() => engine.search('student', { limit: 5, domain: ['id', '=', studentId] }), secretary);
    expect(list.records[0]).toMatchObject({ balanceDue: 0 });
    const rec = await run(() => engine.get('student', studentId), secretary);
    for (const k of MONEY) expect(rec, k).toHaveProperty(k);
    const r = await run(() => engine.search('student', { fields: ['nameAr', ...MONEY], domain: ['balanceDue', '>=', 0], order: 'balanceDue desc', limit: 5 }), secretary);
    expect(r.records.length).toBeGreaterThan(0);
    const g = await run(() => engine.readGroup('student', { groupBy: ['status'], sums: ['balanceDue'] }), secretary);
    expect(g.groups[0]!.sums).toHaveProperty('balanceDue');
    const dflt = await run(() => engine.readGroup('student', { groupBy: ['status'] }), secretary);
    expect(dflt.groups[0]!.sums).toHaveProperty('balanceDue');
  });
});
