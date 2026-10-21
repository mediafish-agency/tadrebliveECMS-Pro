/**
 * The «التعلّم» authoring and quiz specs' world (L-A3 / L-Q1): the portal specs' throw-away platform + center databases
 * (../portal/fixtures.ts: the latest migrations, every seeded role, staff users of each role, a student and a guardian
 * identity), plus two teachers (A: the `teacher` user's, B: a second teacher user's), an assistant, an HTTP app with the
 * REAL global guards (AuthModule) and the modules under test, and helpers to switch the platform setting `learning`.
 * Import ../portal/fixtures.js FIRST in a spec (it points PLATFORM_DB at the throw-away database), then this module.
 *
 * The middleware builds the request context like TenancyMiddleware does (center 1 on host `a`, center 2 on host `b`), and
 * spreads the requests over source addresses (`x-forwarded-for`; trust proxy = loopback) so the per-IP throttler of a
 * long spec never trips.
 */
import { openPortalWorld, tenantRecord, type PortalWorld } from '../portal/fixtures.js';
import type { AddressInfo } from 'node:net';
import { Global, Module, type DynamicModule, type Provider, type Type } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { DEFAULT_PLATFORM_SETTINGS, LEARNING_PRIVACY_NOTICE, PORTAL_PRIVACY_NOTICE } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { TokenService } from '../../src/auth/token.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { als, runWithContext, type AuthUser, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { PortalTokens } from '../../src/portal/portal-token.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import type { TenantRecord } from '../../src/db/types.js';

export interface LearnWorld extends PortalWorld {
  /** teachers rows: A = the `teacher` user's, B = `teacherB`'s */
  teacherA: number;
  teacherB: number;
  /** a second teacher user (teacher B) and an assistant (quiz:grade only) */
  teacherB_user: number;
  assistant: number;
  /** center 1's record (mutable: a spec sets `limits` on it) */
  tenant: TenantRecord;
  subjectId: number;
  gradeId: number;
}

const insertId = async (w: PortalWorld, q: ReturnType<typeof sql>): Promise<number> => ((await w.db.execute(q)).rows[0] as { id: number }).id;

export async function openLearnWorld(): Promise<LearnWorld> {
  const w = await openPortalWorld();
  if (!w.up) return w as LearnWorld;
  const teacherA = await insertId(w, sql`insert into teachers (code, name_ar) values ('T001', 'أحمد سمير') returning id`);
  const teacherB = await insertId(w, sql`insert into teachers (code, name_ar) values ('T002', 'منى خالد') returning id`);
  await w.db.execute(sql`update users set teacher_id = ${teacherA} where id = ${w.users.teacher}`);
  const teacherB_user = await insertId(w, sql`insert into users (name, login, password_hash, teacher_id) values ('teacherB', ${`teacherb-${Date.now()}`}, 'x', ${teacherB}) returning id`);
  await w.db.execute(sql`insert into user_roles (user_id, role_id) select ${teacherB_user}, id from roles where key = 'teacher'`);
  const assistant = await insertId(w, sql`insert into users (name, login, password_hash) values ('assistant', ${`assistant-${Date.now()}`}, 'x') returning id`);
  await w.db.execute(sql`insert into user_roles (user_id, role_id) select ${assistant}, id from roles where key = 'assistant'`);
  const subjectId = await insertId(w, sql`insert into subjects (code, name_ar, name_en) values ('PHY', 'الفيزياء', 'Physics') returning id`);
  const gradeId = await insertId(w, sql`insert into grades (stage, level, name_ar, name_en, sequence) values ('secondary', 3, 'الصف الثالث الثانوي', 'Secondary 3', 33) returning id`);
  return { ...w, teacherA, teacherB, teacherB_user, assistant, tenant: { ...tenantRecord(1), limits: {} } as TenantRecord, subjectId, gradeId };
}

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

export interface CallResult {
  status: number;
  code: string | null;
  json: Record<string, unknown> | null;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  body: any;
  text: string;
  headers: Headers;
}

export interface LearnApp {
  app: NestExpressApplication;
  base: string;
  call(method: string, path: string, o?: { host?: 'a' | 'b'; token?: string | Promise<string>; body?: unknown; raw?: Buffer | string; headers?: Record<string, string>; form?: FormData }): Promise<CallResult>;
  staff(userId: number, tenantId?: number): Promise<string>;
  close(): Promise<void>;
}

let ipSeq = 0;

/** The app: AuthModule's real guards + `imports`; center 1 on host `a`, center 2 on host `b`. */
export async function startLearnApp(world: LearnWorld, o: { imports: (Type<unknown> | DynamicModule)[]; providers?: Provider[]; overrides?: { token: unknown; value: unknown }[] }): Promise<LearnApp> {
  let builder = Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, ...o.imports],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }, ...(o.providers ?? [])],
  });
  for (const ov of o.overrides ?? []) builder = builder.overrideProvider(ov.token).useValue(ov.value);
  const moduleRef = await builder.compile();
  const app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false }));
  const other = { ...tenantRecord(2), limits: {} } as TenantRecord;
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = req.header('x-test-host') ?? 'a';
    const c: ReqCtx = {
      kind: 'tenant', tenant: h === 'b' ? other : world.tenant, db: world.db, platformDb: platformDb(), lang: (req.header('x-test-lang') as 'ar' | 'en' | undefined) ?? 'ar',
      host: `p4c${h === 'b' ? 2 : 1}.ecms.localhost`, ip: req.ip,
    };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const tokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));
  return {
    app, base,
    staff: (userId, tenantId = 1) => tokens.signAccess(userId, 0, `t:${tenantId}`),
    async call(method, path, c = {}) {
      const headers: Record<string, string> = { 'x-test-host': c.host ?? 'a', 'x-forwarded-for': `198.51.100.${(ipSeq++ % 250) + 1}`, ...(c.headers ?? {}) };
      if (c.token) headers['authorization'] = `Bearer ${await c.token}`;
      let body: RequestInit['body'] | undefined;
      if (c.form) body = c.form;
      else if (c.raw !== undefined) body = c.raw;
      else if (c.body !== undefined) {
        headers['content-type'] = 'application/json';
        body = JSON.stringify(c.body);
      }
      const res = await fetch(base + path, { method, headers, body });
      const text = await res.text();
      let json: Record<string, unknown> | null = null;
      if ((res.headers.get('content-type') ?? '').includes('json') && text) json = JSON.parse(text) as Record<string, unknown>;
      return { status: res.status, code: (json?.['code'] as string | undefined) ?? null, json, body: json, text, headers: res.headers };
    },
    close: () => app.close(),
  };
}

/** The platform setting `learning`: listed (available), video, and lrn_settings.enabled (with the owner's addendum). */
export async function setLearning(world: LearnWorld, s: { listed: boolean; video?: boolean; enabled?: boolean }): Promise<void> {
  await putSetting('learning', {
    ...DEFAULT_PLATFORM_SETTINGS.learning, tenantIds: s.listed ? [1] : [], video: { allCenters: false, tenantIds: s.video ? [1] : [] },
  }, platformDb());
  await world.db.execute(s.enabled
    ? sql`update lrn_settings set processor_notice_version = 1, processor_notice_accepted_at = now(), enabled = true`
    : sql`update lrn_settings set enabled = false`);
}

/** The portal open for center 1 (the learner routes need it). */
export async function setPortal(world: LearnWorld, open: boolean): Promise<void> {
  await putSetting('portal', { allCenters: false, tenantIds: open ? [1] : [] }, platformDb());
  await world.db.execute(open ? sql`update portal_settings set processor_notice_version = 1, enabled = true` : sql`update portal_settings set enabled = false`);
}

/** Run `fn` as a staff user of center 1 (service-level specs). */
export function asStaff<T>(world: LearnWorld, user: Partial<AuthUser> & { id: number }, fn: () => Promise<T>, learning?: ReqCtx['learning']): Promise<T> {
  const c: ReqCtx = {
    kind: 'tenant', tenant: world.tenant, db: world.db, platformDb: platformDb(), lang: 'ar', host: 'p4c1.ecms.localhost',
    user: { name: 'x', kind: 'tenant', isOwner: false, roles: [], perms: new Set(['*']), teacherId: null, tokenVersion: 0, ...user },
    ...(learning ? { learning } : {}),
  };
  return runWithContext(c, fn);
}

/** A minimal valid content document with `text`, optionally a formula and an image. */
export function doc(text: string, o: { latex?: string; ce?: string; imageId?: number } = {}): Record<string, unknown> {
  const inline: unknown[] = [{ type: 'text', text }];
  if (o.latex) inline.push({ type: 'inlineMath', attrs: { latex: o.latex } });
  if (o.ce) inline.push({ type: 'chem', attrs: { ce: o.ce } });
  const content: unknown[] = [{ type: 'paragraph', content: inline }];
  if (o.imageId) content.push({ type: 'image', attrs: { mediaId: o.imageId, alt: 'شكل توضيحي', width: 50 } });
  return { type: 'doc', schemaVersion: 1, content };
}

/* ------------------------------------------------------------------ the study scope (L-A2's, real since p9-int) */

/**
 * The REAL study scope (L-A2: PortalAuthGuard → identityReach → PortalAccessService.scopesFor, the §3.3 table) for the
 * world's identity: it is the guardian's phone (PHONE) of the world's student, and a guardian studies while
 * lrn_settings.guardians_can_study (and the portal's allow_guardians, on by default). Until the integration the specs
 * simulated learnerIds with an interceptor; they now run on the real resolver and guard (docs/CONTRACTS.md «Phase 9 —
 * integration»). `false` takes the student out of the study scope (the guardian still follows them).
 */
export async function guardianStudies(world: LearnWorld, on = true): Promise<void> {
  await world.db.execute(sql`update lrn_settings set guardians_can_study = ${on} where id = 1`);
}

/** A live portal session of `identityId` (both notices accepted) → its access token. */
export async function portalToken(world: LearnWorld, identityId: number, family: string): Promise<string> {
  await world.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}, learning_notice_version = ${LEARNING_PRIVACY_NOTICE.version}, learning_notice_at = now() where id = ${identityId}`);
  await world.db.execute(sql`insert into portal_sessions (identity_id, token_hash, family_id, expires_at) values (${identityId}, ${`h-${family}`}, ${family}, now() + interval '60 days') on conflict do nothing`);
  return new PortalTokens(new JwtService({ secret: process.env['JWT_SECRET'] })).sign(1, { identityId, tokenVersion: 0, familyId: family });
}
