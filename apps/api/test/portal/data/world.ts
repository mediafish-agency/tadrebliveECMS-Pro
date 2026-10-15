/**
 * A7's test world (real local Postgres, docker :5433): a throw-away PLATFORM database `ecms_platform_a7_<run>` (the
 * real platform migrations; PLATFORM_DB points at it before anything reads env()) and a throw-away CENTER database
 * `ecms_t_a7<run>` migrated with the real tenant migrations (0014 included), seeded with the roles, staff users and a
 * small center with two families, and an HTTP app with the real global guards (AuthModule: … JwtAuthGuard →
 * PortalAuthGuard → …), the real PortalModule (A7's resolver and controllers) and configureApp(). A test middleware
 * builds the request context (center 1 `full`, `read_only` or `billing_only`) — no tenant resolution.
 * Import this module FIRST in a spec. Everything is dropped by end().
 */
import '../../core/test-env.js';
import type { AddressInfo } from 'node:net';
import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES, addDays, cairoToday } from '@ecms/shared';
import { AuthModule } from '../../../src/auth/auth.module.js';
import { TokenService } from '../../../src/auth/token.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../../src/core/http/app-setup.js';
import { als, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import { TenantResolver } from '../../../src/core/tenancy/tenant-resolver.service.js';
import { migrateDb } from '../../../src/db/migrator.js';
import { closePlatformDb, platformDb } from '../../../src/db/platform-db.js';
import { TenantPools } from '../../../src/db/tenant-pools.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../../src/db/types.js';
import { pgArray } from '../../../src/modules/billing/sql.js';
import { PortalModule } from '../../../src/portal/portal.module.js';
import { PortalTokens } from '../../../src/portal/portal-token.js';

/** the database CREATE / DROP go through (read before PLATFORM_DB is pointed at the throw-away one) */
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const PLATFORM_DB = `ecms_platform_a7_${RUN}`;
export const TENANT_DB = `ecms_t_a7${RUN}`;
process.env.PLATFORM_DB = PLATFORM_DB;
process.env.PUBLIC_IP ??= '203.0.113.7';

/** The phones of the world (E.164, as the record stores them). */
export const PH = {
  /** guardian of A1, A2 (and of A3 withdrawn, A4 archived) */
  guardianA: '+201000000001',
  /** A1's own mobile */
  studentA1: '+201100000002',
  /** A1's second guardian (portal_contacts) */
  contactA1: '+201200000003',
  /** guardian of B1 (another family) */
  guardianB: '+201500000004',
  /** C1's WhatsApp only: never linked */
  whatsappC: '+201000000005',
  /** a number that becomes A2's guardian phone in a test */
  fresh: '+201000000006',
  /** a number nobody uses */
  stranger: '+201000000007',
} as const;
export type PhoneKey = keyof typeof PH;

const conn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...conn(ADMIN_DB), connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

async function dropDb(name: string): Promise<void> {
  await admin(async (c) => {
    for (let attempt = 1; ; attempt++) {
      try {
        await c.query(`DROP DATABASE IF EXISTS ${c.escapeIdentifier(name)} WITH (FORCE)`);
        return;
      } catch (e) {
        // an autovacuum worker on a fresh database cannot be terminated by FORCE (42501): it is done within moments
        if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  });
}

export const tenantRecord = (access: 'full' | 'read_only' | 'billing_only' = 'full'): TenantRecord => ({
  id: 1, slug: 'a7c1', nameAr: 'مركز أ٧', nameEn: 'A7 center', dbName: TENANT_DB, status: 'active', access,
} as unknown as TenantRecord);

export type StaffKey = 'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant' | 'deskTeacher';

export interface Seed {
  today: string;
  students: Record<'A1' | 'A2' | 'A3' | 'A4' | 'B1' | 'C1', number>;
  identities: Record<PhoneKey, number>;
  groups: Record<'g1' | 'g1b' | 'g2', number>;
  teachers: Record<'t1' | 't2', number>;
  /** A1's posted payment's public token (its receipt link) */
  receiptToken: string;
  /** A1's results link token (never in a portal answer) */
  resultsToken: string;
}

export interface World {
  up: boolean;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<StaffKey, number>;
  seed: Seed;
  base: string;
  /**
   * a portal access token for the identity of `phone`, of its device family `fam-<phone>.v0` — a live portal_sessions
   * row is created for it on first use (PortalAuthGuard refuses a token whose family is not live)
   */
  portal(phone: PhoneKey, o?: { tokenVersion?: number }): Promise<string>;
  /** a staff access token */
  staff(user: StaffKey): Promise<string>;
  /** an HTTP call through the app */
  call(method: string, path: string, o?: { token?: string; body?: unknown; lang?: 'ar' | 'en'; access?: 'full' | 'read_only' | 'billing_only' }): Promise<CallResult>;
  /** the platform's availability + the center's switch */
  setPortal(available: boolean, enabled: boolean): Promise<void>;
  /** update portal_settings with raw SQL fragments */
  settings(patch: Record<string, unknown>): Promise<void>;
  end(): Promise<void>;
}

export interface CallResult {
  status: number;
  code: string | null;
  json: Record<string, unknown> | null;
  body: unknown;
  text: string;
}

const id = (r: { rows: unknown[] }): number => (r.rows[0] as { id: number }).id;

/** The center: grades, subjects, teachers (with private fields that must never leak), rooms, groups, two families. */
async function seedCenter(db: TenantDb): Promise<Seed> {
  const today = cairoToday();
  const d = (n: number) => addDays(today, n);
  const x = (q: ReturnType<typeof sql>) => db.execute(q);

  await x(sql`insert into center_settings (id, name_ar, name_en, phone, whatsapp, address) values (1, 'مركز النور', 'Al Nour Center', '+201099990000', '+201099990001', 'عنوان المركز') on conflict do nothing`);
  const grade = id(await x(sql`insert into grades (stage, level, name_ar, name_en) values ('secondary', 1, 'الصف الأول الثانوي', 'Grade 10') returning id`));
  const sub1 = id(await x(sql`insert into subjects (code, name_ar, name_en) values ('PHY', 'الفيزياء', 'Physics') returning id`));
  const sub2 = id(await x(sql`insert into subjects (code, name_ar, name_en) values ('CHE', 'الكيمياء', 'Chemistry') returning id`));
  const t1 = id(await x(sql`insert into teachers (code, title, name_ar, name_en, phone, whatsapp, share_type, share_value, notes)
    values ('T1', 'mr', 'أحمد سمير', 'Ahmed Samir', '+201099999991', '+201099999992', 'percent', 30, 'ملاحظات المدرس السرية') returning id`));
  const t2 = id(await x(sql`insert into teachers (code, title, name_ar, phone, notes) values ('T2', 'ms', 'منى علي', '+201099999993', 'سري') returning id`));
  const room = id(await x(sql`insert into rooms (name, notes) values ('قاعة ١', 'ملاحظة القاعة') returning id`));
  const plan = id(await x(sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300) returning id`));
  const group = async (code: string, name: string, teacherId: number, subjectId: number, roomId: number | null) => id(await x(sql`
    insert into groups (code, name, subject_id, teacher_id, grade_id, room_id, start_date, default_plan_id, notes, schedule)
    values (${code}, ${name}, ${subjectId}, ${teacherId}, ${grade}, ${roomId}, ${d(-200)}::date, ${plan}, 'ملاحظات المجموعة',
      ${JSON.stringify([{ day: 0, start: '16:00', end: '18:00', roomId: room }, { day: 3, start: '16:00', end: '18:00', roomId: null }])}::jsonb)
    returning id`));
  const g1 = await group('G1', 'فيزياء أ', t1, sub1, room);
  const g1b = await group('G1B', 'فيزياء ب', t1, sub1, null);
  const g2 = await group('G2', 'كيمياء أ', t2, sub2, null);

  const student = async (code: string, nameAr: string, nameEn: string | null, v: { phone?: string | null; guardianPhone?: string | null; whatsapp?: string | null; status?: string; active?: boolean }) => id(await x(sql`
    insert into students (code, name_ar, name_en, grade_id, phone, whatsapp, guardian_name, guardian_phone, guardian_relation, national_id, birthdate,
      address, notes, status, active)
    values (${code}, ${nameAr}, ${nameEn}, ${grade}, ${v.phone ?? null}, ${v.whatsapp ?? null}, 'ولي أمر سري', ${v.guardianPhone ?? null}, 'father',
      ${`2900101${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`}, '2010-01-01', 'عنوان سري', 'ملاحظات سرية', ${v.status ?? 'active'}, ${v.active ?? true})
    returning id`));
  const A1 = await student('A7S1', 'سارة أحمد', 'Sara Ahmed', { phone: PH.studentA1, guardianPhone: PH.guardianA, whatsapp: PH.studentA1 });
  const A2 = await student('A7S2', 'يوسف أحمد', null, { guardianPhone: PH.guardianA });
  const A3 = await student('A7S3', 'مريم أحمد', null, { guardianPhone: PH.guardianA, status: 'withdrawn' });
  const A4 = await student('A7S4', 'عمر أحمد', null, { guardianPhone: PH.guardianA, active: false });
  const B1 = await student('A7S5', 'خالد محمود', null, { guardianPhone: PH.guardianB });
  const C1 = await student('A7S6', 'ليلى حسن', null, { whatsapp: PH.whatsappC, guardianPhone: '+20223456789' });
  await x(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${A1}, ${PH.contactA1}, 'الأم')`);

  const enroll = async (s: number, g: number) => id(await x(sql`insert into enrollments (student_id, group_id, state, start_date, notes) values (${s}, ${g}, 'active', ${d(-200)}::date, 'ملاحظة التسجيل') returning id`));
  const eA1g1 = await enroll(A1, g1);
  const eA1g2 = await enroll(A1, g2);
  const eA2g2 = await enroll(A2, g2);
  const eB1g1 = await enroll(B1, g1);
  await enroll(B1, g2);

  const session = async (g: number, date: string, lessonNo: number | null, state = 'done', start = '16:00', end = '18:00') => id(await x(sql`
    insert into class_sessions (group_id, date, start_time, end_time, state, lesson_no, room_id, notes, topic)
    values (${g}, ${date}::date, ${start}::time, ${end}::time, ${state}, ${lessonNo}, ${g === g1 ? room : null}, 'ملاحظة الحصة', 'موضوع') returning id`));
  const mark = async (sessionId: number, g: number, studentId: number, enrollmentId: number | null, status: string, date: string, rec: [number, number] | null = null, hw: [number, number] | null = null) => x(sql`
    insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, note, recitation_score, recitation_max, homework_score, homework_max)
    values (${sessionId}, ${studentId}, ${enrollmentId}::int, ${g}, ${date}::date, ${status}, 'ملاحظة داخلية',
      ${rec?.[0] ?? null}::numeric, ${rec?.[1] ?? null}::numeric, ${hw?.[0] ?? null}::numeric, ${hw?.[1] ?? null}::numeric)`);

  const s1 = await session(g1, d(-10), 1);
  await mark(s1, g1, A1, eA1g1, 'present', d(-10), [8, 10], [9, 10]);
  await mark(s1, g1, B1, eB1g1, 'present', d(-10), [2, 10]);
  await mark(await session(g1, d(-8), 2), g1, A1, eA1g1, 'late', d(-8), [10, 10]);
  await mark(await session(g1, d(-6), 3), g1, A1, eA1g1, 'absent', d(-6));
  await mark(await session(g1, d(-4), 7), g1, A1, eA1g1, 'absent', d(-4));
  await mark(await session(g1b, d(-3), 7), g1b, A1, null, 'present', d(-3), [5, 20]);
  await mark(await session(g1, d(-2), 8, 'cancelled'), g1, A1, eA1g1, 'present', d(-2), [1, 10]);
  const s7 = await session(g2, d(-5), null);
  await mark(s7, g2, A1, eA1g2, 'excused', d(-5));
  await mark(s7, g2, A2, eA2g2, 'present', d(-5), null, [7, 10]);
  // what comes: g1 tomorrow (room), g2 the day after; a cancelled one never shows
  await session(g1, d(1), 9, 'scheduled');
  await session(g2, d(2), null, 'scheduled', '10:00', '12:00');
  await session(g1, d(3), 10, 'cancelled');

  const exam = async (g: number, title: string, date: string, max: number, published: boolean) => id(await x(sql`
    insert into exams (group_id, title, exam_date, max_score, published_at, notes) values (${g}, ${title}, ${date}::date, ${max}, ${published ? sql`now()` : sql`null`}, 'ملاحظة الاختبار') returning id`));
  const result = (examId: number, s: number, score: number | null, absent = false) =>
    x(sql`insert into exam_results (exam_id, student_id, score, absent, note) values (${examId}, ${s}, ${score}::numeric, ${absent}, 'ملاحظة النتيجة')`);
  const x1 = await exam(g1, 'اختبار الشهر', d(-7), 20, true);
  await result(x1, A1, 18);
  await result(x1, B1, 5);
  await result(await exam(g1, 'اختبار غير منشور', d(-5), 20, false), A1, 1);
  await result(await exam(g2, 'اختبار الكيمياء', d(-3), 50, true), A1, null, true);

  await x(sql`insert into lms_settings (id, enabled, environment, instance_id, public_key) values (1, true, 'test', 7, 'pk-secret') on conflict (id) do update set enabled = true, environment = 'test', instance_id = 7`);
  const month = `${today.slice(0, 7)}-01`;
  await x(sql`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, subject_id, course_name, status, account_number, account_source, last_error)
    values (${A1}, ${month}::date, 'test', 7, 'k1', ${sub1}, 'دورة الفيزياء', 'active', 'ACC-SECRET-1', 'guardian', 'خطأ داخلي'),
           (${A1}, ${month}::date, 'production', 9, 'k1', ${sub1}, 'نطاق آخر', 'failed', 'ACC-SECRET-2', 'phone', null),
           (${B1}, ${month}::date, 'test', 7, 'k1', ${sub1}, 'دورة خالد', 'active', 'ACC-SECRET-3', 'guardian', null)`);

  await x(sql`insert into installments (student_id, kind, due_date, amount, note) values (${A1}, 'monthly', ${d(-5)}::date, 300, 'ملاحظة القسط')`);
  await x(sql`insert into installments (student_id, kind, due_date, amount) values (${B1}, 'monthly', ${d(-5)}::date, 999)`);
  const pay = async (s: number, no: string, amount: number, state: string) => x(sql`
    insert into payments (receipt_no, student_id, payment_date, amount, method, reference, unallocated_amount, state, notes, void_reason)
    values (${no}, ${s}, ${d(-1)}::date, ${amount}, 'vodafone_cash', 'REF-SECRET', ${state === 'posted' ? amount : 0}, ${state}, 'ملاحظة الدفع', ${state === 'void' ? 'سبب الإلغاء' : null})
    returning public_token as token`);
  const receiptToken = ((await pay(A1, 'RC-A7-1', 100, 'posted')).rows[0] as { token: string }).token;
  await pay(A1, 'RC-A7-2', 50, 'void');
  await pay(B1, 'RC-A7-3', 70, 'posted');
  const resultsToken = ((await x(sql`select results_token as t from students where id = ${A1}`)).rows[0] as { t: string }).t;

  const identities = {} as Record<PhoneKey, number>;
  for (const [k, phone] of Object.entries(PH) as [PhoneKey, string][]) {
    identities[k] = id(await x(sql`insert into portal_identities (phone_e164, accepted_notice_version, accepted_at) values (${phone}, ${PORTAL_PRIVACY_NOTICE.version}, now()) returning id`));
  }
  return {
    today, students: { A1, A2, A3, A4, B1, C1 }, identities, groups: { g1, g1b, g2 }, teachers: { t1, t2 }, receiptToken, resultsToken,
  };
}

/** What the global TenancyModule provides, without its middleware (the test builds the context itself). */
@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

export async function openWorld(o: { seed?: boolean; http?: boolean } = {}): Promise<World> {
  let reachable = true;
  try {
    await admin(async (c) => {
      await c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_DB)}`);
      await c.query(`CREATE DATABASE ${c.escapeIdentifier(TENANT_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
    });
  } catch {
    reachable = false;
  }
  if (!reachable) return { up: false } as World;
  await migrateDb(PLATFORM_DB, 'platform');
  await migrateDb(TENANT_DB, 'tenant');
  const pool = new pg.Pool({ ...conn(TENANT_DB), max: 6 });
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)`);
  }
  const users = {} as Record<StaffKey, number>;
  const roleOf: Record<StaffKey, string[]> = {
    owner: ['owner'], admin: ['admin'], secretary: ['secretary'], teacher: ['teacher'], accountant: ['accountant'], deskTeacher: ['teacher', 'secretary'],
  };
  for (const key of Object.keys(roleOf) as StaffKey[]) {
    const uid = id(await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${`staff ${key}`}, ${`${key}${RUN}`}, 'x', ${key === 'owner'}) returning id`));
    for (const role of roleOf[key]) await db.execute(sql`insert into user_roles (user_id, role_id) select ${uid}, id from roles where key = ${role}`);
    users[key] = uid;
  }
  const seed = o.seed === false ? ({} as Seed) : await seedCenter(db);

  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  const staffTokens = new TokenService(jwt);
  const portalTokens = new PortalTokens(jwt);
  let app: NestExpressApplication | undefined;
  let base = '';
  if (o.http !== false) {
    const moduleRef = await Test.createTestingModule({
      imports: [TestTenancyModule, AuthModule, PortalModule],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
    app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
      const access = (req.header('x-test-access') ?? 'full') as 'full' | 'read_only' | 'billing_only';
      const c: ReqCtx = {
        kind: 'tenant', tenant: tenantRecord(access), db, platformDb: platformDb(), lang: req.header('accept-language') === 'en' ? 'en' : 'ar',
        host: 'a7c1.ecms.localhost', ip: req.ip,
      };
      req.ecms = c;
      als.run(c, next);
    });
    await app.listen(0, '127.0.0.1');
    base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  }

  const world: World = {
    up: true, db, pool, users, seed, base,
    async portal(phone, opts = {}) {
      // at the identity's CURRENT token_version (a switch-off bumps every identity's: Phase 4 final follow-up Q3), with a
      // live family of that version
      const current = Number(((await db.execute(sql`select token_version as v from portal_identities where id = ${seed.identities[phone]}`)).rows[0] as { v: number } | undefined)?.v ?? 0);
      const familyId = `fam-${phone}.v${current}`;
      await db.execute(sql`
        insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
        values (${seed.identities[phone]}, ${`world-${familyId}`}, ${familyId}, now() + interval '60 days')
        on conflict (token_hash) do nothing`);
      return portalTokens.sign(1, { identityId: seed.identities[phone], tokenVersion: opts.tokenVersion ?? current, familyId });
    },
    staff: (user) => staffTokens.signAccess(users[user], 0, 't:1'),
    async call(method, path, opts = {}) {
      const headers: Record<string, string> = { 'x-test-access': opts.access ?? 'full', 'accept-language': opts.lang ?? 'ar' };
      if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
      if (opts.body !== undefined) headers['content-type'] = 'application/json';
      const res = await fetch(base + path, { method, headers, ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}) });
      const text = await res.text();
      const body = (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) as unknown : null;
      const json = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : null;
      return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, json, body, text };
    },
    async setPortal(available, enabled) {
      await putSetting('portal', { allCenters: false, tenantIds: available ? [1] : [] }, platformDb());
      await db.execute(enabled
        ? sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, enabled = true`
        : sql`update portal_settings set enabled = false`);
    },
    async settings(patch) {
      const sets = Object.entries(patch).map(([k, v]) => sql`${sql.identifier(k)} = ${Array.isArray(v) ? sql`${pgArray(v)}::text[]` : v !== null && typeof v === 'object' ? sql`${JSON.stringify(v)}::jsonb` : v}`);
      await db.execute(sql`update portal_settings set ${sql.join(sets, sql`, `)} where id = 1`);
    },
    async end() {
      await app?.close();
      await pool.end().catch(() => undefined);
      await closePlatformDb();
      await dropDb(TENANT_DB);
      await dropDb(PLATFORM_DB);
    },
  };
  return world;
}
