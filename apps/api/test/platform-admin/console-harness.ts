/**
 * The platform console over real HTTP for the A3 specs: a throw-away platform database (platform-test-db.ts, migrated
 * with the real migrations; never the shared ecms_platform), the Nest modules the console needs (tenancy, auth, the
 * generic engine, the platform and console modules) on 127.0.0.1:<random>, and one staff member per role with a
 * signed-in access token. Import this module FIRST in a spec (it points PLATFORM_DB at the test database).
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../platform/platform-test-db.js';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { eq } from 'drizzle-orm';
import { PLATFORM_ROLES, type PlatformRole } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { hashPassword } from '../../src/auth/password.js';
import { TokenService } from '../../src/auth/token.service.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins } from '../../src/db/platform.schema.js';
import { PlatformConsoleModule } from '../../src/platform/console.module.js';
import { PlatformModule } from '../../src/platform/platform.module.js';
import { RegistryModule } from '../../src/registry/registry.module.js';

export const PLATFORM = 'ecms.localhost';

export interface Res<T = unknown> {
  status: number;
  raw: string;
  body: T;
  headers: IncomingHttpHeaders;
}

export interface CallOpts {
  token?: string;
  body?: unknown;
  host?: string;
  /** client ip behind the loopback proxy (the throttle key is host + ip) */
  ip?: string;
}

export interface StaffMember {
  id: number;
  role: PlatformRole;
  email: string;
  password: string;
  token: string;
}

export interface ConsoleHarness {
  app: NestExpressApplication;
  call<T = unknown>(method: string, path: string, opts?: CallOpts): Promise<Res<T>>;
  /** one active member per role, each with a valid access token */
  staff: Record<PlatformRole, StaffMember>;
  /** another member (role chosen) with a token; `tokenFor` re-signs after a token-version change */
  addStaff(role: PlatformRole, tag: string): Promise<StaffMember>;
  tokenFor(id: number, audience?: string): Promise<string>;
  close(): Promise<void>;
}

const suffix = Date.now().toString(36);
let ipSeq = 0;

/** null when the local Postgres is not reachable (the specs skip). */
export async function startConsole(): Promise<ConsoleHarness | null> {
  if (!(await createTestPlatformDb())) return null;
  const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule, RegistryModule, PlatformModule, PlatformConsoleModule] }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error', 'warn'] }));
  await app.listen(0, '127.0.0.1');
  const port = (app.getHttpServer().address() as AddressInfo).port;
  const tokens = app.get(TokenService);

  const call = <T>(method: string, path: string, opts: CallOpts = {}): Promise<Res<T>> => {
    const payload = opts.body === undefined ? undefined : JSON.stringify(opts.body);
    const headers: Record<string, string> = { host: opts.host ?? PLATFORM, 'accept-language': 'ar', 'x-ecms': '1', 'x-forwarded-for': opts.ip ?? `10.88.${Math.floor(++ipSeq / 250) % 250}.${(ipSeq % 250) + 1}` };
    if (payload) headers['content-type'] = 'application/json';
    if (opts.token) headers.authorization = `Bearer ${opts.token}`;
    return new Promise((resolve, reject) => {
      const req = httpRequest({ host: '127.0.0.1', port, method, path, headers }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c: string) => (raw += c));
        res.on('end', () => {
          let body: unknown = null;
          try {
            body = raw ? JSON.parse(raw) : null;
          } catch {
            body = raw;
          }
          resolve({ status: res.statusCode ?? 0, raw, body: body as T, headers: res.headers });
        });
      });
      req.on('error', reject);
      if (payload) req.write(payload);
      req.end();
    });
  };

  const tokenFor = async (id: number, audience = 'platform'): Promise<string> => {
    const [a] = await platformDb().select({ v: platformAdmins.tokenVersion }).from(platformAdmins).where(eq(platformAdmins.id, id));
    return tokens.signAccess(id, a!.v, audience);
  };

  const addStaff = async (role: PlatformRole, tag: string): Promise<StaffMember> => {
    const email = `a3-${tag}-${suffix}@test.local`;
    const password = `Pw-${tag}-${suffix}`;
    const [row] = await platformDb().insert(platformAdmins).values({ name: `A3 ${tag}`, email, role, passwordHash: await hashPassword(password) }).returning({ id: platformAdmins.id });
    return { id: row!.id, role, email, password, token: await tokenFor(row!.id) };
  };

  const staff = {} as Record<PlatformRole, StaffMember>;
  for (const role of PLATFORM_ROLES) staff[role] = await addStaff(role, role);

  return {
    app, call, staff, addStaff, tokenFor,
    async close() {
      await app.close();
      await dropTestPlatformDb();
    },
  };
}
