/**
 * «الحسابات» over HTTP (a real Nest server with the global guards; the domain test DB, ECMS_DOMAIN_TEST_DB; the platform
 * pool on PLATFORM_DB): who may do what, per seeded role (docs/ACCOUNTING.md §13) — owner, admin, accountant, secretary,
 * teacher, assistant, the kiosk device — and a teacher-limited user who also holds the accountant role (never anything of
 * it, whatever the roles grant). Plus: the secretary's lists show her own documents only; the report's Excel file;
 * 401 signed out. ACC-2: vendors, bills, payments, aging, the balance sheet (acc:read / the vendor models: owner, admin,
 * accountant), the period lock (acc:close: owner and admin, never the accountant), the opening balances (acc:journal).
 */
import '../core/test-env.js';
import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { APP_FILTER } from '@nestjs/core';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { ACC_LIMITS, API, cairoToday, type CashDocResponse, type RecordData, type VendorDocResponse, type VendorOpenItems, type VendorSummary } from '@ecms/shared';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { pg } from '../../src/db/pg.js';
import * as platformSchema from '../../src/db/platform.schema.js';
import type { PlatformDb } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { RegistryModule } from '../../src/registry/registry.module.js';
import { AccountingModule } from '../../src/accounting/accounting.module.js';
import { drainQueue } from '../../src/accounting/queue.js';
import type { TenantConn } from '../../src/db/types.js';
import { devTenantDb } from '../helpers/tenant-ctx.js';
import { DB_NAME, RUN, TEST_TENANT, keepActive, mkTeacher, mkUser, openNotifDb, type TestUser } from '../notifications/fixtures.js';

const { up, end } = await openNotifDb();
const { db, pool } = devTenantDb(DB_NAME);
const platformPool = new pg.Pool({ host: 'localhost', port: 5433, user: 'ecms_app', password: 'ecms_dev_pw', database: process.env['PLATFORM_DB'] ?? 'ecms_platform', max: 1 });
const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
const audience = `t:${TEST_TENANT.id}`;

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };

async function call(method: string, path: string, o: { token?: string; body?: unknown; key?: boolean; form?: FormData } = {}): Promise<{ status: number; json: unknown; type: string }> {
  const headers: Record<string, string> = {};
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  if (o.key) headers['idempotency-key'] = `acc-http-${RUN}-${Math.random().toString(36).slice(2)}`;
  const res = await fetch(base + path, { method, headers, body: o.form ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
  const type = res.headers.get('content-type') ?? '';
  const text = type.includes('json') ? await res.text() : '';
  return { status: res.status, json: type.includes('json') && text ? JSON.parse(text) : null, type };
}

const users: Record<string, TestUser> = {};
const tok: Record<string, string> = {};
const ROLES = ['owner', 'admin', 'accountant', 'secretary', 'teacher', 'assistant', 'kiosk', 'teacherAcc'] as const;
type Who = (typeof ROLES)[number];
let cat = 0;

beforeAll(async () => {
  if (!up) return;
  const teacherId = await mkTeacher(db);
  for (const [k, roles] of Object.entries({ owner: ['owner'], admin: ['admin'], accountant: ['accountant'], secretary: ['secretary'], assistant: ['assistant'], kiosk: ['kiosk'] })) {
    users[k] = await mkUser(db, roles, { session: true });
  }
  users['teacher'] = await mkUser(db, ['teacher'], { session: true, teacherId });
  users['teacherAcc'] = await mkUser(db, ['teacher', 'accountant'], { session: true, teacherId });
  for (const [k, u] of Object.entries(users)) tok[k] = await tokens.signAccess(u.id, 0, audience);
  cat = ((await db.execute(sql`select id from acc_accounts where system_key = 'exp_supplies'`)).rows[0] as { id: number }).id;

  const moduleRef = await Test.createTestingModule({
    imports: [AuthModule, RegistryModule, AccountingModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = moduleRef.createNestApplication<NestExpressApplication>({ logger: false });
  app.use((req: { ecms?: ReqCtx; ip?: string }, _res: unknown, next: () => void) => {
    const c: ReqCtx = {
      kind: 'tenant', tenant: TEST_TENANT, db, lang: 'ar', host: 'test.ecms.localhost', ip: req.ip,
      platformDb: drizzle({ client: platformPool, schema: platformSchema, casing: 'snake_case' }) as PlatformDb,
    };
    req.ecms = c;
    runWithContext(c, next);
  });
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  // the secretary's shift on a drawer of this run (her expenses go on her own open drawer only)
  const drawers = ((await db.execute(sql`select id from acc_accounts where system_key = 'drawers'`)).rows[0] as { id: number }).id;
  const drawer = (await call('POST', API.acc.accounts, { token: tok['accountant'], body: { code: `1102${RUN.replace(/\D/g, '').slice(-7)}`, nameAr: `صندوق ${RUN}`, parentId: drawers, treasuryKind: 'drawer' } })).json as { id: number };
  const sh = await call('POST', API.acc.openShift, { token: tok['secretary'], body: { drawerId: drawer.id, openingFloat: 0 } });
  if (sh.status !== 201) throw new Error(`the secretary's shift: ${sh.status} ${JSON.stringify(sh.json)}`);
  shiftId = (sh.json as { id: number }).id;
});
let shiftId = 0;

afterAll(async () => {
  if (app && shiftId) await call('POST', API.acc.closeShift(shiftId), { token: tok['secretary'], body: { counted: 0, varianceReason: 'نهاية الاختبار' } }).catch(() => undefined);
  if (up) await db.execute(sql`update users set active = false where id = any(${pgArray(Object.values(users).map((u) => u.id))}::int[])`);
  await app?.close().catch(() => undefined);
  await pool.end();
  await platformPool.end();
  await end();
});

/** Each role's status for one call. */
async function matrix(method: string, path: string, o: { body?: unknown; key?: boolean } = {}): Promise<Record<Who, number>> {
  const out = {} as Record<Who, number>;
  for (const r of ROLES) out[r] = (await call(method, path, { ...o, token: tok[r] })).status;
  return out;
}

const only = (ok: readonly Who[], yes: number, no = 403): Record<Who, number> =>
  Object.fromEntries(ROLES.map((r) => [r, ok.includes(r) ? yes : no])) as Record<Who, number>;

describe('«الحسابات» over HTTP: who may do what', () => {
  keepActive(db, () => Object.values(users));

  it('reports, the journal, the chart, the dashboard: acc:read (owner, admin, accountant) — never a teacher, even with the accountant role', async (t) => {
    need(t);
    const readers = ['owner', 'admin', 'accountant'] as const;
    expect(await matrix('GET', API.acc.report('trial-balance'))).toEqual(only(readers, 200));
    expect(await matrix('GET', API.acc.dashboard)).toEqual(only(readers, 200));
    expect(await matrix('GET', API.acc.accounts)).toEqual(only(readers, 200));
    expect(await matrix('GET', API.acc.settings)).toEqual(only(readers, 200));
    expect(await matrix('GET', API.acc.goLive)).toEqual(only(readers, 200));
    expect(await matrix('POST', API.acc.goLive, { body: { balances: [], cashStopped: true } })).toEqual({ ...only(readers, 409), }); // live already: acc_already_live
    // the reconciliation: GET reads the stored run; POST runs it (acc:journal)
    expect(await matrix('POST', API.acc.reconcile)).toEqual(only(readers, 200));
    const stored = await call('GET', API.acc.report('reconciliation'), { token: tok['accountant'] });
    expect((stored.json as { checks: unknown[] }).checks.length).toBeGreaterThan(0);
    expect(await matrix('POST', '/api/m/acc-entry/search', { body: { limit: 1 } })).toEqual(only(readers, 200));
    expect((await call('GET', API.acc.report('trial-balance'))).status).toBe(401);
    const x = await call('GET', `${API.acc.report('income-statement')}?format=xlsx`, { token: tok['accountant'] });
    expect(x.status).toBe(200);
    expect(x.type).toContain('spreadsheetml');
  });

  it('the cash forms and the shift: the secretary too; assistants, teachers and the kiosk never', async (t) => {
    need(t);
    const desk = ['owner', 'admin', 'accountant', 'secretary'] as const;
    expect(await matrix('GET', API.acc.options)).toEqual(only(desk, 200));
    expect(await matrix('GET', API.acc.currentShift)).toEqual(only(desk, 200));
    // the back office (no shift) for those who may choose a treasury; the secretary on her own open drawer
    const created = await matrix('POST', API.acc.expenses, { body: { categoryId: cat, amount: 1 }, key: true });
    expect(created).toEqual(only(desk, 201));
    // an expense category is not an income one: 422 for those allowed past the permission check
    expect(await matrix('POST', API.acc.income, { body: { categoryId: cat, amount: 1 }, key: true })).toEqual(only(desk, 422));
  });

  it('approving, manual journals, transfers: the accountant and the admin, never the secretary', async (t) => {
    need(t);
    const big = (await call('POST', API.acc.expenses, { token: tok['secretary'], body: { categoryId: cat, amount: 100_000 }, key: true })).json as CashDocResponse;
    expect(big.state).toBe('pending');
    expect((await call('POST', API.acc.approveExpense(big.id), { token: tok['secretary'] })).status).toBe(403);
    expect((await call('POST', API.acc.approveExpense(big.id), { token: tok['teacherAcc'] })).status).toBe(403);
    expect((await call('POST', API.acc.approveExpense(big.id), { token: tok['accountant'] })).status).toBe(200);
    // no one approves their own: the accountant's pending… never pending (an approver posts at once), so the rule is in the
    // service (cash.int.spec.ts); here: the secretary may not void it either
    expect((await call('POST', API.acc.voidDoc('expense', big.id), { token: tok['secretary'], body: { reason: 'إلغاء' } })).status).toBe(403);
    const cash = ((await db.execute(sql`select id from acc_accounts where system_key = 'cash_main'`)).rows[0] as { id: number }).id;
    const owner = ((await db.execute(sql`select id from acc_accounts where system_key = 'owner_current'`)).rows[0] as { id: number }).id;
    const journal = { date: new Date().toISOString().slice(0, 10), memo: 'قيد تجربة الصلاحيات', lines: [{ accountId: owner, debit: 1 }, { accountId: cash, credit: 1 }] };
    expect(await matrix('POST', API.acc.journals, { body: journal, key: true })).toEqual(only(['owner', 'admin', 'accountant'], 201));
    const bank = ((await db.execute(sql`select id from acc_accounts where system_key = 'bank_main'`)).rows[0] as { id: number }).id;
    expect(await matrix('POST', API.acc.transfers, { body: { kind: 'transfer', amount: 1, fromId: cash, toId: bank }, key: true }))
      .toEqual(only(['owner', 'admin', 'accountant'], 201));
  });

  it('the secretary lists only the documents she recorded; a teacher-limited user gets 403 on every accounting model', async (t) => {
    need(t);
    const mine = (await call('POST', API.acc.expenses, { token: tok['secretary'], body: { categoryId: cat, amount: 2, note: 'سكرتارية' }, key: true })).json as CashDocResponse;
    const theirs = (await call('POST', API.acc.expenses, { token: tok['accountant'], body: { categoryId: cat, amount: 3 }, key: true })).json as CashDocResponse;
    const list = (await call('POST', '/api/m/expense/search', { token: tok['secretary'], body: { limit: 10_000 } })).json as { records: RecordData[] };
    const ids = list.records.map((r) => r.id);
    expect(ids).toContain(mine.id);
    expect(ids).not.toContain(theirs.id);
    for (const m of ['expense', 'income', 'cash-transfer', 'cash-session', 'acc-entry', 'acc-line', 'acc-account']) {
      expect((await call('POST', `/api/m/${m}/search`, { token: tok['teacherAcc'], body: { limit: 1 } })).status, m).toBe(403);
    }
    // attachments: bound to their uploader until an expense holds them, then readable through it
    const form = new FormData();
    form.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: 'image/png' }), 'r.png');
    const att = (await call('POST', API.acc.attachments, { token: tok['secretary'], form })).json as { id: number };
    expect((await call('GET', API.acc.attachment(att.id), { token: tok['accountant'] })).status).toBe(403);
    expect((await call('GET', API.acc.attachment(att.id), { token: tok['secretary'] })).status).toBe(200);
    const withPhoto = (await call('POST', API.acc.expenses, { token: tok['secretary'], body: { categoryId: cat, amount: 4, attachmentId: att.id }, key: true })).json as CashDocResponse;
    expect(withPhoto.id).toBeGreaterThan(0);
    expect((await call('GET', API.acc.attachment(att.id), { token: tok['accountant'] })).status).toBe(200);
    expect((await call('GET', API.acc.attachment(att.id), { token: tok['teacherAcc'] })).status).toBe(403);
    // the center's quota
    const filler = ((await db.execute(sql`insert into acc_attachments (mime, size, data, created_by) values ('image/png', ${ACC_LIMITS.attachmentsTotalMax}, '\\x00'::bytea, ${users['secretary']!.id}) returning id`)).rows[0] as { id: number }).id;
    const form2 = new FormData();
    form2.append('file', new Blob([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])], { type: 'image/png' }), 'r.png');
    expect((await call('POST', API.acc.attachments, { token: tok['secretary'], form: form2 })).status).toBe(413);
    await db.execute(sql`delete from acc_attachments where id = ${filler}`);
    // each user's share of it: the secretary's own attachments full, the accountant still uploads
    const mineFull = ((await db.execute(sql`insert into acc_attachments (mime, size, data, created_by) values ('image/png', ${ACC_LIMITS.attachmentsPerUserMax}, '\\x00'::bytea, ${users['secretary']!.id}) returning id`)).rows[0] as { id: number }).id;
    try {
      const over = await call('POST', API.acc.attachments, { token: tok['secretary'], form: form2 });
      expect([over.status, (over.json as { code?: string }).code]).toEqual([413, 'acc_attachment_user_quota']);
      const theirs2 = await call('POST', API.acc.attachments, { token: tok['accountant'], form: form2 });
      expect(theirs2.status).toBe(201);
      await db.execute(sql`delete from acc_attachments where id = ${(theirs2.json as { id: number }).id}`);
    } finally {
      await db.execute(sql`delete from acc_attachments where id = ${mineFull}`);
    }
    // a user with neither expense:create nor vendor-bill:create is refused BEFORE the upload is read: a 4 MB file is 403
    // (the guard), never 413 (the FileInterceptor buffering it first) — review fix 3
    const big = new FormData();
    big.append('file', new Blob([Buffer.alloc(4 * 1024 * 1024, 1)], { type: 'image/png' }), 'big.png');
    for (const who of ['assistant', 'teacher', 'kiosk'] as const) {
      expect((await call('POST', API.acc.attachments, { token: tok[who], form: big })).status, who).toBe(403);
    }
    expect((await call('POST', API.acc.attachments, { token: tok['accountant'], form: big })).status).toBe(413);
    // the voucher: the secretary her own only
    expect((await call('GET', API.acc.voucher('expense', mine.id), { token: tok['secretary'] })).status).toBe(200);
    expect((await call('GET', API.acc.voucher('expense', theirs.id), { token: tok['secretary'] })).status).toBe(403);
  });

  it('ACC-2: vendors, bills, payments, aging, the balance sheet — owner, admin, accountant; the period lock — acc:close; the opening — acc:journal', async (t) => {
    need(t);
    const staff = ['owner', 'admin', 'accountant'] as const;
    const vendor = ((await db.execute(sql`insert into inv_suppliers (name) values (${`مورد ${RUN}`}) returning id`)).rows[0] as { id: number }).id;
    expect(await matrix('GET', API.acc.vendors)).toEqual(only(staff, 200));
    expect(await matrix('GET', API.acc.vendorOpen(vendor))).toEqual(only(staff, 200));
    const bills = await matrix('POST', API.acc.vendorBills, { body: { vendorId: vendor, kind: 'expense', lines: [{ accountId: cat, amount: 10 }] }, key: true });
    expect(bills).toEqual(only(staff, 201));
    const b = (await call('POST', API.acc.vendorBills, { token: tok['accountant'], body: { vendorId: vendor, kind: 'expense', lines: [{ accountId: cat, amount: 5 }] }, key: true })).json as VendorDocResponse;
    expect(await matrix('GET', API.acc.vendorBill(b.id))).toEqual(only(staff, 200));
    expect(await matrix('POST', '/api/m/vendor-bill/search', { body: { limit: 1 } })).toEqual(only(staff, 200));
    expect(await matrix('POST', '/api/m/vendor-payment/search', { body: { limit: 1 } })).toEqual(only(staff, 200));
    const cash = ((await db.execute(sql`select id from acc_accounts where system_key = 'cash_main'`)).rows[0] as { id: number }).id;
    expect(await matrix('POST', API.acc.vendorPayments, { body: { vendorId: vendor, amount: 1, treasuryId: cash }, key: true })).toEqual(only(staff, 201));
    // the void: vendor-bill:delete (the secretary, a teacher with the accountant role: never)
    for (const who of ['secretary', 'teacherAcc', 'assistant'] as const) {
      expect((await call('POST', API.acc.voidVendorBill(b.id), { token: tok[who], body: { reason: 'إلغاء' } })).status, who).toBe(403);
    }
    expect((await call('POST', API.acc.voidVendorBill(b.id), { token: tok['accountant'], body: { reason: 'إلغاء للتجربة' } })).status).toBe(200);
    for (const kind of ['ap-aging', 'ar-aging', 'balance-sheet'] as const) {
      expect(await matrix('GET', API.acc.report(kind)), kind).toEqual(only(staff, 200));
    }
    expect(await matrix('GET', `${API.acc.report('vendor-statement')}?vendorId=${vendor}`)).toEqual(only(staff, 200));
    const x = await call('GET', `${API.acc.report('balance-sheet')}?format=xlsx`, { token: tok['accountant'] });
    expect([x.status, x.type.includes('spreadsheetml')]).toEqual([200, true]);
    // the period lock: read with acc:read or acc:close; set with acc:close (owner, admin) — today itself refused, so nothing locks here
    expect(await matrix('GET', API.acc.periodLock)).toEqual(only(staff, 200));
    const lock = await matrix('POST', API.acc.periodLock, { body: { lockDate: cairoToday() } });
    expect(lock).toEqual({ ...only(['owner', 'admin'], 422), accountant: 403 });
    // the goods receipts' costs only with report:finance (review fix 8): a vendor clerk (the vendor models, no report:finance)
    // sees the receipt and the bill, without their value
    const clerkRole = `vendor_clerk_${RUN.replace(/\W/g, '')}`.slice(0, 40);
    await db.execute(sql`insert into roles (key, name_ar, permissions, is_system) values (${clerkRole}, 'موظف المشتريات', ${pgArray(['vendor-bill:read', 'vendor-bill:create', 'vendor-payment:read'])}::text[], false)`);
    const clerk = await mkUser(db, [clerkRole], { session: true });
    users['clerk'] = clerk;
    const clerkTok = await tokens.signAccess(clerk.id, 0, audience);
    // a goods receipt of the vendor on account (rows as receiveGoods writes them; this app has no inventory module): 4 × 25
    const item = ((await db.execute(sql`insert into inv_items (code, name_ar, kind, barcode, barcode_type) values (${`IT${RUN}`.slice(0, 20)}, ${`كتاب ${RUN}`}, 'book', ${`29${Date.now()}`.slice(0, 13)}, 'internal') returning id`)).rows[0] as { id: number }).id;
    const gr = { receiptId: ((await db.execute(sql`insert into inv_receipts (receipt_no, supplier_id, total_qty, total_cost) values (${`GR-T-${RUN}`}, ${vendor}, 4, 100) returning id`)).rows[0] as { id: number }).id };
    await db.execute(sql`insert into inv_moves (item_id, location_id, kind, qty, unit_cost, receipt_id) values (${item}, (select id from inv_locations where is_default), 'receive', 4, 25, ${gr.receiptId})`);
    await db.execute(sql`insert into inv_stock (item_id, location_id, on_hand, avg_cost) values (${item}, (select id from inv_locations where is_default), 4, 25)`);
    await drainQueue(db as unknown as TenantConn, { maxRounds: 5 }); // the moves' 2105 credit posted, as receiveGoods' flush would
    const asClerk = (await call('GET', API.acc.vendorOpen(vendor), { token: clerkTok })).json as VendorOpenItems;
    expect(asClerk.receipts.find((r) => r.id === gr.receiptId)).toMatchObject({ totalCost: null, grni: null });
    const asAccountant = (await call('GET', API.acc.vendorOpen(vendor), { token: tok['accountant'] })).json as VendorOpenItems;
    expect(asAccountant.receipts.find((r) => r.id === gr.receiptId)).toMatchObject({ totalCost: 100, grni: 100 });
    expect(((await call('GET', API.acc.vendors, { token: clerkTok })).json as VendorSummary[]).find((x) => x.id === vendor)?.unbilled).toBeNull();
    const rb = (await call('POST', API.acc.vendorBills, { token: clerkTok, body: { vendorId: vendor, kind: 'receipt', receiptIds: [gr.receiptId], amount: 110 }, key: true })).json as VendorDocResponse;
    expect((await call('GET', API.acc.vendorBill(rb.id), { token: clerkTok })).json).toMatchObject({ grni: null, variance: null, amount: 110 });
    expect((await call('GET', API.acc.vendorBill(rb.id), { token: tok['accountant'] })).json).toMatchObject({ grni: 100, variance: 10 });
    // the opening balances: acc:journal
    expect(await matrix('GET', API.acc.opening)).toEqual(only(staff, 200));
    expect(await matrix('POST', API.acc.opening, { body: { date: cairoToday() }, key: true })).toEqual(only(staff, 422));
  });
});
