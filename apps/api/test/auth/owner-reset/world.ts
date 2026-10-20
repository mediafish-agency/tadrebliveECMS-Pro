/**
 * The owner password reset specs' world (real local Postgres, docker :5433): THROW-AWAY databases with the `pr` prefix —
 * a platform database `ecms_platform_pr_<run>` (PLATFORM_DB points at it before anything reads env()) and two center
 * databases `ecms_t_pr<run>1` / `…2`, migrated with the real migrations and REGISTERED (tenants + tenant_domains), so the
 * real TenancyModule resolves `pr<run>c<n>.ecms.localhost` exactly as in production; the seeded roles and the users
 * below; an in-process fake Odoo (send_otp) whose URL is ODOO_API_URL, so OTP_DELIVERY=log also posts every code to its
 * /__otp, and `odoo` mode delivers through it. The app is the real TenancyModule + AuthModule + OwnerPasswordResetModule
 * on an ephemeral port with configureApp(). restart() replaces the app (the in-memory throttles are gone, the DB-counted
 * limits stay). end() drops everything. Import this module FIRST in a spec.
 *
 * Center n's users (PHONES): `owner` — is_owner + the owner role, login = the local number, phone = E.164 (center 2's
 * owner has NO phone: matched by its login alone); `admin` — staff with a phone; `disabled` — an owner, inactive;
 * `flagOnly` — is_owner without the owner role (center 1). The owner's password is OLD_PASSWORD.
 */
import '../../core/test-env.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { startFakeOdooServer } from '../../fakes/fake-odoo-server.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const PLATFORM_TEST_DB = `ecms_platform_pr_${RUN}`;
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
process.env.PLATFORM_DB = PLATFORM_TEST_DB;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'test-pr';
process.env.DEV_WEB_PORT ??= '4399';
export const odoo = await startFakeOdooServer(0);
process.env.ODOO_API_URL = odoo.url;

const { ConsoleLogger } = await import('@nestjs/common');
const { JwtService } = await import('@nestjs/jwt');
const { Test } = await import('@nestjs/testing');
const { SEEDED_ROLES } = await import('@ecms/shared');
const { AuthModule } = await import('../../../src/auth/auth.module.js');
const { OwnerPasswordResetModule } = await import('../../../src/auth/password-reset/password-reset.module.js');
const { hashPassword } = await import('../../../src/auth/password.js');
const { TokenService } = await import('../../../src/auth/token.service.js');
const { setOdooClientOptionsForTests } = await import('../../../src/commerce/odoo/odoo.service.js');
const { saveOdooCredentials } = await import('../../../src/commerce/odoo/credentials.js');
const { lastLoggedOtp, loggedOtps, setOtpDeliveryModeForTests } = await import('../../../src/commerce/otp/otp-delivery.js');
const { configureApp } = await import('../../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../../src/core/tenancy/tenancy.module.js');
const { latestSchemaVersion, migrateDb } = await import('../../../src/db/migrator.js');
const { closePlatformDb, platformDb } = await import('../../../src/db/platform-db.js');
const platformSchema = await import('../../../src/db/platform.schema.js');
const tenantSchema = await import('../../../src/db/tenant.schema.js');
const { tenantPools } = await import('../../../src/db/tenant-pools.js');
const { pgArray } = await import('../../../src/modules/billing/sql.js');
const { setPortalRequestFloorForTests } = await import('../../../src/portal/auth/timing.js');

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { TenantDb, TenantRecord } from '../../../src/db/types.js';

export { lastLoggedOtp, loggedOtps, platformDb, setOtpDeliveryModeForTests, setPortalRequestFloorForTests, sql };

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

/** The world's numbers (E.164). */
export const PHONES = {
  OWNER1: '+201001110001',
  OWNER2: '+201001110002',
  ADMIN1: '+201001110011',
  DISABLED1: '+201001110021',
  FLAG_ONLY1: '+201001110031',
  NOBODY: '+201299999999',
} as const;

export const OLD_PASSWORD = 'Old#Pass2026';
export const NEW_PASSWORD = 'Nile-River-2026!';

/** The local 01… spelling of an E.164 Egyptian mobile. */
export const local = (e164: string): string => `0${e164.slice(3)}`;

export interface Center {
  n: number;
  tenant: TenantRecord;
  host: string;
  db: TenantDb;
  pool: pg.Pool;
  users: { owner: number; admin: number; disabled: number; flagOnly: number | null };
}

async function mkCenter(n: number, ownerHash: string): Promise<Center> {
  const dbName = `ecms_t_pr${RUN}${n}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 4 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `pr${RUN}c${n}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز النور ${n}`, nameEn: `Al Nour ${n}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${`مركز النور ${n}`}, ${`Al Nour ${n}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const user = async (name: string, login: string, phone: string | null, o: { owner: boolean; role: string | null; active?: boolean; hash?: string }) => {
    const id = ((await db.execute(sql`insert into users (name, login, phone, password_hash, is_owner, active)
      values (${name}, ${login}, ${phone}, ${o.hash ?? 'x'}, ${o.owner}, ${o.active ?? true}) returning id`)).rows[0] as { id: number }).id;
    if (o.role) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${o.role}`);
    await db.execute(sql`insert into user_settings (user_id) values (${id}) on conflict do nothing`);
    return id;
  };
  const ownerPhone = n === 1 ? PHONES.OWNER1 : PHONES.OWNER2;
  const users: Center['users'] = {
    // center 2's owner signs in with the number as its login and has no phone on record
    owner: await user('المالك', local(ownerPhone), n === 1 ? ownerPhone : null, { owner: true, role: 'owner', hash: ownerHash }),
    admin: await user('مدير المركز', n === 1 ? local(PHONES.ADMIN1) : `admin-${n}`, n === 1 ? PHONES.ADMIN1 : null, { owner: false, role: 'admin', hash: ownerHash }),
    disabled: await user('مالك موقوف', n === 1 ? local(PHONES.DISABLED1) : `disabled-${n}`, n === 1 ? PHONES.DISABLED1 : null, { owner: true, role: 'owner', active: false }),
    flagOnly: n === 1 ? await user('بدون دور', local(PHONES.FLAG_ONLY1), PHONES.FLAG_ONLY1, { owner: true, role: null }) : null,
  };
  return { n, tenant: tenant!, host, db, pool, users };
}

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: Center;
  /** raw Host header (default the center's) */
  host?: string;
  body?: unknown;
  token?: string | null;
  cookie?: string | null;
  /** X-ECMS: 1 (default true) */
  ecms?: boolean;
  origin?: string;
  ip?: string;
  lang?: 'ar' | 'en';
}

export interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
  raw: string;
  headers: Record<string, string | string[] | undefined>;
  setCookie: string[];
  ms: number;
}

let ipSeq = 0;
/** A client address of its own (198.18.0.0/15, the benchmarking range): per-ip limits never leak between tests. */
export const freshIp = (): string => {
  ipSeq++;
  return `198.18.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

export const API_REQUEST = '/api/auth/password-reset/request';
export const API_CONFIRM = '/api/auth/password-reset/confirm';

export interface World {
  up: boolean;
  c1: Center;
  c2: Center;
  app: NestExpressApplication;
  call<T = Record<string, unknown>>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  staffToken(center: Center, userId: number, tokenVersion?: number): Promise<string>;
  restart(): Promise<void>;
  end(): Promise<void>;
}

export interface WorldOptions {
  /** the Nest logger levels (default error + warn) */
  logLevels?: ('log' | 'error' | 'warn' | 'debug' | 'verbose' | 'fatal')[];
}

export async function openWorld(opts: WorldOptions = {}): Promise<World> {
  const reachable = await admin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as World;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_TEST_DB)}`));
  await migrateDb(PLATFORM_TEST_DB, 'platform');
  const ownerHash = await hashPassword(OLD_PASSWORD);
  const c1 = await mkCenter(1, ownerHash);
  const c2 = await mkCenter(2, ownerHash);
  await saveOdooCredentials({ publicKey: `pk_ecms_${'b7b7'.repeat(8)}`, secret: 'fake-odoo-secret-value-prprprprpr', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  setOtpDeliveryModeForTests('log');
  setPortalRequestFloorForTests(0);

  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  let app: NestExpressApplication | null = null;
  let port = 0;
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, OwnerPasswordResetModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: opts.logLevels ?? ['error', 'warn'] }));
    if (opts.logLevels) app.useLogger(new ConsoleLogger({ logLevels: opts.logLevels }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  };
  await boot();

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { host: o.host ?? (o.center ?? c1).host, 'accept-language': o.lang ?? 'ar', 'x-forwarded-for': o.ip ?? freshIp() };
    if (o.ecms !== false) headers['x-ecms'] = '1';
    if (o.origin) headers['origin'] = o.origin;
    if (payload) headers['content-type'] = 'application/json';
    if (o.token) headers['authorization'] = `Bearer ${o.token}`;
    if (o.cookie) headers['cookie'] = o.cookie;
    const started = performance.now();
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
          resolve({ status: res.statusCode ?? 0, body: body as T, raw: data, headers: res.headers, setCookie: Array.isArray(sc) ? sc : sc ? [sc] : [], ms: performance.now() - started });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  return {
    up: true, c1, c2, call,
    get app() {
      return app!;
    },
    staffToken: (center, userId, tokenVersion = 0) => tokens.signAccess(userId, tokenVersion, `t:${center.tenant.id}`),
    async restart() {
      await app?.close();
      await boot();
    },
    async end() {
      await app?.close();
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

/** Forget every OTP challenge (a clean slate for the DB-counted limits). */
export async function resetCodes(): Promise<void> {
  await platformDb().execute(sql`delete from otp_challenges`);
}

/** Moves every password-reset challenge of the world `sec` seconds into the past (the cooldown / the hour). */
export async function ageCodes(sec: number): Promise<void> {
  await platformDb().execute(sql`update otp_challenges set created_at = created_at - make_interval(secs => ${sec}),
    last_sent_at = last_sent_at - make_interval(secs => ${sec}) where purpose = 'password_reset'`);
}

/** The sign-in of the center's API (`login` = a number or a username): status and, on success, the refresh cookie line. */
export async function login(w: World, c: Center, loginId: string, password: string): Promise<{ status: number; cookie: string | null; token: string | null; body: Record<string, unknown> }> {
  const r = await w.call<{ accessToken?: string }>('POST', '/api/auth/login', { center: c, body: { login: loginId, password } });
  const line = r.setCookie.find((s) => s.startsWith('ecms_rt='));
  return { status: r.status, cookie: line ? line.split(';')[0]! : null, token: r.body.accessToken ?? null, body: r.body as Record<string, unknown> };
}
