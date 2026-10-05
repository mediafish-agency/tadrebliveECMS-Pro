/**
 * Routes of the generic controller through a real Nest HTTP server (request context injected by a
 * test middleware in place of A2's tenancy middleware). Needs `scripts/dev-tenant-db.sh a1`; skipped otherwise.
 */
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { RegistryModule } from '../../src/registry/registry.module.js';
import { devTenantDb, testOwner } from '../helpers/tenant-ctx.js';

const DB_NAME = process.env['ECMS_ENGINE_TEST_DB'] ?? 'a1';
const TAG = `http-${Date.now().toString(36)}`;
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: 'ecms_platform', max: 1 });
let app: INestApplication | undefined;
let base = '';

const need = (t: TestContext) => { if (!app) t.skip(); };

async function call(method: string, path: string, body?: unknown): Promise<{ status: number; json: unknown; headers: Headers; raw: ArrayBuffer }> {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
  const raw = await res.arrayBuffer();
  const text = new TextDecoder().decode(raw);
  let json: unknown = null;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: res.status, json, headers: res.headers, raw };
}

beforeAll(async () => {
  try {
    await pool.query('select 1 from students limit 1');
  } catch {
    return;
  }
  const moduleRef = await Test.createTestingModule({ imports: [RegistryModule] }).compile();
  app = moduleRef.createNestApplication({ logger: false });
  app.use((_req: unknown, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant: null, db, user: testOwner, lang: 'ar', host: 'test.ecms.localhost',
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    runWithContext(c, next);
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  await pool.end();
  await platformPool.end();
});

describe('GenericController over HTTP', () => {
  it('CRUD round trip with proper status codes', async (t) => {
    need(t);
    const created = await call('POST', '/api/m/student', { nameAr: 'سارة محمود', phone: '01512345678', tags: [TAG] });
    expect(created.status).toBe(201);
    const id = (created.json as { id: number }).id;
    expect(created.json).toMatchObject({ phone: '+201512345678', gradeId: null });

    expect((await call('GET', `/api/m/student/${id}`)).json).toMatchObject({ id, nameAr: 'سارة محمود' });
    expect((await call('PATCH', `/api/m/student/${id}`, { status: 'graduated' })).json).toMatchObject({ status: 'graduated' });
    expect((await call('DELETE', `/api/m/student/${id}`)).status).toBe(204);
    expect((await call('GET', `/api/m/student/${id}`)).json).toMatchObject({ active: false });
  });

  it('search / read_group / name_search / bulk respond with 200 JSON', async (t) => {
    need(t);
    const domain = ['tags', 'in', [TAG]];
    const s = await call('POST', '/api/m/student/search', { domain, active: 'all' });
    expect(s.status).toBe(200);
    expect((s.json as { total: number }).total).toBe(1);
    const g = await call('POST', '/api/m/student/read_group', { domain, groupBy: ['status'], active: 'all' });
    expect((g.json as { groups: { labels: string[] }[] }).groups[0]!.labels).toEqual(['متخرج']);
    const n = await call('POST', '/api/m/grade/name_search', { q: 'ثانوي' });
    expect(n.status).toBe(200);
    const b = await call('POST', '/api/m/student/bulk', { action: 'unarchive', domain });
    expect(b.json).toEqual({ affected: 1 });
  });

  it('maps errors: 404 non-numeric id / unknown model, 400 bad domain, 422 bad body', async (t) => {
    need(t);
    expect((await call('GET', '/api/m/student/abc')).status).toBe(404);
    expect((await call('POST', '/api/m/nope/search', {})).status).toBe(404);
    const bad = await call('POST', '/api/m/student/search', { domain: ['passwordHash', '=', 'x'] });
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ code: 'field_unknown' });
    expect((await call('POST', '/api/m/student/search', { limit: 'lots' })).status).toBe(422);
    const invalid = await call('POST', '/api/m/student', { nameAr: '' });
    expect(invalid.status).toBe(422);
    expect(invalid.json).toMatchObject({ code: 'validation', issues: [{ path: 'nameAr', code: 'required' }] });
  });

  it('streams an xlsx export as an attachment', async (t) => {
    need(t);
    const r = await call('POST', '/api/m/student/export', { domain: ['tags', 'in', [TAG]], fields: ['code', 'nameAr'], format: 'xlsx', lang: 'ar' });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toContain('spreadsheetml');
    expect(r.headers.get('content-disposition')).toMatch(/^attachment; filename="student_\d{4}-\d{2}-\d{2}\.xlsx"; filename\*=UTF-8''/);
    expect(new Uint8Array(r.raw).slice(0, 2)).toEqual(new Uint8Array([0x50, 0x4b])); // zip
  });
});
