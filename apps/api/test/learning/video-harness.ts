/**
 * The protected-video specs' world (L-V1): the learning world (authoring-harness.ts: the throw-away platform + center
 * databases, the roles, teachers, a student and a guardian identity), the platform `tenants` rows of centers 1 and 2
 * (learning_jobs' foreign key; the worker's centerRecord()), the fake S3 + CDN as the learning bucket (video-store.ts and
 * L-A3's upload store), the center connection of the worker's calls (centers.ts), and an HTTP app with the REAL global
 * guards whose requests come on center 1 (`a`), center 2 (`b`) or the CONSOLE host (`platform`: the worker's routes).
 * Import ./video-env.js FIRST in a spec, then ../portal/fixtures.js, then this module.
 */
import { TENANT_DB, tenantRecord } from '../portal/fixtures.js';
import type { AddressInfo } from 'node:net';
import { Global, Module, type DynamicModule, type Provider, type Type } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { SpacesLearnStore, setLearnStoreForTests } from '../../src/core/storage/learn-store.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import type { TenantRecord } from '../../src/db/types.js';
import { setVideoCenterDbForTests } from '../../src/learning/video/centers.js';
import { setVideoStoreForTests } from '../../src/learning/video/video-store.js';
import { PortalTokens } from '../../src/portal/portal-token.js';
import { startFakeS3, type FakeS3Servers } from '../fakes/fake-s3.js';
import type { LearnWorld } from './authoring-harness.js';
import { VIDEO_WORKER_TOKEN } from './video-env.js';

export const LEARN_BUCKET = 'ecms-learn';

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

/** The platform rows of the two test centers (same database: center 2 only carries another audience). */
export async function insertTenantRows(): Promise<void> {
  for (const id of [1, 2]) {
    const t = tenantRecord(id);
    await platformDb().execute(sql`insert into tenants (id, slug, name_ar, name_en, status, db_name) overriding system value
      values (${id}, ${t.slug}, ${t.nameAr}, ${t.nameEn}, 'active', ${id === 1 ? TENANT_DB : `${TENANT_DB}_other`}) on conflict (id) do nothing`);
  }
}

/** The fake bucket + CDN as the learning store (uploads) and the video store (the worker's URLs, the playlists). */
export async function startVideoBucket(): Promise<FakeS3Servers> {
  const s3 = await startFakeS3(0, 0);
  s3.fake.env.bucket = LEARN_BUCKET;
  const bucket = { endpoint: s3.endpoint, region: s3.fake.env.region, bucket: LEARN_BUCKET, key: s3.fake.env.key, secret: s3.fake.env.secret };
  setLearnStoreForTests(new SpacesLearnStore(bucket));
  setVideoStoreForTests({ bucket, cdnBase: s3.cdnBase });
  return s3;
}

export function stopVideoBucket(): void {
  setLearnStoreForTests(null);
  setVideoStoreForTests(undefined);
}

export interface Res {
  status: number;
  code: string | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
  bytes: Buffer;
  headers: Headers;
}

export interface VideoApp {
  app: NestExpressApplication;
  base: string;
  call(method: string, path: string, o?: { host?: 'a' | 'b' | 'platform'; token?: string | Promise<string>; body?: unknown; headers?: Record<string, string>; ip?: string }): Promise<Res>;
  staff(userId: number, tenantId?: number): Promise<string>;
  portal(identityId: number, familyId: string, tenantId?: number): Promise<string>;
  /** a worker call on the console host with the configured token */
  worker(method: string, path: string, body?: unknown, o?: { token?: string; header?: string }): Promise<Res>;
  close(): Promise<void>;
}

let ipSeq = 0;

export async function startVideoApp(world: LearnWorld, o: { imports: (Type<unknown> | DynamicModule)[]; providers?: Provider[] }): Promise<VideoApp> {
  setVideoCenterDbForTests((t) => (t.id === 1 || t.id === 2 ? world.db : null));
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, ...o.imports],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }, ...(o.providers ?? [])],
  }).compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  const other = { ...tenantRecord(2), limits: {} } as TenantRecord;
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = req.header('x-test-host') ?? 'a';
    const c: ReqCtx = h === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'admin.ecms.localhost', ip: req.header('x-test-ip') ?? req.ip, surface: 'console' }
      : {
        kind: 'tenant', tenant: h === 'b' ? other : world.tenant, db: world.db, platformDb: platformDb(), lang: (req.header('x-test-lang') as 'ar' | 'en' | undefined) ?? 'ar',
        host: `p4c${h === 'b' ? 2 : 1}.ecms.localhost`, ip: req.ip,
      };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  const portalTokens = app.get(PortalTokens);
  const call: VideoApp['call'] = async (method, path, c = {}) => {
    const headers: Record<string, string> = { 'x-test-host': c.host ?? 'a', 'x-forwarded-for': `198.51.100.${(ipSeq++ % 250) + 1}`, ...(c.headers ?? {}) };
    if (c.ip) headers['x-test-ip'] = c.ip;
    if (c.token) headers['authorization'] = `Bearer ${await c.token}`;
    let body: string | undefined;
    if (c.body !== undefined) {
      headers['content-type'] = 'application/json';
      body = JSON.stringify(c.body);
    }
    const res = await fetch(base + path, { method, headers, body });
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = bytes.toString('utf8');
    let json: Record<string, unknown> | null = null;
    if ((res.headers.get('content-type') ?? '').includes('json') && text) json = JSON.parse(text) as Record<string, unknown>;
    return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, body: json, text, bytes, headers: res.headers };
  };
  return {
    app, base, call,
    staff: (userId, tenantId = 1) => tokens.signAccess(userId, 0, `t:${tenantId}`),
    portal: (identityId, familyId, tenantId = 1) => portalTokens.sign(tenantId, { identityId, tokenVersion: 0, familyId }),
    worker: (method, path, body, w = {}) => call(method, path, {
      host: 'platform', body, headers: { authorization: `Bearer ${w.token ?? VIDEO_WORKER_TOKEN}`, 'x-ecms-worker': w.header ?? 'vps1/1.0.0' },
    }),
    close: async () => {
      setVideoCenterDbForTests(null);
      await app.close();
    },
  };
}
