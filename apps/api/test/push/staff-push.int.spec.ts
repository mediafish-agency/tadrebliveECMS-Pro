/**
 * P8-A3 — the staff push pipeline end to end on the app world (../mobile/staff-world.ts: two registered centers, real
 * guards, A1's app sign-in) and the fake FCM (test/fakes/fake-fcm.ts) with its service account stored SEALED in
 * platform_secrets (fcm-credentials.ts reads it):
 *  - registration: PUT DEVICE_PATHS.currentPush — an app token only (a web token 403), 409 push_unavailable while
 *    `apps.push` is off, a token moved from another device, null forgets it;
 *  - nothing at all while push is off or the center not listed (no row);
 *  - enqueue → send → token cleanup: a STAFF_PUSH_KINDS delivery queues one row per receiving device (never a device
 *    with its switch off, never a kiosk), the drain sends it — every body the fake received is privacy-clean — and an
 *    UNREGISTERED answer clears the device's token;
 *  - the re-checks at send: a device revoked, a category muted, a user deactivated, push switched off → dropped;
 *  - retries (Retry-After, ≤ 5 attempts), the TTL, no credentials (rows wait);
 *  - `chat.inbound`: the assigned agent, else every inbox reader (never a teacher), collapse key chat:<id>;
 *  - the in-app-only kinds (payment.collected…) never push.
 */
import { openWorld, listing, newDevice, sql, type Center, type StaffSignedIn, type UserKey } from '../mobile/staff-world.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { randomBytes } from 'node:crypto';
import { DEVICE_PATHS, MOBILE_LIMITS, pushPrivacyViolations } from '@ecms/shared';
import { writePlatformSecret } from '../../src/commerce/settings/secrets.js';
import { platformDb } from '../../src/db/platform-db.js';
import type { TenantConn } from '../../src/db/types.js';
import { runWithContext, type ReqCtx } from '../../src/core/tenancy/tenant-context.js';
import { deliver } from '../../src/modules/notifications/deliver.js';
import { publish } from '../../src/modules/notifications/bus.js';
import { invalidateFcmClient, setFcmEndpointsForTests } from '../../src/modules/push/fcm-credentials.js';
import { drainPushCenter, setPushQuietForTests } from '../../src/modules/push/push-drain.js';
import { emitWaCoreEvents } from '../../src/whatsapp/core/wa-listeners.js';
import { startFakeFcm, type FakeFcm } from '../fakes/fake-fcm.js';

const w = await openWorld();
const fake = await startFakeFcm(0);
const need = () => w.up;

const tokenOf = (n: number) => `fcm-staff-token-${n}-${'x'.repeat(40)}`;

interface Signed extends StaffSignedIn {
  key: UserKey;
  device: ReturnType<typeof newDevice>;
}
async function signIn(c: Center, key: UserKey): Promise<Signed> {
  const device = newDevice();
  const s = await w.login(c, key, device);
  expect(s.status, JSON.stringify(s.body)).toBe(200);
  return { ...s, key, device };
}
const register = (s: Signed, token: string | null, o: { enabled?: boolean; lang?: 'ar' | 'en'; center?: Center } = {}) =>
  w.call('PUT', DEVICE_PATHS.currentPush, { center: o.center ?? w.c1, token: s.access, app: s.device, body: { token, enabled: o.enabled ?? true, lang: o.lang ?? 'ar' } });

type Row = { id: number; deviceId: number; kind: string; status: string; lastError: string | null; data: Record<string, string>; collapseKey: string | null; attempts: number };
const outbox = async (c: Center): Promise<Row[]> => (await c.db.execute(sql`select id::int, device_id as "deviceId", kind, status, last_error as "lastError", data,
  collapse_key as "collapseKey", attempts from push_outbox order by id`)).rows as Row[];
const deviceIdOf = async (c: Center, publicId: string): Promise<number> =>
  ((await c.db.execute(sql`select id from staff_devices where public_id = ${publicId}::uuid`)).rows[0] as { id: number }).id;
const pushTokenOf = async (c: Center, publicId: string): Promise<string | null> =>
  ((await c.db.execute(sql`select push_token from staff_devices where public_id = ${publicId}::uuid`)).rows[0] as { push_token: string | null }).push_token;
const drain = (c: Center) => drainPushCenter(c.db as unknown as TenantConn, c.tenant);
const ctxOf = (c: Center): ReqCtx => ({ kind: 'tenant', tenant: c.tenant, db: c.db, platformDb: platformDb(), lang: 'ar', host: c.host });

/** A whatsapp.paused notification (a STAFF_PUSH_KINDS kind; to the owner and whatsapp:manage holders), delivered and published. */
let seq = 0;
async function paused(c: Center): Promise<number> {
  const d = await runWithContext(ctxOf(c), () => deliver(c.db as unknown as TenantConn, {
    kind: 'whatsapp.paused', params: { reason: 'token_invalid' }, dedupeKey: `push-spec:${++seq}`, audience: { perms: ['whatsapp:manage'], excludeActor: false },
  }, null));
  publish(c.tenant.id, d);
  return d.length;
}
/** Wait until the staff hook (after publish, asynchronous) queued `n` rows in all. */
async function rowsUntil(c: Center, n: number): Promise<Row[]> {
  for (let i = 0; i < 100; i++) {
    const r = await outbox(c);
    if (r.length >= n) return r;
    await new Promise((x) => setTimeout(x, 30));
  }
  return outbox(c);
}
const settle = () => new Promise((r) => setTimeout(r, 300));

let owner: Signed;
let admin: Signed;
let secretary: Signed;
let teacher: Signed;

beforeAll(async () => {
  if (!need()) return;
  await writePlatformSecret('fcm.service_account', JSON.stringify(fake.serviceAccount), platformDb());
  setFcmEndpointsForTests({ apiBase: fake.url, tokenUrl: null });
  setPushQuietForTests(null);
  await w.setApps(listing([w.c1.tenant.id], { push: true }));
  owner = await signIn(w.c1, 'owner');
  admin = await signIn(w.c1, 'admin');
  secretary = await signIn(w.c1, 'secretary');
  teacher = await signIn(w.c1, 'teacher');
  // a kiosk tablet is paired, not signed in: its device row stands in (mode kiosk, a token)
  await w.c1.db.execute(sql`insert into staff_devices (user_id, family_id, device_hash, mode, platform, app_version, hard_expires_at, push_token)
    values (${w.c1.users.kiosk}, 'kiosk-family-1', 'kiosk-hash-1', 'kiosk', 'android', '1.0.0', now() + interval '300 days', ${tokenOf(99)})`);
}, 120_000);

afterAll(async () => {
  setFcmEndpointsForTests(null);
  setPushQuietForTests(undefined);
  invalidateFcmClient();
  await fake.close();
  if (w.up) await w.end();
}, 120_000);

beforeEach(async () => {
  if (!need()) return;
  fake.reset();
  for (const c of [w.c1, w.c2]) await c.db.execute(sql`delete from push_outbox`);
});

describe.skipIf(!w.up)('staff push registration (PUT DEVICE_PATHS.currentPush)', () => {
  it('an app token only; 409 while push is off; a token moved from another device; null forgets it', async () => {
    const web = await w.webToken(w.c1, 'owner');
    const r = await w.call('PUT', DEVICE_PATHS.currentPush, { token: web, body: { token: tokenOf(1), enabled: true, lang: 'ar' } });
    expect(r.status).toBe(403);
    await w.setApps(listing([w.c1.tenant.id], { push: false }));
    const off = await register(owner, tokenOf(1));
    expect(off.status).toBe(409);
    expect((off.body as { code?: string }).code).toBe('push_unavailable');
    await w.setApps(listing([w.c1.tenant.id], { push: true }));
    expect((await register(owner, 'short')).status).toBe(422);
    // the longest accepted token fits the unique index (P8-Q: 4096 characters answered a 500); one more is a 422
    // (random characters: a repeated one would compress and fit any btree entry)
    const junk = (n: number) => randomBytes(n).toString('base64url').slice(0, n);
    expect((await register(owner, junk(MOBILE_LIMITS.push.tokenMax))).status).toBe(204);
    expect((await register(owner, junk(MOBILE_LIMITS.push.tokenMax + 1))).status).toBe(422);
    expect((await register(owner, tokenOf(1))).status).toBe(204);
    expect(await pushTokenOf(w.c1, owner.devicePublicId)).toBe(tokenOf(1));
    // the same install's token registered by another slot: taken from the first
    expect((await register(admin, tokenOf(1))).status).toBe(204);
    expect(await pushTokenOf(w.c1, owner.devicePublicId)).toBeNull();
    expect(await pushTokenOf(w.c1, admin.devicePublicId)).toBe(tokenOf(1));
    expect((await register(admin, null)).status).toBe(204);
    expect(await pushTokenOf(w.c1, admin.devicePublicId)).toBeNull();
    // the token is never answered by «أجهزتي»
    const mine = await w.call('GET', DEVICE_PATHS.mine, { token: owner.access, app: owner.device });
    expect(mine.text).not.toContain('fcm-staff-token');
  });
});

describe.skipIf(!w.up)('enqueue → send → token cleanup', () => {
  beforeAll(async () => {
    expect((await register(owner, tokenOf(1))).status).toBe(204);
    expect((await register(admin, tokenOf(2))).status).toBe(204);
    expect((await register(secretary, tokenOf(3), { enabled: false })).status).toBe(204);
    expect((await register(teacher, tokenOf(4))).status).toBe(204);
  });

  it('nothing at all while push is off or the center is not listed', async () => {
    await w.setApps(listing([w.c1.tenant.id], { push: false }));
    expect(await paused(w.c1)).toBeGreaterThan(0);
    await w.setApps(listing([w.c2.tenant.id], { push: true }));
    expect(await paused(w.c1)).toBeGreaterThan(0);
    await settle();
    expect(await outbox(w.c1)).toEqual([]);
    await w.setApps(listing([w.c1.tenant.id], { push: true }));
  });

  it('one row per receiving device; the drain sends them, loc-keys and ids only', async () => {
    const receipts = await paused(w.c1);
    expect(receipts).toBe(2); // the owner and the admin (whatsapp:manage)
    const rows = await rowsUntil(w.c1, 2);
    expect(rows.map((r) => r.deviceId).sort()).toEqual([await deviceIdOf(w.c1, owner.devicePublicId), await deviceIdOf(w.c1, admin.devicePublicId)].sort());
    expect(rows.every((r) => r.kind === 'whatsapp.paused' && r.status === 'queued' && r.data['r'] === 'notifications' && /^\d+$/.test(r.data['id']!))).toBe(true);
    const res = await drain(w.c1);
    expect(res).toMatchObject({ sent: 2, dropped: 0, failed: 0, skipped: null });
    expect((await outbox(w.c1)).map((r) => r.status)).toEqual(['sent', 'sent']);
    expect(fake.messages).toHaveLength(2);
    for (const m of fake.messages) expect(pushPrivacyViolations(m.message), JSON.stringify(m.message)).toEqual([]);
    const toOwner = fake.to(tokenOf(1))[0]!.message as { data: Record<string, string> };
    expect(toOwner.data).toMatchObject({ v: '1', s: owner.devicePublicId, k: 'whatsapp.paused', r: 'notifications', id: rows[0]!.data['id'] });
  });

  it('an UNREGISTERED token is cleared from its device; the row dropped; the other device still gets its push', async () => {
    await fetch(`${fake.url}/__unregister`, { method: 'POST', body: JSON.stringify({ token: tokenOf(1) }) });
    await paused(w.c1);
    await rowsUntil(w.c1, 2);
    const res = await drain(w.c1);
    expect(res).toMatchObject({ sent: 1, dropped: 1 });
    expect(await pushTokenOf(w.c1, owner.devicePublicId)).toBeNull();
    expect((await outbox(w.c1)).find((r) => r.status === 'dropped')!.lastError).toBe('UNREGISTERED');
    // the next event queues nothing for the owner's device (no token)
    await w.c1.db.execute(sql`delete from push_outbox`);
    await paused(w.c1);
    expect((await rowsUntil(w.c1, 1)).length).toBe(1);
    await settle();
    expect(await outbox(w.c1)).toHaveLength(1);
    expect((await register(owner, tokenOf(5))).status).toBe(204);
  });

  it('the re-checks at send drop a row: the device revoked, the category muted, the user deactivated, push switched off', async () => {
    const cases: [string, () => Promise<unknown>, () => Promise<unknown>][] = [
      ['muted', () => w.c1.db.execute(sql`update user_settings set notification_prefs = '{"muted": ["system"], "desktop": false}'::jsonb where user_id = ${w.c1.users.admin}`),
        () => w.c1.db.execute(sql`update user_settings set notification_prefs = '{"muted": [], "desktop": false}'::jsonb where user_id = ${w.c1.users.admin}`)],
      ['user', () => w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.admin}`),
        () => w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.admin}`)],
      ['push_off', () => w.setApps(listing([w.c1.tenant.id], { push: false })), () => w.setApps(listing([w.c1.tenant.id], { push: true }))],
    ];
    for (const [why, apply, undo] of cases) {
      await w.c1.db.execute(sql`delete from push_outbox`);
      await paused(w.c1);
      await rowsUntil(w.c1, 2);
      await apply();
      const res = await drain(w.c1);
      const rows = await outbox(w.c1);
      if (why === 'push_off') {
        expect(res.skipped, why).toBe('push_off');
        expect(rows.every((r) => r.status === 'dropped' && r.lastError === 'push_off'), why).toBe(true);
      } else {
        expect(rows.map((r) => r.status).sort(), why).toEqual(['dropped', 'sent']);
        expect(rows.find((r) => r.status === 'dropped')!.lastError, why).toBe(why);
      }
      await undo();
    }
    // a device signed out (revoked: its token cleared by A1) after the row was queued
    await w.c1.db.execute(sql`delete from push_outbox`);
    await paused(w.c1);
    await rowsUntil(w.c1, 2);
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: admin.device, body: { refreshToken: admin.refresh, deviceId: admin.device.id } })).status).toBe(204);
    const res = await drain(w.c1);
    expect(res).toMatchObject({ sent: 1, dropped: 1 });
    expect((await outbox(w.c1)).find((r) => r.status === 'dropped')!.lastError).toBe('device');
    admin = await signIn(w.c1, 'admin');
    expect((await register(admin, tokenOf(2))).status).toBe(204);
  });

  it('a device whose sign-in ended (its family expired before the absolute cap) is neither queued nor sent (P8-Q)', async () => {
    const fam = ((await w.c1.db.execute(sql`select family_id from staff_devices where public_id = ${admin.devicePublicId}::uuid`)).rows[0] as { family_id: string }).family_id;
    const expire = (on: boolean) => w.c1.db.execute(on
      ? sql`update user_sessions set expires_at = now() - interval '1 second' where family_id = ${fam} and revoked_at is null`
      : sql`update user_sessions set expires_at = now() + interval '30 days' where family_id = ${fam} and revoked_at is null`);
    try {
      // queued while live, the family expires before the send: dropped
      await paused(w.c1);
      await rowsUntil(w.c1, 2);
      await expire(true);
      expect(await drain(w.c1)).toMatchObject({ sent: 1, dropped: 1 });
      expect((await outbox(w.c1)).find((r) => r.status === 'dropped')).toMatchObject({ deviceId: await deviceIdOf(w.c1, admin.devicePublicId), lastError: 'device' });
      // expired already: never queued (the owner's device still is)
      await w.c1.db.execute(sql`delete from push_outbox`);
      await paused(w.c1);
      await rowsUntil(w.c1, 1);
      await settle();
      expect((await outbox(w.c1)).map((r) => r.deviceId)).toEqual([await deviceIdOf(w.c1, owner.devicePublicId)]);
    } finally {
      await expire(false);
    }
  });

  it('a retryable answer queues the row again (Retry-After), up to 5 attempts; then failed', async () => {
    await w.c1.db.execute(sql`update staff_devices set push_token = null where public_id = ${admin.devicePublicId}::uuid`);
    await paused(w.c1);
    const [row] = await rowsUntil(w.c1, 1);
    await fetch(`${fake.url}/__faults`, { method: 'POST', body: JSON.stringify({ kind: 'unavailable', retryAfterSec: 30 }) });
    expect(await drain(w.c1)).toMatchObject({ retried: 1, sent: 0 });
    const due = (await w.c1.db.execute(sql`select extract(epoch from due_at - now())::int as s, attempts, status from push_outbox where id = ${row!.id}`)).rows[0] as { s: number; attempts: number; status: string };
    expect(due.status).toBe('queued');
    expect(due.attempts).toBe(1);
    expect(due.s).toBeGreaterThanOrEqual(28);
    expect(due.s).toBeLessThanOrEqual(31);
    await fetch(`${fake.url}/__faults`, { method: 'POST', body: JSON.stringify({ kind: 'internal', times: 10 }) });
    for (let i = 0; i < MOBILE_LIMITS.push.maxAttempts; i++) {
      await w.c1.db.execute(sql`update push_outbox set due_at = now() where id = ${row!.id} and status = 'queued'`);
      await drain(w.c1);
    }
    const end = (await w.c1.db.execute(sql`select attempts, status, last_error as "lastError" from push_outbox where id = ${row!.id}`)).rows[0];
    expect(end).toEqual({ attempts: MOBILE_LIMITS.push.maxAttempts, status: 'failed', lastError: 'INTERNAL' });
    fake.faults.length = 0;
    expect((await register(admin, tokenOf(2))).status).toBe(204);
  });

  it('the TTL: a row past due_at + ttl is expired, never sent; without credentials the rows wait', async () => {
    await paused(w.c1);
    await rowsUntil(w.c1, 2);
    await w.c1.db.execute(sql`update push_outbox set due_at = now() - make_interval(secs => ttl_sec + 5)`);
    expect(await drain(w.c1)).toMatchObject({ expired: 2, sent: 0 });
    expect(fake.messages).toEqual([]);
    await w.c1.db.execute(sql`delete from push_outbox`);
    await platformDb().execute(sql`delete from platform_secrets where key = 'fcm.service_account'`);
    invalidateFcmClient();
    await paused(w.c1);
    await rowsUntil(w.c1, 2);
    expect(await drain(w.c1)).toMatchObject({ skipped: 'no_credentials', sent: 0 });
    expect((await outbox(w.c1)).every((r) => r.status === 'queued')).toBe(true);
    await writePlatformSecret('fcm.service_account', JSON.stringify(fake.serviceAccount), platformDb());
    invalidateFcmClient();
    expect(await drain(w.c1)).toMatchObject({ sent: 2 });
  });

  it('never a kiosk tablet, never a device whose switch is off, never an in-app-only kind', async () => {
    const before = fake.messages.length;
    const d = await runWithContext(ctxOf(w.c1), () => deliver(w.c1.db as unknown as TenantConn, {
      kind: 'payment.collected', params: { receiptNo: 'RC000001', amount: 100, method: 'cash', studentId: w.c1.students.s1, paymentId: 1 } as never,
      dedupeKey: `push-spec:collected:${++seq}`, audience: { all: true, excludeActor: false },
    }, null));
    expect(d.length).toBeGreaterThan(0);
    publish(w.c1.tenant.id, d);
    // an announcement reaches everyone (the secretary's switch is off, the kiosk is a kiosk)
    const a = await runWithContext(ctxOf(w.c1), () => deliver(w.c1.db as unknown as TenantConn, {
      kind: 'announcement', title: 'تنبيه', body: 'نص', dedupeKey: `push-spec:ann:${++seq}`, audience: { all: true, excludeActor: false },
    }, null));
    publish(w.c1.tenant.id, a);
    const rows = await rowsUntil(w.c1, 3);
    await settle();
    const ids = new Set((await outbox(w.c1)).map((r) => r.deviceId));
    expect([...(await outbox(w.c1))].every((r) => r.kind === 'announcement')).toBe(true);
    expect(ids.has(await deviceIdOf(w.c1, secretary.devicePublicId))).toBe(false);
    const kioskId = ((await w.c1.db.execute(sql`select id from staff_devices where mode = 'kiosk'`)).rows[0] as { id: number }).id;
    expect(ids.has(kioskId)).toBe(false);
    expect(rows.length).toBe(3); // owner, admin, teacher
    await drain(w.c1);
    expect(fake.messages.length - before).toBe(3);
    for (const m of fake.messages) expect(pushPrivacyViolations(m.message)).toEqual([]);
  });

  it('chat.inbound: the assigned agent, else every inbox reader (never a teacher); collapse key chat:<id>', async () => {
    const conv = ((await w.c1.db.execute(sql`insert into wa_conversations (phone_e164) values ('+201011112222') returning id`)).rows[0] as { id: number }).id;
    emitWaCoreEvents([{ type: 'inbound', tenantId: w.c1.tenant.id, conversationId: conv, messageId: 501, kind: 'text' }]);
    const rows = await rowsUntil(w.c1, 2);
    await settle();
    const all = await outbox(w.c1);
    // readers with a token: the owner and the admin (the secretary's switch is off; the teacher may not read the inbox)
    expect(all.map((r) => r.deviceId).sort()).toEqual([await deviceIdOf(w.c1, owner.devicePublicId), await deviceIdOf(w.c1, admin.devicePublicId)].sort());
    expect(rows.every((r) => r.kind === 'chat.inbound' && r.collapseKey === `chat:${conv}` && r.data['id'] === String(conv) && r.data['r'] === 'chat')).toBe(true);
    await w.c1.db.execute(sql`delete from push_outbox`);
    await w.c1.db.execute(sql`update wa_conversations set assigned_to = ${w.c1.users.admin} where id = ${conv}`);
    emitWaCoreEvents([{ type: 'inbound', tenantId: w.c1.tenant.id, conversationId: conv, messageId: 502, kind: 'text' }]);
    expect((await rowsUntil(w.c1, 1)).map((r) => r.deviceId)).toEqual([await deviceIdOf(w.c1, admin.devicePublicId)]);
    await drain(w.c1);
    const m = fake.to(tokenOf(2)).at(-1)!.message as { android: { collapse_key: string; notification: { tag: string } } };
    expect(m.android.collapse_key).toBe(`chat:${conv}`);
    expect(pushPrivacyViolations(m)).toEqual([]);
    // the same message twice: one row (its dedupe key)
    await w.c1.db.execute(sql`delete from push_outbox`);
    emitWaCoreEvents([{ type: 'inbound', tenantId: w.c1.tenant.id, conversationId: conv, messageId: 503, kind: 'text' }, { type: 'inbound', tenantId: w.c1.tenant.id, conversationId: conv, messageId: 503, kind: 'text' }]);
    await rowsUntil(w.c1, 1);
    await settle();
    expect(await outbox(w.c1)).toHaveLength(1);
  });
});
