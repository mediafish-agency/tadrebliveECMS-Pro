/**
 * P8-A1 — kiosk pairing (docs/PHASE8-APPS-PLAN.md §2.5, §7 «Kiosk») over HTTP (staff-world.ts): the admin's code (users:manage,
 * a kiosk-only account only: 409 pairing_not_kiosk; 16 Crockford characters = 80 bits, only its hash stored, 10 minutes,
 * the URL on the primary host with the code in the fragment, shown once), the tablet's pair (the kiosk device, mode
 * `kiosk`, 365 days absolute; single use; expired, cancelled, replaced and unknown codes 422 pairing_invalid; the account
 * no longer kiosk-only counts a failure and 5 end the pairing), the tablet's token is a kiosk token (its device in «الأجهزة»,
 * revocable at once), and the pair limit (10 / min per address).
 */
import { listing, newDevice, deviceInfo, openWorld, sql, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { MOBILE_LIMITS, PAIRING_CODE_RE, formatPairingCode, type KioskPairingCreateResponse, type MobileAuthResponse, type StaffDeviceDto } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const DAY = 24 * 3600_000;
const create = async (user: 'kiosk' | 'kiosk2' | 'teacher' | 'owner' = 'kiosk') =>
  w.call<KioskPairingCreateResponse & { code?: string }>('POST', `/api/users/${w.c1.users[user]}/kiosk-pairing`, { token: await w.webToken(w.c1, 'admin') });
const pair = (code: string, d = newDevice({ label: 'Lenovo Tab M10' }), ip?: string) =>
  w.call<MobileAuthResponse & { code?: string }>('POST', '/api/auth/mobile/pair', { app: d, ip, body: { code, device: deviceInfo(d) } });

describe.skipIf(!w.up)('kiosk pairing', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await w.c1.db.execute(sql`delete from device_pairings`);
  });

  it('the admin\'s code: kiosk-only accounts only (409 pairing_not_kiosk), 80 bits shown once, only its hash stored, 10 minutes, the primary host\'s URL', async () => {
    expect(await create('teacher')).toMatchObject({ status: 409, body: { code: 'pairing_not_kiosk' } });
    expect(await create('owner')).toMatchObject({ status: 403, body: { code: 'owner_only' } });
    const secretary = await w.webToken(w.c1, 'secretary');
    expect((await w.call('POST', `/api/users/${w.c1.users.kiosk}/kiosk-pairing`, { token: secretary })).status).toBe(403);
    const r = await create();
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['code', 'expiresAt', 'url']);
    expect(r.body.code).toMatch(PAIRING_CODE_RE);
    expect(r.body.url).toBe(`https://${w.c1.host}/app/pair#c=${r.body.code}`);
    expect(Math.abs(new Date(r.body.expiresAt).getTime() - (Date.now() + MOBILE_LIMITS.pairing.codeTtlMin * 60_000))).toBeLessThan(30_000);
    const rows = (await w.c1.db.execute(sql`select user_id, code_hash, created_by, used_at from device_pairings`)).rows as { user_id: number; code_hash: string; created_by: number; used_at: Date | null }[];
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ user_id: w.c1.users.kiosk, created_by: w.c1.users.admin, used_at: null });
    expect(JSON.stringify(rows)).not.toContain(r.body.code);
    // a second pairing of the same account replaces the open one
    const again = await create();
    expect(again.body.code).not.toBe(r.body.code);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from device_pairings where user_id = ${w.c1.users.kiosk}`)).rows[0]).toEqual({ n: 1 });
    expect(await pair(r.body.code)).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
  });

  it('the tablet pairs: a kiosk device (365 days), the code used once; the token is the kiosk account\'s; the device listed and revocable at once', async () => {
    const r = await create();
    const d = newDevice({ label: 'Lenovo Tab M10' });
    // the app may send the code as a person typed it (formatted, lower case)
    const p = await pair(formatPairingCode(r.body.code).toLowerCase(), d);
    expect(p.status).toBe(200);
    expect(p.body.device.mode).toBe('kiosk');
    expect(p.body.user).toMatchObject({ id: w.c1.users.kiosk, perms: ['kiosk:checkin'] });
    const row = (await w.c1.db.execute(sql`select mode, hard_expires_at, user_id from staff_devices where public_id = ${p.body.device.id}::uuid`)).rows[0] as { mode: string; hard_expires_at: Date; user_id: number };
    expect(row.mode).toBe('kiosk');
    expect(Math.abs(new Date(row.hard_expires_at).getTime() - (Date.now() + MOBILE_LIMITS.kiosk.hardCapDays * DAY))).toBeLessThan(60_000);
    const used = (await w.c1.db.execute(sql`select used_at, device_id from device_pairings`)).rows[0] as { used_at: Date | null; device_id: number | null };
    expect(used.used_at).not.toBeNull();
    expect(used.device_id).not.toBeNull();
    expect((await w.call('GET', '/api/auth/me', { token: p.body.accessToken })).status).toBe(200);
    // single use
    expect(await pair(r.body.code)).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
    // listed on the kiosk account's form; an admin revokes it: the tablet is cut off at once
    const admin = await w.webToken(w.c1, 'admin');
    const list = await w.call<StaffDeviceDto[]>('GET', `/api/users/${w.c1.users.kiosk}/devices`, { token: admin });
    expect(list.body.find((x) => x.id === p.body.device.id)).toMatchObject({ kind: 'app', mode: 'kiosk', label: 'Lenovo Tab M10' });
    expect((await w.call('DELETE', `/api/users/${w.c1.users.kiosk}/devices/${p.body.device.id}`, { token: admin })).status).toBe(204);
    expect(await w.call('GET', '/api/auth/me', { token: p.body.accessToken })).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    // the tablet refreshes like any app device
    const d2 = newDevice();
    const r2 = await create();
    const p2 = await pair(r2.body.code, d2);
    const rf = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d2, body: { refreshToken: p2.body.refreshToken, deviceId: d2.id } });
    expect(rf.status).toBe(200);
    expect(rf.body.device.mode).toBe('kiosk');
  });

  it('expired, cancelled and unknown codes: 422 pairing_invalid; a malformed one 422 validation', async () => {
    const r = await create();
    await w.c1.db.execute(sql`update device_pairings set created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute'`);
    expect(await pair(r.body.code)).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
    const c = await create();
    expect((await w.call('DELETE', `/api/users/${w.c1.users.kiosk}/kiosk-pairing`, { token: await w.webToken(w.c1, 'admin') })).status).toBe(204);
    expect(await pair(c.body.code)).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
    expect(await pair('0123456789ABCDEF')).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
    expect(await pair('not a code')).toMatchObject({ status: 422, body: { code: 'validation' } });
  });

  it('the account no longer an active kiosk-only one: a failure of that pairing (422); 5 failures end it even once the account is fixed', async () => {
    const r = await create('kiosk2');
    const roleOf = (key: string) => sql`(select id from roles where key = ${key})`;
    await w.c1.db.execute(sql`insert into user_roles (user_id, role_id) values (${w.c1.users.kiosk2}, ${roleOf('teacher')})`);
    const { invalidateUserCache } = await import('../../src/auth/user-cache.js');
    invalidateUserCache(w.c1.tenant.id, w.c1.users.kiosk2);
    for (let i = 0; i < MOBILE_LIMITS.pairing.failuresPerPairing; i++) expect((await pair(r.body.code)).status).toBe(422);
    expect((await w.c1.db.execute(sql`select failures from device_pairings`)).rows[0]).toEqual({ failures: MOBILE_LIMITS.pairing.failuresPerPairing });
    await w.c1.db.execute(sql`delete from user_roles where user_id = ${w.c1.users.kiosk2} and role_id = ${roleOf('teacher')}`);
    expect(await pair(r.body.code)).toMatchObject({ status: 422, body: { code: 'pairing_invalid' } });
    // a deactivated kiosk account: a failure too
    const r2 = await create('kiosk2');
    await w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.kiosk2}`);
    expect((await pair(r2.body.code)).status).toBe(422);
    await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.kiosk2}`);
    expect((await pair(r2.body.code)).status).toBe(200);
  });

  it('the pair limit: 10 a minute per address (429), whatever device id is sent', async () => {
    const ip = '198.51.100.77';
    const codes: number[] = [];
    for (let i = 0; i < MOBILE_LIMITS.pairing.perIpPerMin + 2; i++) codes.push((await pair('0123456789ABCDEF', newDevice(), ip)).status);
    expect(codes.slice(0, MOBILE_LIMITS.pairing.perIpPerMin).every((s) => s === 422)).toBe(true);
    expect(codes.slice(MOBILE_LIMITS.pairing.perIpPerMin)).toEqual([429, 429]);
    // another address is not affected
    expect((await pair('0123456789ABCDEF', newDevice(), '198.51.100.78')).status).toBe(422);
  });

  it('the code hash is not a bare sha256 of the code (a leaked table is no lookup table of codes)', async () => {
    const r = await create();
    const [{ code_hash }] = (await w.c1.db.execute(sql`select code_hash from device_pairings`)).rows as { code_hash: string }[];
    expect(code_hash).not.toBe(createHash('sha256').update(r.body.code).digest('hex'));
  });
});
