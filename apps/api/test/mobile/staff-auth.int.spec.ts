/**
 * P8-A1 — the app's staff sign-in over HTTP (staff-world.ts: the real guards, TenancyModule, MobileModule on throw-away
 * `p8m` databases): login (AuthService's checks, a kiosk-only account 409 pairing_required), the MobileAuthResponse and
 * its `m:t:` token (fam + dev), the device row and the app family; the lifetimes table (30 days sliding, 180 days
 * absolute, the sooner one answered; 120 s reuse grace with ONE live row; device mismatch; the absolute cap); logout;
 * the same device signing in again; the 5-device LRU cap; a web family never refreshes here; the cookie endpoints
 * refuse an app origin; the center unlisted → the app's tokens die at their next call.
 */
import { DEV_ORIGIN, PHONES, deviceInfo, listing, newDevice, openWorld, passwordOf, sql, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import { MOBILE_LIMITS, MOBILE_REFRESH_TOKEN_RE, mobileAudience, type MobileAuthResponse } from '@ecms/shared';

const w: World = await openWorld();
void PHONES;

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const DAY = 24 * 3600_000;
const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });

interface DeviceRow {
  id: number; public_id: string; user_id: number; family_id: string; device_hash: string; mode: string; platform: string; app_version: string;
  build: number | null; os_version: string | null; label: string | null; hard_expires_at: Date; revoked_at: Date | null; revoke_reason: string | null; push_token: string | null;
}
const deviceRow = async (publicId: string): Promise<DeviceRow> =>
  (await w.c1.db.execute(sql`select * from staff_devices where public_id = ${publicId}::uuid`)).rows[0] as unknown as DeviceRow;
const me = (token: string, o: { center?: typeof w.c1 } = {}) => w.call('GET', '/api/auth/me', { token, center: o.center });

describe.skipIf(!w.up)('staff sign-in from the app', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await w.setRelease(null);
  });

  it('login → MobileAuthResponse: an m:t: token (fam + dev), the body refresh token, the device row bound to an app family', async () => {
    const d = newDevice({ label: 'Xiaomi Redmi Note 13' });
    const r = await w.login(w.c1, 'secretary', d);
    expect(r.status).toBe(200);
    const body = r.body as unknown as MobileAuthResponse;
    expect(Object.keys(body).sort()).toEqual(['accessToken', 'device', 'expiresIn', 'refreshExpiresAt', 'refreshToken', 'user']);
    expect(body.expiresIn).toBe(MOBILE_LIMITS.accessTtlSec);
    expect(body.refreshToken).toMatch(MOBILE_REFRESH_TOKEN_RE);
    expect(body.device.mode).toBe('staff');
    expect(body.user).toMatchObject({ id: w.c1.users.secretary, roles: ['secretary'] });
    const claims = jwt.decode<{ aud: string; sub: string; fam: string; dev: string; ver: number }>(body.accessToken);
    expect(claims).toMatchObject({ aud: mobileAudience('staff', w.c1.tenant.id), sub: String(w.c1.users.secretary), dev: body.device.id });
    // the device: the id's sha256 only, the client header's facts, 180 days absolute; its family is an app family
    const row = await deviceRow(body.device.id);
    expect(row).toMatchObject({ user_id: w.c1.users.secretary, family_id: claims!.fam, device_hash: sha(d.id), mode: 'staff', platform: 'android', app_version: '1.0.0', build: 1, os_version: '14', label: 'Xiaomi Redmi Note 13', revoked_at: null });
    expect(Math.abs(new Date(row.hard_expires_at).getTime() - (Date.now() + MOBILE_LIMITS.staff.hardCapDays * DAY))).toBeLessThan(60_000);
    const sessions = (await w.c1.db.execute(sql`select client, token_hash, user_agent from user_sessions where family_id = ${claims!.fam}`)).rows as { client: string; token_hash: string; user_agent: string }[];
    expect(sessions).toEqual([{ client: 'app', token_hash: sha(body.refreshToken), user_agent: 'ECMS-App/1.0.0 (android 14; 1)' }]);
    expect(JSON.stringify(row)).not.toContain(d.id);
    // the sliding expiry (30 days) is sooner than the absolute cap
    expect(Math.abs(new Date(body.refreshExpiresAt).getTime() - (Date.now() + MOBILE_LIMITS.staff.refreshTtlDays * DAY))).toBeLessThan(60_000);
    expect(r.body).not.toHaveProperty('code');
    // the token opens staff routes on this center only — and never a portal route
    expect((await me(r.access)).status).toBe(200);
    expect((await me(r.access, { center: w.c2 })).status).toBe(401);
    expect((await w.call('GET', '/api/portal/me', { token: r.access })).status).toBe(401);
  });

  it('AuthService\'s checks: a wrong password 401, an unknown login 401 (the dummy hash), the lockout 429, a disabled account 403', async () => {
    const d = newDevice();
    const bad = await w.call('POST', '/api/auth/mobile/login', { app: d, body: { login: w.c1.logins.teacher, password: 'nope', device: deviceInfo(d) } });
    expect(bad).toMatchObject({ status: 401, body: { code: 'invalid_credentials' } });
    const unknown = await w.call('POST', '/api/auth/mobile/login', { app: d, body: { login: 'nobody-here', password: 'nope', device: deviceInfo(d) } });
    expect(unknown).toMatchObject({ status: 401, body: { code: 'invalid_credentials' } });
    for (let i = 0; i < 9; i++) await w.call('POST', '/api/auth/mobile/login', { app: newDevice(), body: { login: w.c1.logins.accountant, password: 'nope', device: deviceInfo(newDevice()) } });
    const locked = await w.call('POST', '/api/auth/mobile/login', { app: newDevice(), body: { login: w.c1.logins.accountant, password: 'nope', device: deviceInfo(newDevice()) } });
    expect(locked).toMatchObject({ status: 429, body: { code: 'account_locked' } });
    await w.c1.db.execute(sql`update users set locked_until = null, failed_logins = 0 where id = ${w.c1.users.accountant}`);
    await w.c1.db.execute(sql`update users set active = false where id = ${w.c1.users.accountant}`);
    const disabled = await w.login(w.c1, 'accountant', newDevice());
    expect(disabled.status).toBe(403);
    expect(disabled.body.code).toBe('account_disabled');
    await w.c1.db.execute(sql`update users set active = true where id = ${w.c1.users.accountant}`);
    // nothing was created for any of them
    expect((await w.c1.db.execute(sql`select count(*)::int as n from staff_devices where user_id in (${w.c1.users.teacher}, ${w.c1.users.accountant})`)).rows[0]).toEqual({ n: 0 });
  });

  it('a kiosk-only account cannot sign in with a password from the app: 409 pairing_required (kiosks pair)', async () => {
    const r = await w.login(w.c1, 'kiosk', newDevice());
    expect(r.status).toBe(409);
    expect(r.body).toMatchObject({ code: 'pairing_required', message: { ar: expect.stringContaining('جهاز الحضور الذاتي') } });
    // the web login of the same account is unchanged (the browser kiosk keeps working)
    const web = await w.call('POST', '/api/auth/login', { body: { login: w.c1.logins.kiosk, password: passwordOf('kiosk', 1) }, ecms: true });
    expect(web.status).toBe(200);
  });

  it('refresh rotates within the family; the old token within 120 s gets the answer again (ONE live row: the lost answer\'s successor dies)', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'teacher', d);
    const r1 = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(r1.status).toBe(200);
    expect(r1.body.refreshToken).not.toBe(s.refresh);
    expect(r1.body.device).toEqual({ id: s.devicePublicId, mode: 'staff' });
    // the answer was lost: the app retries with the same token inside the grace
    const r2 = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(r2.status).toBe(200);
    const fam = jwt.decode<{ fam: string }>(s.access)!.fam;
    const live = (await w.c1.db.execute(sql`select token_hash from user_sessions where family_id = ${fam} and revoked_at is null`)).rows as { token_hash: string }[];
    expect(live).toEqual([{ token_hash: sha(r2.body.refreshToken) }]);
    // the retry's token works; the lost answer's does not mint anything new after the grace
    const r3 = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: r2.body.refreshToken, deviceId: d.id } });
    expect(r3.status).toBe(200);
    expect((await me(r3.body.accessToken)).status).toBe(200);
  });

  it('reuse after the 120 s grace ends the family AND the device (refresh_reused; reason reuse; the access token 401 token_revoked at once)', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'admin', d);
    const r1 = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(r1.status).toBe(200);
    await w.c1.db.execute(sql`update user_sessions set revoked_at = now() - make_interval(secs => ${MOBILE_LIMITS.reuseGraceMs / 1000 + 1}) where token_hash = ${sha(s.refresh)}`);
    const reused = await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(reused).toMatchObject({ status: 401, body: { code: 'refresh_reused' } });
    expect(await deviceRow(s.devicePublicId)).toMatchObject({ revoke_reason: 'reuse' });
    expect(await me(r1.body.accessToken)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: r1.body.refreshToken, deviceId: d.id } })).status).toBe(401);
  });

  it('a refresh from another device id: 401 device_mismatch, the family and the device end (a theft signal)', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'secretary', d);
    const thief = newDevice();
    const r = await w.call('POST', '/api/auth/mobile/refresh', { app: thief, body: { refreshToken: s.refresh, deviceId: thief.id } });
    expect(r).toMatchObject({ status: 401, body: { code: 'device_mismatch', message: { ar: expect.any(String), en: expect.any(String) } } });
    expect(await deviceRow(s.devicePublicId)).toMatchObject({ revoke_reason: 'mismatch' });
    expect(await me(s.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    // the real device's next refresh fails too
    expect(await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).toMatchObject({ status: 401, body: { code: 'refresh_invalid' } });
  });

  it('the absolute cap (hard_expires_at) ends the device: refresh_expired; and the access token is refused at once', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'secretary', d);
    await w.c1.db.execute(sql`update staff_devices set hard_expires_at = now() - interval '1 second', created_at = now() - interval '181 days' where public_id = ${s.devicePublicId}::uuid`);
    expect(await me(s.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    const r = await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(r).toMatchObject({ status: 401, body: { code: 'refresh_expired' } });
    expect(await deviceRow(s.devicePublicId)).toMatchObject({ revoke_reason: 'expired' });
  });

  it('the sliding expiry passed: refresh_expired (device `expired`); refreshExpiresAt is the SOONER of the sliding and the absolute expiry', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'teacher', d);
    const fam = jwt.decode<{ fam: string }>(s.access)!.fam;
    await w.c1.db.execute(sql`update user_sessions set expires_at = now() - interval '1 second' where family_id = ${fam}`);
    expect(await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).toMatchObject({ status: 401, body: { code: 'refresh_expired' } });
    expect(await deviceRow(s.devicePublicId)).toMatchObject({ revoke_reason: 'expired' });
    // a device 170 days old: its absolute cap (10 days away) is sooner than 30 days of sliding
    const d2 = newDevice();
    const s2 = await w.login(w.c1, 'teacher', d2);
    await w.c1.db.execute(sql`update staff_devices set hard_expires_at = now() + interval '240 hours' where public_id = ${s2.devicePublicId}::uuid`);
    const r = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d2, body: { refreshToken: s2.refresh, deviceId: d2.id } });
    expect(r.status).toBe(200);
    expect(Math.abs(new Date(r.body.refreshExpiresAt).getTime() - (Date.now() + 10 * DAY))).toBeLessThan(60_000);
  });

  it('a WEB family\'s refresh token never refreshes through the app\'s endpoint (refresh_invalid; the web session untouched)', async () => {
    const web = await w.call('POST', '/api/auth/login', { body: { login: w.c1.logins.admin, password: passwordOf('admin', 1) }, ecms: true });
    expect(web.status).toBe(200);
    const cookie = String((web.headers['set-cookie'] as string[]).find((c) => c.startsWith('ecms_rt='))).split(';')[0]!.slice('ecms_rt='.length);
    const token = decodeURIComponent(cookie);
    const d = newDevice();
    expect(await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: token, deviceId: d.id } })).toMatchObject({ status: 401, body: { code: 'refresh_invalid' } });
    const row = (await w.c1.db.execute(sql`select revoked_at from user_sessions where token_hash = ${sha(token)}`)).rows[0] as { revoked_at: Date | null };
    expect(row.revoked_at).toBeNull();
    // and the app's logout with it changes nothing either
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: token, deviceId: d.id } })).status).toBe(204);
    expect(((await w.c1.db.execute(sql`select revoked_at from user_sessions where token_hash = ${sha(token)}`)).rows[0] as { revoked_at: Date | null }).revoked_at).toBeNull();
  });

  it('logout ends the family and the device (`logout`); the token is refused at once; a second logout and an unknown token: 204', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'secretary', d);
    const out = await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(out.status).toBe(204);
    expect(out.text).toBe('');
    expect(await deviceRow(s.devicePublicId)).toMatchObject({ revoke_reason: 'logout', push_token: null });
    expect(await me(s.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).status).toBe(204);
    expect((await w.call('POST', '/api/auth/mobile/logout', { app: d, body: { refreshToken: 'A'.repeat(43), deviceId: d.id } })).status).toBe(204);
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).status).toBe(401);
  });

  it('the same device signing in again replaces its older row (`replaced`); the cap keeps 5 live devices (the least recently seen ends: `cap`)', async () => {
    await w.c1.db.execute(sql`delete from staff_devices where user_id = ${w.c1.users.accountant}`);
    const d = newDevice();
    const first = await w.login(w.c1, 'accountant', d);
    const again = await w.login(w.c1, 'accountant', d);
    expect(again.status).toBe(200);
    expect(again.devicePublicId).not.toBe(first.devicePublicId);
    expect(await deviceRow(first.devicePublicId)).toMatchObject({ revoke_reason: 'replaced' });
    expect(await me(first.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    const ids = [again.devicePublicId];
    for (let i = 0; i < 4; i++) ids.push((await w.login(w.c1, 'accountant', newDevice())).devicePublicId);
    // the oldest seen is the `again` device: a 6th device ends it
    await w.c1.db.execute(sql`update staff_devices set last_seen_at = now() - interval '1 day' where public_id = ${again.devicePublicId}::uuid`);
    const sixth = await w.login(w.c1, 'accountant', newDevice());
    expect(sixth.status).toBe(200);
    expect(await deviceRow(again.devicePublicId)).toMatchObject({ revoke_reason: 'cap' });
    const live = (await w.c1.db.execute(sql`select count(*)::int as n from staff_devices where user_id = ${w.c1.users.accountant} and revoked_at is null`)).rows[0];
    expect(live).toEqual({ n: MOBILE_LIMITS.staff.maxLiveDevices });
  });

  it('the cookie endpoints still refuse the app\'s origins (403 bad_origin), the center listed or not', async () => {
    for (const origin of ['capacitor://localhost', 'https://localhost', DEV_ORIGIN]) {
      expect(await w.call('POST', '/api/auth/refresh', { ecms: true, origin })).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
      expect(await w.call('POST', '/api/portal/auth/refresh', { ecms: true, origin })).toMatchObject({ status: 403 });
    }
  });

  it('the center leaves `apps.mobile`: its app tokens are refused at the next call (token_revoked), its app routes 404 mobile_disabled; listed again → they work', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'secretary', d);
    const web = await w.webToken(w.c1, 'secretary');
    await w.setApps(listing([w.c2.tenant.id]));
    expect(await me(s.access)).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect(await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).toMatchObject({ status: 404, body: { code: 'mobile_disabled' } });
    // the web is untouched
    expect((await me(web)).status).toBe(200);
    await w.setApps(listing([w.c1.tenant.id]));
    expect((await me(s.access)).status).toBe(200);
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } })).status).toBe(200);
  });

  it('the bodies are strict: a malformed device id, refresh token or platform is 422 validation; the answers are no-store', async () => {
    const d = newDevice();
    const bad = await w.call('POST', '/api/auth/mobile/login', { app: d, body: { login: w.c1.logins.teacher, password: passwordOf('teacher', 1), device: { ...deviceInfo(d), id: 'not-a-uuid' } } });
    expect(bad).toMatchObject({ status: 422, body: { code: 'validation' } });
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: 'short', deviceId: d.id } })).status).toBe(422);
    const ok = await w.login(w.c1, 'teacher', d);
    expect(ok.status).toBe(200);
    const r = await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: ok.refresh, deviceId: d.id } });
    expect(r.headers['cache-control']).toBe('no-store');
  });
});
