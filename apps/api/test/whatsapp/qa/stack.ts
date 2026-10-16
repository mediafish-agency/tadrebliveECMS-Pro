/**
 * Q5 — the REAL-PROCESS Phase 5 QA stack (Q4's pattern, apps/api/test/portal/qa/stack.ts): `node dist/main.js` — exactly
 * what production runs — with its own env (development or PRODUCTION mode), its background jobs (the WhatsApp sweep
 * included), its real TenancyModule (host → center through tenant_domains) and its real logger on stdout / stderr.
 *
 * Two builds of the API can run against the SAME databases, one at a time:
 *   `new`   this branch (apps/api/dist, rebuilt once under a lock when older than the sources);
 *   `prod`  PRODUCTION's code — `git archive 0579f20` (S1 + wa-0, the deployed commit: docs/CONTRACTS.md «Phase 5 — S1»)
 *           built once into .tmp/q5w-prod-0579f20 (its own @ecms/shared; the other node_modules entries are links to this
 *           worktree's: the dependencies did not change since). The zero-change spec diffs the two.
 * The databases (q5w prefix, local docker :5433): a platform `ecms_platform_q5w_<run>` (real migrations, the CMS rows
 * the migrations seed, the Odoo bridge credentials) and two REGISTERED centers `ecms_t_q5w<run>a|b` (tenants + verified
 * tenant_domains `q5w<run>a.ecms.localhost`), seeded with real data (students, groups, sessions with absences today
 * and yesterday, marks, exams, installments, payments, wa.me reminder logs, the portal on). snapshot() copies every
 * database to a `<name>_s` template; restore() recreates them from it (each run of a scenario starts from the same bytes).
 * The fake Odoo and the fake Meta Graph run in this process (behind local TLS proxies in production mode: production
 * refuses plain-http ODOO_API_URL / WA_GRAPH_URL; NODE_EXTRA_CA_CERTS trusts the throw-away certificate).
 *
 * Import `./qa-env.js` FIRST in a spec, then this module. end() drops every database.
 */
import { QA_ADMIN_DB, QA_PLATFORM_DB, QA_RUN } from './qa-env.js';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { connect as netConnect, createServer as netServer, type AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createServer as tlsServer, type Server as TlsServer } from 'node:tls';
import { fileURLToPath } from 'node:url';
import { JwtService } from '@nestjs/jwt';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { DEFAULT_PLATFORM_SETTINGS, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES, addDays, cairoToday } from '@ecms/shared';
import { TokenService } from '../../../src/auth/token.service.js';
import { saveOdooCredentials } from '../../../src/commerce/odoo/credentials.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { latestSchemaVersion, migrateDb } from '../../../src/db/migrator.js';
import { closePlatformDb, platformDb } from '../../../src/db/platform-db.js';
import * as platformSchema from '../../../src/db/platform.schema.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../../src/db/types.js';
import { pgArray } from '../../../src/modules/billing/sql.js';
import { startFakeMetaGraph } from '../../fakes/fake-meta-graph.js';
import { startFakeOdooServer } from '../../fakes/fake-odoo-server.js';

export { QA_RUN, platformDb, sql };

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO = resolve(HERE, '../../../../..');
const API_DIR = join(REPO, 'apps/api');
export const PROD_COMMIT = '0579f20';
const PROD_DIR = join(REPO, `.tmp/q5w-prod-${PROD_COMMIT}`);

const pgConn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });

async function admin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...pgConn(QA_ADMIN_DB), connectionTimeoutMillis: 2000 });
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

/** CREATE DATABASE `to` as a copy of `from` (no session may be open on `from`). */
async function copyDb(from: string, to: string): Promise<void> {
  await admin(async (c) => {
    for (let attempt = 1; ; attempt++) {
      try {
        // a template must have no other session: end the stragglers (our own closed pools, an autovacuum)
        await c.query(`select pg_terminate_backend(pid) from pg_stat_activity where datname = $1 and pid <> pg_backend_pid()`, [from]).catch(() => undefined);
        await c.query(`CREATE DATABASE ${c.escapeIdentifier(to)} TEMPLATE ${c.escapeIdentifier(from)}`);
        return;
      } catch (e) {
        if (!['55006', '42501'].includes((e as { code?: string }).code ?? '') || attempt >= 15) throw e;
        await new Promise((r) => setTimeout(r, 200 * attempt));
      }
    }
  });
}

/* ------------------------------------------------------------------ the builds */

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

async function withLock(name: string, fn: () => void): Promise<void> {
  const lock = join(REPO, `.tmp/${name}.lock`);
  mkdirSync(dirname(lock), { recursive: true });
  for (let i = 0; ; i++) {
    try {
      mkdirSync(lock);
      break;
    } catch {
      if (i > 480) throw new Error(`the lock ${lock} is held (remove it if no build runs)`);
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  try {
    fn();
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

const TSC = join(REPO, 'node_modules/typescript/bin/tsc');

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
  await withLock('q5w-api-build', () => {
    if (stale()) execFileSync(process.execPath, [TSC, '-p', 'tsconfig.build.json'], { cwd: API_DIR, stdio: 'pipe' });
  });
}

/** Production's API (PROD_COMMIT) built into PROD_DIR once (see the file comment). */
export async function ensureProdBuild(): Promise<string> {
  const main = join(PROD_DIR, 'apps/api/dist/main.js');
  if (existsSync(main)) return join(PROD_DIR, 'apps/api');
  await withLock('q5w-prod-build', () => {
    if (existsSync(main)) return;
    rmSync(PROD_DIR, { recursive: true, force: true });
    mkdirSync(join(PROD_DIR, 'node_modules/@ecms'), { recursive: true });
    const tar = execFileSync('git', ['-c', 'safe.directory=*', 'archive', PROD_COMMIT, 'apps/api/src', 'apps/api/drizzle', 'apps/api/package.json', 'apps/api/tsconfig.json',
      'apps/api/tsconfig.build.json', 'apps/api/tsconfig.site.json', 'packages/shared', 'tsconfig.base.json', 'package.json'], { cwd: REPO, maxBuffer: 256 * 1024 * 1024 });
    execFileSync('tar', ['-x', '-C', PROD_DIR], { input: tar });
    for (const n of readdirSync(join(REPO, 'node_modules'))) {
      if (n === '@ecms') continue;
      symlinkSync(join(REPO, 'node_modules', n), join(PROD_DIR, 'node_modules', n));
    }
    symlinkSync('../../packages/shared', join(PROD_DIR, 'node_modules/@ecms/shared'));
    execFileSync(process.execPath, [TSC, '-p', 'packages/shared/tsconfig.json'], { cwd: PROD_DIR, stdio: 'pipe' });
    execFileSync(process.execPath, [TSC, '-p', 'tsconfig.build.json'], { cwd: join(PROD_DIR, 'apps/api'), stdio: 'pipe' });
  });
  return join(PROD_DIR, 'apps/api');
}

/* ------------------------------------------------------------------ the centers */

export const STAFF = ['owner', 'admin', 'secretary', 'teacher', 'accountant'] as const;
export type Staff = (typeof STAFF)[number];

/** Numbers of the stack (the same in both centers). */
export const SPH = {
  guardian1: '+201000000101',
  student1: '+201100000102',
  guardian2: '+201000000103',
  guardian3: '+201000000104',
  contact1: '+201200000105',
} as const;

export interface StackSeed {
  today: string;
  students: Record<'s1' | 's2' | 's3' | 's4', number>;
  groups: Record<'g1' | 'g2', number>;
  /** today's session of G1 (s1 absent, s2 present with marks, s3 late) */
  sessionToday: number;
  /** yesterday's session of G1 (s1 absent) */
  sessionYesterday: number;
  /** a published exam of G1 (scores for s1, s2) */
  examPublished: number;
  teacher1: number;
}

export interface StackCenter {
  key: 'a' | 'b';
  tenant: TenantRecord;
  host: string;
  dbName: string;
  db: TenantDb;
  users: Record<Staff, number>;
  seed: StackSeed;
  /** reopen the pool (after restore()) */
  pool: pg.Pool;
}

const idOf = (r: { rows: unknown[] }): number => (r.rows[0] as { id: number }).id;

async function seedCenter(db: TenantDb, key: 'a' | 'b'): Promise<StackSeed> {
  const today = cairoToday();
  const d = (n: number) => addDays(today, n);
  const x = (q: ReturnType<typeof sql>) => db.execute(q);
  await x(sql`insert into center_settings (id, name_ar, name_en, phone, whatsapp) values (1, ${`مركز التفوق ${key}`}, ${`Tafawok ${key}`}, '+201099990000', '+201099990001')
    on conflict (id) do update set name_ar = excluded.name_ar, name_en = excluded.name_en`);
  const grade = idOf(await x(sql`insert into grades (stage, level, name_ar, name_en) values ('secondary', 1, 'الصف الأول الثانوي', 'Grade 10') returning id`));
  const sub = idOf(await x(sql`insert into subjects (code, name_ar, name_en) values ('PHY', 'الفيزياء', 'Physics') returning id`));
  const t1 = idOf(await x(sql`insert into teachers (code, title, name_ar, phone) values ('T1', 'mr', 'أحمد سمير', '+201099999991') returning id`));
  const plan = idOf(await x(sql`insert into payment_plans (name_ar, type, amount) values ('شهري', 'monthly', 300) returning id`));
  const group = async (code: string, name: string) => idOf(await x(sql`
    insert into groups (code, name, subject_id, teacher_id, grade_id, start_date, default_plan_id, schedule)
    values (${code}, ${name}, ${sub}, ${t1}, ${grade}, ${d(-200)}::date, ${plan}, ${JSON.stringify([{ day: 0, start: '16:00', end: '18:00', roomId: null }])}::jsonb) returning id`));
  const g1 = await group('G1', 'فيزياء الأول');
  const g2 = await group('G2', 'فيزياء الثاني');
  const student = async (code: string, nameAr: string, v: { phone?: string; guardianPhone?: string; whatsapp?: string }) => idOf(await x(sql`
    insert into students (code, name_ar, grade_id, phone, whatsapp, guardian_name, guardian_phone, guardian_relation)
    values (${code}, ${nameAr}, ${grade}, ${v.phone ?? null}, ${v.whatsapp ?? null}, 'ولي الأمر', ${v.guardianPhone ?? null}, 'father') returning id`));
  const s1 = await student('Q5S1', 'سارة أحمد', { phone: SPH.student1, guardianPhone: SPH.guardian1, whatsapp: SPH.student1 });
  const s2 = await student('Q5S2', 'يوسف أحمد', { guardianPhone: SPH.guardian1 });
  const s3 = await student('Q5S3', 'خالد محمود', { guardianPhone: SPH.guardian2 });
  const s4 = await student('Q5S4', 'ليلى حسن', { guardianPhone: SPH.guardian3 });
  await x(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${s1}, ${SPH.contact1}, 'الأم')`);
  const enroll = async (s: number, g: number) => idOf(await x(sql`insert into enrollments (student_id, group_id, state, start_date) values (${s}, ${g}, 'active', ${d(-200)}::date) returning id`));
  const e = { s1: await enroll(s1, g1), s2: await enroll(s2, g1), s3: await enroll(s3, g1), s4: await enroll(s4, g2) };
  const session = async (g: number, date: string, lessonNo: number | null, state = 'done', start = '16:00') => idOf(await x(sql`
    insert into class_sessions (group_id, date, start_time, end_time, state, lesson_no, topic)
    values (${g}, ${date}::date, ${start}::time, (${start}::time + interval '2 hours'), ${state}, ${lessonNo}, 'موضوع') returning id`));
  const mark = (sessionId: number, g: number, s: number, en: number, status: string, date: string, rec: number | null = null, hw: number | null = null) => x(sql`
    insert into attendance (session_id, student_id, enrollment_id, group_id, session_date, status, recitation_score, recitation_max, homework_score, homework_max)
    values (${sessionId}, ${s}, ${en}, ${g}, ${date}::date, ${status}, ${rec}::numeric, ${rec === null ? null : 10}::numeric, ${hw}::numeric, ${hw === null ? null : 10}::numeric)`);
  const sessionToday = await session(g1, today, 5, 'done', '10:00');
  await mark(sessionToday, g1, s1, e.s1, 'absent', today);
  await mark(sessionToday, g1, s2, e.s2, 'present', today, 8, 9);
  await mark(sessionToday, g1, s3, e.s3, 'late', today, 6);
  const sessionYesterday = await session(g1, d(-1), 4);
  await mark(sessionYesterday, g1, s1, e.s1, 'absent', d(-1));
  await mark(sessionYesterday, g1, s3, e.s3, 'absent', d(-1));
  await mark(await session(g2, d(-3), 2), g2, s4, e.s4, 'absent', d(-3));
  await session(g1, d(2), 6, 'scheduled');
  const examPublished = idOf(await x(sql`insert into exams (group_id, title, exam_date, max_score, published_at) values (${g1}, 'اختبار الشهر', ${d(-2)}::date, 20, now() - interval '2 days') returning id`));
  await x(sql`insert into exam_results (exam_id, student_id, score, absent) values (${examPublished}, ${s1}, 18, false), (${examPublished}, ${s2}, 11, false), (${examPublished}, ${s3}, null, true)`);
  await x(sql`insert into installments (student_id, kind, due_date, amount) values (${s1}, 'monthly', ${d(-5)}::date, 300), (${s3}, 'monthly', ${d(-12)}::date, 450)`);
  await x(sql`insert into payments (receipt_no, student_id, payment_date, amount, method, unallocated_amount, state) values (${`RC-Q5${key}-1`}, ${s1}, ${d(-1)}::date, 100, 'cash', 100, 'posted')`);
  // a wa.me reminder logged yesterday (the history, lastSentAt)
  await x(sql`insert into reminder_log (kind, student_id, phone, message, ref, channel, sent_at)
    values ('absence', ${s3}, ${SPH.guardian2}, 'رسالة غياب', ${JSON.stringify({ sessionId: sessionYesterday, date: d(-1) })}::jsonb, 'wa_link', now() - interval '20 hours')`);
  return { today, students: { s1, s2, s3, s4 }, groups: { g1, g2 }, sessionToday, sessionYesterday, examPublished, teacher1: t1 };
}

async function mkCenter(key: 'a' | 'b'): Promise<StackCenter> {
  const dbName = `ecms_t_q5w${QA_RUN}${key}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...pgConn(dbName), max: 3 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `q5w${QA_RUN}${key}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز التفوق ${key}`, nameEn: `Tafawok ${key}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const seed = await seedCenter(db, key);
  const users = {} as Record<Staff, number>;
  for (const k of STAFF) {
    const uid = idOf(await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${`staff ${k} ${key}`}, ${`q5w-${k}-${key}-${QA_RUN}`}, 'x', ${k === 'owner'}) returning id`));
    if (k !== 'owner') await db.execute(sql`insert into user_roles (user_id, role_id) select ${uid}, id from roles where key = ${k}`);
    if (k === 'teacher') await db.execute(sql`update users set teacher_id = ${seed.teacher1} where id = ${uid}`);
    users[k] = uid;
  }
  // the portal on (the owner accepted the CURRENT processor notice; codes allowed)
  await db.execute(sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(),
    processor_notice_accepted_by = ${users.owner}, enabled = true, daily_otp_cap = 5000`);
  return { key, tenant: tenant!, host, dbName, db, users, seed, pool };
}

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: StackCenter;
  /** raw Host header (default the center's) */
  host?: string;
  body?: unknown;
  rawBody?: string | Buffer;
  contentType?: string;
  token?: string | null;
  ip?: string;
  headers?: Record<string, string>;
}

export interface Res<T = any> {
  status: number;
  body: T;
  text: string;
  headers: Record<string, string | string[] | undefined>;
}

let ipSeq = Math.floor(Math.random() * 30_000);
export const freshIp = (): string => {
  ipSeq++;
  return `198.${18 + ((ipSeq >> 16) & 1)}.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

export function httpCall<T = any>(port: number, method: string, path: string, o: CallOpts, defaultHost: string): Promise<Res<T>> {
  const payload = o.rawBody ?? (o.body === undefined ? undefined : JSON.stringify(o.body));
  const headers: Record<string, string> = {
    host: o.host ?? o.center?.host ?? defaultHost, 'accept-language': 'ar', 'x-forwarded-for': o.ip ?? freshIp(), 'x-ecms': '1', connection: 'close', ...o.headers,
  };
  if (payload !== undefined) headers['content-type'] ??= o.contentType ?? 'application/json';
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  return new Promise((resolveRes, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (ch: Buffer) => chunks.push(ch));
      res.on('end', () => {
        const data = Buffer.concat(chunks).toString('utf8');
        let body: unknown = data;
        try {
          body = data ? JSON.parse(data) : null;
        } catch {
          /* not JSON */
        }
        resolveRes({ status: res.statusCode ?? 0, body: body as T, text: data, headers: res.headers });
      });
    });
    req.on('error', reject);
    req.setTimeout(30_000, () => req.destroy(new Error(`${method} ${path}: timeout`)));
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

async function freePort(): Promise<number> {
  return new Promise((r, j) => {
    const s = netServer();
    s.on('error', j);
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as AddressInfo).port;
      s.close(() => r(p));
    });
  });
}

/** A self-signed certificate for 127.0.0.1 (production mode's TLS proxies). */
function makeCert(): { dir: string; key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'q5w-tls-'));
  const key = join(dir, 'key.pem');
  const cert = join(dir, 'cert.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-days', '2', '-subj', '/CN=127.0.0.1',
    '-addext', 'subjectAltName=IP:127.0.0.1,DNS:localhost', '-keyout', key, '-out', cert], { stdio: 'pipe' });
  return { dir, key, cert };
}

/** A TLS terminator in front of a plain-http port. */
async function tlsProxy(targetPort: number, c: { key: string; cert: string }): Promise<{ port: number; server: TlsServer }> {
  const server = tlsServer({ key: readFileSync(c.key), cert: readFileSync(c.cert) }, (sock) => {
    const up = netConnect(targetPort, '127.0.0.1');
    sock.on('error', () => up.destroy());
    up.on('error', () => sock.destroy());
    sock.pipe(up).pipe(sock);
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  return { port: (server.address() as AddressInfo).port, server };
}

/* ------------------------------------------------------------------ the API process */

export interface ApiProcess {
  which: 'new' | 'prod';
  port: number;
  pid: number;
  output(): string;
  stop(): Promise<void>;
}

export interface WaStackOptions {
  mode?: 'development' | 'production';
  /** extra env for every API process */
  env?: Record<string, string>;
}

export interface WaStack {
  up: boolean;
  mode: 'development' | 'production';
  a: StackCenter;
  b: StackCenter;
  api: ApiProcess | null;
  odoo: Awaited<ReturnType<typeof startFakeOdooServer>>;
  meta: Awaited<ReturnType<typeof startFakeMetaGraph>>;
  /** the Graph URL the API processes use (the TLS proxy in production) */
  graphUrl: string;
  /** start an API process (`new` = this branch, `prod` = production's build); stops the running one first */
  start(which: 'new' | 'prod', env?: Record<string, string>): Promise<ApiProcess>;
  stop(): Promise<void>;
  call<T = any>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  staffToken(c: StackCenter, who: Staff): Promise<string>;
  /** copy every database to its `_s` template (close the pools first) */
  snapshot(): Promise<void>;
  /** recreate every database from its template (the API must be stopped) */
  restore(): Promise<void>;
  /** list centers for WhatsApp (platform setting `whatsapp`) */
  listWa(ids: number[] | 'all'): Promise<void>;
  /** the fake Meta's control API */
  control<X = any>(path: string, body?: unknown): Promise<X>;
  end(): Promise<void>;
}

export async function openWaStack(o: WaStackOptions = {}): Promise<WaStack> {
  const reachable = await admin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as WaStack;
  await ensureApiBuild();
  const mode = o.mode ?? 'development';

  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(QA_PLATFORM_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(QA_PLATFORM_DB, 'platform');
  const a = await mkCenter('a');
  const b = await mkCenter('b');
  await putSetting('portal', { allCenters: false, tenantIds: [a.tenant.id, b.tenant.id] }, platformDb());
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await saveOdooCredentials({ publicKey: `pk_ecms_${'a5a5'.repeat(8)}`, secret: 'fake-odoo-secret-value-q5q5q5q5q5', callbackSecret: null }, platformDb());

  const odoo = await startFakeOdooServer(0);
  const meta = await startFakeMetaGraph(0);
  const cert = mode === 'production' ? makeCert() : null;
  const odooTls = cert ? await tlsProxy(odoo.port, cert) : null;
  const metaTls = cert ? await tlsProxy(meta.port, cert) : null;
  const odooUrl = odooTls ? `https://127.0.0.1:${odooTls.port}/ecms/api/v1` : odoo.url;
  const graphUrl = metaTls ? `https://127.0.0.1:${metaTls.port}` : meta.url;
  const dataDir = mkdtempSync(join(tmpdir(), 'q5w-data-'));
  let api: ApiProcess | null = null;
  let snapped = false;
  // ONE port for every API process of the stack: the links the API builds (DEV_WEB_PORT) are the same in every run
  const apiPort = await freePort();

  const baseEnv = (port: number): Record<string, string> => ({
    PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '', TZ: 'Africa/Cairo',
    NODE_ENV: mode, BIND: '127.0.0.1', PORT: String(port), PLATFORM_HOST: 'ecms.localhost', TENANT_BASE_DOMAIN: 'ecms.localhost', PUBLIC_IP: '127.0.0.1',
    DB_HOST: process.env.DB_HOST!, DB_PORT: process.env.DB_PORT!, DB_USER: process.env.DB_USER!, DB_PASSWORD: process.env.DB_PASSWORD!, DB_SSL: 'disable',
    PLATFORM_DB: QA_PLATFORM_DB, TENANT_DB_PREFIX: 'ecms_t_', JWT_SECRET: process.env.JWT_SECRET!, ECMS_SECRET_KEY: process.env.ECMS_SECRET_KEY!,
    ECMS_INSTANCE_ID: process.env.ECMS_INSTANCE_ID!, OTP_DELIVERY: mode === 'production' ? 'odoo' : 'log', ODOO_API_URL: odooUrl, ODOO_ENV: 'test',
    // the webhook URL the API builds (http://ecms.localhost:<DEV_WEB_PORT>/… in development) reaches this very process
    DEV_WEB_PORT: String(port), WA_GRAPH_URL: graphUrl,
    DATA_DIR: dataDir, IMPORT_DIR: join(dataDir, 'imports'), FILES_DIR: join(dataDir, 'files'), LMS_API_URL: 'https://lms.invalid/lms/api/developer',
    ...(cert ? { NODE_EXTRA_CA_CERTS: cert.cert } : {}),
    ...o.env,
  });

  const spawnApi = async (which: 'new' | 'prod', extra: Record<string, string> = {}): Promise<ApiProcess> => {
    const dir = which === 'new' ? API_DIR : await ensureProdBuild();
    const port = apiPort;
    const chunks: string[] = [];
    const child: ChildProcess = spawn(process.execPath, ['dist/main.js'], { cwd: dir, env: { ...baseEnv(port), ...extra }, stdio: ['ignore', 'pipe', 'pipe'] });
    child.stdout!.setEncoding('utf8').on('data', (ch: string) => chunks.push(ch));
    child.stderr!.setEncoding('utf8').on('data', (ch: string) => chunks.push(ch));
    let exited = false;
    child.on('exit', () => (exited = true));
    const deadline = Date.now() + 60_000;
    for (;;) {
      if (exited) throw new Error(`the ${which} API process exited at start:\n${chunks.join('')}`);
      const ok = await httpCall(port, 'GET', '/api/public/health', {}, 'ecms.localhost').then((r) => r.status === 200).catch(() => false);
      if (ok) break;
      if (Date.now() > deadline) {
        child.kill('SIGKILL');
        throw new Error(`the ${which} API process did not answer in 60 s:\n${chunks.join('')}`);
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    return {
      which, port, pid: child.pid!,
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

  const jwt = new JwtService({ secret: process.env.JWT_SECRET });
  const staffTokens = new TokenService(jwt);
  const allDbs = (): string[] => [QA_PLATFORM_DB, a.dbName, b.dbName];
  const reopen = (c: StackCenter) => {
    c.pool = new pg.Pool({ ...pgConn(c.dbName), max: 3 });
    c.pool.on('error', () => undefined);
    c.db = drizzle({ client: c.pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  };

  const stack: WaStack = {
    up: true, mode, a, b, odoo, meta, graphUrl,
    get api() {
      return api;
    },
    async start(which, env) {
      if (api) await api.stop();
      api = await spawnApi(which, env);
      return api;
    },
    async stop() {
      if (api) await api.stop();
      api = null;
    },
    call: (method, path, opts = {}) => {
      if (!api) throw new Error('no API process');
      return httpCall(api.port, method, path, opts, a.host);
    },
    staffToken: (c, who) => staffTokens.signAccess(c.users[who], 0, `t:${c.tenant.id}`),
    async snapshot() {
      for (const c of [a, b]) await c.pool.end().catch(() => undefined);
      await closePlatformDb();
      for (const n of allDbs()) {
        await dropDb(`${n}_s`);
        await copyDb(n, `${n}_s`);
      }
      snapped = true;
      for (const c of [a, b]) reopen(c);
    },
    async restore() {
      if (!snapped) throw new Error('restore() before snapshot()');
      if (api) throw new Error('stop the API before restore()');
      for (const c of [a, b]) await c.pool.end().catch(() => undefined);
      await closePlatformDb();
      for (const n of allDbs()) {
        await dropDb(n);
        await copyDb(`${n}_s`, n);
      }
      for (const c of [a, b]) reopen(c);
    },
    async listWa(ids) {
      await putSetting('whatsapp', ids === 'all' ? { allCenters: true, tenantIds: [] } : { allCenters: false, tenantIds: ids }, platformDb());
    },
    async control(path, body) {
      const r = await fetch(`${meta.url}${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
      return (await r.json()) as never;
    },
    async end() {
      if (api) await api.stop().catch(() => undefined);
      for (const c of [a, b]) await c.pool.end().catch(() => undefined);
      await closePlatformDb();
      for (const n of allDbs()) {
        await dropDb(n);
        if (snapped) await dropDb(`${n}_s`);
      }
      odoo.server.closeAllConnections();
      await new Promise<void>((r) => odoo.server.close(() => r()));
      await meta.close().catch(() => undefined);
      odooTls?.server.close();
      metaTls?.server.close();
      if (cert) rmSync(cert.dir, { recursive: true, force: true });
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
  return stack;
}

/** Writes a spec artefact under .tmp/qa/wa-qa (small JSON / text). */
export function artefact(name: string, text: string): string {
  const dir = join(REPO, '.tmp/qa/wa-qa');
  mkdirSync(dir, { recursive: true });
  const p = join(dir, name);
  writeFileSync(p, text);
  return p;
}
