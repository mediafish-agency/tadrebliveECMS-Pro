/**
 * P8-Q — the adversarial review of docs/PHASE8-APPS-PLAN.md §7 at integration (CONTRACTS «Phase 8 — integration»): each
 * real finding fixed with its spec here (staff-world.ts: the real guards, TenancyModule, PortalModule, MobileModule):
 *  1. an app's refresh token never works as the BROWSER's refresh cookie — staff (user_sessions.client) and portal (a
 *     family bound to a portal_devices row): the web endpoints answer 401 and leave the app's family alone (it refreshed
 *     into a web session before, past the device binding, the absolute cap and the `apps.mobile` switch);
 *  2. a kiosk tablet whose account is no longer kiosk-only (its role widened after the pairing) is refused at once and
 *     its refresh ends it (`token_version`); a kiosk account manages no device (403 on «أجهزتي»'s routes);
 *  3. the self-erase keeps what the number's limits count (its attempts and code challenges) and answers 404
 *     mobile_disabled while the center is not listed.
 */
import { PHONES, deviceInfo, listing, newDevice, openWorld, sql, type AppDevice, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { KIOSK_PERM, type KioskPairingCreateResponse, type MobileAuthResponse, type MobilePortalAuthResponse } from '@ecms/shared';
import { invalidateUserCache } from '../../src/auth/user-cache.js';
import { lastLoggedOtp } from '../../src/commerce/otp/otp-delivery.js';
import { platformDb } from '../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const P = '/api/portal/auth/mobile';
const deviceRow = async (table: 'staff_devices' | 'portal_devices', publicId: string) =>
  (await w.c1.db.execute(sql.raw(`select * from ${table} where public_id = '${publicId}'::uuid`))).rows[0] as Record<string, unknown> | undefined;

async function portalAppSignIn(phone: string, d: AppDevice = newDevice()) {
  const r = await w.call<{ challengeId: string }>('POST', `${P}/request`, { app: d, body: { phone } });
  if (r.status !== 200) throw new Error(`request ${r.status} ${r.text}`);
  const v = await w.call<MobilePortalAuthResponse>('POST', `${P}/verify`, { app: d, body: { challengeId: r.body.challengeId, phone, code: lastLoggedOtp(phone), device: deviceInfo(d) } });
  if (v.status !== 200) throw new Error(`verify ${v.status} ${v.text}`);
  return { ...v, device: d };
}

describe.skipIf(!w.up)('P8-Q: an app refresh token is never the browser\'s refresh cookie', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('staff: POST /api/auth/refresh (cookie, X-ECMS, no Origin) with the app\'s token → 401; no web row is minted; the app still refreshes on its device', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'secretary', d);
    expect(s.status).toBe(200);
    const asWeb = await w.call('POST', '/api/auth/refresh', { ecms: true, cookie: `ecms_rt=${encodeURIComponent(s.refresh)}` });
    expect(asWeb.status).toBe(401);
    // at most the browser's cookie cleared — never a new one
    expect(String(asWeb.headers['set-cookie'] ?? '')).not.toMatch(/ecms_rt=[A-Za-z0-9_-]{20,}/);
    // the web logout with it changes nothing either
    await w.call('POST', '/api/auth/logout', { ecms: true, cookie: `ecms_rt=${encodeURIComponent(s.refresh)}` });
    const fam = ((await w.c1.db.execute(sql`select family_id from staff_devices where public_id = ${s.devicePublicId}::uuid`)).rows[0] as { family_id: string }).family_id;
    const rows = (await w.c1.db.execute(sql`select client, revoked_at from user_sessions where family_id = ${fam} order by id`)).rows as { client: string; revoked_at: Date | null }[];
    expect(rows).toEqual([{ client: 'app', revoked_at: null }]);
    const r = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: s.refresh, deviceId: d.id } });
    expect(r.status).toBe(200);
    expect(await deviceRow('staff_devices', s.devicePublicId)).toMatchObject({ revoked_at: null });
    // and the other way round: a browser's token is not the app's (unchanged)
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: d, body: { refreshToken: 'x'.repeat(43), deviceId: d.id } })).status).toBe(401);
  });

  it('portal: POST /api/portal/auth/refresh with the app family\'s token → 401, the family untouched; the app still refreshes', async () => {
    const a = await portalAppSignIn(PHONES.G3);
    const asWeb = await w.call('POST', '/api/portal/auth/refresh', { ecms: true, cookie: `ecms_prt=${encodeURIComponent(a.body.refreshToken)}` });
    expect(asWeb.status).toBe(401);
    expect(String(asWeb.headers['set-cookie'] ?? '')).not.toMatch(/ecms_prt=[A-Za-z0-9_-]{20,}/);
    await w.call('POST', '/api/portal/auth/logout', { ecms: true, cookie: `ecms_prt=${encodeURIComponent(a.body.refreshToken)}` });
    const r = await w.call<MobilePortalAuthResponse>('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } });
    expect(r.status).toBe(200);
    expect(await deviceRow('portal_devices', a.body.device.id)).toMatchObject({ revoked_at: null });
  });
});

describe.skipIf(!w.up)('P8-Q: kiosk tablets', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await w.c1.db.execute(sql`delete from device_pairings`);
  });

  const pairKiosk = async () => {
    const created = await w.call<KioskPairingCreateResponse>('POST', `/api/users/${w.c1.users.kiosk}/kiosk-pairing`, { token: await w.webToken(w.c1, 'admin') });
    expect(created.status).toBe(200);
    const d = newDevice({ label: 'Lenovo Tab M10' });
    const p = await w.call<MobileAuthResponse>('POST', '/api/auth/mobile/pair', { app: d, body: { code: created.body.code, device: deviceInfo(d) } });
    expect(p.status).toBe(200);
    return { d, access: p.body.accessToken, refresh: p.body.refreshToken, publicId: p.body.device.id };
  };

  it('a kiosk account manages no device: «أجهزتي»\'s three routes answer 403 to the tablet\'s token and to the account\'s web session', async () => {
    const k = await pairKiosk();
    const web = await w.webToken(w.c1, 'kiosk');
    for (const token of [k.access, web]) {
      expect(await w.call('GET', '/api/auth/devices', { token, app: token === k.access ? k.d : null })).toMatchObject({ status: 403, body: { code: 'forbidden' } });
      expect((await w.call('DELETE', '/api/auth/devices?others=1', { token, app: token === k.access ? k.d : null })).status).toBe(403);
      expect((await w.call('DELETE', `/api/auth/devices/${k.publicId}`, { token, app: token === k.access ? k.d : null })).status).toBe(403);
    }
    expect(await deviceRow('staff_devices', k.publicId)).toMatchObject({ revoked_at: null });
    // the staff still manage it from the user's «الأجهزة»
    expect((await w.call('GET', `/api/users/${w.c1.users.kiosk}/devices`, { token: await w.webToken(w.c1, 'admin') })).status).toBe(200);
  });

  it('the kiosk role widened after the pairing: the tablet\'s token is refused at once (token_revoked) and its refresh ends it (`token_version`)', async () => {
    const k = await pairKiosk();
    expect((await w.call('GET', '/api/auth/me', { token: k.access, app: k.d })).status).toBe(200);
    try {
      await w.c1.db.execute(sql`update roles set permissions = array[${KIOSK_PERM}, 'student:read']::text[] where key = 'kiosk'`);
      invalidateUserCache(w.c1.tenant.id);
      expect(await w.call('GET', '/api/auth/me', { token: k.access, app: k.d })).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
      expect(await w.call('POST', '/api/auth/mobile/refresh', { app: k.d, body: { refreshToken: k.refresh, deviceId: k.d.id } })).toMatchObject({ status: 401, body: { code: 'refresh_invalid' } });
      expect(await deviceRow('staff_devices', k.publicId)).toMatchObject({ revoke_reason: 'token_version' });
    } finally {
      await w.c1.db.execute(sql`update roles set permissions = array[${KIOSK_PERM}]::text[] where key = 'kiosk'`);
      invalidateUserCache(w.c1.tenant.id);
    }
    // kiosk-only again: a NEW pairing works (the ended tablet stays ended)
    const again = await pairKiosk();
    expect((await w.call('GET', '/api/auth/me', { token: again.access, app: again.d })).status).toBe(200);
  });
});

describe.skipIf(!w.up)('P8-Q: «حذف حسابي في البوابة» never gives codes back, and is closed with the app', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await platformDb().execute(sql`delete from otp_challenges`);
    await w.c1.db.execute(sql`delete from portal_auth_attempts`);
    await w.c1.db.execute(sql`delete from portal_identities`);
  });

  it('sign in → erase, three times on one device: the 4th code request is refused (the number\'s limit kept counting)', async () => {
    const d = newDevice();
    for (let i = 0; i < 3; i++) {
      const a = await portalAppSignIn(PHONES.G1, d);
      expect((await w.call('POST', '/api/portal/me/erase', { token: a.body.accessToken, body: { confirm: true } })).status).toBe(204);
    }
    const kept = (await platformDb().execute(sql`select count(*)::int as n from otp_challenges where purpose = 'portal_login' and tenant_id = ${w.c1.tenant.id}`)).rows[0];
    expect(kept).toEqual({ n: 3 });
    expect(((await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts`)).rows[0] as { n: number }).n).toBeGreaterThanOrEqual(3);
    const fourth = await w.call<{ code: string }>('POST', `${P}/request`, { app: d, body: { phone: PHONES.G1 } });
    expect(fourth.status).toBe(429);
  });

  it('404 mobile_disabled while the center is not listed — a browser\'s portal token included; nothing erased', async () => {
    const a = await portalAppSignIn(PHONES.G3);
    await w.setApps(listing([w.c2.tenant.id]));
    // the browser's own portal session (a `p:` token) on the unlisted center
    const r = await w.call<{ challengeId: string }>('POST', '/api/portal/auth/request', { ecms: true, body: { phone: PHONES.G3 } });
    const v = await w.call<{ accessToken: string }>('POST', '/api/portal/auth/verify', { ecms: true, body: { challengeId: r.body.challengeId, phone: PHONES.G3, code: lastLoggedOtp(PHONES.G3) } });
    expect(v.status).toBe(200);
    expect(await w.call('POST', '/api/portal/me/erase', { token: v.body.accessToken, body: { confirm: true } })).toMatchObject({ status: 404, body: { code: 'mobile_disabled' } });
    // the app's own token is refused before it (the guard: the center unlisted)
    expect((await w.call('POST', '/api/portal/me/erase', { token: a.body.accessToken, body: { confirm: true } })).status).toBe(401);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from portal_identities where phone_e164 = ${PHONES.G3}`)).rows[0]).toEqual({ n: 1 });
  });
});
