/**
 * Engine against a real tenant DB: `scripts/dev-tenant-db.sh a1` (override with ECMS_ENGINE_TEST_DB=<name>).
 * Skipped automatically when that database is not reachable.
 */
import { PassThrough } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import ExcelJS from 'exceljs';
import { drizzle } from 'drizzle-orm/node-postgres';
import type { Response } from 'express';
import { cairoToday, type Domain, type ExportRequest, type M2O } from '@ecms/shared';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { pg } from '../../src/db/pg.js';
import { runWithContext, type AuthUser } from '../../src/core/tenancy/tenant-context.js';
import { EngineService } from '../../src/registry/engine.service.js';
import { ExportService } from '../../src/registry/export.service.js';
import { dateBucketLabel } from '../../src/registry/query/labels.js';
import { devTenantDb, testOwner, withTenant } from '../helpers/tenant-ctx.js';

const DB_NAME = process.env['ECMS_ENGINE_TEST_DB'] ?? 'a1';
const TAG = `it-${Date.now().toString(36)}`;
const mine: Domain = ['tags', 'in', [TAG]];

const { db, pool } = devTenantDb(DB_NAME);
const engine = new EngineService();
const exporter = new ExportService();
let ready = false;

const run = <T>(fn: () => Promise<T>, user?: AuthUser) => withTenant(db, fn, user);
const need = (t: TestContext) => { if (!ready) t.skip(); };

/** Status + API error code of a rejected engine call. */
async function failure(p: Promise<unknown>): Promise<{ status?: number; code?: string; issues?: { path: string; code: string }[] }> {
  try {
    await p;
  } catch (e) {
    const ex = e as { getStatus?: () => number; getResponse?: () => { code?: string; issues?: { path: string; code: string }[] } };
    const body = ex.getResponse?.();
    return { status: ex.getStatus?.(), code: body?.code, issues: body?.issues?.map(({ path, code }) => ({ path, code })) };
  }
  throw new Error('expected a failure');
}

/** Minimal streaming stand-in for an Express Response; resolves with the full body. */
function fakeResponse(): { res: Response; body: Promise<Buffer>; headers: Record<string, string> } {
  const stream = new PassThrough();
  const headers: Record<string, string> = {};
  const chunks: Buffer[] = [];
  stream.on('data', (c: Buffer) => chunks.push(c));
  const body = new Promise<Buffer>((resolve, reject) => {
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
  const res = Object.assign(stream, {
    status: () => res,
    setHeader: (k: string, v: string) => { headers[k.toLowerCase()] = v; },
  }) as unknown as Response;
  return { res, body, headers };
}

const ids: Record<string, number> = {};
let grade1: M2O;
let grade2: M2O;

beforeAll(async () => {
  try {
    await pool.query('select 1 from students limit 1');
    ready = true;
  } catch {
    ready = false;
  }
});

afterAll(async () => {
  await pool.end();
});

describe(`generic engine on ecms_t_${DB_NAME}`, () => {
  it('name_search finds grades by Arabic short names', async (t) => {
    need(t);
    const g1 = await run(() => engine.nameSearch('grade', { q: 'الاول الثانوى' }));
    const g2 = await run(() => engine.nameSearch('grade', { q: 'الثاني الثانوي', limit: 1 }));
    expect(g1[0]?.display).toBe('الصف الأول الثانوي');
    grade1 = g1[0]!;
    grade2 = g2[0]!;
    expect(g2).toHaveLength(1);
  });

  it('create: validates, normalizes phones, assigns the code, returns the get() shape', async (t) => {
    need(t);
    const a = await run(() => engine.create('student', { nameAr: 'محمد أحمد  علي', phone: '01012345678', gradeId: grade1.id, gender: 'male', tags: [TAG] }));
    const b = await run(() => engine.create('student', { nameAr: 'مُحَمَّد حسن', phone: '٠١١٢٣٤٥٦٧٨٩', gradeId: grade1.id, tags: [TAG] }));
    const c = await run(() => engine.create('student', { nameAr: 'أحمد محمود', guardianPhone: '0223456789', gradeId: { id: grade2.id }, gender: 'female', tags: [TAG] }));
    Object.assign(ids, { a: a.id, b: b.id, c: c.id });
    expect(a).toMatchObject({ nameAr: 'محمد أحمد علي', phone: '+201012345678', status: 'active', active: true, balanceDue: 0, gradeId: grade1 });
    expect(a['code']).toMatch(/^ST\d{5}$/);
    expect(b['phone']).toBe('+201123456789');
    expect(c['guardianPhone']).toBe('+20223456789');
    expect(c['createdAt']).toBeInstanceOf(Date);
  });

  it('create: 422 with field issues', async (t) => {
    need(t);
    const f = await failure(run(() => engine.create('student', { phone: '0131234567', gradeId: 999_999 })));
    expect(f.status).toBe(422);
    expect(f.issues).toEqual(expect.arrayContaining([{ path: 'nameAr', code: 'required' }, { path: 'phone', code: 'invalid_mobile' }]));
    const ref = await failure(run(() => engine.create('student', { nameAr: 'x', gradeId: 999_999, tags: [TAG] })));
    expect(ref).toMatchObject({ status: 422, issues: [{ path: 'gradeId', code: 'invalid_reference' }] });
  });

  it('search: Arabic-normalized tokens, phone variants, order, paging, total', async (t) => {
    need(t);
    const r = await run(() => engine.search('student', { search: 'محمد', domain: mine, order: 'nameAr asc' }));
    expect(r.total).toBe(2);
    expect(r.records.map((x) => x['nameAr'])).toEqual(['محمد أحمد علي', 'مُحَمَّد حسن']);
    expect(r.records[0]!['gradeId']).toEqual(grade1);
    const byPhone = await run(() => engine.search('student', { search: '1123456789', domain: mine }));
    expect(byPhone.records.map((x) => x.id)).toEqual([ids['b']]);
    const page = await run(() => engine.search('student', { domain: mine, limit: 2, fields: ['nameAr', 'gradeId'] }));
    expect(page.total).toBe(3);
    expect(Object.keys(page.records[0]!).sort()).toEqual(['gradeId', 'id', 'nameAr']);
    const past = await run(() => engine.search('student', { domain: mine, offset: 50 }));
    expect(past).toEqual({ records: [], total: 3 });
    const both = await run(() => engine.search('student', { search: 'احمد محمد', domain: mine }));
    expect(both.records.map((x) => x.id)).toEqual([ids['a']]);
  });

  it('read_group: counts, sums, localized labels, per-group domains', async (t) => {
    need(t);
    const g = await run(() => engine.readGroup('student', { groupBy: ['gradeId'], domain: mine }));
    expect(g.total).toBe(3);
    expect(g.groups.map((x) => [x.key[0], x.labels[0], x.count])).toEqual([
      [grade1.id, 'الصف الأول الثانوي', 2],
      [grade2.id, 'الصف الثاني الثانوي', 1],
    ]);
    expect(g.groups[0]!.sums).toEqual({ balanceDue: 0, overdueAmount: 0 });
    expect(g.groups[0]!.domain).toEqual(['gradeId', '=', grade1.id]);
    const expand = await run(() => engine.search('student', { domain: { and: [mine, g.groups[1]!.domain] } }));
    expect(expand.records.map((x) => x.id)).toEqual([ids['c']]);

    const month = await run(() => engine.readGroup('student', { groupBy: ['joinDate:month'], domain: mine }));
    expect(month.groups).toHaveLength(1);
    expect(month.groups[0]!.labels).toEqual([dateBucketLabel(cairoToday().slice(0, 8) + '01', 'month', 'ar')]);

    const two = await run(() => engine.readGroup('student', { groupBy: ['gradeId', 'gender'], domain: mine }));
    expect(two.groups.map((x) => [x.key, x.labels[1], x.count])).toEqual([
      [[grade1.id, 'male'], 'ذكر', 1],
      [[grade1.id, null], 'غير محدد', 1],
      [[grade2.id, 'female'], 'أنثى', 1],
    ]);
  });

  it('name_search: prefix matches first, returns {id, display}', async (t) => {
    need(t);
    const r = await run(() => engine.nameSearch('student', { q: 'محمد', domain: mine }));
    expect(r).toEqual([{ id: ids['a'], display: 'محمد أحمد علي' }, { id: ids['b'], display: 'مُحَمَّد حسن' }]);
  });

  it('update: diff-only write with audit; 422 and 404 paths', async (t) => {
    need(t);
    const u = await run(() => engine.update('student', ids['a']!, { phone: '+20 129 876 5432', notes: 'ملاحظة', code: 'IGNORED' }));
    expect(u).toMatchObject({ phone: '+201298765432', notes: 'ملاحظة' });
    expect(u['code']).not.toBe('IGNORED');
    const audit = await pool.query(`select action, changes from audit_log where model = 'student' and record_id = $1 order by id`, [ids['a']]);
    expect(audit.rows.map((r: { action: string }) => r.action)).toEqual(['create', 'update']);
    expect(audit.rows[1].changes).toEqual({ phone: ['+201012345678', '+201298765432'], notes: [null, 'ملاحظة'] });
    expect(await failure(run(() => engine.update('student', ids['a']!, { phone: '123' })))).toMatchObject({ status: 422, issues: [{ path: 'phone', code: 'invalid_mobile' }] });
    expect(await failure(run(() => engine.update('student', 99_999_999, { notes: 'x' })))).toMatchObject({ status: 404, code: 'not_found' });
  });

  it('delete archives archivable records; bulk unarchive/update', async (t) => {
    need(t);
    await run(() => engine.remove('student', ids['c']!));
    expect((await run(() => engine.search('student', { domain: mine }))).total).toBe(2);
    const archived = await run(() => engine.search('student', { domain: mine, active: 'archived' }));
    expect(archived.records.map((x) => x.id)).toEqual([ids['c']]);
    expect((await run(() => engine.get('student', ids['c']!)))['active']).toBe(false);
    expect(await run(() => engine.bulk('student', { action: 'unarchive', ids: [ids['c']!] }))).toEqual({ affected: 1 });
    // a bulk update takes only `bulkEdit` fields (student.status is not one): refused as a whole, then edited one by one
    expect(await failure(run(() => engine.bulk('student', { action: 'update', domain: mine, values: { status: 'suspended' } })))).toMatchObject({ status: 422, code: 'bulk_field_not_allowed' });
    for (const k of ['a', 'b', 'c']) await run(() => engine.update('student', ids[k]!, { status: 'suspended' }));
    const suspended = await run(() => engine.readGroup('student', { groupBy: ['status'], domain: mine }));
    expect(suspended.groups.map((x) => [x.labels[0], x.count])).toEqual([['موقوف', 3]]);
  });

  it('hard-deletes non-archivable models', async (t) => {
    need(t);
    const fav = await run(() => engine.create('saved-filter', { model: 'student', name: TAG, domain: mine }));
    expect(fav['userId']).toBeNull();
    await run(() => engine.remove('saved-filter', fav.id));
    expect(await failure(run(() => engine.get('saved-filter', fav.id)))).toMatchObject({ status: 404 });
  });

  it('enforces permissions and crud switches', async (t) => {
    need(t);
    const reader: AuthUser = { ...testOwner, id: 2, isOwner: false, roles: ['assistant'], perms: new Set(['student:read']) };
    expect((await run(() => engine.search('student', { domain: mine }), reader)).total).toBe(3);
    expect(await failure(run(() => engine.create('student', { nameAr: 'x' }), reader))).toMatchObject({ status: 403, code: 'forbidden' });
    expect(await failure(run(() => engine.create('payment', { amount: 1 })))).toMatchObject({ status: 403, code: 'crud_disabled' });
    expect(await failure(run(() => engine.search('nope', {})))).toMatchObject({ status: 404 });
    expect(await failure(run(() => engine.search('student', { domain: ['searchText', '=', 'x'] })))).toMatchObject({ status: 400, code: 'field_unknown' });
  });

  it('exports xlsx (RTL, real dates, local phones, labels)', async (t) => {
    need(t);
    const { res, body, headers } = fakeResponse();
    const req: ExportRequest = { domain: mine, order: 'nameAr asc', fields: ['code', 'nameAr', 'phone', 'gradeId', 'status', 'joinDate', 'balanceDue'], format: 'xlsx', lang: 'ar' };
    await run(() => exporter.export('student', req, res));
    const wb = new ExcelJS.Workbook();
    const buf = await body;
    await wb.xlsx.load(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(headers['content-disposition']).toContain(`filename*=UTF-8''${encodeURIComponent('الطلاب_')}`);
    expect(headers['x-export-rows']).toBe('3');
    expect(ws.views[0]).toMatchObject({ rightToLeft: true, state: 'frozen', ySplit: 1 });
    expect(ws.rowCount).toBe(4);
    expect(ws.getRow(1).values).toEqual([undefined, 'كود الطالب', 'اسم الطالب', 'رقم محمول الطالب', 'الصف الدراسي', 'الحالة', 'تاريخ الالتحاق', 'المستحق']);
    const first = ws.getRow(2);
    expect(first.getCell(2).value).toBe('أحمد محمود');
    expect(ws.getRow(3).getCell(3).value).toBe('01298765432');
    expect(first.getCell(4).value).toBe('الصف الثاني الثانوي');
    expect(first.getCell(5).value).toBe('موقوف');
    expect(first.getCell(6).value).toBeInstanceOf(Date);
    expect(first.getCell(7).numFmt).toBe('#,##0 "ج.م"');
  });

  it('exports import-compatible CSV with BOM (keys mode)', async (t) => {
    need(t);
    const { res, body } = fakeResponse();
    await run(() => exporter.export('student', { ids: [ids['b']!], fields: ['nameAr', 'gradeId', 'status'], format: 'csv', lang: 'en', keys: true }, res));
    const text = (await body).toString('utf8');
    expect(text.startsWith('﻿')).toBe(true);
    const lines = text.slice(1).trim().split('\r\n');
    expect(lines[0]).toBe('code,nameAr,gradeId,status');
    expect(lines[1]).toMatch(/^ST\d{5},مُحَمَّد حسن,الصف الأول الثانوي,suspended$/);
  });

  it('works on the platform host with the platform registry', async (t) => {
    need(t);
    const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
    try {
      const admin: AuthUser = { ...testOwner, kind: 'platform', roles: [], perms: new Set() };
      const ctx = {
        kind: 'platform' as const, tenant: null, db: null, user: admin, lang: 'en' as const, host: 'ecms.localhost',
        platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
      };
      const r = await runWithContext(ctx, () => engine.search('tenant', { search: 'zz-no-match' }));
      expect(r).toEqual({ records: [], total: 0 });
      const g = await runWithContext(ctx, () => engine.readGroup('tenant', { groupBy: ['status'] }));
      expect(Array.isArray(g.groups)).toBe(true);
      const tenantUser = await failure(runWithContext({ ...ctx, user: testOwner }, () => engine.search('tenant', {})));
      expect(tenantUser.status).toBe(403);
    } finally {
      await platformPool.end();
    }
  });
});
