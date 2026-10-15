/**
 * The C1 specs' world — M1's (../core/wa-world.ts: a throw-away platform database, TWO real centers A and B each in its
 * own throw-away database migrated with the real migrations, the fake Meta Graph over real HTTP, private media in a
 * temp directory, the real WhatsAppModule + AuthModule behind configureApp(); a center host by `x-test-host` a | b |
 * readonly (A in read_only) | locked (A in billing_only)) plus:
 *   - the real NotificationsModule (GET /api/notifications/stream — the SSE audience — and /badges);
 *   - more staff: `teacherchat` (teacher-limited, with a custom role granting chat:read, chat:reply and
 *     whatsapp:manage: refused everywhere all the same), `inactive` (an admin whose account is off);
 *   - students on center A for the matching (guardian / student / whatsapp / portal contact numbers, an archived and a
 *     suspended one, siblings sharing the guardian's number) and ONE on center B on the same guardian number (never a
 *     match in A);
 *   - an SSE reader over fetch (the web client's way).
 * Database names are `ecms_t_c1c<run>a|b` (+ the throw-away platform); every one is dropped by end().
 */
import '../../core/test-env.js';
import { ADMIN_DB } from '../../portal/admin-db.js';
import { createTestPlatformDb, dropTestPlatformDb } from '../../platform/platform-test-db.js';
import { randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { SEEDED_ROLES, WHATSAPP_PROCESSOR_NOTICE, type NotifStreamEvent } from '@ecms/shared';
import { AuthModule } from '../../../src/auth/auth.module.js';
import { TokenService } from '../../../src/auth/token.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { createSecretBox, setSecretBoxForTests } from '../../../src/core/crypto/secret-box.js';
import { AllExceptionsFilter } from '../../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../../src/core/http/app-setup.js';
import { setLocalMediaRootsForTests } from '../../../src/core/storage/object-store.js';
import { als, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';
import { TenantResolver } from '../../../src/core/tenancy/tenant-resolver.service.js';
import { migrateDb } from '../../../src/db/migrator.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { tenants } from '../../../src/db/platform.schema.js';
import { TenantPools } from '../../../src/db/tenant-pools.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantConn, TenantDb, TenantRecord } from '../../../src/db/types.js';
import { pgArray } from '../../../src/modules/billing/sql.js';
import { NotificationsModule } from '../../../src/modules/notifications/notifications.module.js';
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { drainWaCenter } from '../../../src/whatsapp/core/wa-drain.js';
import { resetPairSpacingForTests } from '../../../src/whatsapp/core/wa-outbox.js';
import { setWaHookStoreForTests } from '../../../src/whatsapp/core/wa-hook.service.js';
import { invalidateWaRoutes } from '../../../src/whatsapp/core/wa-routes.js';
import { setWaHookOriginForTests } from '../../../src/whatsapp/core/wa-settings.service.js';
import { WhatsAppModule } from '../../../src/whatsapp/whatsapp.module.js';
import { ACCOUNT_B, credsA, credsB, resetWa, until, type WaWorld } from '../core/wa-world.js';
import { startFakeMetaGraph } from '../../fakes/fake-meta-graph.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
const KEY = randomBytes(32).toString('base64');
const V = 'v26.0';

export type ChatWho = 'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant' | 'teacherchat' | 'inactive';
export type ChatHost = 'a' | 'b' | 'readonly' | 'locked';

/** Center A's numbers (E.164) and students. */
export const P = {
  /** guardian of S1 and S2 (siblings) */
  guardian: '+201012345678',
  /** S1's own */
  s1: '+201112345678',
  /** S2's whatsapp */
  s2wa: '+201212345678',
  /** S3 (archived)'s own */
  s3: '+201512345678',
  /** S4's guardian, and its portal contact */
  s4g: '+201022223333',
  s4c: '+201033334444',
  /** S5 (suspended)'s guardian */
  s5g: '+201044445555',
  /** nobody's */
  stranger: '+201099998888',
  /** a guardian abroad (not an Egyptian mobile) */
  abroad: '+447700900123',
} as const;

export interface ChatCenter {
  tenant: TenantRecord;
  db: TenantDb;
  conn: TenantConn;
  pool: pg.Pool;
  users: Record<ChatWho, number>;
  studentId: number;
  /** center A: S1…S5 */
  students: Record<'s1' | 's2' | 's3' | 's4' | 's5', number>;
}

export interface SseReader {
  status: number;
  events: NotifStreamEvent[];
  next(pred?: (e: NotifStreamEvent) => boolean, timeoutMs?: number): Promise<NotifStreamEvent>;
  close(): void;
}

export interface ChatWorld extends Omit<WaWorld, 'a' | 'b' | 'token' | 'call'> {
  a: ChatCenter;
  b: ChatCenter;
  token(who: ChatWho, host?: ChatHost): Promise<string>;
  call(method: string, path: string, o?: { host?: ChatHost; who?: ChatWho | null; body?: unknown; headers?: Record<string, string>; raw?: string | FormData }): Promise<{ status: number; json: any; text: string; headers: Headers; bytes: Buffer }>;
  stream(who: ChatWho, host?: ChatHost): Promise<SseReader>;
}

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

const idOf = (r: { rows: unknown[] }): number => (r.rows[0] as { id: number }).id;

async function openCenter(slug: string, dbName: string, side: 'a' | 'b'): Promise<ChatCenter> {
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 6 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${side === 'a' ? 'مركز النور' : 'مركز الأمل'}, ${`Center ${slug}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)`);
  }
  await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values ('chatter', 'محادثات', 'Chat', ${pgArray(['chat:read', 'chat:reply', 'whatsapp:manage'])}::text[], false)`);
  const users = {} as Record<ChatWho, number>;
  const roleOf: Record<ChatWho, string[]> = {
    owner: ['owner'], admin: ['admin'], secretary: ['secretary'], teacher: ['teacher'], accountant: ['accountant'], teacherchat: ['teacher', 'chatter'], inactive: ['admin'],
  };
  for (const key of Object.keys(roleOf) as ChatWho[]) {
    const id = idOf(await db.execute(sql`insert into users (name, login, password_hash, is_owner, active) values (${`user ${key}`}, ${`${key}${slug}${RUN}`}, 'x', ${key === 'owner'}, ${key !== 'inactive'}) returning id`));
    for (const role of roleOf[key]) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${role}`);
    users[key] = id;
  }
  const student = async (code: string, name: string, o: { guardian?: string; phone?: string; whatsapp?: string; active?: boolean; status?: string } = {}) =>
    idOf(await db.execute(sql`insert into students (code, name_ar, guardian_phone, phone, whatsapp, active, status)
      values (${code}, ${name}, ${o.guardian ?? null}, ${o.phone ?? null}, ${o.whatsapp ?? null}, ${o.active ?? true}, ${o.status ?? 'active'}) returning id`));
  let students: ChatCenter['students'];
  if (side === 'a') {
    students = {
      s1: await student('ST00001', 'يوسف أحمد', { guardian: P.guardian, phone: P.s1 }),
      s2: await student('ST00002', 'مريم أحمد', { guardian: P.guardian, whatsapp: P.s2wa }),
      s3: await student('ST00003', 'خالد محمود', { phone: P.s3, active: false }),
      s4: await student('ST00004', 'سارة حسن', { guardian: P.s4g }),
      s5: await student('ST00005', 'عمر فاروق', { guardian: P.s5g, status: 'suspended' }),
    };
    await db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${students.s4}, ${P.s4c}, 'الأم')`);
  } else {
    const only = await student('ST00001', 'طالب المركز الآخر', { guardian: P.guardian });
    students = { s1: only, s2: only, s3: only, s4: only, s5: only };
  }
  const [tenant] = await platformDb().insert(tenants).values({ slug, nameAr: `مركز ${slug}`, dbName, status: 'active' }).returning();
  return { tenant: tenant!, db, conn: db as unknown as TenantConn, pool, users, studentId: students.s1, students };
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

let callSeq = 1;

function parseFrame(frame: string): NotifStreamEvent | null {
  const lines = frame.split('\n').filter((l) => !l.startsWith(':'));
  const get = (k: string) => lines.find((l) => l.startsWith(`${k}: `))?.slice(k.length + 2);
  const event = get('event');
  return event ? ({ event, data: JSON.parse(get('data') ?? 'null') } as NotifStreamEvent) : null;
}

export async function openChatWorld(): Promise<ChatWorld> {
  const up = await createTestPlatformDb();
  if (!up) return { up: false } as ChatWorld;
  setSecretBoxForTests(createSecretBox(KEY));
  const mediaDir = mkdtempSync(join(tmpdir(), 'c1w-media-'));
  setLocalMediaRootsForTests({ private: mediaDir });
  const a = await openCenter(`c1ca${RUN}`.slice(0, 30), `ecms_t_c1c${RUN}a`, 'a');
  const b = await openCenter(`c1cb${RUN}`.slice(0, 30), `ecms_t_c1c${RUN}b`, 'b');
  await putSetting('whatsapp', { allCenters: false, tenantIds: [a.tenant.id, b.tenant.id] }, platformDb());

  const meta = await startFakeMetaGraph();
  setWaGraphFactoryForTests((o) => new WaGraphClient({ ...o, baseUrl: meta.url, version: V }));
  const byDb = new Map([[a.tenant.dbName, a], [b.tenant.dbName, b]]);
  setWaHookStoreForTests((hit, fn) => fn(byDb.get(hit.tenant.dbName)!.conn));

  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, WhatsAppModule, NotificationsModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true }));
  const record = (h: ChatHost): TenantRecord => (h === 'b' ? b.tenant : { ...a.tenant, access: h === 'readonly' ? 'read_only' : h === 'locked' ? 'billing_only' : 'full' });
  app.use((req: { ecms?: ReqCtx; ip?: string; path: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as ChatHost;
    const c: ReqCtx = req.path.startsWith('/api/public/')
      ? { kind: 'public', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: '127.0.0.1', ip: req.ip }
      : { kind: 'tenant', tenant: record(h), db: (h === 'b' ? b : a).db, platformDb: platformDb(), lang: 'ar', host: `${record(h).slug}.ecms.localhost`, ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  setWaHookOriginForTests(base);
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  const token = (who: ChatWho, host: ChatHost = 'a') => tokens.signAccess((host === 'b' ? b : a).users[who], 0, `t:${record(host).id}`);
  const streams: SseReader[] = [];

  const w: ChatWorld = {
    up, a, b, meta, app, base, mediaDir,
    tenantA: (access = 'full') => ({ ...a.tenant, access }),
    token,
    async call(method, path, o = {}) {
      const host = o.host ?? 'a';
      const headers: Record<string, string> = { 'x-test-host': host, 'x-forwarded-for': `10.${callSeq >> 16 & 255}.${callSeq >> 8 & 255}.${callSeq++ & 255}`, ...o.headers };
      if (o.who !== null) headers['authorization'] = `Bearer ${await token(o.who ?? 'admin', host)}`;
      if (o.body !== undefined || typeof o.raw === 'string') headers['content-type'] ??= 'application/json';
      const res = await fetch(base + path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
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
    async stream(who, host = 'a') {
      const ac = new AbortController();
      const res = await fetch(`${base}/api/notifications/stream`, {
        headers: { authorization: `Bearer ${await token(who, host)}`, 'x-test-host': host, 'x-forwarded-for': `10.9.${callSeq >> 8 & 255}.${callSeq++ & 255}` }, signal: ac.signal,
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
      rmSync(mediaDir, { recursive: true, force: true });
      for (const c of [a, b]) {
        await c.pool.end().catch(() => undefined);
        await admin(async (x) => {
          for (let attempt = 1; ; attempt++) {
            try {
              await x.query(`DROP DATABASE IF EXISTS ${x.escapeIdentifier(c.tenant.dbName)} WITH (FORCE)`);
              return;
            } catch (e) {
              if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
              await new Promise((r) => setTimeout(r, 300 * attempt));
            }
          }
        });
      }
      await dropTestPlatformDb();
    },
  };
  return w;
}

/* ------------------------------------------------------------------ helpers */

export const rowsOf = async <T = any>(c: Pick<ChatCenter, 'db'>, q: ReturnType<typeof sql>): Promise<T[]> => (await c.db.execute(q)).rows as T[];

/** Between tests: M1's reset of both centers' WhatsApp rows and the fake; the pair spacing forgotten. */
export async function resetChat(w: ChatWorld): Promise<void> {
  await resetWa(w as unknown as WaWorld);
  for (const c of [w.a, w.b]) await c.db.execute(sql`delete from audit_log where model like 'wa-%'`);
  resetPairSpacingForTests();
}

/** Connect a center over the API (test-then-seal, the notice, the webhook, enable) and switch its inbox on. */
export async function chatOn(w: ChatWorld, host: 'a' | 'b' = 'a', o: { readReceipts?: boolean } = {}): Promise<void> {
  const put = await w.call('PUT', '/api/whatsapp/settings', { host, who: 'owner', body: host === 'a' ? credsA() : credsB() });
  if (put.status !== 200) throw new Error(`chatOn: PUT ${put.status} ${put.text}`);
  const n = await w.call('POST', '/api/whatsapp/settings/accept-notice', { host, who: 'owner', body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
  if (n.status !== 200) throw new Error(`chatOn: notice ${n.status} ${n.text}`);
  const h = await w.call('POST', '/api/whatsapp/settings/webhook', { host, who: 'owner' });
  if (h.status !== 200 || !h.json.ok) throw new Error(`chatOn: webhook ${h.status} ${h.text}`);
  const e = await w.call('PUT', '/api/whatsapp/settings', { host, who: 'owner', body: { enabled: true, chatEnabled: true, readReceipts: o.readReceipts === true } });
  if (e.status !== 200) throw new Error(`chatOn: enable ${e.status} ${e.text}`);
}

/** Drain a center's worker once (events, media, sends). */
export const drain = (w: ChatWorld, side: 'a' | 'b' = 'a') => {
  const c = side === 'a' ? w.a : w.b;
  return drainWaCenter(c.conn, c.tenant, { minGapMs: 0 });
};

const eventsCount = async (c: ChatCenter): Promise<number> => Number((await rowsOf(c, sql`select count(*)::int as n from wa_webhook_events`))[0].n);

/** Submit the template set; the fake approves by signed webhooks; processed. */
export async function approveTemplates(w: ChatWorld): Promise<void> {
  const before = await eventsCount(w.a);
  const r = await w.call('POST', '/api/whatsapp/templates/submit', { who: 'admin' });
  if (r.status !== 200) throw new Error(`approveTemplates: ${r.status} ${r.text}`);
  await until(async () => (await eventsCount(w.a)) >= before + 10, 8000, 'the approvals');
  await drain(w);
}

/**
 * An inbound message from `from` through the fake's SIGNED webhook, stored and processed (the worker's drain). Resolves
 * the fake's wamid and the stored message row.
 */
export async function inbound(w: ChatWorld, b: Record<string, unknown> & { from: string }, side: 'a' | 'b' = 'a'): Promise<{ wamid: string; mediaId: string | null; row: any }> {
  const c = side === 'a' ? w.a : w.b;
  const before = await eventsCount(c);
  const r = await w.control<{ wamid: string; mediaId: string | null; status: number | null }>('/__inbound', side === 'b' ? { ...b, account: ACCOUNT_B.phoneNumberId } : b);
  if (r.status !== 200) throw new Error(`inbound: the hook answered ${r.status}`);
  await until(async () => (await eventsCount(c)) > before, 5000, 'the inbound event');
  await drain(w, side);
  const [row] = await rowsOf(c, sql`select * from wa_messages where wamid = ${r.wamid}`);
  return { ...r, row };
}

/** A clientKey (16–64 [A-Za-z0-9_-]). */
export const key = (): string => randomBytes(16).toString('hex');

export { P as PHONES, until };
