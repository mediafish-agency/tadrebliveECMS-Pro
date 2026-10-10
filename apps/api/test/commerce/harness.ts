/**
 * Integration harness of the commerce specs: a throw-away platform DB (test/platform/platform-test-db.ts), the env the
 * commerce module needs (a random ECMS_SECRET_KEY; an Odoo URL placeholder — the in-process fake's real URL is set with
 * setOdooClientOptionsForTests), and a real Nest HTTP server with the production middleware and global guards
 * (TenancyModule, AuthModule, PlatformModule, RegistryModule, CommerceModule, and OnboardingModule — where the
 * handoff lands) on an ephemeral port, called with a Host
 * header like Caddy would. Centers provisioned by a spec are real tenant databases (`ecms_t_a1…`): dropAll() drops them
 * with the platform DB. Import this module FIRST in a spec.
 *
 * Every call comes from its own client address (X-Forwarded-For from loopback, which the app trusts like Caddy's), so
 * the per-ip limits of one test never leak into the next; a test of those limits passes `ip`. restart() replaces the
 * Nest app with a fresh one on the same databases — the in-memory throttles and caches are gone, the DB-counted limits
 * are not.
 */
import { TEST_PLATFORM_DB, createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { randomBytes } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';

process.env.ECMS_SECRET_KEY ??= randomBytes(32).toString('base64');
process.env.ODOO_API_URL ??= 'http://127.0.0.1:9/ecms/api/v1';
process.env.ECMS_INSTANCE_ID ??= 'test-a1';
process.env.DEV_WEB_PORT ??= '4300';

const { AuthModule } = await import('../../src/auth/auth.module.js');
const { hashPassword } = await import('../../src/auth/password.js');
const { TokenService } = await import('../../src/auth/token.service.js');
const { CommerceModule } = await import('../../src/commerce/commerce.module.js');
const { configureApp } = await import('../../src/core/http/app-setup.js');
const { TenancyModule } = await import('../../src/core/tenancy/tenancy.module.js');
const { platformDb, platformPool } = await import('../../src/db/platform-db.js');
const { platformAdmins, tenants } = await import('../../src/db/platform.schema.js');
const { tenantPools } = await import('../../src/db/tenant-pools.js');
const { PlatformModule } = await import('../../src/platform/platform.module.js');
const { RegistryModule } = await import('../../src/registry/registry.module.js');
const { OnboardingModule } = await import('../../src/modules/onboarding/onboarding.module.js');

export { TEST_PLATFORM_DB };
export const PLATFORM = 'ecms.localhost';
export const centerHost = (slug: string): string => `${slug}.ecms.localhost`;

export interface Res<T = unknown> {
  status: number;
  body: T;
  headers: Record<string, string | string[] | undefined>;
}

export interface CallOpts {
  host?: string;
  body?: unknown;
  token?: string | null;
  headers?: Record<string, string>;
  /** a urlencoded form body instead of JSON */
  form?: Record<string, string>;
  /** the client address (default: a fresh one per call) */
  ip?: string;
}

let ipSeq = 0;
/** A client address of its own (198.18.0.0/15, the benchmarking range). */
export const freshIp = (): string => {
  ipSeq++;
  return `198.18.${(ipSeq >> 8) & 255}.${ipSeq & 255}`;
};

export interface Harness {
  up: boolean;
  app: NestExpressApplication;
  call<T = unknown>(method: string, path: string, o?: CallOpts): Promise<Res<T>>;
  /** a platform admin's access token (aud `platform`) */
  adminToken(): Promise<{ id: number; token: string }>;
  /** an access token for a center user (aud `t:<tenantId>`) */
  centerToken(tenantId: number, userId: number): Promise<string>;
  tokens: InstanceType<typeof TokenService>;
  /** a new Nest app on the same databases (a process restart: in-memory state is gone) */
  restart(): Promise<void>;
  /** drop every center database the spec provisioned, close the app, drop the platform DB */
  dropAll(): Promise<void>;
}

/** Creates the platform DB and starts the app; `up: false` when the local Postgres is not reachable. */
export async function startHarness(): Promise<Harness> {
  const up = await createTestPlatformDb();
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  let app: NestExpressApplication | null = null;
  let port = 0;
  const boot = async () => {
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, PlatformModule, RegistryModule, CommerceModule, OnboardingModule] }).compile();
    app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] }));
    await app.listen(0, '127.0.0.1');
    port = (app.getHttpServer().address() as AddressInfo).port;
  };
  if (up) await boot();

  const call = <T>(method: string, path: string, o: CallOpts = {}): Promise<Res<T>> => {
    const payload = o.form ? new URLSearchParams(o.form).toString() : o.body === undefined ? undefined : JSON.stringify(o.body);
    const headers: Record<string, string> = { host: o.host ?? PLATFORM, 'accept-language': 'ar', 'x-forwarded-for': o.ip ?? freshIp(), ...(o.headers ?? {}) };
    if (payload) headers['content-type'] = o.form ? 'application/x-www-form-urlencoded' : 'application/json';
    if (o.token) headers['authorization'] = `Bearer ${o.token}`;
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let data = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (data += c));
        res.on('end', () => {
          let body: unknown = data;
          try {
            body = data ? JSON.parse(data) : null;
          } catch {
            /* not JSON */
          }
          resolve({ status: res.statusCode ?? 0, body: body as T, headers: res.headers });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  let admin: { id: number; token: string } | null = null;
  return {
    up,
    get app() {
      return app!;
    },
    call,
    tokens,
    async adminToken() {
      if (!admin) {
        const [a] = await platformDb().insert(platformAdmins).values({
          email: `a1-${Date.now().toString(36)}@test.local`, name: 'A1 admin', passwordHash: await hashPassword('Platform-pw-123'),
        }).returning();
        admin = { id: a!.id, token: await tokens.signAccess(a!.id, 0, 'platform') };
      }
      return admin;
    },
    centerToken: (tenantId, userId) => tokens.signAccess(userId, 0, `t:${tenantId}`),
    async restart() {
      await app?.close();
      await boot();
    },
    async dropAll() {
      if (!up) return;
      const rows = await platformDb().select({ dbName: tenants.dbName }).from(tenants);
      for (const t of rows) {
        await tenantPools().evictNow(t.dbName).catch(() => undefined);
        const client = await platformPool().connect();
        try {
          // an autovacuum worker busy on the freshly migrated center DB has no role FORCE may terminate (42501
          // "permission denied to terminate process"): it finishes within moments, so try again (platform-test-db.ts)
          for (let attempt = 1; ; attempt++) {
            try {
              await client.query(`DROP DATABASE IF EXISTS ${client.escapeIdentifier(t.dbName)} WITH (FORCE)`);
              break;
            } catch (e) {
              if ((e as { code?: string }).code !== '42501' || attempt >= 10) throw e;
              await new Promise((r) => setTimeout(r, 300 * attempt));
            }
          }
        } finally {
          client.release();
        }
      }
      await app?.close();
      await dropTestPlatformDb();
    },
  };
}

/** Poll until `fn` returns a truthy value (or fail after `ms`). */
export async function eventually<T>(fn: () => Promise<T | null | undefined | false>, ms = 60_000, every = 250): Promise<T> {
  const until = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > until) throw new Error('condition not met in time');
    await new Promise((r) => setTimeout(r, every));
  }
}

/** A unique slug of this run (center databases are named after it: `ecms_t_a1…`). */
let seq = 0;
export const runSlug = (tag: string): string => `a1${tag}${Date.now().toString(36)}${++seq}`.slice(0, 31);

export const tenantBySlug = async (slug: string) => (await platformDb().select().from(tenants).where(eq(tenants.slug, slug)).limit(1))[0] ?? null;
