/**
 * The WhatsApp gate and the wa-0 skeletons over HTTP (docs/CONTRACTS.md «Phase 5 — step 0 wa-0»), with the real global
 * guards (AuthModule: RouteKind → throttler → JwtAuthGuard → PortalAuthGuard → WaGateGuard → SubscriptionAccess →
 * Permissions), the real WhatsAppModule and configureApp(). The world is the portal specs' (../portal/fixtures.ts: a
 * throw-away platform + center DB at the latest migrations, every seeded role). A test middleware builds the request
 * context (center 1 full / read_only / billing_only, center 2, the platform host).
 *
 * The invariant first: with the platform setting `whatsapp` empty nothing exists — every /api/whatsapp/* is 404
 * wa_unavailable, every /api/chat/* 404 chat_disabled, the boot has no `whatsapp` and no `mediaBase`. Then the gate's
 * steps (available → the settings routes exist for whatsapp:manage; the inbox only once enabled + notice + chat_enabled,
 * and still while paused), the permissions (never a teacher, the front desk reads and replies, the notice is the
 * owner's), the access modes, the public webhook on any host, the one-click send's own guard, and the boot flags. Since
 * the integration every handler is the WP's real one: M1's REACHED, C1's CHAT_REACHED, M2's send / delivery answers.
 */
import { ADMIN_DB as _adminDb } from '../portal/admin-db.js';
import { openPortalWorld, tenantRecord } from '../portal/fixtures.js';
import type { AddressInfo } from 'node:net';
import { Global, Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, type TestContext } from 'vitest';
import { waAllLink, type BootResponse } from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { BootController } from '../../src/auth/boot.controller.js';
import { TokenService } from '../../src/auth/token.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { AllExceptionsFilter } from '../../src/core/http/all-exceptions.filter.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { als, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { TenantResolver } from '../../src/core/tenancy/tenant-resolver.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { TenantPools } from '../../src/db/tenant-pools.js';
import { WhatsAppModule } from '../../src/whatsapp/whatsapp.module.js';

void _adminDb;
const world = await openPortalWorld();

@Global()
@Module({ providers: [{ provide: TenantResolver, useValue: {} }, { provide: TenantPools, useValue: {} }], exports: [TenantResolver, TenantPools] })
class TestTenancyModule {}

let app: NestExpressApplication | undefined;
let base = '';
const need = (t: TestContext) => { if (!app) t.skip(); };
const staffTokens = new TokenService(new JwtService({ secret: process.env['JWT_SECRET'] }));

type Host = 'a' | 'b' | 'readonly' | 'locked' | 'platform';
async function call(method: string, path: string, o: { host?: Host; token?: string; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'x-test-host': o.host ?? 'a' };
  if (o.token) headers['authorization'] = `Bearer ${o.token}`;
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  const res = await fetch(base + path, { method, headers, body: o.body === undefined ? undefined : JSON.stringify(o.body) });
  const text = await res.text();
  const json = (res.headers.get('content-type') ?? '').includes('json') && text ? JSON.parse(text) as Record<string, unknown> : null;
  return { status: res.status, code: (json?.['code'] as string | undefined) ?? null };
}
const staff = (who: keyof typeof world.users, tenantId = 1) => staffTokens.signAccess(world.users[who], 0, `t:${tenantId}`);

const MANAGE: [string, string][] = [
  ['GET', '/api/whatsapp/settings'], ['PUT', '/api/whatsapp/settings'], ['DELETE', '/api/whatsapp/settings'], ['POST', '/api/whatsapp/settings/test'],
  ['POST', '/api/whatsapp/settings/webhook'], ['POST', '/api/whatsapp/settings/rotate-hook'], ['POST', '/api/whatsapp/settings/register'],
  ['POST', '/api/whatsapp/settings/accept-notice'], ['GET', '/api/whatsapp/templates'], ['POST', '/api/whatsapp/templates/submit'],
  ['POST', '/api/whatsapp/templates/sync'],
];
const CHAT: [string, string][] = [
  ['GET', '/api/chat/conversations'], ['GET', '/api/chat/conversations/1'], ['GET', '/api/chat/conversations/1/messages'],
  ['POST', '/api/chat/conversations/1/messages'], ['POST', '/api/chat/conversations/1/media'], ['PATCH', '/api/chat/conversations/1'],
  ['POST', '/api/chat/conversations/1/read'], ['POST', '/api/chat/start'], ['DELETE', '/api/chat/conversations/1'], ['GET', '/api/chat/templates'],
  ['GET', '/api/chat/media/1'], ['GET', '/api/chat/assignees'],
];

/** Valid bodies, so each route reaches its handler's own answer (the zod pipes run before the body). */
const BODIES: Record<string, unknown> = {
  'PUT /api/whatsapp/settings': { dailyCap: 500 }, 'POST /api/whatsapp/settings/test': {}, 'POST /api/whatsapp/settings/register': { pin: '123456' },
  'POST /api/whatsapp/settings/accept-notice': { version: 1 }, 'POST /api/chat/conversations/1/messages': { text: 'السلام عليكم', clientKey: 'k'.repeat(16) },
  'PATCH /api/chat/conversations/1': { status: 'closed' }, 'POST /api/chat/start': { studentId: 1, clientKey: 'k'.repeat(16) },
};
const body = (m: string, p: string) => BODIES[`${m} ${p}`];
/** M1 implemented /api/whatsapp/*: the handler was reached = an answer of its own (no credentials yet: 409 wa_not_configured), never the gate's 404 or a 403. */
const REACHED = [200, 204, 409];
/**
 * C1 implemented /api/chat/*: each handler's own answer (conversation 1 and media 1 do not exist; the upload carries no
 * multipart body; no `contact` template is approved) — never the gate's 404 chat_disabled, a 403 or a 501.
 */
const CHAT_REACHED: Record<string, { status: number; code: string | null }> = {
  'GET /api/chat/conversations': { status: 200, code: null }, 'GET /api/chat/conversations/1': { status: 404, code: 'chat_not_found' },
  'GET /api/chat/conversations/1/messages': { status: 404, code: 'chat_not_found' }, 'POST /api/chat/conversations/1/messages': { status: 404, code: 'chat_not_found' },
  'POST /api/chat/conversations/1/media': { status: 422, code: 'validation' }, 'PATCH /api/chat/conversations/1': { status: 404, code: 'chat_not_found' },
  'POST /api/chat/conversations/1/read': { status: 404, code: 'chat_not_found' }, 'POST /api/chat/start': { status: 409, code: 'wa_template_not_approved' },
  'DELETE /api/chat/conversations/1': { status: 404, code: 'chat_not_found' }, 'GET /api/chat/templates': { status: 200, code: null },
  'GET /api/chat/media/1': { status: 404, code: 'chat_media_not_found' }, 'GET /api/chat/assignees': { status: 200, code: null },
};

const setWhatsapp = async (listed: boolean, s: { enabled?: boolean; chat?: boolean; paused?: boolean } = {}) => {
  await putSetting('whatsapp', { allCenters: false, tenantIds: listed ? [1] : [] }, platformDb());
  await world.db.execute(s.enabled
    ? sql`update wa_settings set notice_version = 1, token_enc = 'v1.test', phone_number_id = '1234567890', enabled = true,
        chat_enabled = ${s.chat === true}, paused_reason = ${s.paused ? 'token_invalid' : null}`
    : sql`update wa_settings set enabled = false, chat_enabled = false, paused_reason = null`);
};

beforeAll(async () => {
  if (!world.up) return;
  const moduleRef = await Test.createTestingModule({
    imports: [TestTenancyModule, AuthModule, WhatsAppModule],
    providers: [{ provide: APP_FILTER, useClass: AllExceptionsFilter }],
  }).compile();
  app = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: false, rawBody: true }));
  app.use((req: { ecms?: ReqCtx; ip?: string; header(n: string): string | undefined }, _res: unknown, next: () => void) => {
    const h = (req.header('x-test-host') ?? 'a') as Host;
    const access = h === 'readonly' ? 'read_only' : h === 'locked' ? 'billing_only' : 'full';
    const c: ReqCtx = h === 'platform'
      ? { kind: 'platform', tenant: null, db: null, platformDb: platformDb(), lang: 'ar', host: 'ecms.localhost', ip: req.ip }
      : { kind: 'tenant', tenant: tenantRecord(h === 'b' ? 2 : 1, access), db: world.db, platformDb: platformDb(), lang: 'ar', host: 'p4c1.ecms.localhost', ip: req.ip };
    req.ecms = c;
    als.run(c, next);
  });
  await app.listen(0, '127.0.0.1');
  base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
});

afterAll(async () => {
  await app?.close();
  if (world.up) await world.end();
}, 120_000);

const boot = (tenantId = 1) => {
  const c: ReqCtx = { kind: 'tenant', tenant: tenantRecord(tenantId), db: world.db, platformDb: platformDb(), lang: 'ar', host: 'p4c1.ecms.localhost' };
  return als.run(c, () => new BootController().boot()) as Promise<BootResponse>;
};

describe.skipIf(!world.up)('WhatsApp off by default (zero change for a live center)', () => {
  it('not listed: every /api/whatsapp route 404 wa_unavailable, every /api/chat route 404 chat_disabled, even for the owner', async (t) => {
    need(t);
    await setWhatsapp(false);
    for (const [m, p] of MANAGE) expect(await call(m, p, { token: await staff('owner'), body: body(m, p) }), `${m} ${p}`).toMatchObject({ status: 404, code: 'wa_unavailable' });
    for (const [m, p] of CHAT) expect(await call(m, p, { token: await staff('owner'), body: body(m, p) }), `${m} ${p}`).toMatchObject({ status: 404, code: 'chat_disabled' });
    // unauthenticated: 401 first (the gate tells a stranger nothing)
    expect(await call('GET', '/api/whatsapp/settings')).toMatchObject({ status: 401 });
    expect(await call('GET', '/api/chat/conversations')).toMatchObject({ status: 401 });
  });

  it('the boot carries no whatsapp and no mediaBase (local storage): byte-for-byte the pre-Phase-5 answer', async (t) => {
    need(t);
    await setWhatsapp(false);
    const b = await boot();
    expect('whatsapp' in b).toBe(false);
    expect('mediaBase' in b).toBe(false);
    expect(Object.keys(b).sort()).toEqual(['access', 'kind', 'platformHost', 'portal', 'siteEnabled', 'tenant', 'version']);
  });
});

describe.skipIf(!world.up)('WhatsApp available: the settings routes exist for whatsapp:manage', () => {
  it('admin and owner reach the handlers; the notice is the owner\'s; secretary / teacher / accountant 403', async (t) => {
    need(t);
    await setWhatsapp(true);
    for (const [m, p] of MANAGE) {
      const key = `${m} ${p}`;
      const owner = await call(m, p, { token: await staff('owner'), body: body(m, p) });
      expect(REACHED, `${key} owner ${owner.status} ${owner.code}`).toContain(owner.status);
      const admin = await call(m, p, { token: await staff('admin'), body: body(m, p) });
      if (p.endsWith('accept-notice')) expect(admin, key).toMatchObject({ status: 403, code: 'wa_owner_only' });
      else expect(REACHED, `${key} admin ${admin.status} ${admin.code}`).toContain(admin.status);
      for (const who of ['secretary', 'teacher', 'accountant'] as const) {
        expect(await call(m, p, { token: await staff(who), body: body(m, p) }), `${key} ${who}`).toMatchObject({ status: 403 });
      }
    }
    // validation runs before the body: a strict schema refuses an unknown key
    expect(await call('PUT', '/api/whatsapp/settings', { token: await staff('admin'), body: { graphUrl: 'https://evil.example' } })).toMatchObject({ status: 422, code: 'validation' });
    // another center is not listed
    expect(await call('GET', '/api/whatsapp/settings', { host: 'b', token: await staff('admin', 2) })).toMatchObject({ status: 404, code: 'wa_unavailable' });
  });

  it('read_only: the settings narrowing / disconnect / rotate / sync stay open, connecting and submitting are 402; billing_only: 402', async (t) => {
    need(t);
    await setWhatsapp(true);
    const token = await staff('owner');
    for (const [m, p] of [['PUT', '/api/whatsapp/settings'], ['DELETE', '/api/whatsapp/settings'], ['POST', '/api/whatsapp/settings/rotate-hook'], ['POST', '/api/whatsapp/templates/sync'], ['GET', '/api/whatsapp/settings']] as const) {
      const r = await call(m, p, { host: 'readonly', token, body: body(m, p) });
      expect(REACHED, `${m} ${p} ${r.status} ${r.code}`).toContain(r.status);
    }
    for (const [m, p] of [['POST', '/api/whatsapp/settings/test'], ['POST', '/api/whatsapp/settings/webhook'], ['POST', '/api/whatsapp/settings/register'], ['POST', '/api/whatsapp/settings/accept-notice'], ['POST', '/api/whatsapp/templates/submit']] as const) {
      expect(await call(m, p, { host: 'readonly', token, body: body(m, p) }), `${m} ${p}`).toMatchObject({ status: 402, code: 'subscription_read_only' });
    }
    expect(await call('GET', '/api/whatsapp/settings', { host: 'locked', token })).toMatchObject({ status: 402, code: 'subscription_billing_only' });
  });

  it('the boot: available, nothing active, every kind a link', async (t) => {
    need(t);
    await setWhatsapp(true);
    expect((await boot()).whatsapp).toEqual({ available: true, active: false, paused: false, chat: false, kinds: waAllLink() });
    expect('whatsapp' in (await boot(2))).toBe(false);
  });
});

describe.skipIf(!world.up)('the inbox: on only once enabled + the notice + chat_enabled', () => {
  it('available but not enabled, or enabled without chat: 404 chat_disabled', async (t) => {
    need(t);
    await setWhatsapp(true);
    expect(await call('GET', '/api/chat/conversations', { token: await staff('admin') })).toMatchObject({ status: 404, code: 'chat_disabled' });
    await setWhatsapp(true, { enabled: true, chat: false });
    expect(await call('GET', '/api/chat/conversations', { token: await staff('admin') })).toMatchObject({ status: 404, code: 'chat_disabled' });
  });

  it('on: owner, admin and the front desk read and reply; a teacher or the accountant never; delete is whatsapp:manage', async (t) => {
    need(t);
    await setWhatsapp(true, { enabled: true, chat: true });
    for (const [m, p] of CHAT) {
      const key = `${m} ${p}`;
      const manage = m === 'DELETE';
      for (const who of ['owner', 'admin'] as const) expect(await call(m, p, { token: await staff(who), body: body(m, p) }), `${key} ${who}`).toEqual(CHAT_REACHED[key]);
      expect(await call(m, p, { token: await staff('secretary'), body: body(m, p) }), `${key} secretary`).toMatchObject(manage ? { status: 403 } : CHAT_REACHED[key]!);
      for (const who of ['teacher', 'accountant'] as const) expect(await call(m, p, { token: await staff(who), body: body(m, p) }), `${key} ${who}`).toMatchObject({ status: 403 });
    }
  });

  it('paused by Meta: the inbox stays on (reading, assigning); read_only keeps the writes; billing_only 402', async (t) => {
    need(t);
    await setWhatsapp(true, { enabled: true, chat: true, paused: true });
    const token = await staff('admin');
    expect(await call('GET', '/api/chat/conversations', { token })).toEqual(CHAT_REACHED['GET /api/chat/conversations']);
    expect(await call('POST', '/api/chat/conversations/1/messages', { host: 'readonly', token, body: body('POST', '/api/chat/conversations/1/messages') }))
      .toEqual(CHAT_REACHED['POST /api/chat/conversations/1/messages']);
    expect(await call('GET', '/api/chat/conversations', { host: 'locked', token })).toMatchObject({ status: 402 });
    const b = await boot();
    expect(b.whatsapp).toEqual({ available: true, active: false, paused: true, chat: true, kinds: waAllLink() });
  });

  it('the boot\'s send modes: `api` only for a kind whose ARABIC template is approved, while active', async (t) => {
    need(t);
    await setWhatsapp(true, { enabled: true, chat: false });
    await world.db.execute(sql`insert into wa_templates (kind, language, name, set_version, category, status) values
      ('absence', 'ar', 'ecms_absence_v1', 1, 'UTILITY', 'approved'), ('due', 'ar', 'ecms_due_v1', 1, 'UTILITY', 'pending'),
      ('otp', 'ar', 'ecms_otp_v1', 1, 'AUTHENTICATION', 'approved'), ('exam', 'en', 'ecms_exam_v1', 1, 'UTILITY', 'approved')
      on conflict do nothing`);
    expect((await boot()).whatsapp).toEqual({ available: true, active: true, paused: false, chat: false, kinds: { ...waAllLink(), absence: 'api' } });
    await setWhatsapp(true, { enabled: true, paused: true });
    expect((await boot()).whatsapp?.kinds).toEqual(waAllLink());
    await setWhatsapp(false);
    expect('whatsapp' in (await boot())).toBe(false);
    await world.db.execute(sql`delete from wa_templates`);
  });
});

describe.skipIf(!world.up)('the final follow-up: «إلغاء الربط» once un-listed, «حذف المحادثة» with the inbox off', () => {
  it('un-listed while still connected: DELETE /api/whatsapp/settings reaches «إلغاء الربط» (204, whatsapp:manage) and frees the number; every other route stays 404; never connected: 404 as before', async (t) => {
    need(t);
    await setWhatsapp(true, { enabled: true });
    await setWhatsapp(false);
    expect(await call('DELETE', '/api/whatsapp/settings', { token: await staff('secretary') })).toMatchObject({ status: 403 });
    expect(await call('DELETE', '/api/whatsapp/settings', { token: await staff('teacher') })).toMatchObject({ status: 403 });
    for (const [m, p] of MANAGE.filter(([m]) => m !== 'DELETE')) {
      expect(await call(m, p, { token: await staff('owner'), body: body(m, p) }), `${m} ${p}`).toMatchObject({ status: 404, code: 'wa_unavailable' });
    }
    expect(await call('DELETE', '/api/whatsapp/settings', { token: await staff('owner') })).toEqual({ status: 204, code: null });
    const [row] = (await world.db.execute(sql`select enabled, phone_number_id, token_enc from wa_settings where id = 1`)).rows;
    expect(row).toEqual({ enabled: false, phone_number_id: null, token_enc: null });
    // nothing left to free: the center is back to «never connected» — 404 like every other route
    expect(await call('DELETE', '/api/whatsapp/settings', { token: await staff('owner') })).toMatchObject({ status: 404, code: 'wa_unavailable' });
  });

  it('«حذف المحادثة» while WhatsApp is available and the inbox OFF: the handler answers for whatsapp:manage (R5 Q2: erasure always possible); un-listed: 404 chat_disabled', async (t) => {
    need(t);
    const del = ['DELETE', '/api/chat/conversations/1'] as const;
    for (const s of [{}, { enabled: true, chat: false }]) {
      await setWhatsapp(true, s);
      for (const who of ['owner', 'admin'] as const) expect(await call(...del, { token: await staff(who) }), `${who} ${JSON.stringify(s)}`).toEqual({ status: 404, code: 'chat_not_found' });
      for (const who of ['secretary', 'teacher', 'accountant'] as const) expect(await call(...del, { token: await staff(who) }), who).toMatchObject({ status: 403 });
      for (const [m, p] of CHAT.filter(([m]) => m !== 'DELETE')) {
        expect(await call(m, p, { token: await staff('owner'), body: body(m, p) }), `${m} ${p}`).toMatchObject({ status: 404, code: 'chat_disabled' });
      }
    }
    await setWhatsapp(false);
    expect(await call(...del, { token: await staff('owner') })).toMatchObject({ status: 404, code: 'chat_disabled' });
  });
});

describe.skipIf(!world.up)('the webhook and the one-click send', () => {
  it('the webhook is public on any host (platform, center, a locked one) and reaches its handler', async (t) => {
    need(t);
    // a route of its own (M1 looks the key up in the platform's wa_routes; an unknown key is a plain 404)
    const key = 'k'.repeat(43);
    const tid = ((await platformDb().execute(sql`insert into tenants (slug, name_ar, db_name, status) values ('gate-wa', 'gate', 'ecms_t_gate_wa_none', 'active')
      on conflict (slug) do update set status = 'active' returning id`)).rows[0] as { id: number }).id;
    await platformDb().execute(sql`insert into wa_routes (tenant_id, hook_key, verify_token) values (${tid}, ${key}, 'vt') on conflict (tenant_id) do nothing`);
    for (const host of ['platform', 'a', 'locked'] as const) {
      // the handler answers on every host: a wrong verify token 403 (not the host's 404), an unsigned delivery 401
      expect(await call('GET', `/api/public/wa/hook/${key}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`, { host }), host).toMatchObject({ status: 403 });
      expect(await call('POST', `/api/public/wa/hook/${key}`, { host, body: { object: 'whatsapp_business_account', entry: [] } }), host).toMatchObject({ status: 401, code: 'invalid_signature' });
      expect(await call('GET', `/api/public/wa/hook/${'z'.repeat(43)}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`, { host }), host).toMatchObject({ status: 404 });
    }
    await platformDb().execute(sql`delete from tenants where id = ${tid}`);
  });

  it('POST /api/reminders/send guards itself like /log: the kind\'s rule first, then the reference (M2); open in read_only; delivery the history\'s rule', async (t) => {
    need(t);
    const send = (kind: string) => ({ kind, studentId: world.studentId, ref: kind === 'due' ? {} : { sessionId: 1 }, clientKey: 'c'.repeat(20) });
    // past the guards the reference is checked exactly as /log does (there is no session 1 here)
    expect(await call('POST', '/api/reminders/send', { token: await staff('admin'), body: send('absence') })).toMatchObject({ status: 404, code: 'session_not_found' });
    expect(await call('POST', '/api/reminders/send', { host: 'readonly', token: await staff('admin'), body: send('absence') })).toMatchObject({ status: 404, code: 'session_not_found' });
    // a teacher sends absences from their sheets, never money due
    expect(await call('POST', '/api/reminders/send', { token: await staff('teacher'), body: send('absence') })).toMatchObject({ status: 404, code: 'session_not_found' });
    expect(await call('POST', '/api/reminders/send', { token: await staff('teacher'), body: send('due') })).toMatchObject({ status: 403, code: 'forbidden' });
    // never the client's text
    expect(await call('POST', '/api/reminders/send', { token: await staff('admin'), body: { ...send('absence'), message: 'نص' } })).toMatchObject({ status: 422 });
    expect(await call('POST', '/api/reminders/send', { body: send('absence') })).toMatchObject({ status: 401 });
    expect(await call('GET', '/api/reminders/delivery?logIds=1,2', { token: await staff('secretary') })).toMatchObject({ status: 200 });
    expect(await call('GET', '/api/reminders/delivery?logIds=x', { token: await staff('secretary') })).toMatchObject({ status: 422 });
  });
});
