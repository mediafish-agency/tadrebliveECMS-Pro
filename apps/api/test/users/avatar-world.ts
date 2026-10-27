/**
 * «الصورة الشخصية» specs' world (real local Postgres, docker :5433): a throw-away PLATFORM database
 * `ecms_platform_av_<run>` (PLATFORM_DB points at it before anything reads env()) and a throw-away CENTER database
 * `ecms_t_av<run>` migrated with the real migrations (0021 included), the seeded roles and the staff below; the public
 * media written under a temporary FILES_DIR (MEDIA_STORAGE=local); an HTTP app with the real global guards (AuthModule:
 * route kind → throttler → JWT → … → subscription access → permissions), the real UsersModule (the avatar controllers and
 * hooks) and RegistryModule (the engine's renames, deletes and many2one avatars), configureApp(). A test middleware
 * builds the request context: center 1 (`x-test-access`: full | read_only | billing_only), or the PLATFORM host
 * (`x-test-host: platform`). Import this module FIRST in a spec. end() drops everything.
 *
 * Staff: owner, owner2 (both is_owner + the owner role), admin, secretary (no user:update), teacher (linked to teacher
 * t1), kiosk (the kiosk role only).
 */
import '../core/test-env.js';
import { mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import { PORTAL_PROCESSOR_NOTICE, SEEDED_ROLES } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { setFilesRootForTests } from '../../src/core/media/storage.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { migrateDb } from '../../src/db/migrator.js';
import { closePlatformDb, platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import * as tenantSchema from '../../src/db/tenant.schema.js';
import type { TenantDb, TenantRecord } from '../../src/db/types.js';
import { pgArray } from '../../src/modules/billing/sql.js';
import { UsersModule } from '../../src/modules/users/users.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';

/** the database CREATE / DROP go through (read before PLATFORM_DB is pointed at the throw-away one) */
const ADMIN_DB = process.env.PLATFORM_DB ?? 'ecms_platform';
export const RUN = `${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
export const PLATFORM_DB = `ecms_platform_av_${RUN}`;
export const TENANT_DB = `ecms_t_av${RUN}`;
process.env.PLATFORM_DB = PLATFORM_DB;
process.env.PUBLIC_IP ??= '203.0.113.7';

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

export const TENANT_ID = 1;
export const tenantRecord = (access: 'full' | 'read_only' | 'billing_only' = 'full'): TenantRecord => ({
  id: TENANT_ID, slug: 'avc1', nameAr: 'مركز الصور', nameEn: 'Avatar center', dbName: TENANT_DB, status: 'active', access,
} as unknown as TenantRecord);

export type StaffKey = 'owner' | 'owner2' | 'admin' | 'secretary' | 'teacher' | 'kiosk';

export interface CallResult {
  status: number;
  code: string | null;
  json: Record<string, unknown> | null;
  body: unknown;
}

export interface CallOpts {
  token?: string;
  body?: unknown;
  /** multipart parts: field → bytes (sent as `<field>.webp`, image/webp) */
  files?: Record<string, Buffer>;
  /** extra multipart text fields */
  fields?: Record<string, string>;
  access?: 'full' | 'read_only' | 'billing_only';
  host?: 'center' | 'platform';
}

export interface World {
  up: boolean;
  db: TenantDb;
  pool: pg.Pool;
  users: Record<StaffKey, number>;
  teacherId: number;
  /** a second teacher (a relink) */
  teacher2Id: number;
  /** the temporary FILES_DIR */
  files: string;
  staff(user: StaffKey): Promise<string>;
  call(method: string, path: string, o?: CallOpts): Promise<CallResult>;
  /** every stored avatar file (relative to FILES_DIR), sorted */
  stored(): string[];
  /** the platform's availability + the center's switch */
  setPortal(available: boolean, enabled: boolean): Promise<void>;
  end(): Promise<void>;
}

/** What the global TenancyModule provides, without its middleware (the test builds the context itself). */
@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

const id = (r: { rows: unknown[] }) => (r.rows[0] as { id: number }).id;

let ipSeq = 0;
/** A client address of its own per call (198.18.0.0/15, the benchmarking range): the per-address throttles never bite. */
const freshIp = (): string => {
  ipSeq++;
  return `198.18.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

function walk(dir: string, root: string): string[] {
  let out: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(dir);
  } catch {
    return out;
  }
  for (const n of names) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out = out.concat(walk(p, root));
    else out.push(relative(root, p));
  }
  return out;
}

export async function openWorld(): Promise<World> {
  try {
    await admin(async (c) => {
      await c.query(`CREATE DATABASE ${c.escapeIdentifier(PLATFORM_DB)}`);
      await c.query(`CREATE DATABASE ${c.escapeIdentifier(TENANT_DB)} TEMPLATE template0 ENCODING 'UTF8' LOCALE_PROVIDER builtin BUILTIN_LOCALE 'C.UTF-8'`);
    });
  } catch {
    return { up: false } as World;
  }
  await migrateDb(PLATFORM_DB, 'platform');
  await migrateDb(TENANT_DB, 'tenant');
  const files = mkdtempSync(join(tmpdir(), 'ecms-avatars-'));
  setFilesRootForTests(files);
  const pool = new pg.Pool({ ...conn(TENANT_DB), max: 6 });
  pool.on('error', () => undefined);
  const db = drizzle({ client: pool, schema: tenantSchema, casing: 'snake_case' }) as TenantDb;
  await db.execute(sql`insert into center_settings (id, name_ar, name_en) values (1, 'مركز الصور', 'Avatar center') on conflict do nothing`);
  for (const r of SEEDED_ROLES) {
    await db.execute(sql`insert into roles (key, name_ar, name_en, permissions, is_system) values (${r.key}, ${r.nameAr}, ${r.nameEn}, ${pgArray(r.permissions)}::text[], true)`);
  }
  const teacherId = id(await db.execute(sql`insert into teachers (name_ar, name_en) values ('أ. سمير علي', 'Samir Ali') returning id`));
  const teacher2Id = id(await db.execute(sql`insert into teachers (name_ar) values ('د. منى حسن') returning id`));
  const users = {} as Record<StaffKey, number>;
  const roleOf: Record<StaffKey, string> = { owner: 'owner', owner2: 'owner', admin: 'admin', secretary: 'secretary', teacher: 'teacher', kiosk: 'kiosk' };
  for (const key of Object.keys(roleOf) as StaffKey[]) {
    const owner = roleOf[key] === 'owner';
    const uid = id(await db.execute(sql`insert into users (name, login, password_hash, is_owner, teacher_id)
      values (${`موظف ${key}`}, ${`${key}${RUN}`}, 'x', ${owner}, ${key === 'teacher' ? teacherId : null}) returning id`));
    await db.execute(sql`insert into user_roles (user_id, role_id) select ${uid}, id from roles where key = ${roleOf[key]}`);
    await db.execute(sql`insert into user_settings (user_id) values (${uid}) on conflict do nothing`);
    users[key] = uid;
  }

  const staffTokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, UsersModule, RegistryModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const access = (req.header('x-test-access') ?? 'full') as 'full' | 'read_only' | 'billing_only';
    const lang = req.header('accept-language') === 'en' ? 'en' : 'ar';
    const c: ReqCtx = req.header('x-test-host') === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang, host: 'ecms.localhost', ip: req.ip }
      : { kind: 'tenant', tenant: tenantRecord(access), db, platformDb: platformDb(), lang, host: 'avc1.ecms.localhost', ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;

  return {
    up: true, db, pool, users, teacherId, teacher2Id, files,
    staff: (user) => staffTokens.signAccess(users[user], 0, `t:${TENANT_ID}`),
    async call(method, path, o = {}) {
      const headers: Record<string, string> = { 'x-test-access': o.access ?? 'full', 'x-test-host': o.host ?? 'center', 'x-forwarded-for': freshIp() };
      if (o.token) headers['authorization'] = `Bearer ${o.token}`;
      let body: string | FormData | undefined;
      if (o.files || o.fields) {
        const form = new FormData();
        for (const [k, v] of Object.entries(o.fields ?? {})) form.append(k, v);
        for (const [k, v] of Object.entries(o.files ?? {})) form.append(k, new Blob([new Uint8Array(v)], { type: 'image/webp' }), `${k}.webp`);
        body = form;
      } else if (o.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(o.body);
      }
      const res = await fetch(base + path, { method, headers, body });
      const text = await res.text();
      const parsed = (res.headers.get('content-type') ?? '').includes('json') && text ? (JSON.parse(text) as unknown) : null;
      const json = parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
      return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, json, body: parsed };
    },
    stored: () => walk(join(files, `t${TENANT_ID}`, 'u'), files).sort(),
    async setPortal(available, enabled) {
      await putSetting('portal', { allCenters: false, tenantIds: available ? [TENANT_ID] : [] }, platformDb());
      await db.execute(enabled
        ? sql`update portal_settings set processor_notice_version = ${PORTAL_PROCESSOR_NOTICE.version}, enabled = true`
        : sql`update portal_settings set enabled = false`);
    },
    async end() {
      await app.close();
      setFilesRootForTests(null);
      rmSync(files, { recursive: true, force: true });
      await pool.end().catch(() => undefined);
      await closePlatformDb();
      await dropDb(TENANT_DB);
      await dropDb(PLATFORM_DB);
    },
  };
}
