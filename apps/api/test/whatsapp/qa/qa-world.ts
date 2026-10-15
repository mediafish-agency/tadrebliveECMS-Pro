/**
 * Q5 — the in-process Phase 5 QA world (real local Postgres :5433; the fake Meta Graph over real HTTP). Import
 * `./qa-env.js` FIRST in a spec, then this module.
 *
 * What it builds (every database `q5w`-prefixed, dropped by end()):
 *   - a throw-away platform database `ecms_platform_q5w_<run>` (the real platform migrations) and TWO real centers A / B
 *     (`ecms_t_q5w<run>a|b`, the real tenant migrations, the seeded roles + a custom `chatter` role granting chat:read,
 *     chat:reply and whatsapp:manage), each with every kind of staff user — owner, admin, secretary, teacher (teacher 1),
 *     accountant, `teacherchat` (teacher-limited WITH the chatter role: refused everywhere all the same), `inactive` (an
 *     admin whose account is off) —, a grade, a subject, two teachers, a plan, groups G1 / G2 (siblings) / G3 (teacher
 *     2), students whose guardian numbers are THE SAME in both centers (a cross-center mix-up shows), a portal contact;
 *   - the platform setting `whatsapp` listing both centers (listCenters() changes it);
 *   - the real AuthModule (guards, the WA gate, boot), WhatsAppModule (M1 + M2 + C1), NotificationsModule (the SSE
 *     stream and badges), RemindersModule (/log, the lists) behind configureApp() on a random port, with a CAPTURING
 *     logger (every level: `logs()`), a test middleware building the request context: `x-test-host` a | b | readonly
 *     (A in read_only) | locked (A in billing_only); /api/public/* is the public kind (the webhook);
 *   - the Graph client pointed at the fake, the hook URL at the app, the webhook store at the world's pools, a test
 *     secret box (`WORLD_KEY`), private media in a temp directory.
 */
import { QA_ADMIN_DB, QA_PLATFORM_DB, QA_RUN } from './qa-env.js';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Global, Module, type LoggerService } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { SEEDED_ROLES, WHATSAPP_PROCESSOR_NOTICE, cairoToday, type NotifStreamEvent } from '@ecms/shared';
import { AuthModule } from '../../../src/auth/auth.module.js';
import { TokenService } from '../../../src/auth/token.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { createSecretBox, setSecretBoxForTests } from '../../../src/core/crypto/secret-box.js';
import { AllExceptionsFilter } from '../../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../../src/core/http/app-setup.js';
import { setLocalMediaRootsForTests } from '../../../src/core/storage/object-store.js';
import { als, runWithContext, type AuthUser, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import { TenantResolver } from '../../../src/core/tenancy/tenant-resolver.service.js';
import { latestSchemaVersion, migrateDb } from '../../../src/db/migrator.js';
import { closePlatformDb, platformDb } from '../../../src/db/platform-db.js';
import { tenants } from '../../../src/db/platform.schema.js';
import { TenantPools } from '../../../src/db/tenant-pools.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../../src/db/types.js';
import { pgArray } from '../../../src/modules/billing/sql.js';
import { NotificationsModule } from '../../../src/modules/notifications/notifications.module.js';
import { RemindersModule } from '../../../src/modules/reminders/reminders.module.js';
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { drainWaCenter, resetWaDrainStateForTests } from '../../../src/whatsapp/core/wa-drain.js';
import { setWaHookStoreForTests } from '../../../src/whatsapp/core/wa-hook.service.js';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { invalidateWaRoutes } from '../../../src/whatsapp/core/wa-routes.js';
import { setWaHookOriginForTests } from '../../../src/whatsapp/core/wa-settings.service.js';
import { WhatsAppModule } from '../../../src/whatsapp/whatsapp.module.js';
import { FAKE_META_ACCOUNT, startFakeMetaGraph, type FakeMeta, type FakeMetaAccount } from '../../fakes/fake-meta-graph.js';

export { QA_RUN, sql };
export const WORLD_KEY = randomBytes(32).toString('base64');
export const V = 'v26.0';

export type Who = 'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant' | 'teacherchat' | 'inactive';
export const WHO: readonly Who[] = ['owner', 'admin', 'secretary', 'teacher', 'accountant', 'teacherchat', 'inactive'];
export type Host = 'a' | 'b' | 'readonly' | 'locked';

/** Center B's own Meta account (another app, WABA, number and token). */
export const ACCOUNT_B: Partial<FakeMetaAccount> & { appId: string; appSecret: string; wabaId: string; phoneNumberId: string; token: string } = {
  appId: '2000000000004', appSecret: 'b1b2c3d4e5f60718293a4b5c6d7e8f91', wabaId: '200000000000003', phoneNumberId: '200000000000002',
  token: 'EAAotherCenterToken0000000000000000000', displayPhone: '+20 10 0000 0002', verifiedName: 'مركز الأمل',
};
export const ACCOUNT_A = FAKE_META_ACCOUNT;

/** Both centers' students' numbers (E.164): the SAME numbers in A and B. */
export const PH = {
  /** guardian of S1 and S2 (siblings) */
  guardian: '+201012345678',
  /** S1's own */
  s1: '+201112345678',
  /** S2's whatsapp */
  s2wa: '+201212345678',
  /** S3's guardian (in G1) */
  s3g: '+201022223333',
  /** S3's portal contact */
  s3c: '+201033334444',
  /** nobody's */
  stranger: '+201099998888',
} as const;

export interface Seed {
  gradeId: number;
  subjectId: number;
  teacher1: number;
  teacher2: number;
  planId: number;
  g1: number;
  g2: number;
  g3: number;
}

export interface QaCenter {
  side: 'a' | 'b';
  tenant: TenantRecord;
  db: TenantDb;
  conn: TenantConn;
  pool: pg.Pool;
  users: Record<Who, number>;
  /** S1…S3 (enrolled in G1) */
  students: Record<'s1' | 's2' | 's3', number>;
  seed: Seed;
}

export interface SseReader {
  status: number;
  events: NotifStreamEvent[];
  next(pred?: (e: NotifStreamEvent) => boolean, timeoutMs?: number): Promise<NotifStreamEvent>;
  close(): void;
}

export interface CallResult {
  status: number;
  json: any;
  text: string;
  headers: Headers;
  bytes: Buffer;
}

export interface CallOpts {
  host?: Host;
  who?: Who | null;
  /** a raw bearer token (instead of `who`) */
  token?: string;
  body?: unknown;
  headers?: Record<string, string>;
  raw?: string | FormData | Buffer;
}

export interface QaWorld {
  up: boolean;
  a: QaCenter;
  b: QaCenter;
  meta: { url: string; fake: FakeMeta; close(): Promise<void> };
  app: NestExpressApplication;
  base: string;
  mediaDir: string;
  /** every line the app's logger wrote (all levels), as `level|context|message` */
  logs(): string[];
  clearLogs(): void;
  center(side: 'a' | 'b'): QaCenter;
  tenantOf(h: Host): TenantRecord;
  token(who: Who, host?: Host): Promise<string>;
  call(method: string, path: string, o?: CallOpts): Promise<CallResult>;
  stream(who: Who, host?: Host): Promise<SseReader>;
  /** Meta's fake control endpoints */
  control<T = any>(path: string, body?: unknown): Promise<T>;
  /** the platform setting `whatsapp` (ids of listed centers, or 'all') */
  listCenters(ids: number[] | 'all'): Promise<void>;
  end(): Promise<void>;
}

const pgConn = (database: string) => ({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database });

export async function qaAdmin<T>(fn: (c: pg.Client) => Promise<T>): Promise<T> {
  const c = new pg.Client({ ...pgConn(QA_ADMIN_DB), connectionTimeoutMillis: 2000 });
  c.on('error', () => undefined);
  await c.connect();
  try {
    return await fn(c);
  } finally {
    await c.end().catch(() => undefined);
  }
}

export async function qaDropDb(name: string): Promise<void> {
  await qaAdmin(async (c) => {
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

const one = async <T = any>(db: TenantDb, q: ReturnType<typeof sql>): Promise<T> => (await db.execute(q)).rows[0] as T;
const idOf = (r: { rows: unknown[] }): number => (r.rows[0] as { id: number }).id;

async function openCenter(side: 'a' | 'b'): Promise<QaCenter> {
  const dbName = `ecms_t_q5w${QA_RUN}${side}`;
  const slug = `q5w${side}${QA_RUN}`.slice(0, 30);
  await qaAdmin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...pgConn(dbName), max: 8 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${side === 'a' ? 'مركز النور' : 'مركز الأمل'}, ${`Center ${side}`})
    on conflict (id) do update set name_ar = excluded.name_ar`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)
      on conflict (key) do nothing`);
  }
  await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values ('chatter', 'محادثات', 'Chat',
    ${pgArray(['chat:read', 'chat:reply', 'whatsapp:manage', 'result:send', 'reminder:send'])}::text[], false)`);
  const roleOf: Record<Who, string[]> = {
    owner: [], admin: ['admin'], secretary: ['secretary'], teacher: ['teacher'], accountant: ['accountant'], teacherchat: ['teacher', 'chatter'], inactive: ['admin'],
  };
  const users = {} as Record<Who, number>;
  for (const k of WHO) {
    const id = idOf(await db.execute(sql`insert into users (name, login, password_hash, is_owner, active)
      values (${`مستخدم ${k} ${side}`}, ${`q5w-${k}-${side}-${QA_RUN}`}, 'x', ${k === 'owner'}, ${k !== 'inactive'}) returning id`));
    for (const role of roleOf[k]) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${role}`);
    users[k] = id;
  }
  // the M2-style seed: a grade, a subject, two teachers, a plan, three groups
  const gradeId = (await one(db, sql`insert into grades (stage, level, name_ar, short_ar, name_en, sequence)
    values ('secondary', 3, 'الصف الثالث الثانوي', 'الثالث الثانوي', 'Secondary 3', 33) returning id`)).id;
  const subjectId = (await one(db, sql`insert into subjects (name_ar, code) values ('الرياضيات', 'MATH') returning id`)).id;
  const teacher1 = (await one(db, sql`insert into teachers (name_ar, code) values ('أ. محمد علي', 'T1') returning id`)).id;
  const teacher2 = (await one(db, sql`insert into teachers (name_ar, code) values ('أ. سامي حسن', 'T2') returning id`)).id;
  await db.execute(sql`update users set teacher_id = ${teacher1} where id in (${users.teacher}, ${users.teacherchat})`);
  const planId = (await one(db, sql`insert into payment_plans (name_ar, type, amount) values ('اشتراك شهري', 'monthly', 300) returning id`)).id;
  const group = async (code: string, name: string, teacherId: number) => (await one(db, sql`insert into groups (code, name, subject_id, teacher_id, grade_id,
      start_date, default_plan_id) values (${code}, ${name}, ${subjectId}, ${teacherId}, ${gradeId}, current_date - 60, ${planId}) returning id`)).id as number;
  const seed: Seed = {
    gradeId, subjectId, teacher1, teacher2, planId,
    g1: await group('G1', 'رياضيات الثالث - السبت', teacher1), g2: await group('G2', 'رياضيات الثالث - الأحد', teacher1),
    g3: await group('G3', 'رياضيات الثالث - الاثنين', teacher2),
  };
  const student = async (code: string, name: string, o: { guardian?: string; phone?: string; whatsapp?: string } = {}) => {
    const id = idOf(await db.execute(sql`insert into students (code, name_ar, guardian_name, guardian_phone, phone, whatsapp)
      values (${code}, ${name}, 'أحمد محمود', ${o.guardian ?? null}, ${o.phone ?? null}, ${o.whatsapp ?? null}) returning id`));
    await db.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${id}, ${seed.g1}, 'active', current_date - 30)`);
    return id;
  };
  const students = {
    s1: await student('ST00001', side === 'a' ? 'يوسف أحمد' : 'طالب المركز الآخر', { guardian: PH.guardian, phone: PH.s1 }),
    s2: await student('ST00002', side === 'a' ? 'مريم أحمد' : 'طالبة المركز الآخر', { guardian: PH.guardian, whatsapp: PH.s2wa }),
    s3: await student('ST00003', side === 'a' ? 'سارة حسن' : 'سلمى المركز الآخر', { guardian: PH.s3g }),
  };
  await db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${students.s3}, ${PH.s3c}, 'الأم')`);
  const [tenant] = await platformDb().insert(tenants).values({
    slug, nameAr: side === 'a' ? 'مركز النور' : 'مركز الأمل', dbName, status: 'active', schemaVersion: latestSchemaVersion('tenant'),
  }).returning();
  return { side, tenant: tenant!, db, conn: db as unknown as TenantConn, pool, users, students, seed };
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

/** A Nest logger that keeps every line (all levels). */
class CaptureLogger implements LoggerService {
  readonly lines: string[] = [];
  private put(level: string, message: unknown, rest: unknown[]): void {
    const ctx = rest.length ? String(rest[rest.length - 1]) : '';
    const text = typeof message === 'string' ? message : JSON.stringify(message, (_k, v) => (v instanceof Error ? { message: v.message, stack: v.stack } : v));
    const extra = rest.slice(0, -1).map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ');
    this.lines.push(`${level}|${ctx}|${text}${extra ? ` ${extra}` : ''}`);
  }
  log(m: unknown, ...r: unknown[]): void { this.put('log', m, r); }
  error(m: unknown, ...r: unknown[]): void { this.put('error', m, r); }
  warn(m: unknown, ...r: unknown[]): void { this.put('warn', m, r); }
  debug(m: unknown, ...r: unknown[]): void { this.put('debug', m, r); }
  verbose(m: unknown, ...r: unknown[]): void { this.put('verbose', m, r); }
  fatal(m: unknown, ...r: unknown[]): void { this.put('fatal', m, r); }
}

function parseFrame(frame: string): NotifStreamEvent | null {
  const lines = frame.split('\n').filter((l) => !l.startsWith(':'));
  const get = (k: string) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
  const event = get('event');
  return event ? ({ event, data: JSON.parse(get('data') ?? 'null') } as NotifStreamEvent) : null;
}

let callSeq = 1;
const nextIp = () => `10.${(callSeq >> 16) & 255}.${(callSeq >> 8) & 255}.${callSeq++ & 255}`;

export async function openQaWorld(o: { listed?: boolean } = {}): Promise<QaWorld> {
  const reachable = await qaAdmin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as QaWorld;
  await qaAdmin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(QA_PLATFORM_DB)}`));
  await migrateDb(QA_PLATFORM_DB, 'platform');
  setSecretBoxForTests(createSecretBox(WORLD_KEY));
  const mediaDir = mkdtempSync(join(tmpdir(), 'q5w-media-'));
  setLocalMediaRootsForTests({ private: mediaDir });
  const a = await openCenter('a');
  const b = await openCenter('b');
  if (o.listed !== false) await putSetting('whatsapp', { allCenters: false, tenantIds: [a.tenant.id, b.tenant.id] }, platformDb());

  const meta = await startFakeMetaGraph();
  setWaGraphFactoryForTests((x) => new WaGraphClient({ ...x, baseUrl: meta.url, version: V }));
  const byDb = new Map([[a.tenant.dbName, a], [b.tenant.dbName, b]]);
  setWaHookStoreForTests((hit, fn) => fn(byDb.get(hit.tenant.dbName)!.conn));

  const logger = new CaptureLogger();
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, WhatsAppModule, NotificationsModule, RemindersModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).setLogger(logger).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger, rawBody: true }));
  const tenantOf = (h: Host): TenantRecord => (h === 'b' ? b.tenant : { ...a.tenant, access: h === 'readonly' ? 'read_only' : h === 'locked' ? 'billing_only' : 'full' });
  app.use((req: { ecms?: ReqCtx; ip?: string; path: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
    const c: ReqCtx = req.path.startsWith('/api/public/')
      ? { kind: 'public', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: '127.0.0.1', ip: req.ip }
      : { kind: 'tenant', tenant: tenantOf(h), db: (h === 'b' ? b : a).db, platformDb: platformDb(), lang: 'ar', host: `${tenantOf(h).slug}.ecms.localhost`, ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  setWaHookOriginForTests(base);
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  const token = (who: Who, host: Host = 'a') => tokens.signAccess((host === 'b' ? b : a).users[who], 0, `t:${tenantOf(host).id}`);
  const streams: SseReader[] = [];

  const w: QaWorld = {
    up: true, a, b, meta, app, base, mediaDir,
    logs: () => [...logger.lines],
    clearLogs: () => void (logger.lines.length = 0),
    center: (side) => (side === 'a' ? a : b),
    tenantOf,
    token,
    async call(method, path, opts = {}) {
      const host = opts.host ?? 'a';
      const headers: Record<string, string> = { 'x-test-host': host, 'x-forwarded-for': nextIp(), ...opts.headers };
      if (opts.token) headers['authorization'] = `Bearer ${opts.token}`;
      else if (opts.who !== null) headers['authorization'] = `Bearer ${await token(opts.who ?? 'admin', host)}`;
      if (opts.body !== undefined || typeof opts.raw === 'string') headers['content-type'] ??= 'application/json';
      const res = await fetch(base + path, { method, headers, body: (opts.raw as BodyInit | undefined) ?? (opts.body === undefined ? undefined : JSON.stringify(opts.body)) });
      const bytes = Buffer.from(await res.arrayBuffer());
      const text = bytes.toString('utf8');
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json, text, headers: res.headers, bytes };
    },
    async control(path, body) {
      const r = await fetch(`${meta.url}${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
      return (await r.json()) as never;
    },
    async listCenters(ids) {
      await putSetting('whatsapp', ids === 'all' ? { allCenters: true, tenantIds: [] } : { allCenters: false, tenantIds: ids }, platformDb());
    },
    async stream(who, host = 'a') {
      const ac = new AbortController();
      const res = await fetch(`${base}/api/notifications/stream`, {
        headers: { authorization: `Bearer ${await token(who, host)}`, 'x-test-host': host, 'x-forwarded-for': nextIp() }, signal: ac.signal,
      });
      const events: NotifStreamEvent[] = [];
      let done = false;
      const waker: { fn: (() => void) | null } = { fn: null };
      const reader: SseReader = {
        status: res.status, events, close: () => ac.abort(),
        async next(pred = () => true, timeoutMs = 3000) {
          const deadline = Date.now() + timeoutMs;
          let seen = 0;
          for (;;) {
            for (; seen < events.length; seen++) {
              const e = events[seen]!;
              if (pred(e)) {
                events.splice(seen, 1);
                return e;
              }
            }
            if (done) throw new Error(`stream ended without the event (got ${JSON.stringify(events)})`);
            const left = deadline - Date.now();
            if (left <= 0) throw new Error(`timeout waiting for an event (got ${JSON.stringify(events)})`);
            await new Promise<void>((r) => {
              waker.fn = r;
              setTimeout(r, left);
            });
          }
        },
      };
      streams.push(reader);
      if (!res.ok || !res.body) {
        done = true;
        return reader;
      }
      const body = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      void (async () => {
        try {
          for (;;) {
            const { value, done: d } = await body.read();
            if (d) break;
            buf += dec.decode(value, { stream: true });
            let i: number;
            while ((i = buf.indexOf('\n\n')) >= 0) {
              const ev = parseFrame(buf.slice(0, i));
              buf = buf.slice(i + 2);
              if (ev) events.push(ev);
              waker.fn?.();
            }
          }
        } catch {
          // aborted
        } finally {
          done = true;
          waker.fn?.();
        }
      })();
      return reader;
    },
    async end() {
      for (const s of streams) s.close();
      await app.close().catch(() => undefined);
      await meta.close().catch(() => undefined);
      setWaGraphFactoryForTests(null);
      setWaHookStoreForTests(null);
      setWaHookOriginForTests(null);
      setSecretBoxForTests(null);
      setLocalMediaRootsForTests({ private: null });
      invalidateWaRoutes();
      resetWaDrainStateForTests();
      rmSync(mediaDir, { recursive: true, force: true });
      for (const c of [a, b]) {
        await c.pool.end().catch(() => undefined);
        await qaDropDb(c.tenant.dbName);
      }
      await closePlatformDb();
      await qaDropDb(QA_PLATFORM_DB);
    },
  };
  return w;
}

/* ------------------------------------------------------------------ helpers */

export const rowsOf = async <T = any>(c: Pick<QaCenter, 'db'>, q: ReturnType<typeof sql>): Promise<T[]> => (await c.db.execute(q)).rows as T[];
export const oneOf = async <T = any>(c: Pick<QaCenter, 'db'>, q: ReturnType<typeof sql>): Promise<T> => (await rowsOf<T>(c, q))[0]!;

/** Wait until `pred` holds (polling). */
export async function until(pred: () => Promise<boolean> | boolean, ms = 5000, label = 'condition'): Promise<void> {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

/** A clientKey (16–64 [A-Za-z0-9_-]). */
export const clientKey = (): string => randomBytes(16).toString('hex');

/** The credentials body of a center's own Meta account. */
export const credsOf = (side: 'a' | 'b', over: Record<string, unknown> = {}) => {
  const acc = side === 'a' ? ACCOUNT_A : ACCOUNT_B;
  return { phoneNumberId: acc.phoneNumberId, wabaId: acc.wabaId, appId: acc.appId, token: acc.token, appSecret: acc.appSecret, ...over };
};

/**
 * Connect a center over the API as its owner would: save the credentials (tested + sealed), accept the notice, subscribe
 * the webhook (the fake's handshake), enable; `chat` switches the inbox on.
 */
export async function connect(w: QaWorld, side: 'a' | 'b' = 'a', o: { chat?: boolean; readReceipts?: boolean; webhook?: boolean } = {}): Promise<void> {
  const put = await w.call('PUT', '/api/whatsapp/settings', { host: side, who: 'owner', body: credsOf(side) });
  if (put.status !== 200) throw new Error(`connect: PUT ${put.status} ${put.text}`);
  const n = await w.call('POST', '/api/whatsapp/settings/accept-notice', { host: side, who: 'owner', body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
  if (n.status !== 200) throw new Error(`connect: notice ${n.status} ${n.text}`);
  if (o.webhook !== false) {
    const h = await w.call('POST', '/api/whatsapp/settings/webhook', { host: side, who: 'owner' });
    if (h.status !== 200 || !h.json.ok) throw new Error(`connect: webhook ${h.status} ${h.text}`);
  }
  const e = await w.call('PUT', '/api/whatsapp/settings', {
    host: side, who: 'owner', body: { enabled: true, ...(o.chat ? { chatEnabled: true } : {}), ...(o.readReceipts ? { readReceipts: true } : {}) },
  });
  if (e.status !== 200) throw new Error(`connect: enable ${e.status} ${e.text}`);
}

const eventsCount = async (c: QaCenter): Promise<number> => Number((await oneOf(c, sql`select count(*)::int as n from wa_webhook_events`)).n);

/** One pass of the center's worker as production runs it (M1's drain with M2's pre-send re-check). */
export function drain(c: QaCenter, tenant?: TenantRecord) {
  resetPairSpacingForTests();
  return drainWaCenter(c.conn, tenant ?? c.tenant, { minGapMs: 0 });
}

/** Wait for `n` more stored webhook events than `before`, then drain. */
export async function settle(c: QaCenter, before: number, n = 1, ms = 6000): Promise<void> {
  await until(async () => (await eventsCount(c)) >= before + n, ms, `${n} webhook event(s)`);
  await drain(c);
}
export { eventsCount };

/** Connect + submit the template set; the fake approves it by signed webhooks; processed. */
export async function approveTemplates(w: QaWorld, side: 'a' | 'b' = 'a', o: { chat?: boolean } = {}): Promise<void> {
  const c = w.center(side);
  if (Number((await oneOf(c, sql`select count(*)::int as n from wa_templates where status = 'approved'`)).n) >= 10) return;
  await connect(w, side, o);
  const before = await eventsCount(c);
  const r = await w.call('POST', '/api/whatsapp/templates/submit', { host: side, who: 'admin' });
  if (r.status !== 200) throw new Error(`templates submit ${r.status} ${r.text}`);
  await settle(c, before, 10, 8000);
  const st = await rowsOf(c, sql`select distinct status from wa_templates`);
  if (st.length !== 1 || st[0].status !== 'approved') throw new Error(`templates not approved: ${JSON.stringify(st)}`);
}

/** An inbound message from `from` through the fake's SIGNED webhook into center `side`, stored and processed. */
export async function inbound(w: QaWorld, b: Record<string, unknown> & { from: string }, side: 'a' | 'b' = 'a'): Promise<{ wamid: string; mediaId: string | null; row: any }> {
  const c = w.center(side);
  const before = await eventsCount(c);
  const r = await w.control<{ wamid: string; mediaId: string | null; status: number | null }>('/__inbound', side === 'b' ? { ...b, account: ACCOUNT_B.phoneNumberId } : b);
  if (r.status !== 200) throw new Error(`inbound: the hook answered ${r.status}`);
  await settle(c, before);
  const [row] = await rowsOf(c, sql`select * from wa_messages where wamid = ${r.wamid}`);
  return { ...r, row };
}

/** Between tests: the fake, both centers' WhatsApp rows and connection, the log, the toggles, the platform route. */
export async function resetQa(w: QaWorld): Promise<void> {
  await w.control('/__reset', {});
  await w.control('/__accounts', { ...ACCOUNT_B, registered: true });
  await w.control('/__env', { pairSpacingMs: 0 });
  for (const c of [w.a, w.b]) {
    await c.db.execute(sql`delete from wa_outbox; delete from wa_messages; delete from wa_media; delete from wa_conversations; delete from wa_webhook_events;
      delete from wa_templates; delete from wa_optouts; delete from wa_otp_sends; delete from notifications; delete from reminder_log;
      delete from exam_results; delete from exams; delete from attendance; delete from class_sessions; delete from audit_log where model like 'wa-%';
      update center_settings set wa_absence_template = null, wa_result_template = null;
      update wa_settings set enabled = false, phone_number_id = null, waba_id = null, app_id = null, token_enc = null, token_hint = null,
        token_expires_at = null, display_phone = null, verified_name = null, quality = null, tier = null, registered = null, notice_version = null,
        notice_accepted_at = null, notice_accepted_by = null, paused_reason = null, paused_at = null, last_test_at = null, last_test_ok = null,
        last_test_code = null, daily_cap = 1000, chat_enabled = false, read_receipts = false, otp_enabled = false, auto_absence = false,
        auto_absence_delay_min = 15, auto_results = false, auto_results_delay_min = 30, auto_exams = false, auto_to_students = false`);
  }
  await platformDb().execute(sql`delete from wa_routes`);
  await w.listCenters([w.a.tenant.id, w.b.tenant.id]);
  invalidateWaRoutes();
  resetWaDrainStateForTests();
  resetPairSpacingForTests();
}

let seq = 0;
/** A student (Arabic name; numbers as given), enrolled in `groupId` when given. */
export async function addStudent(c: QaCenter, o: { name?: string; guardian?: string | null; phone?: string | null; whatsapp?: string | null; groupId?: number } = {}): Promise<number> {
  const n = ++seq;
  const id = (await oneOf(c, sql`insert into students (code, name_ar, guardian_name, guardian_phone, phone, whatsapp)
    values (${`Q${String(n).padStart(5, '0')}`}, ${o.name ?? `طالب رقم ${n}`}, 'أحمد محمود', ${o.guardian === undefined ? `+2010${String(30000000 + n)}` : o.guardian},
      ${o.phone ?? null}, ${o.whatsapp ?? null}) returning id`)).id as number;
  if (o.groupId) await c.db.execute(sql`insert into enrollments (student_id, group_id, state, start_date) values (${id}, ${o.groupId}, 'active', current_date - 30)`);
  return id;
}

/** A session of a group (today by default). */
export async function addSession(c: QaCenter, groupId: number, o: { date?: string; start?: string; lessonNo?: number; state?: string; teacherId?: number } = {}): Promise<number> {
  const start = o.start ?? `${String(8 + (++seq % 12)).padStart(2, '0')}:${String(seq % 60).padStart(2, '0')}`;
  return (await oneOf(c, sql`insert into class_sessions (group_id, date, start_time, end_time, lesson_no, state, teacher_id)
    values (${groupId}, ${o.date ?? cairoToday()}::date, ${start}::time, (${start}::time + interval '2 hours'), ${o.lessonNo ?? null}, ${o.state ?? 'scheduled'},
      ${o.teacherId ?? null}) returning id`)).id as number;
}

/** A stored attendance mark (status; marks out of 10). */
export async function mark(c: QaCenter, sessionId: number, studentId: number, status: string, marks: { recitation?: number; homework?: number } = {}): Promise<void> {
  const s = await oneOf(c, sql`select group_id, to_char(date, 'YYYY-MM-DD') as date from class_sessions where id = ${sessionId}`);
  await c.db.execute(sql`insert into attendance (session_id, student_id, group_id, session_date, status, recitation_score, recitation_max, homework_score, homework_max)
    values (${sessionId}, ${studentId}, ${s.group_id}, ${s.date}::date, ${status}, ${marks.recitation ?? null}, ${marks.recitation === undefined ? null : 10},
      ${marks.homework ?? null}, ${marks.homework === undefined ? null : 10})
    on conflict (session_id, student_id) do update set status = excluded.status, recitation_score = excluded.recitation_score,
      recitation_max = excluded.recitation_max, homework_score = excluded.homework_score, homework_max = excluded.homework_max`);
}

/** An exam of a group with its scores; published unless told otherwise. */
export async function addExam(c: QaCenter, groupId: number, scores: Record<number, number | null>, o: { published?: boolean; max?: number; title?: string } = {}): Promise<number> {
  const id = (await oneOf(c, sql`insert into exams (group_id, title, exam_date, max_score, published_at)
    values (${groupId}, ${o.title ?? 'اختبار الوحدة الأولى'}, current_date, ${o.max ?? 20}, ${o.published === false ? null : sql`now()`}) returning id`)).id as number;
  for (const [studentId, score] of Object.entries(scores)) {
    await c.db.execute(sql`insert into exam_results (exam_id, student_id, score, absent) values (${id}, ${Number(studentId)}, ${score}, ${score === null})`);
  }
  return id;
}

/** The AuthUser of a seeded user of the center (what JwtAuthGuard would build). */
export function userOf(c: QaCenter, who: Who): AuthUser {
  const role = who === 'teacherchat' ? 'teacher' : who === 'inactive' ? 'admin' : who;
  const perms = SEEDED_ROLES.find((r) => r.key === role)?.permissions ?? [];
  const extra = who === 'teacherchat' ? ['chat:read', 'chat:reply', 'whatsapp:manage', 'result:send', 'reminder:send'] : [];
  return {
    id: c.users[who], name: who, kind: 'tenant', isOwner: who === 'owner', roles: who === 'teacherchat' ? ['teacher', 'chatter'] : [role],
    perms: new Set(who === 'owner' ? ['*'] : [...perms, ...extra]), teacherId: who === 'teacher' || who === 'teacherchat' ? c.seed.teacher1 : null, tokenVersion: 0,
  };
}

/** Run `fn` in a request context of the center (its database; the owner unless `user`; the tenant record as given). */
export function inCenter<T>(c: QaCenter, fn: () => Promise<T>, o: { user?: AuthUser; tenant?: TenantRecord } = {}): Promise<T> {
  const ctx: ReqCtx = {
    kind: 'tenant', tenant: o.tenant ?? c.tenant, db: c.db, platformDb: platformDb(), lang: 'ar', host: `${c.tenant.slug}.ecms.localhost`,
    user: o.user ?? userOf(c, 'owner'),
  };
  return runWithContext(ctx, fn);
}

/** The fake's accepted messages. */
export const metaMessages = (w: QaWorld): Promise<any[]> => w.control<any[]>('/__messages');
/** The fake's Graph calls (no token, no secret). */
export const metaCalls = (w: QaWorld): Promise<any[]> => w.control<any[]>('/__calls');
