/**
 * «التعلّم»'s API specs' world (L-A1 / L-A2 / L-A4; real local Postgres, docker :5433): THROW-AWAY databases — a platform
 * database `ecms_platform_lw_<run>` (PLATFORM_DB points at it before anything reads env()) and two center databases
 * `ecms_t_lw<run>1` / `…2` at the latest migrations (0017 included), REGISTERED (tenants + tenant_domains), so the real
 * TenancyModule resolves `lwc<run><n>.ecms.localhost` as in production. The app is the real TenancyModule + AuthModule +
 * PortalModule + LearningModule on an ephemeral port with configureApp() and the REAL access resolver; an in-process
 * fake Odoo (send_otp, OTP_DELIVERY=log) for the portal's code sign-in. Center 1 is set up for «التعلّم»: the platform
 * lists it, the portal is on, the owner accepted the learning processor addendum and switched learning on.
 *
 * Seeds of each center: two grades, two subjects, teachers A and B, a payment plan, groups (A's Math G1 ×2 = one family,
 * A's Math G2, B's Physics G1), staff users of every role (teacherA / teacherB linked to their teacher), and helpers to
 * add students, enrollments, installments, courses (with units and lessons) and portal identities. end() drops
 * everything. Import this module FIRST in a spec.
 */
import '../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const PLATFORM_TEST_DB = `ecms_platform_lw_${RUN}`;
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
process.env.PLATFORM_DB = PLATFORM_TEST_DB;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'test-lw';
process.env.DEV_WEB_PORT ??= '4410';
export const odoo = await startFakeOdooServer(0);
process.env.ODOO_API_URL = odoo.url;

const { APP_FILTER } = await import('@nestjs/core');
const { JwtService } = await import('@nestjs/jwt');
const { Test } = await import('@nestjs/testing');
const { DEFAULT_PLATFORM_SETTINGS, LEARNING_PRIVACY_NOTICE, LEARNING_PROCESSOR_NOTICE, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES } = await import('@ecms/shared');
const { AuthModule } = await import('../../src/auth/auth.module.js');
const { TokenService } = await import('../../src/auth/token.service.js');
const { putSetting } = await import('../../src/commerce/settings/platform-settings.js');
const { setOdooClientOptionsForTests } = await import('../../src/commerce/odoo/odoo.service.js');
const { saveOdooCredentials } = await import('../../src/commerce/odoo/credentials.js');
const { setOtpDeliveryModeForTests, lastLoggedOtp } = await import('../../src/commerce/otp/otp-delivery.js');
const { AllExceptionsFilter } = await import('../../src/core/http/all-exceptions.filter.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { latestSchemaVersion, migrateDb } = await import('../../src/db/migrator.js');
const { closePlatformDb, platformDb } = await import('../../src/db/platform-db.js');
const platformSchema = await import('../../src/db/platform.schema.js');
const tenantSchema = await import('../../src/db/tenant.schema.js');
const { tenantPools } = await import('../../src/db/tenant-pools.js');
const { pgArray } = await import('../../src/modules/billing/sql.js');
const { LearningModule } = await import('../../src/learning/learning.module.js');
const { PortalModule } = await import('../../src/portal/portal.module.js');
const { PortalTokens } = await import('../../src/portal/portal-token.js');
const { setPortalRequestFloorForTests } = await import('../../src/portal/auth/timing.js');

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';

export { lastLoggedOtp, platformDb, setPortalRequestFloorForTests, sql };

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
        if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
        await new Promise((r) => setTimeout(r, 300 * attempt));
      }
    }
  });
}

/* ------------------------------------------------------------------ centers */

export const USER_KEYS = ['owner', 'admin', 'secretary', 'teacherA', 'teacherB', 'accountant', 'assistant'] as const;
export type UserKey = (typeof USER_KEYS)[number];

export interface Seeds {
  grades: { g1: number; g2: number };
  subjects: { math: number; physics: number };
  teachers: { a: number; b: number };
  plan: number;
  /** A's Math G1 ×2 (one family), A's Math G2, B's Physics G1 */
  groups: { a1: number; a2: number; a3: number; b1: number };
}

export interface Center {
  n: number;
  tenant: TenantRecord;
  host: string;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<UserKey, number>;
  seeds: Seeds;
}

const one = async <T>(db: TenantDb, q: ReturnType<typeof sql>): Promise<T> => (await db.execute(q)).rows[0] as T;
const idOf = async (db: TenantDb, q: ReturnType<typeof sql>): Promise<number> => (await one<{ id: number }>(db, q)).id;

async function mkCenter(n: number): Promise<Center> {
  const dbName = `ecms_t_lw${RUN}${n}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 6 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `lwc${RUN}${n}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز النور ${n}`, nameEn: `Al Nour ${n}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${`مركز النور ${n}`}, ${`Al Nour ${n}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const g1 = await idOf(db, sql`insert into grades (stage, level, name_ar, name_en, sequence) values ('secondary', 1, 'الصف الأول الثانوي', 'Grade 10', 10) returning id`);
  const g2 = await idOf(db, sql`insert into grades (stage, level, name_ar, name_en, sequence) values ('secondary', 2, 'الصف الثاني الثانوي', 'Grade 11', 11) returning id`);
  const math = await idOf(db, sql`insert into subjects (code, name_ar, name_en) values ('MATH', 'الرياضيات', 'Math') returning id`);
  const physics = await idOf(db, sql`insert into subjects (code, name_ar, name_en) values ('PHY', 'الفيزياء', 'Physics') returning id`);
  const ta = await idOf(db, sql`insert into teachers (code, name_ar, name_en, phone) values ('T1', 'أحمد سالم', 'Ahmed Salem', '+201000000901') returning id`);
  const tb = await idOf(db, sql`insert into teachers (code, name_ar, name_en) values ('T2', 'منى فريد', 'Mona Farid') returning id`);
  const plan = await idOf(db, sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300) returning id`);
  const group = (code: string, name: string, subject: number, teacher: number, grade: number) =>
    idOf(db, sql`insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id)
      values (${code}, ${name}, ${subject}, ${teacher}, ${grade}, '2026-01-01', ${plan}) returning id`);
  const groups = {
    a1: await group('GA1', 'رياضيات أولى ثانوي (أ)', math, ta, g1),
    a2: await group('GA2', 'رياضيات أولى ثانوي (ب)', math, ta, g1),
    a3: await group('GA3', 'رياضيات ثانية ثانوي', math, ta, g2),
    b1: await group('GB1', 'فيزياء أولى ثانوي', physics, tb, g1),
  };
  const users = {} as Record<UserKey, number>;
  for (const key of USER_KEYS) {
    const role = key === 'owner' ? null : key.startsWith('teacher') ? 'teacher' : key;
    const teacherId = key === 'teacherA' ? ta : key === 'teacherB' ? tb : null;
    const id = await idOf(db, sql`insert into users (name, login, password_hash, is_owner, teacher_id) values (${key}, ${`lw-${key}-${n}`}, 'x', ${key === 'owner'}, ${teacherId}) returning id`);
    if (role) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${role}`);
    users[key] = id;
  }
  await db.execute(sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(), enabled = true, daily_otp_cap = 5000`);
  return { n, tenant: tenant!, host, db, pool, users, seeds: { grades: { g1, g2 }, subjects: { math, physics }, teachers: { a: ta, b: tb }, plan, groups } };
}

/* ------------------------------------------------------------------ data helpers */

let seq = 0;
export interface StudentOpts {
  name?: string;
  gradeId?: number | null;
  status?: string;
  active?: boolean;
  guardianPhone?: string | null;
  phone?: string | null;
}
export async function addStudent(c: Center, o: StudentOpts = {}): Promise<number> {
  seq++;
  return idOf(c.db, sql`insert into students (code, name_ar, grade_id, status, active, guardian_phone, phone)
    values (${`LW${String(seq).padStart(5, '0')}`}, ${o.name ?? `طالب ${seq}`}, ${o.gradeId === undefined ? c.seeds.grades.g1 : o.gradeId}, ${o.status ?? 'active'},
      ${o.active ?? true}, ${o.guardianPhone ?? null}, ${o.phone ?? null}) returning id`);
}
export async function enroll(c: Center, studentId: number, groupId: number, o: { state?: string; start?: string; end?: string | null } = {}): Promise<number> {
  return idOf(c.db, sql`insert into enrollments (student_id, group_id, state, start_date, end_date)
    values (${studentId}, ${groupId}, ${o.state ?? 'active'}, ${o.start ?? '2026-01-01'}::date, ${o.end ?? null}::date) returning id`);
}
/** An installment; `paid` = paid in full (residual 0). */
export async function installment(c: Center, studentId: number, o: { kind: 'monthly' | 'full' | 'session'; groupId?: number | null; month?: string | null; paid?: boolean; state?: string; amount?: number }): Promise<number> {
  const amount = o.amount ?? 300;
  return idOf(c.db, sql`insert into installments (student_id, group_id, kind, period_month, due_date, amount, paid_amount, state)
    values (${studentId}, ${o.groupId ?? null}, ${o.kind}, ${o.month ?? null}::date, ${o.month ?? '2026-10-01'}::date, ${amount}, ${o.paid === false ? 0 : amount},
      ${o.state ?? (o.paid === false ? 'open' : 'paid')}) returning id`);
}
export interface CourseOpts {
  teacherId?: number | null;
  status?: 'draft' | 'published' | 'archived';
  visibility?: 'public' | 'portal' | 'hidden';
  slug?: string;
  units?: number;
  lessonsPerUnit?: number;
}
export interface CourseSeed {
  id: number;
  units: number[];
  lessons: number[][];
}
/** A course with `units` units of `lessonsPerUnit` published text lessons each. */
export async function addCourse(c: Center, o: CourseOpts = {}): Promise<CourseSeed> {
  seq++;
  const id = await idOf(c.db, sql`insert into lrn_courses (slug, title, summary, teacher_id, status, visibility, sort)
    values (${o.slug ?? `course-${seq}`}, ${JSON.stringify({ ar: `مقرر ${seq}`, en: `Course ${seq}` })}::jsonb, ${JSON.stringify({ ar: 'ملخص', en: 'Summary' })}::jsonb,
      ${o.teacherId === undefined ? c.seeds.teachers.a : o.teacherId}, ${o.status ?? 'published'}, ${o.visibility ?? 'portal'}, ${seq}) returning id`);
  const units: number[] = [];
  const lessons: number[][] = [];
  for (let u = 0; u < (o.units ?? 1); u++) {
    const unit = await idOf(c.db, sql`insert into lrn_units (course_id, title, sort) values (${id}, ${JSON.stringify({ ar: `الوحدة ${u + 1}`, en: `Unit ${u + 1}` })}::jsonb, ${u}) returning id`);
    units.push(unit);
    const ls: number[] = [];
    for (let l = 0; l < (o.lessonsPerUnit ?? 1); l++) {
      ls.push(await idOf(c.db, sql`insert into lrn_lessons (course_id, unit_id, kind, title, status, sort, body)
        values (${id}, ${unit}, 'text', ${JSON.stringify({ ar: `الدرس ${l + 1}`, en: `Lesson ${l + 1}` })}::jsonb, 'published', ${l},
          ${JSON.stringify({ type: 'doc', schemaVersion: 1, content: [{ type: 'paragraph', content: [{ type: 'text', text: 'نص الدرس' }] }] })}::jsonb) returning id`));
    }
    lessons.push(ls);
  }
  return { id, units, lessons };
}
export async function addRule(c: Center, courseId: number, r: Record<string, unknown>): Promise<number> {
  const v: Record<string, unknown> = { unit_id: null, scope: null, group_id: null, teacher_id: null, subject_id: null, grade_id: null, period_month: null, starts_on: null, ends_on: null, active: true, ...r };
  return idOf(c.db, sql`insert into lrn_access_rules (course_id, unit_id, kind, scope, group_id, teacher_id, subject_id, grade_id, period_month, starts_on, ends_on, active)
    values (${courseId}, ${v['unit_id']}, ${v['kind']}, ${v['scope']}, ${v['group_id']}, ${v['teacher_id']}, ${v['subject_id']}, ${v['grade_id']}, ${v['period_month']}::date, ${v['starts_on']}::date, ${v['ends_on']}::date, ${v['active']}) returning id`);
}

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: Center;
  host?: string;
  body?: unknown;
  token?: string | null;
  cookie?: string | null;
  ecms?: boolean;
  ip?: string;
  lang?: 'ar' | 'en';
  userAgent?: string;
}
export interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
  text: string;
  headers: Record<string, string | string[] | undefined>;
  setCookie: string[];
}

let ipSeq = 0;
export const freshIp = (): string => {
  ipSeq++;
  return `198.19.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};
export const cookieValue = (setCookie: string[], name = 'ecms_prt'): string | null => {
  const line = setCookie.find((c) => c.startsWith(`${name}=`));
  return line ? decodeURIComponent(line.slice(name.length + 1).split(';')[0]!) : null;
};
export const prtCookie = (value: string | null): string | null => (value ? `ecms_prt=${encodeURIComponent(value)}` : null);

export interface World {
  up: boolean;
  c1: Center;
  c2: Center;
  app: NestExpressApplication;
  call<T = Record<string, unknown>>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  staff(user: UserKey, center?: Center): Promise<string>;
  portalTokens: InstanceType<typeof PortalTokens>;
  /** a portal identity's access token with a live family (a world-signed token, A7's pattern) */
  portal(identityId: number, center?: Center): Promise<string>;
  end(): Promise<void>;
}

/** The platform setting `learning` listing these centers (default: center 1). */
export const listLearning = (tenantIds: number[]) =>
  putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds }, platformDb());

/** Switch learning on / off for a center (the processor addendum accepted first). */
export async function setLearningEnabled(c: Center, enabled: boolean): Promise<void> {
  await c.db.execute(enabled
    ? sql`update lrn_settings set processor_notice_version = ${LEARNING_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(), enabled = true where id = 1`
    : sql`update lrn_settings set enabled = false where id = 1`);
}

/** A phone identity (both notices accepted unless told otherwise). */
export async function phoneIdentity(c: Center, phone: string, o: { portalNotice?: boolean; learningNotice?: boolean } = {}): Promise<number> {
  return idOf(c.db, sql`insert into portal_identities (phone_e164, accepted_notice_version, learning_notice_version)
    values (${phone}, ${o.portalNotice === false ? null : PORTAL_PRIVACY_NOTICE.version}, ${o.learningNotice === false ? null : LEARNING_PRIVACY_NOTICE.version})
    on conflict (phone_e164) do update set accepted_notice_version = excluded.accepted_notice_version, learning_notice_version = excluded.learning_notice_version
    returning id`);
}
/** A code identity of a student (both notices accepted unless told otherwise). */
export async function codeIdentity(c: Center, studentId: number, o: { portalNotice?: boolean; learningNotice?: boolean } = {}): Promise<number> {
  return idOf(c.db, sql`insert into portal_identities (kind, student_id, accepted_notice_version, learning_notice_version)
    values ('code', ${studentId}, ${o.portalNotice === false ? null : PORTAL_PRIVACY_NOTICE.version}, ${o.learningNotice === false ? null : LEARNING_PRIVACY_NOTICE.version})
    returning id`);
}

export async function openLearningWorld(): Promise<World> {
  const reachable = await admin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as World;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_TEST_DB)}`));
  await migrateDb(PLATFORM_TEST_DB, 'platform');
  const c1 = await mkCenter(1);
  const c2 = await mkCenter(2);
  await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
  await listLearning([c1.tenant.id]);
  await setLearningEnabled(c1, true);
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await saveOdooCredentials({ publicKey: `pk_ecms_${'1w1w'.repeat(8)}`, secret: 'fake-odoo-secret-value-lwlwlwlwlw', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  setOtpDeliveryModeForTests('log');
  setPortalRequestFloorForTests(0);

  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  const staffTokens = new TokenService(jwt);
  const portalTokens = new PortalTokens(jwt);
  const moduleRef = await Test.createTestingModule({
    imports: [TenancyModule, AuthModule, PortalModule, LearningModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = {
      host: o.host ?? (o.center ?? c1).host, 'accept-language': o.lang ?? 'ar', 'x-forwarded-for': o.ip ?? freshIp(),
      'user-agent': o.userAgent ?? 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36',
    };
    if (o.ecms !== false) headers['x-ecms'] = '1';
    if (payload) headers['content-type'] = 'application/json';
    if (o.token) headers['authorization'] = `Bearer ${o.token}`;
    if (o.cookie) headers['cookie'] = o.cookie;
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (ch: string) => (data += ch));
        res.on('end', () => {
          let body: unknown = data;
          try {
            body = data ? JSON.parse(data) : null;
          } catch {
            /* not JSON */
          }
          const sc = res.headers['set-cookie'];
          resolve({ status: res.statusCode ?? 0, body: body as T, text: data, headers: res.headers, setCookie: Array.isArray(sc) ? sc : sc ? [sc] : [] });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  const families = new Set<string>();
  return {
    up: true, c1, c2, app, call, portalTokens,
    staff: (user, center = c1) => staffTokens.signAccess(center.users[user], 0, `t:${center.tenant.id}`),
    async portal(identityId, center = c1) {
      const fam = `lw-fam-${center.n}-${identityId}`;
      const r = (await center.db.execute(sql`select token_version as v from portal_identities where id = ${identityId}`)).rows[0] as { v: number } | undefined;
      if (!families.has(fam)) {
        await center.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
          values (${identityId}, ${`${fam}-hash`}, ${fam}, now() + interval '60 days') on conflict do nothing`);
        families.add(fam);
      }
      return portalTokens.sign(center.tenant.id, { identityId, tokenVersion: r?.v ?? 0, familyId: fam });
    },
    async end() {
      await app.close();
      setOtpDeliveryModeForTests(null);
      setOdooClientOptionsForTests(null);
      setPortalRequestFloorForTests(null);
      for (const c of [c1, c2]) {
        await c.pool.end().catch(() => undefined);
        await tenantPools().evictNow(c.tenant.dbName).catch(() => undefined);
      }
      await closePlatformDb();
      await Promise.all([c1.tenant.dbName, c2.tenant.dbName, PLATFORM_TEST_DB].map(dropDb));
      odoo.server.closeAllConnections();
      await new Promise<void>((r) => odoo.server.close(() => r()));
    },
  };
}
