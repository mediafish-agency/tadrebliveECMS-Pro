/**
 * The student money fields (FieldDef.balances: balanceDue, overdueAmount, credit) through the generic engine, against
 * a real tenant DB (ECMS_ENGINE_TEST_DB, default a1). A user who may not see balances (canSeeBalances: never a
 * teacher-limited user) never gets them: not by default (list, form, read_group sums) and not when a `fields` list asks
 * for them (dropped silently — a list opened before the change, still asking for its old columns, keeps loading). Using
 * one where its value would show is 403 field_forbidden: filters (the «لديه مستحقات» filter too), sorts, group-bys,
 * sums, an export's filter or sort. A secretary gets them all. The money models themselves (ModelDef.money) are 403 for
 * a teacher-limited user whatever the role grants.
 */
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import type { Response } from 'express';
import { MODELS, SEEDED_ROLES, studentModel, type Domain, type ExportRequest } from '@ecms/shared';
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
/** a teacher who was also given payment:collect and student:export: still teacher-limited, still no money */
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

/** A streaming stand-in for an Express Response; resolves with the CSV text. */
function fakeResponse(): { res: Response; body: Promise<string> } {
  const stream = new PassThrough();
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  const body = new Promise<string>((resolve, reject) => {
    stream.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    stream.on('error', reject);
  });
  const res = Object.assign(stream, { status: () => res, setHeader: () => undefined, removeHeader: () => undefined, headersSent: false });
  return { res: res as unknown as Response, body };
}

beforeAll(async () => {
  ready = await pool.query('select 1 from students limit 1').then(() => true, () => false);
  if (ready) studentId = ((await pool.query<{ id: number }>("insert into students (code, name_ar) values ('BAL-' || floor(random() * 1e9)::text, 'طالب الخصوصية') returning id")).rows[0]!.id);
});
afterAll(async () => {
  if (ready && studentId) await pool.query('delete from students where id = $1', [studentId]);
  await pool.end();
});

describe('balances fields (FieldDef.balances)', () => {
  it('the registry flags exactly the three student money fields, and the money models', () => {
    expect(Object.entries(studentModel.fields).filter(([, f]) => f.balances).map(([k]) => k)).toEqual(MONEY);
    expect(Object.values(MODELS).filter((m) => m.money).map((m) => m.name).sort()).toEqual(['installment', 'inv-order', 'inv-order-line', 'payment', 'refund', 'student-plan']);
    // what the student list shows and filters by default never needs them
    expect(studentModel.order).not.toMatch(/balanceDue|overdueAmount|credit/);
    for (const key of studentModel.defaultFilters ?? []) {
      expect(JSON.stringify(studentModel.filters!.find((f) => f.key === key)!.domain), key).not.toMatch(/balanceDue|overdueAmount|credit/);
    }
  });

  it('a teacher: never in a record — the default list, the form, or a `fields` list asking for them (dropped, 200)', async (t) => {
    need(t);
    const list = await run(() => engine.search('student', { limit: 5 }), teacher);
    for (const r of list.records) for (const k of MONEY) expect(r, k).not.toHaveProperty(k);
    const rec = await run(() => engine.get('student', studentId), teacher);
    expect(rec).toHaveProperty('nameAr');
    for (const k of MONEY) expect(rec, k).not.toHaveProperty(k);
    // the a651ca2 list asked for its default columns, balanceDue among them
    for (const user of [teacher, teacherCashier, assistant]) {
      const r = await run(() => engine.search('student', { fields: ['nameAr', 'code', ...MONEY], domain: ['id', '=', studentId], limit: 5 }), user);
      expect(r.records).toEqual([{ id: studentId, nameAr: 'طالب الخصوصية', code: expect.any(String) }]);
    }
  });

  it('a teacher: 403 on filters (the «لديه مستحقات» filter too, nested), sorts, group-bys and sums; default sums leave them out', async (t) => {
    need(t);
    const owing = studentModel.filters!.find((f) => f.key === 'owing')!.domain;
    const domains: Domain[] = [owing, ['overdueAmount', '>', 0], { or: [['nameAr', 'ilike', 'x'], ['credit', '>', 0]] }, { not: ['balanceDue', '=', 0] }];
    for (const domain of domains) {
      expect(await failure(run(() => engine.search('student', { domain, limit: 5 }), teacher)), JSON.stringify(domain))
        .toMatchObject({ status: 403, code: 'field_forbidden' });
    }
    expect((await failure(run(() => engine.nameSearch('student', { q: 'ط', domain: ['balanceDue', '>', 0] }), teacher))).code).toBe('field_forbidden');
    expect(await failure(run(() => engine.search('student', { order: 'balanceDue desc', limit: 5 }), teacher)))
      .toEqual({ status: 403, code: 'field_forbidden', field: 'balanceDue' });
    expect((await failure(run(() => engine.readGroup('student', { groupBy: ['status'], sums: ['balanceDue'] }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.readGroup('student', { groupBy: ['balanceDue'] }), teacher))).code).toBe('field_forbidden');
    expect((await failure(run(() => engine.bulk('student', { action: 'archive', domain: ['balanceDue', '>', 1e9] }), as('teacher', ['student:update'], 1)))).code).toBe('field_forbidden');
    const groups = await run(() => engine.readGroup('student', { groupBy: ['status'] }), teacher);
    for (const g of groups.groups) for (const k of MONEY) expect(g.sums, k).not.toHaveProperty(k);
  });

  it('a teacher-limited user with export: the money columns are dropped; filtering or sorting by them is 403', async (t) => {
    need(t);
    const req = (o: Partial<ExportRequest>): ExportRequest => ({ fields: ['nameAr'], format: 'csv', lang: 'en', ...o });
    const out = fakeResponse();
    await run(() => exporter.export('student', req({ fields: ['nameAr', 'balanceDue', 'credit'], ids: [studentId] }), out.res), teacherCashier);
    const csv = await out.body;
    expect(csv.split('\r\n')[0]).toBe('﻿Name (AR)');
    expect(csv).toContain('طالب الخصوصية');
    expect((await failure(run(() => exporter.export('student', req({ order: 'balanceDue asc' }), fakeResponse().res), teacherCashier))).code).toBe('field_forbidden');
    expect((await failure(run(() => exporter.export('student', req({ domain: ['overdueAmount', '>', 0] }), fakeResponse().res), teacherCashier))).code).toBe('field_forbidden');
  });

  it('the money models are 403 for a teacher-limited user whatever the role grants; the accountant reads them', async (t) => {
    need(t);
    const teacherReader = as('teacher', ['payment:read', 'installment:read', 'student-plan:read', 'refund:read', 'payment:export'], 1);
    for (const model of ['payment', 'installment', 'student-plan', 'refund']) {
      expect(await failure(run(() => engine.search(model, { limit: 1 }), teacherReader)), model).toMatchObject({ status: 403, code: 'forbidden' });
      expect((await failure(run(() => engine.readGroup(model, { groupBy: ['state'] }), teacherReader))).status, model).toBe(403);
    }
    expect((await failure(run(() => exporter.export('payment', { fields: ['receiptNo'], format: 'csv', lang: 'ar' }, fakeResponse().res), teacherReader))).status).toBe(403);
    expect((await run(() => engine.search('payment', { limit: 1 }), as('accountant'))).records).toBeInstanceOf(Array);
  });

  it('a secretary (may see balances): defaults, fields, filters, sorts and sums all work', async (t) => {
    need(t);
    const list = await run(() => engine.search('student', { limit: 5, domain: ['id', '=', studentId] }), secretary);
    expect(list.records[0]).toMatchObject({ balanceDue: 0 });
    const rec = await run(() => engine.get('student', studentId), secretary);
    for (const k of MONEY) expect(rec, k).toHaveProperty(k);
    const r = await run(() => engine.search('student', { fields: ['nameAr', ...MONEY], domain: ['balanceDue', '>=', 0], order: 'balanceDue desc', limit: 5 }), secretary);
    expect(r.records.length).toBeGreaterThan(0);
    expect(r.records[0]).toHaveProperty('credit');
    const g = await run(() => engine.readGroup('student', { groupBy: ['status'], sums: ['balanceDue'] }), secretary);
    expect(g.groups[0]!.sums).toHaveProperty('balanceDue');
    const dflt = await run(() => engine.readGroup('student', { groupBy: ['status'] }), secretary);
    expect(dflt.groups[0]!.sums).toHaveProperty('balanceDue');
  });
});
