/**
 * P8-A1 — «الأجهزة» and the revocation matrix of docs/PHASE8-APPS-PLAN.md §2.4 over HTTP (staff-world.ts). Every row
 * ends the app device's access AT ONCE (JwtAuthGuard's live check: the next call is 401 token_revoked or, for a
 * deactivated account, unauthenticated), records its reason, clears its push token, and leaves the user's other
 * devices as the row says:
 *   logout · «تسجيل الخروج من الأجهزة الأخرى» (others) · an admin's revoke (admin) · a password change (password) ·
 *   an admin's password reset (password) · a deactivation (deactivated) · a roles change (token_version) · the cap's
 *   LRU (cap) · refresh reuse (reuse) · a device mismatch (mismatch) · the absolute cap (expired) · a new sign-in of the
 *   same device (replaced) · the center unlisted (the guard refuses; nothing is written).
 * Then the lists: «أجهزتي» (web families + app devices, `current`, never a token / id / hash), the user form's (users:manage;
 * the owner's only for an owner), read_only (revokes open, a new pairing 402).
 */
import { listing, newDevice, openWorld, passwordOf, sql, type Center, type StaffSignedIn, type UserKey, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import type { StaffDeviceDto } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const me = (token: string) => w.call('GET', '/api/auth/me', { token });
const rowOf = async (publicId: string, c: Center = w.c1) =>
  (await c.db.execute(sql`select revoked_at, revoke_reason, push_token from staff_devices where public_id = ${publicId}::uuid`)).rows[0] as { revoked_at: Date | null; revoke_reason: string | null; push_token: string | null };
/** A push token as A3's registration would leave it (the matrix checks every revocation clears it). */
const withPush = async (s: StaffSignedIn, c: Center = w.c1) => {
  await c.db.execute(sql`update staff_devices set push_token = ${`fcm-token-${s.devicePublicId}`}, push_token_at = now() where public_id = ${s.devicePublicId}::uuid`);
  return s;
};
const reset = async (key: UserKey, c: Center = w.c1) => {
  await c.db.execute(sql`delete from staff_devices where user_id = ${c.users[key]}`);
  await c.db.execute(sql`delete from user_sessions where user_id = ${c.users[key]}`);
  await c.db.execute(sql`update users set active = true, failed_logins = 0, locked_until = null where id = ${c.users[key]}`);
};
const signIn = async (key: UserKey) => withPush(await w.login(w.c1, key, newDevice()));
/** A web sign-in (cookie endpoint): the refresh cookie and the access token. */
async function webSignIn(key: UserKey, c: Center = w.c1): Promise<{ access: string; cookie: string }> {
  const r = await w.call<{ accessToken: string }>('POST', '/api/auth/login', { center: c, body: { login: c.logins[key], password: passwordOf(key, c.n) }, ecms: true });
  expect(r.status).toBe(200);
  const line = (r.headers['set-cookie'] as string[]).find((x) => x.startsWith('ecms_rt='))!;
  return { access: r.body.accessToken, cookie: line.split(';')[0]! };
}

describe.skipIf(!w.up)('the revocation matrix (§2.4): each path ends the app device at once, with its reason, push token cleared', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('logout: only that device', async () => {
    await reset('teacher');
    const d = newDevice();
    const a = await withPush(await w.login(w.c1, 'teacher', d));
    const b = await signIn('teacher');
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: a.refresh, deviceId: d.id } })).status).toBe(204);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'logout', push_token: null });
    expect(await me(a.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await me(b.access)).status).toBe(200);
  });

  it('«تسجيل الخروج من الأجهزة الأخرى» from the app: every other device and web session ends (`others`), the caller stays', async () => {
    await reset('secretary');
    const a = await signIn('secretary');
    const b = await signIn('secretary');
    const web = await webSignIn('secretary');
    expect((await w.call('DELETE', '/api/auth/devices?others=1', { token: a.access })).status).toBe(204);
    expect(await rowOf(b.devicePublicId)).toMatchObject({ revoke_reason: 'others', push_token: null });
    expect(await me(b.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await me(a.access)).status).toBe(200);
    // the web session's refresh is gone (its access token lives out its 15 minutes, as before Phase 8)
    expect((await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: web.cookie })).status).toBe(401);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoked_at: null });
  });

  it('«تسجيل الخروج من الأجهزة الأخرى» from the web: the app devices end, the caller\'s web session stays (its refresh cookie names it)', async () => {
    await reset('secretary');
    const a = await signIn('secretary');
    const web = await webSignIn('secretary');
    const other = await webSignIn('secretary');
    expect((await w.call('DELETE', '/api/auth/devices?others=1', { token: web.access, cookie: web.cookie })).status).toBe(204);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'others' });
    expect((await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: web.cookie })).status).toBe(200);
    expect((await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: other.cookie })).status).toBe(401);
    expect((await w.call('DELETE', '/api/auth/devices', { token: web.access, cookie: web.cookie })).status).toBe(422);
  });

  it('an admin\'s revoke from the user form (`admin`): that device only; DELETE /api/users/:id/devices ends every session and device', async () => {
    await reset('teacher');
    const a = await signIn('teacher');
    const b = await signIn('teacher');
    const web = await webSignIn('teacher');
    const admin = await w.webToken(w.c1, 'admin');
    expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices/${a.devicePublicId}`, { token: admin })).status).toBe(204);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'admin', push_token: null });
    expect(await me(a.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await me(b.access)).status).toBe(200);
    // an unknown / already ended id: 404
    expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices/${a.devicePublicId}`, { token: admin })).status).toBe(404);
    expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices/garbage`, { token: admin })).status).toBe(404);
    expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices`, { token: admin })).status).toBe(204);
    expect(await rowOf(b.devicePublicId)).toMatchObject({ revoke_reason: 'admin' });
    expect(await me(b.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: web.cookie })).status).toBe(401);
  });

  it('a password change by the user (web): every app device ends (`password`)', async () => {
    await reset('accountant');
    const [{ hash }] = (await w.c1.db.execute(sql`select password_hash as hash from users where id = ${w.c1.users.accountant}`)).rows as { hash: string }[];
    const a = await signIn('accountant');
    const web = await webSignIn('accountant');
    const r = await w.call('POST', '/api/auth/change-password', { token: web.access, cookie: web.cookie, body: { current: passwordOf('accountant', 1), next: 'a-new-password-1' } });
    expect(r.status).toBe(200);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'password', push_token: null });
    expect((await me(a.access)).status).toBe(401);
    await w.c1.db.execute(sql`update users set password_hash = ${hash} where id = ${w.c1.users.accountant}`);
  });

  it('a password change FROM the app: the caller continues on a new family (body tokens, no cookie, the same absolute cap); every other device ends', async () => {
    await reset('accountant');
    const [{ hash }] = (await w.c1.db.execute(sql`select password_hash as hash from users where id = ${w.c1.users.accountant}`)).rows as { hash: string }[];
    const d = newDevice();
    const mine = await w.login(w.c1, 'accountant', d);
    const other = await signIn('accountant');
    await w.c1.db.execute(sql`update staff_devices set hard_expires_at = now() + interval '1000 hours' where public_id = ${mine.devicePublicId}::uuid`);
    const r = await w.call<{ accessToken: string; refreshToken: string; device: { id: string; mode: string }; refreshExpiresAt: string }>('POST', '/api/auth/change-password', {
      token: mine.access, app: d, body: { current: passwordOf('accountant', 1), next: 'another-password-2' },
    });
    expect(r.status).toBe(200);
    expect(r.headers['set-cookie']).toBeUndefined();
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.device.mode).toBe('staff');
    expect(r.body.device.id).not.toBe(mine.devicePublicId);
    expect(await rowOf(mine.devicePublicId)).toMatchObject({ revoke_reason: 'password' });
    expect(await rowOf(other.devicePublicId)).toMatchObject({ revoke_reason: 'password', push_token: null });
    expect((await me(mine.access)).status).toBe(401);
    expect((await me(r.body.accessToken)).status).toBe(200);
    const fresh = (await w.c1.db.execute(sql`select device_hash, hard_expires_at, revoked_at from staff_devices where public_id = ${r.body.device.id}::uuid`)).rows[0] as { device_hash: string; hard_expires_at: Date; revoked_at: Date | null };
    expect(fresh.device_hash).toBe(sha(d.id));
    expect(fresh.revoked_at).toBeNull();
    expect(Math.abs(new Date(fresh.hard_expires_at).getTime() - (Date.now() + 1000 * 3600_000))).toBeLessThan(60_000);
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: r.body.refreshToken, deviceId: d.id } })).status).toBe(200);
    await w.c1.db.execute(sql`update users set password_hash = ${hash} where id = ${w.c1.users.accountant}`);
  });

  it('an admin\'s password reset: every app device ends (`password`)', async () => {
    await reset('teacher');
    const a = await signIn('teacher');
    const admin = await w.webToken(w.c1, 'admin');
    expect((await w.call('POST', `/api/users/${w.c1.users.teacher}/password`, { token: admin, body: { password: passwordOf('teacher', 1) } })).status).toBe(200);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'password', push_token: null });
    expect(await me(a.access)).toMatchObject({ status: 401 });
  });

  it('a deactivation (the engine\'s archive): every app device ends (`deactivated`)', async () => {
    await reset('secretary');
    const a = await signIn('secretary');
    const admin = await w.webToken(w.c1, 'admin');
    expect((await w.call('DELETE', `/api/m/user/${w.c1.users.secretary}`, { token: admin })).status).toBe(204);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'deactivated', push_token: null });
    expect((await me(a.access)).status).toBe(401);
    await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.secretary}`);
  });

  it('a roles change (every session ends, as for the web): `token_version`', async () => {
    await reset('accountant');
    const a = await signIn('accountant');
    const admin = await w.webToken(w.c1, 'admin');
    const roles = (await w.c1.db.execute(sql`select id, key from roles where key in ('accountant', 'secretary')`)).rows as { id: number; key: string }[];
    const ids = roles.map((r) => r.id);
    expect((await w.call('PUT', `/api/users/${w.c1.users.accountant}/roles`, { token: admin, body: { roleIds: ids } })).status).toBe(200);
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'token_version', push_token: null });
    expect((await me(a.access)).status).toBe(401);
    await w.call('PUT', `/api/users/${w.c1.users.accountant}/roles`, { token: admin, body: { roleIds: roles.filter((r) => r.key === 'accountant').map((r) => r.id) } });
  });

  it('a token_version bump without a revocation (a CLI reset): the device\'s token dies at once; its refresh ends it (`token_version`)', async () => {
    await reset('teacher');
    const d = newDevice();
    const a = await w.login(w.c1, 'teacher', d);
    await w.c1.db.execute(sql`update users set token_version = token_version + 1 where id = ${w.c1.users.teacher}`);
    const { invalidateUserCache } = await import('../../src/auth/user-cache.js');
    invalidateUserCache(w.c1.tenant.id, w.c1.users.teacher);
    expect(await me(a.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect(await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: a.refresh, deviceId: d.id } })).toMatchObject({ status: 401, body: { code: 'refresh_invalid' } });
    expect(await rowOf(a.devicePublicId)).toMatchObject({ revoke_reason: 'token_version' });
  });

  it('the push token is cleared on cap, reuse, mismatch and replaced too', async () => {
    await reset('admin');
    const d = newDevice();
    const first = await withPush(await w.login(w.c1, 'admin', d));
    const again = await withPush(await w.login(w.c1, 'admin', d));
    expect(await rowOf(first.devicePublicId)).toMatchObject({ revoke_reason: 'replaced', push_token: null });
    const thief = newDevice();
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: thief, body: { refreshToken: again.refresh, deviceId: thief.id } })).status).toBe(401);
    expect(await rowOf(again.devicePublicId)).toMatchObject({ revoke_reason: 'mismatch', push_token: null });
    const d3 = newDevice();
    const third = await withPush(await w.login(w.c1, 'admin', d3));
    const r = await w.call<{ refreshToken: string }>('POST', '/api/auth/mobile/refresh', { app: d3, body: { refreshToken: third.refresh, deviceId: d3.id } });
    expect(r.status).toBe(200);
    await w.c1.db.execute(sql`update user_sessions set revoked_at = now() - interval '200 seconds' where token_hash = ${sha(third.refresh)}`);
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d3, body: { refreshToken: third.refresh, deviceId: d3.id } })).status).toBe(401);
    expect(await rowOf(third.devicePublicId)).toMatchObject({ revoke_reason: 'reuse', push_token: null });
    await reset('admin');
    const all: StaffSignedIn[] = [];
    for (let i = 0; i < 5; i++) all.push(await withPush(await w.login(w.c1, 'admin', newDevice())));
    await w.c1.db.execute(sql`update staff_devices set last_seen_at = now() - interval '2 days' where public_id = ${all[2]!.devicePublicId}::uuid`);
    await w.login(w.c1, 'admin', newDevice());
    expect(await rowOf(all[2]!.devicePublicId)).toMatchObject({ revoke_reason: 'cap', push_token: null });
    expect((await me(all[2]!.access)).status).toBe(401);
  });
});

describe.skipIf(!w.up)('«أجهزتي» and the user form\'s «الأجهزة»', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('GET /api/auth/devices: the web sessions («متصفح») and the app devices, newest use first, `current` the caller\'s — never a token, id or hash', async () => {
    await reset('teacher');
    const d = newDevice({ label: 'Samsung Galaxy A54', platform: 'android', version: '1.2.3', build: 42 });
    const app = await w.login(w.c1, 'teacher', d);
    const web = await webSignIn('teacher');
    const fromApp = await w.call<StaffDeviceDto[]>('GET', '/api/auth/devices', { token: app.access });
    expect(fromApp.status).toBe(200);
    expect(fromApp.body).toHaveLength(2);
    const appRow = fromApp.body.find((x) => x.kind === 'app')!;
    expect(appRow).toEqual({
      id: app.devicePublicId, kind: 'app', label: 'Samsung Galaxy A54', platform: 'android', appVersion: '1.2.3', mode: 'staff', push: false,
      createdAt: expect.any(String), lastSeenAt: expect.any(String), current: true,
    });
    const webRow = fromApp.body.find((x) => x.kind === 'web')!;
    expect(webRow).toMatchObject({ id: expect.stringMatching(/^web:\d+$/), label: null, platform: null, appVersion: null, mode: null, push: false, current: false });
    expect(fromApp.text).not.toContain(d.id);
    expect(fromApp.text).not.toContain(sha(d.id));
    expect(fromApp.text).not.toContain(app.refresh);
    const fromWeb = await w.call<StaffDeviceDto[]>('GET', '/api/auth/devices', { token: web.access, cookie: web.cookie });
    expect(fromWeb.body.find((x) => x.kind === 'web')!.current).toBe(true);
    expect(fromWeb.body.find((x) => x.kind === 'app')!.current).toBe(false);
    // the push flag: a token AND the switch on
    await w.c1.db.execute(sql`update staff_devices set push_token = 'fcm-x-0123456789012345', push_enabled = true where public_id = ${app.devicePublicId}::uuid`);
    expect((await w.call<StaffDeviceDto[]>('GET', '/api/auth/devices', { token: app.access })).body.find((x) => x.kind === 'app')!.push).toBe(true);
    await w.c1.db.execute(sql`update staff_devices set push_enabled = false where public_id = ${app.devicePublicId}::uuid`);
    expect((await w.call<StaffDeviceDto[]>('GET', '/api/auth/devices', { token: app.access })).body.find((x) => x.kind === 'app')!.push).toBe(false);
    // DELETE web:<id> from the app: that web session ends
    expect((await w.call('DELETE', `/api/auth/devices/${encodeURIComponent(webRow.id)}`, { token: app.access })).status).toBe(204);
    expect((await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: web.cookie })).status).toBe(401);
    expect((await w.call<StaffDeviceDto[]>('GET', '/api/auth/devices', { token: app.access })).body.map((x) => x.kind)).toEqual(['app']);
    // another user's device: 404, nothing ended
    const other = await signIn('secretary');
    expect((await w.call('DELETE', `/api/auth/devices/${other.devicePublicId}`, { token: app.access })).status).toBe(404);
    expect((await me(other.access)).status).toBe(200);
  });

  it('the user form: users:manage only (403 for a secretary), the owner\'s devices only for an owner (403 owner_only)', async () => {
    await reset('owner');
    const owner = await signIn('owner');
    const admin = await w.webToken(w.c1, 'admin');
    const secretary = await w.webToken(w.c1, 'secretary');
    expect((await w.call('GET', `/api/users/${w.c1.users.teacher}/devices`, { token: secretary })).status).toBe(403);
    expect((await w.call('GET', `/api/users/${w.c1.users.owner}/devices`, { token: admin })).body).toMatchObject({ code: 'owner_only' });
    expect((await w.call('DELETE', `/api/users/${w.c1.users.owner}/devices`, { token: admin })).status).toBe(403);
    expect((await w.call('DELETE', `/api/users/${w.c1.users.owner}/devices/${owner.devicePublicId}`, { token: admin })).status).toBe(403);
    expect((await me(owner.access)).status).toBe(200);
    const ownerWeb = await w.webToken(w.c1, 'owner');
    const list = await w.call<StaffDeviceDto[]>('GET', `/api/users/${w.c1.users.owner}/devices`, { token: ownerWeb });
    expect(list.status).toBe(200);
    expect(list.body.map((x) => x.id)).toContain(owner.devicePublicId);
    expect((await w.call('GET', '/api/users/999999/devices', { token: admin })).status).toBe(404);
    // an app token of an admin manages users like a web one
    await reset('admin');
    const adminApp = await signIn('admin');
    expect((await w.call('GET', `/api/users/${w.c1.users.teacher}/devices`, { token: adminApp.access })).status).toBe(200);
  });

  it('read_only: «أجهزتي» and the revokes stay open; a new kiosk pairing is refused (402)', async () => {
    await reset('teacher');
    const a = await signIn('teacher');
    await w.c1.db.execute(sql`select 1`);
    const { platformDb } = await import('../../src/db/platform-db.js');
    await platformDb().execute(sql`update tenants set access = 'read_only' where id = ${w.c1.tenant.id}`);
    await w.restart(); // the host cache holds the tenant record
    try {
      const admin = await w.webToken(w.c1, 'admin');
      expect((await w.call('GET', '/api/auth/devices', { token: a.access })).status).toBe(200);
      expect((await w.call('POST', `/api/users/${w.c1.users.kiosk}/kiosk-pairing`, { token: admin })).status).toBe(402);
      expect((await w.call('DELETE', `/api/users/${w.c1.users.kiosk}/kiosk-pairing`, { token: admin })).status).toBe(204);
      expect((await w.call('DELETE', `/api/users/${w.c1.users.teacher}/devices/${a.devicePublicId}`, { token: admin })).status).toBe(204);
    } finally {
      await platformDb().execute(sql`update tenants set access = 'full' where id = ${w.c1.tenant.id}`);
      await w.restart();
    }
  });
});
