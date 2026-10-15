/**
 * The M1 specs' world (real local Postgres, docker :5433; the fake Meta Graph over real HTTP): a throw-away platform
 * database (platform-test-db.ts — import this module FIRST in a spec) with TWO real centers (tenants rows A and B, each
 * its own throw-away database `ecms_t_m1w<run><a|b>` migrated with the real migrations, the seeded roles, staff users
 * of each role), the platform setting `whatsapp` listing both, a test secret key, private media in a temp directory,
 * and the real WhatsAppModule + AuthModule behind configureApp() on a random port. A test middleware builds the
 * request context: a center host by `x-test-host` (a | b, `readonly` / `locked` = center A in that access mode), and
 * the public kind for /api/public/* (the webhook: Meta's fake calls it with no header). The Graph client is pointed
 * at the fake (setWaGraphFactoryForTests), the hook URL at the app (setWaHookOriginForTests), the webhook store at the
 * spec's own pools (setWaHookStoreForTests). Everything is dropped by end().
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
import { SEEDED_ROLES, WHATSAPP_PROCESSOR_NOTICE } from '@ecms/shared';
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
import { WaGraphClient, setWaGraphFactoryForTests } from '../../../src/whatsapp/core/graph.js';
import { resetWaDrainStateForTests } from '../../../src/whatsapp/core/wa-drain.js';
import { setWaHookStoreForTests } from '../../../src/whatsapp/core/wa-hook.service.js';
import { invalidateWaRoutes } from '../../../src/whatsapp/core/wa-routes.js';
import { setWaHookOriginForTests } from '../../../src/whatsapp/core/wa-settings.service.js';
import { WhatsAppModule } from '../../../src/whatsapp/whatsapp.module.js';
import { FAKE_META_ACCOUNT, startFakeMetaGraph, type FakeMeta, type FakeMetaAccount } from '../../fakes/fake-meta-graph.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
/** The world's ECMS_SECRET_KEY (base64; a test key) — a spec rotates away from it (wa-reseal). */
export const WORLD_KEY = randomBytes(32).toString('base64');
export const V = 'v26.0';
export type Who = 'owner' | 'admin' | 'secretary' | 'teacher' | 'accountant';
export type Host = 'a' | 'b' | 'readonly' | 'locked';

/** A second Meta account (center B's own number). */
export const ACCOUNT_B: Partial<FakeMetaAccount> & { appId: string; appSecret: string; wabaId: string; phoneNumberId: string; token: string } = {
  appId: '2000000000004', appSecret: 'b1b2c3d4e5f60718293a4b5c6d7e8f91', wabaId: '200000000000003', phoneNumberId: '200000000000002',
  token: 'EAAotherCenterToken0000000000000000000', displayPhone: '+20 10 0000 0002', verifiedName: 'مركز الأمل',
};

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

export interface Center {
  tenant: TenantRecord;
  db: TenantDb;
  conn: TenantConn;
  pool: pg.Pool;
  users: Record<Who, number>;
  studentId: number;
}

export interface WaWorld {
  up: boolean;
  a: Center;
  b: Center;
  meta: { url: string; fake: FakeMeta; close(): Promise<void> };
  app: NestExpressApplication;
  base: string;
  mediaDir: string;
  /** the record of center A in another access mode */
  tenantA(access?: 'full' | 'read_only' | 'billing_only'): TenantRecord;
  token(who: Who, host?: Host): Promise<string>;
  call(method: string, path: string, o?: { host?: Host; who?: Who | null; body?: unknown; headers?: Record<string, string>; raw?: string }): Promise<{ status: number; json: any; text: string }>;
  /** Meta's fake control endpoints */
  control<T = any>(path: string, body?: unknown): Promise<T>;
  end(): Promise<void>;
}

async function openCenter(slug: string, dbName: string): Promise<Center> {
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 6 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${`مركز ${slug}`}, ${`Center ${slug}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)`);
  }
  const users = {} as Record<Who, number>;
  for (const key of ['owner', 'admin', 'secretary', 'teacher', 'accountant'] as const) {
    const id = ((await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${key}, ${`${key}${slug}${RUN}`}, 'x', ${key === 'owner'}) returning id`)).rows[0] as { id: number }).id;
    await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${key}`);
    users[key] = id;
  }
  const studentId = ((await db.execute(sql`insert into students (code, name_ar, guardian_phone) values ('ST00001', 'يوسف أحمد', '+201012345678') returning id`)).rows[0] as { id: number }).id;
  const [tenant] = await platformDb().insert(tenants).values({ slug, nameAr: `مركز ${slug}`, dbName, status: 'active' }).returning();
  return { tenant: tenant!, db, conn: db as unknown as TenantConn, pool, users, studentId };
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

let callSeq = 1;

export async function openWaWorld(): Promise<WaWorld> {
  const up = await createTestPlatformDb();
  if (!up) return { up: false } as WaWorld;
  setSecretBoxForTests(createSecretBox(WORLD_KEY));
  const mediaDir = mkdtempSync(join(tmpdir(), 'm1w-media-'));
  setLocalMediaRootsForTests({ private: mediaDir });
  const a = await openCenter(`m1wa${RUN}`.slice(0, 30), `ecms_t_m1w${RUN}a`);
  const b = await openCenter(`m1wb${RUN}`.slice(0, 30), `ecms_t_m1w${RUN}b`);
  await putSetting('whatsapp', { allCenters: false, tenantIds: [a.tenant.id, b.tenant.id] }, platformDb());

  const meta = await startFakeMetaGraph();
  setWaGraphFactoryForTests((o) => new WaGraphClient({ ...o, baseUrl: meta.url, version: V }));
  const byDb = new Map([[a.tenant.dbName, a], [b.tenant.dbName, b]]);
  setWaHookStoreForTests((hit, fn) => fn(byDb.get(hit.tenant.dbName)!.conn));

  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, WhatsAppModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true }));
  const record = (h: Host): TenantRecord => (h === 'b' ? b.tenant : { ...a.tenant, access: h === 'readonly' ? 'read_only' : h === 'locked' ? 'billing_only' : 'full' });
  app.use((req: { ecms?: ReqCtx; ip?: string; path: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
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

  const w: WaWorld = {
    up, a, b, meta, app, base, mediaDir,
    tenantA: (access = 'full') => ({ ...a.tenant, access }),
    token: (who, host = 'a') => tokens.signAccess((host === 'b' ? b : a).users[who], 0, `t:${record(host).id}`),
    async call(method, path, o = {}) {
      const host = o.host ?? 'a';
      // a client address per call (trust proxy = loopback): the per-route rate limits (10 a minute) never trip the specs
      const headers: Record<string, string> = { 'x-test-host': host, 'x-forwarded-for': `10.${callSeq >> 16 & 255}.${callSeq >> 8 & 255}.${callSeq++ & 255}`, ...o.headers };
      if (o.who !== null) headers['authorization'] = `Bearer ${await w.token(o.who ?? 'admin', host)}`;
      if (o.body !== undefined || o.raw !== undefined) headers['content-type'] ??= 'application/json';
      const res = await fetch(base + path, { method, headers, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)) });
      const text = await res.text();
      let json: any = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json, text };
    },
    async control(path, body) {
      const r = await fetch(`${meta.url}${path}`, { method: body === undefined ? 'GET' : 'POST', body: body === undefined ? undefined : JSON.stringify(body) });
      return (await r.json()) as never;
    },
    async end() {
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

/** The credentials body of the fake's default account (center A's own). */
export const credsA = (over: Record<string, unknown> = {}) => ({
  phoneNumberId: FAKE_META_ACCOUNT.phoneNumberId, wabaId: FAKE_META_ACCOUNT.wabaId, appId: FAKE_META_ACCOUNT.appId, token: FAKE_META_ACCOUNT.token,
  appSecret: FAKE_META_ACCOUNT.appSecret, ...over,
});
export const credsB = (over: Record<string, unknown> = {}) => ({
  phoneNumberId: ACCOUNT_B.phoneNumberId, wabaId: ACCOUNT_B.wabaId, appId: ACCOUNT_B.appId, token: ACCOUNT_B.token, appSecret: ACCOUNT_B.appSecret, ...over,
});

/**
 * Connect center A (or B) fully over the API, as an owner would: save the credentials (tested + sealed), accept the
 * notice, subscribe the webhook, and enable. Resolves the settings DTO.
 */
export async function connect(w: WaWorld, host: 'a' | 'b' = 'a', o: { enable?: boolean; webhook?: boolean } = {}): Promise<any> {
  const put = await w.call('PUT', '/api/whatsapp/settings', { host, who: 'owner', body: host === 'a' ? credsA() : credsB() });
  if (put.status !== 200) throw new Error(`connect: PUT ${put.status} ${put.text}`);
  const n = await w.call('POST', '/api/whatsapp/settings/accept-notice', { host, who: 'owner', body: { version: WHATSAPP_PROCESSOR_NOTICE.version } });
  if (n.status !== 200) throw new Error(`connect: notice ${n.status} ${n.text}`);
  if (o.webhook !== false) {
    const h = await w.call('POST', '/api/whatsapp/settings/webhook', { host, who: 'owner' });
    if (h.status !== 200 || !h.json.ok) throw new Error(`connect: webhook ${h.status} ${h.text}`);
  }
  if (o.enable === false) return put.json;
  const e = await w.call('PUT', '/api/whatsapp/settings', { host, who: 'owner', body: { enabled: true } });
  if (e.status !== 200) throw new Error(`connect: enable ${e.status} ${e.text}`);
  return e.json;
}

/** Reset both centers' WhatsApp rows and the fake (between tests). */
export async function resetWa(w: WaWorld): Promise<void> {
  await w.control('/__reset', {});
  await w.control('/__accounts', { ...ACCOUNT_B, registered: true });
  for (const c of [w.a, w.b]) {
    await c.db.execute(sql`delete from wa_outbox; delete from wa_messages; delete from wa_media; delete from wa_conversations; delete from wa_webhook_events;
      delete from wa_templates; delete from wa_optouts; delete from wa_otp_sends; delete from notifications;
      update wa_settings set enabled = false, phone_number_id = null, waba_id = null, app_id = null, token_enc = null, token_hint = null,
        token_expires_at = null, display_phone = null, verified_name = null, quality = null, tier = null, registered = null, notice_version = null,
        notice_accepted_at = null, notice_accepted_by = null, paused_reason = null, paused_at = null, last_test_at = null, last_test_ok = null,
        last_test_code = null, daily_cap = 1000, chat_enabled = false, read_receipts = false`);
  }
  await platformDb().execute(sql`delete from wa_routes`);
  invalidateWaRoutes();
  resetWaDrainStateForTests();
}

/** Wait until `pred` holds (polling). */
export async function until(pred: () => Promise<boolean> | boolean, ms = 5000, label = 'condition'): Promise<void> {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) throw new Error(`timed out waiting for ${label}`);
    await new Promise((r) => setTimeout(r, 20));
  }
}

export const rowsOf = async <T = any>(c: Center, q: ReturnType<typeof sql>): Promise<T[]> => (await c.db.execute(q)).rows as T[];
