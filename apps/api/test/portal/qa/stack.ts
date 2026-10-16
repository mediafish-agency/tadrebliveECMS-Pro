/**
 * Q4 — the portal isolation QA world (docs/CONTRACTS.md «Phase 4», Q4's row; docs/SAAS-DESIGN.md §7 / §9 «Phase 4»).
 *
 * Unlike the work packages' worlds (an in-process Nest app with stand-ins), this one runs the REAL API PROCESS —
 * `node apps/api/dist/main.js`, exactly what production runs, with its own env (development or PRODUCTION mode), its
 * background jobs, its real TenancyModule (host → center through tenant_domains), its real PortalModule (A7's resolver,
 * never a fake) and its real logger on stdout / stderr, which the specs read. `restart()` kills the process and starts a
 * new one: nothing kept in memory survives (throttles, caches, the OTP outbox), only what is in the databases.
 *
 * Throw-away databases with the `q4` prefix on the local docker Postgres (:5433): a platform database
 * `ecms_platform_q4_<run>` (real platform migrations) and two centers `ecms_t_q4<run>a` / `…b` (real tenant migrations,
 * 0014 included), REGISTERED (tenants + verified tenant_domains: `q4<run>a.ecms.localhost`, `…b…`), each seeded with
 * staff users of every role and two families with real data (attendance, marks, exams, results, LMS, dues, receipts)
 * whose private fields (phones, national ids, notes, guardian names, tokens, teachers' phones / shares) must never
 * reach a portal answer. Both centers' students have the SAME ids (1, 2, …): "another center's same id" is real.
 * The fake Odoo runs in this process (`/__otp`: the codes); in production mode it sits behind a local TLS proxy
 * (production refuses a plain-http ODOO_API_URL; NODE_EXTRA_CA_CERTS trusts the throw-away certificate).
 *
 * The API is built (`npm run build:api`) when its dist is older than the sources (once, under a lock).
 * Import this module FIRST in a spec. `end()` drops every database.
 */
import '../../core/test-env.js';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as netServer, connect as netConnect, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { createServer as tlsServer, type Server as TlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { DEFAULT_PLATFORM_SETTINGS, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES, addDays, cairoToday } from '@ecms/shared';
import { TokenService } from '../../../src/auth/token.service.js';
import { saveOdooCredentials } from '../../../src/commerce/odoo/credentials.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { latestSchemaVersion, migrateDb } from '../../../src/db/migrator.js';
import { closePlatformDb, platformDb } from '../../../src/db/platform-db.js';
import * as platformSchema from '../../../src/db/platform.schema.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../../src/db/types.js';
import { pgArray } from '../../../src/modules/billing/sql.js';
import { PortalTokens } from '../../../src/portal/portal-token.js';
import { startFakeOdooServer } from '../../fakes/fake-odoo-server.js';

/* ------------------------------------------------------------------ env (before anything reads env()) */

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
/** the database CREATE / DROP go through (read before PLATFORM_DB is pointed at the throw-away one) */
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
export const PLATFORM_DB = `ecms_platform_q4_${RUN}`;
process.env.PLATFORM_DB = PLATFORM_DB;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'q4';
process.env.PUBLIC_IP ??= '127.0.0.1';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '../../../../..');
const API_DIR = join(REPO, 'apps/api');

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

/* ------------------------------------------------------------------ the API build */

function newestMtime(dir: string, filter: (name: string) => boolean): number {
  let newest = 0;
  const walk = (d: string): void => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (filter(e.name)) newest = Math.max(newest, statSync(p).mtimeMs);
    }
  };
  if (existsSync(dir)) walk(dir);
  return newest;
}

/** `apps/api/dist/main.js` as new as the API's sources and the built @ecms/shared (rebuilt once, under a lock). */
export async function ensureApiBuild(): Promise<void> {
  const main = join(API_DIR, 'dist/main.js');
  const stale = () => {
    if (!existsSync(main)) return true;
    const built = statSync(main).mtimeMs;
    return newestMtime(join(API_DIR, 'src'), (n) => n.endsWith('.ts') && !n.endsWith('.spec.ts')) > built
      || newestMtime(join(REPO, 'packages/shared/dist'), (n) => n.endsWith('.js')) > built;
  };
  if (!stale()) return;
  const lock = join(REPO, '.tmp/q4-api-build.lock');
  mkdirSync(dirname(lock), { recursive: true });
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (i > 240) throw new Error(`the API build lock ${lock} is held (remove it if no build runs)`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try {
    if (stale()) execFileSync(process.execPath, [join(REPO, 'node_modules/typescript/bin/tsc'), '-p', 'tsconfig.build.json'], { cwd: API_DIR, stdio: 'pipe' });
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ the phones */

/** E.164 phones of the world (the same in both centers; each center links them its own way). */
export const PH = {
  /** guardian of A1, A2 (and of A3 withdrawn, A4 archived) */
  guardianA: '+201000000001',
  /** A1's own mobile (opens the portal only while allow_students is on) */
  studentA1: '+201100000002',
  /** A1's second guardian (portal_contacts) */
  contactA1: '+201200000003',
  /** guardian of B1 (another family) */
  guardianB: '+201500000004',
  /** C1's WhatsApp only: never linked */
  whatsappC: '+201000000005',
  /** a number that becomes a guardian phone in a test */
  fresh: '+201000000006',
  /** a number nobody uses */
  stranger: '+201000000007',
} as const;
export type PhoneKey = keyof typeof PH;

/** Every way a phone could be written (E.164, without +, local 0…, national, spaced / dashed local, 00-prefixed). */
export function phoneForms(e164: string): string[] {
  const national = e164.slice(3); // 10 digits: 1xxxxxxxxx
  const local = `0${national}`;
  return [e164, e164.slice(1), `00${e164.slice(1)}`, local, national, `${local.slice(0, 3)} ${local.slice(3, 7)} ${local.slice(7)}`,
    `${local.slice(0, 3)}-${local.slice(3, 7)}-${local.slice(7)}`, `${local.slice(0, 4)} ${local.slice(4, 7)} ${local.slice(7)}`];
}

/** The bulk linked phones of a center (timing specs): guardian of student `bulk[i]`. */
export const bulkPhone = (i: number): string => `+2010555${String(i).padStart(5, '0')}`;
/** Phones linked to nobody (timing specs). */
export const unknownPhone = (i: number): string => `+2011555${String(i).padStart(5, '0')}`;

/* ------------------------------------------------------------------ the centers */

export const STAFF_KEYS = ['owner', 'admin', 'secretary', 'teacher', 'accountant'] as const;
export type StaffKey = (typeof STAFF_KEYS)[number];

export interface Seed {
  today: string;
  students: Record<'A1' | 'A2' | 'A3' | 'A4' | 'B1' | 'C1', number>;
  /** the extra linked students (guardian bulkPhone(i)) */
  bulk: number[];
  /** strings that must never appear in a portal answer (private fields of every record) */
  secrets: string[];
  /** every student's name (a family sees only its own) */
  names: Record<'A1' | 'A2' | 'A3' | 'A4' | 'B1' | 'C1', string>;
  /** the public tokens of every payment (receipt links) — present in a portal answer only with showMoney */
  receiptTokens: string[];
  /** A1's own payments' tokens */
  receiptTokensA1: string[];
  /** every student's results token (never in a portal answer) */
  resultsTokens: string[];
}

export interface Center {
  key: 'a' | 'b';
  tenant: TenantRecord;
  host: string;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<StaffKey, number>;
  seed: Seed;
}

const id = (r: { rows: unknown[] }): number => (r.rows[0] as { id: number }).id;

async function seedCenter(db: TenantDb, key: 'a' | 'b', bulk: number): Promise<Seed> {
  const today = cairoToday();
  const d = (n: number) => addDays(today, n);
  const x = (q: ReturnType<typeof sql>) => db.execute(q);
  const tag = key === 'a' ? 'أ' : 'ب';
  const secrets: string[] = [];
  const secret = (s: string) => {
    secrets.push(s);
    return s;
  };

  await x(sql`insert into center_settings (id, name_ar, name_en, phone, whatsapp, address) values (1, ${`مركز النور ${tag}`}, ${`Al Nour ${key.toUpperCase()}`}, '+201099990000', '+201099990001', ${secret(`عنوان المركز السري ${tag}`)}) on conflict (id) do update set name_ar = excluded.name_ar, name_en = excluded.name_en`);
  const grade = id(await x(sql`insert into grades (stage, level, name_ar, name_en) values ('secondary', 1, 'الصف الأول الثانوي', 'Grade 10') returning id`));
  const sub1 = id(await x(sql`insert into subjects (code, name_ar, name_en) values ('PHY', 'الفيزياء', 'Physics') returning id`));
  const sub2 = id(await x(sql`insert into subjects (code, name_ar, name_en) values ('CHE', 'الكيمياء', 'Chemistry') returning id`));
  const t1 = id(await x(sql`insert into teachers (code, title, name_ar, name_en, phone, whatsapp, share_type, share_value, notes)
    values ('T1', 'mr', 'أحمد سمير', 'Ahmed Samir', '+201099999991', '+201099999992', 'percent', 37, ${secret(`ملاحظات المدرس السرية ${tag}`)}) returning id`));
  const t2 = id(await x(sql`insert into teachers (code, title, name_ar, phone, notes) values ('T2', 'ms', 'منى علي', '+201099999993', ${secret(`سر المدرسة ${tag}`)}) returning id`));
  secrets.push('+201099999991', '+201099999992', '+201099999993', '201099999991', '01099999991');
  const room = id(await x(sql`insert into rooms (name, notes) values ('قاعة ١', ${secret(`ملاحظة القاعة ${tag}`)}) returning id`));
  const plan = id(await x(sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300) returning id`));
  const group = async (code: string, name: string, teacherId: number, subjectId: number, roomId: number | null) => id(await x(sql`
    insert into groups (code, name, subject_id, teacher_id, grade_id, room_id, start_date, default_plan_id, notes, schedule)
    values (${code}, ${name}, ${subjectId}, ${teacherId}, ${grade}, ${roomId}, ${d(-200)}::date, ${plan}, ${secret(`ملاحظات المجموعة ${code} ${tag}`)},
      ${JSON.stringify([{ day: 0, start: '16:00', end: '18:00', roomId: room }, { day: 3, start: '16:00', end: '18:00', roomId: null }])}::jsonb)
    returning id`));
  const g1 = await group('G1', `فيزياء ${tag}`, t1, sub1, room);
  const g1b = await group('G1B', `فيزياء ب ${tag}`, t1, sub1, null);
  const g2 = await group('G2', `كيمياء ${tag}`, t2, sub2, null);

  const names = {
    A1: `سارة أحمد ${tag}`, A2: `يوسف أحمد ${tag}`, A3: `مريم أحمد ${tag}`, A4: `عمر أحمد ${tag}`, B1: `خالد محمود ${tag}`, C1: `ليلى حسن ${tag}`,
  };
  const nidBase = Math.floor(Math.random() * 9e6);
  let nidSeq = 0;
  const student = async (code: string, nameAr: string, v: { phone?: string | null; guardianPhone?: string | null; whatsapp?: string | null; status?: string; active?: boolean }) => {
    // unique within the center (students_national_id_uq): a random block + a per-student counter (a random 7 digits per
    // student met the birthday problem on the stack's ~100 students)
    const nid = `2900101${String(nidBase + ++nidSeq).padStart(7, '0')}`;
    secrets.push(nid);
    return id(await x(sql`
      insert into students (code, name_ar, grade_id, phone, whatsapp, guardian_name, guardian_phone, guardian_relation, national_id, birthdate, address, notes, status, active)
      values (${code}, ${nameAr}, ${grade}, ${v.phone ?? null}, ${v.whatsapp ?? null}, ${secret(`ولي أمر سري ${code} ${tag}`)}, ${v.guardianPhone ?? null}, 'father',
        ${nid}, '2010-01-01', ${secret(`عنوان سري ${code} ${tag}`)}, ${secret(`ملاحظات سرية ${code} ${tag}`)}, ${v.status ?? 'active'}, ${v.active ?? true})
      returning id`));
  };
  // the SAME insertion order in both centers: student ids 1…6 exist in both, with other families' data
  const A1 = await student('Q4S1', names.A1, { phone: PH.studentA1, guardianPhone: PH.guardianA, whatsapp: PH.studentA1 });
  const A2 = await student('Q4S2', names.A2, { guardianPhone: PH.guardianA });
  const A3 = await student('Q4S3', names.A3, { guardianPhone: PH.guardianA, status: 'withdrawn' });
  const A4 = await student('Q4S4', names.A4, { guardianPhone: PH.guardianA, active: false });
  const B1 = await student('Q4S5', names.B1, { guardianPhone: PH.guardianB });
  const C1 = await student('Q4S6', names.C1, { whatsapp: PH.whatsappC, guardianPhone: '+20223456789' });
  await x(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${A1}, ${PH.contactA1}, 'الأم')`);
  const bulkIds: number[] = [];
  for (let i = 0; i < bulk; i++) bulkIds.push(await student(`Q4B${String(i).padStart(4, '0')}`, `طالب ${i} ${tag}`, { guardianPhone: bulkPhone(i) }));

  const enroll = async (s: number, g: number) => id(await x(sql`insert into enrollments (student_id, group_id, state, start_date, notes) values (${s}, ${g}, 'active', ${d(-200)}::date, ${secret(`ملاحظة التسجيل ${s} ${tag}`)}) returning id`));
  const eA1g1 = await enroll(A1, g1);
  const eA1g2 = await enroll(A1, g2);
  const eA2g2 = await enroll(A2, g2);
  const eB1g1 = await enroll(B1, g1);
  await enroll(B1, g2);
  await enroll(A3, g1);

  const session = async (g: number, date: string, lessonNo: number | null, state = 'done', start = '16:00', end = '18:00') => id(await x(sql`
    insert into class_sessions (group_id, date, start_time, end_time, state, lesson_no, room_id, notes, topic)
    values (${g}, ${date}::date, ${start}::time, ${end}::time, ${state}, ${lessonNo}, ${g === g1 ? room : null}, ${secret(`ملاحظة الحصة ${g} ${date} ${tag}`)}, 'موضوع') returning id`));
  const mark = async (sessionId: number, g: number, studentId: number, enrollmentId: number | null, status: string, date: string, rec: [number, number] | null = null, hw: [number, number] | null = null) => x(sql`
    insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, note, recitation_score, recitation_max, homework_score, homework_max)
    values (${sessionId}, ${studentId}, ${enrollmentId}::int, ${g}, ${date}::date, ${status}, ${secret(`ملاحظة داخلية ${sessionId} ${studentId} ${tag}`)},
      ${rec?.[0] ?? null}::numeric, ${rec?.[1] ?? null}::numeric, ${hw?.[0] ?? null}::numeric, ${hw?.[1] ?? null}::numeric)`);
  const s1 = await session(g1, d(-10), 1);
  await mark(s1, g1, A1, eA1g1, 'present', d(-10), [8, 10], [9, 10]);
  await mark(s1, g1, B1, eB1g1, 'present', d(-10), [2, 10]);
  await mark(await session(g1, d(-8), 2), g1, A1, eA1g1, 'late', d(-8), [10, 10]);
  await mark(await session(g1, d(-6), 3), g1, A1, eA1g1, 'absent', d(-6));
  await mark(await session(g1b, d(-3), 7), g1b, A1, null, 'present', d(-3), [5, 20]);
  const s7 = await session(g2, d(-5), null);
  await mark(s7, g2, A1, eA1g2, 'excused', d(-5));
  await mark(s7, g2, A2, eA2g2, 'present', d(-5), null, [7, 10]);
  await session(g1, d(1), 9, 'scheduled');
  await session(g2, d(2), null, 'scheduled', '10:00', '12:00');

  const exam = async (g: number, title: string, date: string, max: number, published: boolean) => id(await x(sql`
    insert into exams (group_id, title, exam_date, max_score, published_at, notes) values (${g}, ${title}, ${date}::date, ${max}, ${published ? sql`now()` : sql`null`}, ${secret(`ملاحظة الاختبار ${title} ${tag}`)}) returning id`));
  const result = (examId: number, s: number, score: number | null, absent = false) =>
    x(sql`insert into exam_results (exam_id, student_id, score, absent, note) values (${examId}, ${s}, ${score}::numeric, ${absent}, ${secret(`ملاحظة النتيجة ${examId} ${s} ${tag}`)})`);
  const x1 = await exam(g1, 'اختبار الشهر', d(-7), 20, true);
  await result(x1, A1, 18);
  await result(x1, B1, 5);
  await result(await exam(g1, `اختبار غير منشور ${tag}`, d(-5), 20, false), A1, 1);
  secrets.push(`اختبار غير منشور ${tag}`);
  await result(await exam(g2, 'اختبار الكيمياء', d(-3), 50, true), A1, null, true);

  // LMS: switched OFF (the sync worker of the real process leaves the center alone), the subscriptions still shown
  await x(sql`insert into lms_settings (id, enabled, environment, instance_id, public_key) values (1, false, 'test', 7, ${secret(`pk-secret-${tag}`)})
    on conflict (id) do update set environment = 'test', instance_id = 7`);
  const month = `${today.slice(0, 7)}-01`;
  await x(sql`insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, subject_id, course_name, status, account_number, account_source, last_error)
    values (${A1}, ${month}::date, 'test', 7, 'k1', ${sub1}, 'دورة الفيزياء', 'active', ${secret(`ACC-SECRET-1${key}`)}, 'guardian', ${secret(`خطأ داخلي ${tag}`)}),
           (${B1}, ${month}::date, 'test', 7, 'k1', ${sub1}, ${`دورة خالد ${tag}`}, 'active', ${secret(`ACC-SECRET-3${key}`)}, 'guardian', null)`);

  await x(sql`insert into installments (student_id, kind, due_date, amount, note) values (${A1}, 'monthly', ${d(-5)}::date, 300, ${secret(`ملاحظة القسط ${tag}`)})`);
  await x(sql`insert into installments (student_id, kind, due_date, amount) values (${B1}, 'monthly', ${d(-5)}::date, 999)`);
  const pay = async (s: number, no: string, amount: number, state: string) => ((await x(sql`
    insert into payments (receipt_no, student_id, payment_date, amount, method, reference, unallocated_amount, state, notes, void_reason)
    values (${no}, ${s}, ${d(-1)}::date, ${amount}, 'vodafone_cash', ${secret(`REF-SECRET-${no}`)}, ${state === 'posted' ? amount : 0}, ${state}, ${secret(`ملاحظة الدفع ${no}`)}, ${state === 'void' ? 'سبب الإلغاء' : null})
    returning public_token as token`)).rows[0] as { token: string }).token;
  const tA1 = await pay(A1, `RC-Q4${key}-1`, 100, 'posted');
  const tA1v = await pay(A1, `RC-Q4${key}-2`, 50, 'void');
  const tB1 = await pay(B1, `RC-Q4${key}-3`, 70, 'posted');
  const resultsTokens = ((await x(sql`select results_token as t from students where results_token is not null`)).rows as { t: string }[]).map((r) => r.t);
  return {
    today, students: { A1, A2, A3, A4, B1, C1 }, bulk: bulkIds, secrets, names,
    receiptTokens: [tA1, tA1v, tB1], receiptTokensA1: [tA1, tA1v], resultsTokens,
  };
}

async function mkCenter(key: 'a' | 'b', bulk: number): Promise<Center> {
  const dbName = `ecms_t_q4${RUN}${key}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 4 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `q4${RUN}${key}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز النور ${key}`, nameEn: `Al Nour ${key}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const users = {} as Record<StaffKey, number>;
  for (const k of STAFF_KEYS) {
    const uid = id(await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${`staff ${k} ${key}`}, ${`q4-${k}-${key}-${RUN}`}, 'x', ${k === 'owner'}) returning id`));
    if (k !== 'owner') await db.execute(sql`insert into user_roles (user_id, role_id) select ${uid}, id from roles where key = ${k}`);
    users[k] = uid;
  }
  const seed = await seedCenter(db, key, bulk);
  // the portal: the owner accepted the processor notice and switched it on (students' own numbers stay OFF: 0014's default)
  await db.execute(sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(),
    processor_notice_accepted_by = ${users.owner}, enabled = true, daily_otp_cap = 5000`);
  return { key, tenant: tenant!, host, db, pool, users, seed };
}

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: Center;
  /** raw Host header (default the center's; `platform` = the platform host) */
  host?: string;
  body?: unknown;
  /** a raw body (sent as is, with `contentType`) */
  rawBody?: string;
  contentType?: string;
  token?: string | null;
  /** the Cookie header */
  cookie?: string | null;
  /** X-ECMS: 1 (default true) */
  ecms?: boolean;
  origin?: string;
  /** X-Forwarded-For (default a fresh address: per-ip limits never leak between calls) */
  ip?: string;
  lang?: 'ar' | 'en';
  userAgent?: string;
  headers?: Record<string, string>;
}

export interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
  text: string;
  headers: Record<string, string | string[] | undefined>;
  setCookie: string[];
  ms: number;
}

let ipSeq = Math.floor(Math.random() * 30_000);
/** A client address of its own (198.18.0.0/15, the benchmarking range). */
export const freshIp = (): string => {
  ipSeq++;
  return `198.${18 + ((ipSeq >> 16) & 1)}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

export const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36';
export const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/** The value of a cookie from Set-Cookie lines (null when absent). */
export const cookieValue = (setCookie: string[], name: string): string | null => {
  const line = setCookie.find((c) => c.startsWith(`${name}=`));
  return line ? decodeURIComponent(line.slice(name.length + 1).split(';')[0]!) : null;
};

function httpCall<T>(port: number, method: string, path: string, o: CallOpts, defaultHost: string): Promise<Res<T>> {
  const payload = o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  const headers: Record<string, string> = {
    host: o.host ?? o.center?.host ?? defaultHost, 'accept-language': o.lang ?? 'ar', 'x-forwarded-for': o.ip ?? freshIp(), 'user-agent': o.userAgent ?? ANDROID_CHROME,
    connection: 'close', ...o.headers,
  };
  if (o.ecms !== false) headers['x-ecms'] = '1';
  if (o.origin) headers['origin'] = o.origin;
  if (payload !== undefined) headers['content-type'] = o.contentType ?? 'application/json';
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.cookie) headers['cookie'] = o.cookie;
  const started = performance.now();
  return new Promise((resolveRes, reject) => {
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
        resolveRes({ status: res.statusCode ?? 0, body: body as T, text: data, headers: res.headers, setCookie: Array.isArray(sc) ? sc : sc ? [sc] : [], ms: performance.now() - started });
      });
    });
    req.on('error', reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/* ------------------------------------------------------------------ the API process */

async function freePort(): Promise<number> {
  return new Promise((r, j) => {
    const s = netServer();
    s.unref();
    s.on('error', j);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => r(p));
    });
  });
}

/** A local TLS terminator in front of a plain-http port, with a throw-away self-signed certificate (production mode). */
async function tlsProxy(targetPort: number): Promise<{ port: number; caFile: string; server: TlsServer; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), 'q4-tls-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'pipe' });
  const { readFileSync } = await import('node:fs');
  const server = tlsServer({ key: readFileSync(key), cert: readFileSync(cert) }, (sock) => {
    const up = netConnect(targetPort, '127.0.0.1');
    sock.on('error', () => up.destroy());
    up.on('error', () => sock.destroy());
    sock.pipe(up).pipe(sock);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as AddressInfo).port, caFile: cert, server, dir };
}

export interface ApiProcess {
  port: number;
  pid: number;
  /** everything the process wrote on stdout + stderr, since it started */
  output(): string;
  stop(): Promise<void>;
}

export interface StackOptions {
  /** NODE_ENV of the API process (default development) */
  mode?: 'development' | 'production';
  /** OTP_DELIVERY (default `log` in development, `odoo` in production) */
  otp?: 'log' | 'odoo' | 'off';
  /** extra linked students per center (guardian bulkPhone(i)) */
  bulk?: number;
  /** extra env of the API process */
  env?: Record<string, string>;
}

export interface Stack {
  up: boolean;
  a: Center;
  b: Center;
  api: ApiProcess;
  mode: 'development' | 'production';
  /** the refresh cookie's name in this mode */
  cookieName: string;
  odoo: Awaited<ReturnType<typeof startFakeOdooServer>>;
  call<T = Record<string, unknown>>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  /** restart the API PROCESS (a new process: nothing in memory survives) */
  restart(env?: Record<string, string>): Promise<void>;
  staffToken(c: Center, user: StaffKey, o?: { tokenVersion?: number }): Promise<string>;
  /** a console (platform) token for any id */
  consoleToken(id?: number): Promise<string>;
  /**
   * A portal access token of `phone`'s identity on center `c`, with a LIVE refresh family (`q4-<phone>.v<ver>`) — the
   * identity is created (privacy notice accepted unless `notice: false`) when missing. PortalAuthGuard refuses a token
   * whose family is not live, so a token signed here gets its own portal_sessions row.
   */
  portalToken(c: Center, phone: string, o?: { notice?: boolean; familyId?: string; tenantId?: number }): Promise<string>;
  identityId(c: Center, phone: string): Promise<number | null>;
  jwt: JwtService;
  portalTokens: PortalTokens;
  /** the newest code sent to a phone after `since` (fake Odoo /__otp, or its send_otp deliveries) */
  codeFor(phone: string, since?: number): Promise<string>;
  /** list or delist centers for the portal (platform setting `portal`) */
  setAvailable(tenantIds: number[] | 'all'): Promise<void>;
  end(): Promise<void>;
}

export const API_REQUEST = '/api/portal/auth/request';
export const API_VERIFY = '/api/portal/auth/verify';
export const API_REFRESH = '/api/portal/auth/refresh';
export const API_LOGOUT = '/api/portal/auth/logout';
export const API_LINK = '/api/portal/auth/link';

export async function openStack(o: StackOptions = {}): Promise<Stack> {
  const reachable = await admin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as Stack;
  await ensureApiBuild();
  const mode = o.mode ?? 'development';
  const otpMode = o.otp ?? (mode === 'production' ? 'odoo' : 'log');

  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_DB)}`));
  await migrateDb(PLATFORM_DB, 'platform');
  const a = await mkCenter('a', o.bulk ?? 0);
  const b = await mkCenter('b', o.bulk ?? 0);
  await putSetting('portal', { allCenters: false, tenantIds: [a.tenant.id, b.tenant.id] }, platformDb());
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await saveOdooCredentials({ publicKey: `pk_ecms_${'a4a4'.repeat(8)}`, secret: 'fake-odoo-secret-value-q4q4q4q4q4', callbackSecret: null }, platformDb());

  const odoo = await startFakeOdooServer(0);
  const tls = mode === 'production' ? await tlsProxy(odoo.port) : null;
  const odooUrl = tls ? `https://127.0.0.1:${tls.port}/ecms/api/v1` : odoo.url;
  const dataDir = mkdtempSync(join(tmpdir(), 'q4-data-'));

  const baseEnv = (): Record<string, string> => ({
    PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TZ: 'Africa/Cairo',
    NODE_ENV: mode, BIND: '127.0.0.1', PLATFORM_HOST: 'ecms.localhost', TENANT_BASE_DOMAIN: 'ecms.localhost', PUBLIC_IP: '127.0.0.1',
    DB_HOST: process.env.DB_HOST!, DB_PORT: process.env.DB_PORT!, DB_USER: process.env.DB_USER!, DB_PASSWORD: process.env.DB_PASSWORD!, DB_SSL: 'disable',
    PLATFORM_DB, TENANT_DB_PREFIX: 'ecms_t_', JWT_SECRET: process.env.JWT_SECRET!, ECMS_SECRET_KEY: process.env.ECMS_SECRET_KEY!,
    ECMS_INSTANCE_ID: process.env.ECMS_INSTANCE_ID!, OTP_DELIVERY: otpMode, ODOO_API_URL: odooUrl, ODOO_ENV: 'test', DEV_WEB_PORT: '4347',
    DATA_DIR: dataDir, IMPORT_DIR: join(dataDir, 'imports'), FILES_DIR: join(dataDir, 'files'), LMS_API_URL: 'https://lms.invalid/lms/api/developer',
    ...(tls ? { NODE_EXTRA_CA_CERTS: tls.caFile } : {}),
    ...o.env,
  });

  const spawnApi = async (extra: Record<string, string> = {}): Promise<ApiProcess> => {
    const port = await freePort();
    const chunks: string[] = [];
    const child: ChildProcess = spawn(process.execPath, ['dist/main.js'], { cwd: API_DIR, env: { ...baseEnv(), ...extra, PORT: String(port) }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.setEncoding('utf8').on('data', (c: string) => chunks.push(c));
    child.stderr!.setEncoding('utf8').on('data', (c: string) => chunks.push(c));
    let exited = false;
    child.on('exit', () => (exited = true));
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (exited) throw new Error(`the API process exited at start:\n${chunks.join('')}`);
      const ok = await httpCall(port, 'GET', '/api/public/health', { ecms: false }, 'ecms.localhost').then((r) => r.status === 200).catch(() => false);
      if (ok) break;
      if (Date.now() > deadline) {
        child.kill('SIGKILL');
        throw new Error(`the API process did not answer in 60 s:\n${chunks.join('')}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    return {
      port, pid: child.pid!,
      output: () => chunks.join(''),
      async stop() {
        if (exited) return;
        const done = new Promise<void>((r) => child.once('exit', () => r()));
        child.kill('SIGTERM');
        const t = setTimeout(() => child.kill('SIGKILL'), 15_000);
        await done;
        clearTimeout(t);
      },
    };
  };

  let api = await spawnApi();
  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const staffTokens = new TokenService(jwt);
  const portalTokens = new PortalTokens(jwt);
  const cookieName = mode === 'production' ? '__Host-ecms_prt' : 'ecms_prt';

  const identityId = async (c: Center, phone: string): Promise<number | null> =>
    ((await c.db.execute(sql`select id from portal_identities where phone_e164 = ${phone}`)).rows[0] as { id: number } | undefined)?.id ?? null;

  const stack: Stack = {
    up: true, a, b, mode, cookieName, odoo, jwt, portalTokens,
    get api() {
      return api;
    },
    call: (method, path, opts = {}) => httpCall(api.port, method, path, opts, a.host),
    async restart(env) {
      await api.stop();
      api = await spawnApi(env);
    },
    staffToken: (c, user, opts = {}) => staffTokens.signAccess(c.users[user], opts.tokenVersion ?? 0, `t:${c.tenant.id}`),
    consoleToken: (pid = 1) => staffTokens.signAccess(pid, 0, 'platform'),
    async portalToken(c, phone, opts = {}) {
      await c.db.execute(sql`insert into portal_identities (phone_e164, accepted_notice_version, accepted_at)
        values (${phone}, ${opts.notice === false ? null : PORTAL_PRIVACY_NOTICE.version}, ${opts.notice === false ? null : sql`now()`})
        on conflict (phone_e164) do nothing`);
      const row = (await c.db.execute(sql`select id, token_version as v from portal_identities where phone_e164 = ${phone}`)).rows[0] as { id: number; v: number };
      const familyId = opts.familyId ?? `q4-${phone}.v${row.v}`;
      await c.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at)
        values (${row.id}, ${`q4-${familyId}-${row.id}`}, ${familyId}, now() + interval '60 days') on conflict (token_hash) do nothing`);
      return portalTokens.sign(opts.tenantId ?? c.tenant.id, { identityId: row.id, tokenVersion: row.v, familyId });
    },
    identityId,
    async codeFor(phone, since = 0) {
      for (let i = 0; i < 100; i++) {
        const hit = [...odoo.fake.deliveries].reverse().find((dl) => dl.phone === phone && Date.parse(dl.at) >= since - 1000);
        if (hit) return hit.code;
        await new Promise((r) => setTimeout(r, 50));
      }
      throw new Error(`no code delivered to ${phone.slice(0, 6)}…`);
    },
    async setAvailable(ids) {
      await putSetting('portal', ids === 'all' ? { allCenters: true, tenantIds: [] } : { allCenters: false, tenantIds: ids }, platformDb());
    },
    async end() {
      await api.stop().catch(() => undefined);
      for (const c of [a, b]) await c.pool.end().catch(() => undefined);
      await closePlatformDb();
      await Promise.all([a.tenant.dbName, b.tenant.dbName, PLATFORM_DB].map(dropDb));
      odoo.server.closeAllConnections();
      await new Promise<void>((r) => odoo.server.close(() => r()));
      if (tls) {
        tls.server.close();
        rmSync(tls.dir, { recursive: true, force: true });
      }
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  return stack;
}

/* ------------------------------------------------------------------ helpers */

export interface SignedIn {
  status: number;
  body: Record<string, unknown> & { accessToken?: string; code?: string };
  refresh: string | null;
  setCookie: string[];
  access: string;
}

/** request + the delivered code + verify, for a LINKED phone. */
export async function otpSignIn(s: Stack, c: Center, phone: string, o: CallOpts = {}): Promise<SignedIn> {
  const since = Date.now();
  const r = await s.call<{ challengeId: string }>('POST', API_REQUEST, { ...o, center: c, body: { phone } });
  if (r.status !== 200) throw new Error(`request answered ${r.status} ${r.text}`);
  const code = await s.codeFor(phone, since);
  const v = await s.call<SignedIn['body']>('POST', API_VERIFY, { ...o, center: c, body: { challengeId: r.body.challengeId, phone, code } });
  return { status: v.status, body: v.body, refresh: cookieValue(v.setCookie, s.cookieName), setCookie: v.setCookie, access: String(v.body.accessToken ?? '') };
}

/** A staff login link for (student, phone): its token. */
export async function issueLink(s: Stack, c: Center, studentId: number, phone: string, by: StaffKey = 'secretary'): Promise<{ status: number; token: string; url: string; body: Record<string, unknown> }> {
  const r = await s.call('POST', '/api/portal-admin/links', { center: c, token: await s.staffToken(c, by), body: { studentId, phone } });
  const url = String(r.body['url'] ?? '');
  return { status: r.status, token: decodeURIComponent(url.split('#t=')[1] ?? ''), url, body: r.body };
}

/** Issue + redeem a login link. */
export async function linkSignIn(s: Stack, c: Center, studentId: number, phone: string, o: CallOpts = {}): Promise<SignedIn> {
  const l = await issueLink(s, c, studentId, phone);
  if (l.status !== 200) throw new Error(`link answered ${l.status} ${JSON.stringify(l.body)}`);
  const v = await s.call<SignedIn['body']>('POST', API_LINK, { ...o, center: c, body: { token: l.token } });
  return { status: v.status, body: v.body, refresh: cookieValue(v.setCookie, s.cookieName), setCookie: v.setCookie, access: String(v.body.accessToken ?? '') };
}

/** Forget every OTP challenge and sign-in attempt (a clean slate for the per-phone / per-ip counters). */
export async function resetCounters(s: Stack): Promise<void> {
  await platformDb().execute(sql`delete from otp_challenges`);
  for (const c of [s.a, s.b]) await c.db.execute(sql`delete from portal_auth_attempts`);
}

export const cookieHeader = (s: Stack, value: string | null): string | null => (value ? `${s.cookieName}=${encodeURIComponent(value)}` : null);

/** The portal data routes of one student (the section keys of PORTAL_ROUTE_KEYS but `children`). */
export const STUDENT_SECTIONS = ['overview', 'attendance', 'marks', 'results', 'exams', 'schedule', 'lms', 'balance', 'receipts'] as const;

/** Writes `file` with the text (spec artefacts under .tmp/qa/portal-qa). */
export function artefact(name: string, text: string): string {
  const dir = join(REPO, '.tmp/qa/portal-qa');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
}

export { platformDb, sql };
