/**
 * A6's portal sign-in specs' world (real local Postgres, docker :5433): THROW-AWAY databases with the `a6` prefix — a
 * platform database `ecms_platform_a6_<run>` (PLATFORM_DB points at it before anything reads env()) and two center
 * databases `ecms_t_a6<run>1` / `…2`, migrated with the real migrations (0014 included) and REGISTERED (tenants +
 * tenant_domains), so the real TenancyModule resolves `a6c<run><n>.ecms.localhost` exactly as in production; the seeded
 * roles, users of each role, students with guardian / own phones; the portal available (platform setting) and switched
 * on; an in-process fake Odoo (send_otp) whose URL is ODOO_API_URL, so OTP_DELIVERY=log also posts every code to its
 * /__otp. The app is the real AuthModule + PortalModule (+ TenancyModule) on an ephemeral port with configureApp();
 * PORTAL_ACCESS_RESOLVER is a stand-in for A7's (FakeResolver: the documented rule over students / portal_contacts /
 * portal_blocks, live). restart() replaces the app (in-memory throttles gone, the DB-counted limits stay). end() drops
 * everything. Import this module FIRST in a spec.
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
export const PLATFORM_TEST_DB = `ecms_platform_a6_${RUN}`;
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
process.env.PLATFORM_DB = PLATFORM_TEST_DB;
process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ECMS_INSTANCE_ID ??= 'test-a6';
process.env.DEV_WEB_PORT ??= '4341';
export const odoo = await startFakeOdooServer(0);
process.env.ODOO_API_URL = odoo.url;

const { APP_FILTER } = await import('@nestjs/core');
const { ConsoleLogger } = await import('@nestjs/common');
const { JwtService } = await import('@nestjs/jwt');
const { Test } = await import('@nestjs/testing');
const { DEFAULT_PLATFORM_SETTINGS, PORTAL_PRIVACY_NOTICE, PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES } = await import('@ecms/shared');
const { AuthModule } = await import('../../../src/auth/auth.module.js');
const { TokenService } = await import('../../../src/auth/token.service.js');
const { putSetting } = await import('../../../src/commerce/settings/platform-settings.js');
const { setOdooClientOptionsForTests } = await import('../../../src/commerce/odoo/odoo.service.js');
const { saveOdooCredentials } = await import('../../../src/commerce/odoo/credentials.js');
const { setOtpDeliveryModeForTests } = await import('../../../src/commerce/otp/otp-delivery.js');
const { AllExceptionsFilter } = await import('../../../src/core/http/all-exceptions.filter.js');
const { configureApp } = await import('../../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../../src/core/tenancy/tenancy.module.js');
const { latestSchemaVersion, migrateDb } = await import('../../../src/db/migrator.js');
const { closePlatformDb, platformDb } = await import('../../../src/db/platform-db.js');
const platformSchema = await import('../../../src/db/platform.schema.js');
const tenantSchema = await import('../../../src/db/tenant.schema.js');
const { tenantPools } = await import('../../../src/db/tenant-pools.js');
const { pgArray } = await import('../../../src/modules/billing/sql.js');
const { PORTAL_ACCESS_RESOLVER } = await import('../../../src/portal/contracts.js');
const { PortalModule } = await import('../../../src/portal/portal.module.js');
const { PortalTokens } = await import('../../../src/portal/portal-token.js');
const { setPortalRequestFloorForTests } = await import('../../../src/portal/auth/timing.js');

import type { NestExpressApplication } from '@nestjs/platform-express';
import type { TenantConn, TenantDb, TenantRecord } from '../../../src/db/types.js';
import type { PortalAccessResolver, PortalSettingsRow } from '../../../src/portal/contracts.js';

export { setOtpDeliveryModeForTests, setPortalRequestFloorForTests, sql };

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

/* ------------------------------------------------------------------ the stand-in for A7's resolver */

export interface Link {
  studentId: number;
  via: 'guardian' | 'student' | 'contact';
}

/**
 * The access rule of contracts.ts over the real tables (students.guardian_phone / phone, portal_contacts, minus
 * portal_blocks, active students whose status is allowed) — live, nothing cached. `linkedDelayMs` makes a LINKED phone's
 * answer slower (the timing spec shows the floor hides it).
 */
export class FakeResolver implements PortalAccessResolver {
  linkedDelayMs = 0;
  calls = 0;

  async studentIdsFor(c: TenantConn, phone: string, s: PortalSettingsRow): Promise<number[]> {
    return (await this.linksFor(c, phone, s)).map((l) => l.studentId);
  }

  async linksFor(c: TenantConn, phone: string, s: PortalSettingsRow): Promise<Link[]> {
    this.calls++;
    const r = await c.execute(sql`
      select s.id as "studentId",
        case when ${s.allowGuardians} and s.guardian_phone = ${phone} then 'guardian'
             when ${s.allowStudents} and s.phone = ${phone} then 'student' else 'contact' end as via
      from students s
      where s.active and s.status = any(${pgArray(s.allowedStatuses)}::text[])
        and ((${s.allowGuardians} and s.guardian_phone = ${phone}) or (${s.allowStudents} and s.phone = ${phone})
          or exists (select 1 from portal_contacts pc where pc.student_id = s.id and pc.phone_e164 = ${phone}))
        and not exists (select 1 from portal_blocks b where b.student_id = s.id and b.phone_e164 = ${phone})
      order by s.id`);
    const links = r.rows as unknown as Link[];
    if (links.length && this.linkedDelayMs) await new Promise((res) => setTimeout(res, this.linkedDelayMs));
    return links;
  }
}

/* ------------------------------------------------------------------ centers */

export const USER_KEYS = ['owner', 'admin', 'secretary', 'teacher', 'accountant', 'teacherDesk'] as const;
export type UserKey = (typeof USER_KEYS)[number];

export interface Center {
  n: number;
  tenant: TenantRecord;
  host: string;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<UserKey, number>;
  /** students: s1 + s2 share guardian G1; s3 has its own phone ST3 (guardian G3) */
  students: { s1: number; s2: number; s3: number };
}

/** Phones of the world (E.164). G1 = two children's guardian; ST3 = a student's own phone; NOBODY is on no record. */
export const PHONES = {
  G1: '+201000000101',
  G3: '+201000000103',
  ST3: '+201100000103',
  NOBODY: '+201299999999',
  CONTACT: '+201500000105',
} as const;

async function mkCenter(n: number): Promise<Center> {
  const dbName = `ecms_t_a6${RUN}${n}`;
  await admin((c) => c.query(`CREATE DATABASE ${c.escapeIdentifier(dbName)}`));
  await migrateDb(dbName, 'tenant');
  const pool = new pg.Pool({ ...conn(dbName), max: 4 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  const slug = `a6c${RUN}${n}`;
  const host = `${slug}.ecms.localhost`;
  const [tenant] = await platformDb().insert(platformSchema.tenants).values({
    slug, nameAr: `مركز الأمل ${n}`, nameEn: `Al Amal ${n}`, status: 'active', dbName, schemaVersion: latestSchemaVersion('tenant'), access: 'full',
  }).returning();
  await platformDb().insert(platformSchema.tenantDomains).values({ tenantId: tenant!.id, domain: host, kind: 'subdomain', isPrimary: true, verifiedAt: new Date() });
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, ${`مركز الأمل ${n}`}, ${`Al Amal ${n}`}) on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true) on conflict (key) do nothing`);
  }
  const users = {} as Record<UserKey, number>;
  for (const key of USER_KEYS) {
    const roles = key === 'teacherDesk' ? ['teacher', 'secretary'] : key === 'owner' ? [] : [key];
    const id = ((await db.execute(sql`insert into users (name, login, password_hash, is_owner) values (${key}, ${`a6-${key}-${n}`}, 'x', ${key === 'owner'}) returning id`)).rows[0] as { id: number }).id;
    if (roles.length) await db.execute(sql`insert into user_roles (user_id, role_id) select ${id}, id from roles where key = any(${pgArray(roles)}::text[])`);
    users[key] = id;
  }
  const student = async (code: string, name: string, guardian: string | null, phone: string | null) =>
    ((await db.execute(sql`insert into students (code, name_ar, guardian_phone, phone) values (${code}, ${name}, ${guardian}, ${phone}) returning id`)).rows[0] as { id: number }).id;
  const students = {
    s1: await student('ST00001', 'يوسف أحمد', PHONES.G1, null),
    s2: await student('ST00002', 'مريم أحمد', PHONES.G1, null),
    s3: await student('ST00003', 'عمر خالد', PHONES.G3, PHONES.ST3),
  };
  await db.execute(sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(), enabled = true, daily_otp_cap = 5000, allow_students = true`);
  return { n, tenant: tenant!, host, db, pool, users, students };
}

/* ------------------------------------------------------------------ HTTP */

export interface CallOpts {
  center?: Center;
  /** raw Host header (default the center's) */
  host?: string;
  body?: unknown;
  token?: string | null;
  /** the cookie header value (`ecms_prt=…`) */
  cookie?: string | null;
  /** X-ECMS: 1 (default true) */
  ecms?: boolean;
  origin?: string;
  ip?: string;
  lang?: 'ar' | 'en';
  userAgent?: string;
}

export interface Res<T = Record<string, unknown>> {
  status: number;
  body: T;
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

export const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 14; SM-A546E) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Mobile Safari/537.36';
export const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';

/** The value of a cookie from Set-Cookie lines ('' when cleared). */
export const cookieValue = (setCookie: string[], name = 'ecms_prt'): string | null => {
  const line = setCookie.find((c) => c.startsWith(`${name}=`));
  return line ? decodeURIComponent(line.slice(name.length + 1).split(';')[0]!) : null;
};

export interface World {
  up: boolean;
  c1: Center;
  c2: Center;
  resolver: FakeResolver;
  app: NestExpressApplication;
  call<T = Record<string, unknown>>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  staffToken(center: Center, user: UserKey): Promise<string>;
  portalTokens: InstanceType<typeof PortalTokens>;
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
  const c1 = await mkCenter(1);
  const c2 = await mkCenter(2);
  await putSetting('portal', { allCenters: true, tenantIds: [] }, platformDb());
  await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, portalPerCenterDaily: 5000 } }, platformDb());
  await saveOdooCredentials({ publicKey: `pk_ecms_${'a6a6'.repeat(8)}`, secret: 'fake-odoo-secret-value-a6a6a6a6a6', callbackSecret: null }, platformDb());
  setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
  setOtpDeliveryModeForTests('log');
  setPortalRequestFloorForTests(0);

  const resolver = new FakeResolver();
  const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
  const staffTokens = new TokenService(jwt);
  let app: NestExpressApplication | null = null;
  let port = 0;
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [TenancyModule, AuthModule, PortalModule],
      providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
    }).overrideProvider(PORTAL_ACCESS_RESOLVER).useValue(resolver).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: opts.logLevels ?? ['error', 'warn'] }));
    // Nest's testing module installs a TestingLogger that prints errors only: a spec asking for log levels gets a real
    // console logger with exactly those (the production-mode log spec must see every line it scans)
    if (opts.logLevels) app.useLogger(new ConsoleLogger({ logLevels: opts.logLevels }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  };
  await boot();

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = {
      host: o.host ?? (o.center ?? c1).host, 'accept-language': o.lang ?? 'ar', 'x-forwarded-for': o.ip ?? freshIp(), 'user-agent': o.userAgent ?? ANDROID_CHROME,
    };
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
          resolve({ status: res.statusCode ?? 0, body: body as T, headers: res.headers, setCookie: Array.isArray(sc) ? sc : sc ? [sc] : [], ms: performance.now() - started });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  return {
    up: true, c1, c2, resolver, call,
    get app() {
      return app!;
    },
    staffToken: (center, user) => staffTokens.signAccess(center.users[user], 0, `t:${center.tenant.id}`),
    portalTokens: new PortalTokens(jwt),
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
      // in parallel: a freshly migrated database's autovacuum worker can hold a FORCE drop for seconds (dropDb retries)
      await Promise.all([c1.tenant.dbName, c2.tenant.dbName, PLATFORM_TEST_DB].map(dropDb));
      odoo.server.closeAllConnections();
      await new Promise<void>((r) => odoo.server.close(() => r()));
    },
  };
}

/** A center's privacy notice is accepted for this phone's identity (data calls pass the notice step). */
export const acceptNotice = (c: Center, phone: string) =>
  c.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}, accepted_at = now() where phone_e164 = ${phone}`);

/* ------------------------------------------------------------------ flows */

const { lastLoggedOtp } = await import('../../../src/commerce/otp/otp-delivery.js');
export { lastLoggedOtp };

export interface SignedIn {
  status: number;
  body: Record<string, unknown> & { accessToken?: string; code?: string };
  /** the refresh cookie's value */
  refresh: string | null;
  setCookie: string[];
  access: string;
}

export const API_REQUEST = '/api/portal/auth/request';
export const API_VERIFY = '/api/portal/auth/verify';
export const API_REFRESH = '/api/portal/auth/refresh';
export const API_LOGOUT = '/api/portal/auth/logout';
export const API_LINK = '/api/portal/auth/link';

/** request + the logged code + verify, for a LINKED phone. */
export async function otpSignIn(w: World, c: Center, phone: string, o: CallOpts = {}): Promise<SignedIn> {
  const r = await w.call<{ challengeId: string }>('POST', API_REQUEST, { ...o, center: c, body: { phone } });
  if (r.status !== 200) throw new Error(`request answered ${r.status} ${JSON.stringify(r.body)}`);
  const code = lastLoggedOtp(phone);
  const v = await w.call<SignedIn['body']>('POST', API_VERIFY, { ...o, center: c, body: { challengeId: r.body.challengeId, phone, code } });
  return { status: v.status, body: v.body, refresh: cookieValue(v.setCookie), setCookie: v.setCookie, access: String(v.body.accessToken ?? '') };
}

/** A staff login link for (student, phone): its token. */
export async function issueLink(w: World, c: Center, studentId: number, phone: string, by: UserKey = 'secretary'): Promise<{ status: number; token: string; body: Record<string, unknown> }> {
  const r = await w.call('POST', '/api/portal-admin/links', { center: c, token: await w.staffToken(c, by), body: { studentId, phone } });
  const url = String(r.body['url'] ?? '');
  return { status: r.status, token: decodeURIComponent(url.split('#t=')[1] ?? ''), body: r.body };
}

/** Issue + redeem a login link. */
export async function linkSignIn(w: World, c: Center, studentId: number, phone: string, o: CallOpts = {}): Promise<SignedIn> {
  const l = await issueLink(w, c, studentId, phone);
  if (l.status !== 200) throw new Error(`link answered ${l.status} ${JSON.stringify(l.body)}`);
  const v = await w.call<SignedIn['body']>('POST', API_LINK, { ...o, center: c, body: { token: l.token } });
  return { status: v.status, body: v.body, refresh: cookieValue(v.setCookie), setCookie: v.setCookie, access: String(v.body.accessToken ?? '') };
}

/** Forget every OTP challenge and sign-in attempt (a clean slate for the per-phone / per-ip counters). */
export async function resetCounters(w: World): Promise<void> {
  await platformDb().execute(sql`delete from otp_challenges`);
  for (const c of [w.c1, w.c2]) await c.db.execute(sql`delete from portal_auth_attempts`);
}

export const prtCookie = (value: string | null): string | null => (value ? `ecms_prt=${encodeURIComponent(value)}` : null);

/**
 * `n` WRONG codes for a phone on real challenges of center `c` (5 per challenge: what counts toward a phone's lock), all
 * from ONE address (`o.ip`, else a fresh one) — the lock is per (phone, address) since the Phase 4 final follow-up (Q2);
 * returns that address. Each challenge's creation is aged past a day right away, so the send limits never get in the way.
 */
export async function wrongCodes(w: World, phone: string, n: number, o: { center?: Center; ip?: string } = {}): Promise<string> {
  const ip = o.ip ?? freshIp();
  for (let left = n; left > 0;) {
    const r = await w.call<{ challengeId: string; code?: string }>('POST', API_REQUEST, { center: o.center, body: { phone }, ip });
    if (r.status !== 200) throw new Error(`request answered ${r.status} ${JSON.stringify(r.body)}`);
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
    const known = lastLoggedOtp(phone);
    const wrong = known === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5 && left > 0; i++, left--) {
      await w.call('POST', API_VERIFY, { center: o.center, body: { challengeId: r.body.challengeId, phone, code: wrong }, ip });
    }
  }
  return ip;
}
