/**
 * The «ECMS Pro» app API specs' world (P8-A1 / P8-A2; real local Postgres, docker :5433): THROW-AWAY databases with the
 * `p8m` prefix — a platform database `ecms_platform_p8m_<run>` (PLATFORM_DB points at it before anything reads env())
 * and two center databases `ecms_t_p8m<run>1` / `…2`, migrated with the real migrations (0018 included) and REGISTERED
 * (tenants + tenant_domains), so the real TenancyModule resolves `p8m<run><n>.ecms.localhost` exactly as in production
 * (and the CORS rule, core/http/cors.ts, sees the same hosts); the seeded roles, staff users of each role with REAL
 * passwords (`pw-<key>-<n>`), a kiosk-only user, students with guardian phones; the portal available and switched on;
 * an in-process fake Odoo (send_otp, OTP_DELIVERY=log). The app is the real AuthModule, UsersModule, RegistryModule
 * (the engine: a deactivation is PATCH /api/m/user/:id), NotificationsModule (the SSE stream), PortalModule and
 * MobileModule (A1's / A2's routes) + TenancyModule on an ephemeral port with configureApp() — the global guards in
 * production order. `restart()` replaces the app (in-memory throttles gone). `end()` drops everything.
 * MOBILE_DEV_ORIGINS = DEV_ORIGIN (outside production the app's browser build is an allowed origin).
 * Import this module FIRST in a spec.
 */
import '../core/test-env.js';
import { randomBytes, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { performance } from 'node:perf_hooks';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const PLATFORM_TEST_DB = `ecms_platform_p8m_${RUN}`;
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
process.env.PLATFORM_DB = PLATFORM_TEST_DB;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'test-p8m';
export const DEV_ORIGIN = 'http://localhost:4440';
process.env.MOBILE_DEV_ORIGINS = DEV_ORIGIN;
export const odoo = await startFakeOdooServer(0);
process.env.ODOO_API_URL = odoo.url;

const { APP_FILTER } = await import('@nestjs/core');
const { JwtService } = await import('@nestjs/jwt');
const { Test } = await import('@nestjs/testing');
const { DEFAULT_PLATFORM_SETTINGS, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES, formatMobileClient } = await import('@ecms/shared');
const { AuthModule } = await import('../../src/auth/auth.module.js');
const { invalidateAppsSetting } = await import('../../src/auth/apps-state.js');
const { invalidateAppReleaseSetting } = await import('../../src/auth/mobile/app-release.js');
const { hashPassword } = await import('../../src/auth/password.js');
const { TokenService } = await import('../../src/auth/token.service.js');
const { putSetting } = await import('../../src/commerce/settings/platform-settings.js');
const { setOdooClientOptionsForTests } = await import('../../src/commerce/odoo/odoo.service.js');
const { saveOdooCredentials } = await import('../../src/commerce/odoo/credentials.js');
const { setOtpDeliveryModeForTests } = await import('../../src/commerce/otp/otp-delivery.js');
const { AllExceptionsFilter } = await import('../../src/core/http/all-exceptions.filter.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { latestSchemaVersion, migrateDb } = await import('../../src/db/migrator.js');
const { closePlatformDb, platformDb } = await import('../../src/db/platform-db.js');
const platformSchema = await import('../../src/db/platform.schema.js');
const tenantSchema = await import('../../src/db/tenant.schema.js');
const { tenantPools } = await import('../../src/db/tenant-pools.js');
const { MobileModule } = await import('../../src/mobile/mobile.module.js');
const { NotificationsModule } = await import('../../src/modules/notifications/notifications.module.js');
const { PcsModule } = await import('../../src/modules/pcs/pcs.module.js');
const { pgArray } = await import('../../src/modules/billing/sql.js');
const { UsersModule } = await import('../../src/modules/users/users.module.js');
const { PortalModule } = await import('../../src/portal/portal.module.js');
const { setPortalRequestFloorForTests } = await import('../../src/portal/auth/timing.js');
const { RegistryModule } = await import('../../src/registry/registry.module.js');

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { AppReleaseSetting, AppsPlatformSetting, DeviceInfo, MobilePlatform } from '@ecms/shared';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';

export { sql };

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

export const USER_KEYS = ['owner', 'admin', 'secretary', 'teacher', 'accountant', 'kiosk', 'kiosk2'] as const;
export type UserKey = (typeof USER_KEYS)[number];

export interface Center {
  n: number;
  tenant: TenantRecord;
  host: string;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<UserKey, number>;
  /** each user's login (username) */
  logins: Record<UserKey, string>;
  students: { s1: number; s2: number; s3: number };
}

/** Phones of the world (E.164): G1 = two children's guardian, G3 + ST3 (s3's guardian and own phone), NOBODY. */
export const PHONES = { G1: '+201000000201', G3: '+201000000203', ST3: '+201100000203', NOBODY: '+201299999998' } as const;

export const passwordOf = (key: UserKey, n: number): string => `pw-${key}-${n}`;

async function mkCenter(n: number, hashes: Map<string, string>): Promise<Center> {
  const dbName = `ecms_t_p8m${RUN}${n}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 6 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `p8m${RUN}${n}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز النور ${n}`, nameEn: `Al Nour ${n}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${`مركز النور ${n}`}, ${`Al Nour ${n}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const users = {} as Record<UserKey, number>;
  const logins = {} as Record<UserKey, string>;
  for (const key of USER_KEYS) {
    const role = key === 'kiosk2' ? 'kiosk' : key;
    const login = `p8-${key}-${n}`;
    const hash = hashes.get(`${key}-${n}`)!;
    const id = ((await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${key}, ${login}, ${hash}, ${key === 'owner'}) returning id`)).rows[0] as { id: number }).id;
    await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = ${role}`);
    await db.execute(sql`insert into user_settings (user_id) values (${id}) on conflict do nothing`);
    users[key] = id;
    logins[key] = login;
  }
  const student = async (code: string, name: string, guardian: string | null, phone: string | null) =>
    ((await db.execute(sql`insert into students (code, name_ar, guardian_phone, phone) values (${code}, ${name}, ${guardian}, ${phone}) returning id`)).rows[0] as { id: number }).id;
  const students = {
    s1: await student('ST00001', 'يوسف أحمد', PHONES.G1, null),
    s2: await student('ST00002', 'مريم أحمد', PHONES.G1, null),
    s3: await student('ST00003', 'عمر خالد', PHONES.G3, PHONES.ST3),
  };
  await db.execute(sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(), enabled = true, daily_otp_cap = 5000, allow_students = true`);
  return { n, tenant: tenant!, host, db, pool, users, logins, students };
}

/* ------------------------------------------------------------------ the app's headers */

/** One slot of the app: its device id (a UUID v4) and the client facts. */
export interface AppDevice {
  id: string;
  platform: MobilePlatform;
  version: string;
  build: number;
  os: string;
  label?: string;
}

export const newDevice = (o: Partial<AppDevice> = {}): AppDevice => ({ id: randomUUID(), platform: 'android', version: '1.0.0', build: 1, os: '14', label: 'Samsung SM-A546E', ...o });
export const deviceInfo = (d: AppDevice): DeviceInfo => ({ id: d.id, platform: d.platform, appVersion: d.version, build: d.build, osVersion: d.os, ...(d.label ? { label: d.label } : {}) });
export const clientHeader = (d: AppDevice): string => formatMobileClient({ version: d.version, platform: d.platform, osVersion: d.os, build: d.build });

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: Center;
  /** raw Host header (default the center's) */
  host?: string;
  body?: unknown;
  token?: string | null;
  cookie?: string | null;
  /** X-ECMS: 1 (default false here: the app never sends it) */
  ecms?: boolean;
  origin?: string;
  ip?: string;
  lang?: 'ar' | 'en';
  /** the app's headers: X-ECMS-Client (+ X-ECMS-Device unless `noDeviceHeader`) */
  app?: AppDevice | null;
  noDeviceHeader?: boolean;
  /** raw extra headers */
  headers?: Record<string, string>;
}

export interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
  text: string;
  headers: Record<string, string | string[] | undefined>;
  ms: number;
}

let ipSeq = 0;
/** A client address of its own (198.18.0.0/15, the benchmarking range): per-address limits never leak between tests. */
export const freshIp = (): string => {
  ipSeq++;
  return `198.19.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

export interface StaffSignedIn {
  status: number;
  body: Record<string, unknown> & { accessToken?: string; refreshToken?: string; refreshExpiresAt?: string; device?: { id: string; mode: string }; code?: string };
  access: string;
  refresh: string;
  devicePublicId: string;
}

export interface World {
  up: boolean;
  c1: Center;
  c2: Center;
  app: NestExpressApplication;
  port: number;
  call<T = Record<string, unknown>>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  /** a WEB staff access token (audience t:<id>) at the user's current token_version */
  webToken(center: Center, user: UserKey): Promise<string>;
  tokens: InstanceType<typeof TokenService>;
  setApps(s: AppsPlatformSetting | null): Promise<void>;
  setRelease(s: AppReleaseSetting | null): Promise<void>;
  /** POST /api/auth/mobile/login for a user of a center (its real password) */
  login(center: Center, user: UserKey, device: AppDevice, o?: CallOpts): Promise<StaffSignedIn>;
  restart(): Promise<void>;
  end(): Promise<void>;
}

export const listing = (ids: number[] | 'all', extra: Partial<AppsPlatformSetting> = {}): AppsPlatformSetting =>
  ({ mobile: ids === 'all' ? { allCenters: true, tenantIds: [] } : { allCenters: false, tenantIds: ids }, push: false, directory: false, ...extra });

export async function openWorld(): Promise<World> {
  const reachable = await admin(async () => true).catch(() => false);
  if (!reachable) return { up: false } as World;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_TEST_DB)}`));
  await migrateDb(PLATFORM_TEST_DB, 'platform');
  const hashes = new Map<string, string>();
  await Promise.all([1, 2].flatMap((n) => USER_KEYS.map(async (k) => hashes.set(`${k}-${n}`, await hashPassword(passwordOf(k, n))))));
  const c1 = await mkCenter(1, hashes);
  const c2 = await mkCenter(2, hashes);
  await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await saveOdooCredentials({ publicKey: `pk_ecms_${'p8m8'.repeat(8)}`, secret: 'fake-odoo-secret-value-p8m8p8m8p8', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  setOtpDeliveryModeForTests('log');
  setPortalRequestFloorForTests(0);

  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  const tokens = new TokenService(jwt);
  let app: NestExpressApplication | null = null;
  let port = 0;
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TenancyModule, AuthModule, UsersModule, RegistryModule, NotificationsModule, PortalModule, MobileModule, PcsModule],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  };
  await boot();

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = {
      host: o.host ?? (o.center ?? c1).host, 'accept-language': o.lang ?? 'ar', 'x-forwarded-for': o.ip ?? freshIp(), 'user-agent': 'okhttp/4.12.0',
      ...(o.headers ?? {}),
    };
    if (o.ecms) headers['x-ecms'] = '1';
    if (o.origin) headers['origin'] = o.origin;
    if (payload) headers['content-type'] = 'application/json';
    if (o.token) headers['authorization'] = `Bearer ${o.token}`;
    if (o.cookie) headers['cookie'] = o.cookie;
    if (o.app) {
      headers['x-ecms-client'] = clientHeader(o.app);
      if (!o.noDeviceHeader) headers['x-ecms-device'] = o.app.id;
    }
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
          resolve({ status: res.statusCode ?? 0, body: body as T, text: data, headers: res.headers, ms: performance.now() - started });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  const tokenVersionOf = async (center: Center, userId: number): Promise<number> =>
    ((await center.db.execute(sql`select token_version from users where id = ${userId}`)).rows[0] as { token_version: number }).token_version;

  const world: World = {
    up: true, c1, c2, call, tokens,
    get app() {
      return app!;
    },
    get port() {
      return port;
    },
    webToken: async (center, user) => tokens.signAccess(center.users[user], await tokenVersionOf(center, center.users[user]), `t:${center.tenant.id}`),
    async setApps(s) {
      if (s) await putSetting('apps', s, platformDb());
      else await platformDb().execute(sql`delete from platform_settings where key = 'apps'`);
      invalidateAppsSetting();
    },
    async setRelease(s) {
      if (s) await putSetting('app_release', s, platformDb());
      else await platformDb().execute(sql`delete from platform_settings where key = 'app_release'`);
      invalidateAppReleaseSetting();
    },
    async login(center, user, device, o = {}) {
      const r = await call<StaffSignedIn['body']>('POST', '/api/auth/mobile/login', {
        ...o, center, app: device, body: { login: center.logins[user], password: passwordOf(user, center.n), device: deviceInfo(device) },
      });
      return { status: r.status, body: r.body, access: String(r.body?.accessToken ?? ''), refresh: String(r.body?.refreshToken ?? ''), devicePublicId: String(r.body?.device?.id ?? '') };
    },
    async restart() {
      await app?.close();
      await boot();
    },
    async end() {
      await app?.close();
      invalidateAppsSetting();
      invalidateAppReleaseSetting();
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
  return world;
}
