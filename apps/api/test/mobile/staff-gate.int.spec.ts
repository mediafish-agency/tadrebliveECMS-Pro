/**
 * P8-A1 — MobileGateGuard's steps 2–4 (auth/guards/mobile-gate.guard.ts) over HTTP on the app's real routes
 * (staff-world.ts): step 1 first (an unlisted center: 404 mobile_disabled whatever the request carries); 2. X-ECMS-Client
 * required (400 mobile_client_required: absent, malformed, too long); 3. Origin absent or an app origin (the two
 * Capacitor origins, MOBILE_DEV_ORIGINS outside production), else 403 bad_origin; 4. the sign-ins refuse a version below
 * `app_release.<platform>.min` (426 app_update_required) — per platform, the other routes never, a missing / default
 * setting never (fail-open).
 */
import { DEV_ORIGIN, clientHeader, deviceInfo, listing, newDevice, openWorld, passwordOf, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, MOBILE_ERRORS } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const loginBody = (d = newDevice()) => ({ login: w.c1.logins.teacher, password: passwordOf('teacher', 1), device: deviceInfo(d) });

describe.skipIf(!w.up)('the gate, steps 2–4', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await w.setRelease(null);
  });

  it('step 1 runs first: an unlisted center answers 404 mobile_disabled whatever the request carries', async () => {
    for (const o of [{}, { app: newDevice() }, { origin: 'https://evil.example' }]) {
      expect(await w.call('POST', '/api/auth/mobile/login', { center: w.c2, body: loginBody(), ...o })).toMatchObject({ status: 404, body: { code: 'mobile_disabled' } });
    }
  });

  it('step 2: X-ECMS-Client is required and must parse (400 mobile_client_required, Egyptian MSA + English)', async () => {
    const body = loginBody();
    const none = await w.call('POST', '/api/auth/mobile/login', { body });
    expect(none).toMatchObject({ status: 400, body: { code: 'mobile_client_required', message: MOBILE_ERRORS.mobile_client_required.message } });
    for (const bad of ['ECMS-App/1.0 (android 14; 1)', 'ECMS-App/1.0.0 (windows 11; 1)', 'Mozilla/5.0', `ECMS-App/1.0.0 (android ${'1'.repeat(200)}; 1)`, 'ECMS-App/01.0.0 (ios 17.5; 3)']) {
      expect((await w.call('POST', '/api/auth/mobile/login', { body, headers: { 'x-ecms-client': bad } })).status, bad).toBe(400);
    }
    for (const path of ['/api/auth/mobile/refresh', '/api/auth/mobile/logout', '/api/auth/mobile/pair']) {
      expect((await w.call('POST', path, { body: {} })).body, path).toMatchObject({ code: 'mobile_client_required' });
    }
    // a valid header (no device header needed by the gate): the login runs
    const d = newDevice({ platform: 'ios', os: '17.5', build: 3 });
    expect((await w.call('POST', '/api/auth/mobile/login', { body: loginBody(d), headers: { 'x-ecms-client': clientHeader(d) } })).status).toBe(200);
  });

  it('step 3: no Origin or an app origin passes; a browser page of any other site: 403 bad_origin', async () => {
    for (const origin of [undefined, 'capacitor://localhost', 'https://localhost', DEV_ORIGIN]) {
      expect((await w.call('POST', '/api/auth/mobile/login', { app: newDevice(), body: loginBody(), origin })).status, String(origin)).toBe(200);
    }
    for (const origin of ['https://evil.example', `https://${w.c1.host}`, 'http://localhost:4300', 'capacitor://evil', 'null']) {
      expect(await w.call('POST', '/api/auth/mobile/login', { app: newDevice(), body: loginBody(), origin }), origin).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
    }
  });

  it('step 4: login and pair below app_release.<platform>.min → 426 app_update_required; refresh / logout never; the other platform and a missing setting never', async () => {
    const old = newDevice({ version: '1.4.9' });
    const current = newDevice({ version: '1.5.0' });
    const ios = newDevice({ platform: 'ios', os: '17.5', version: '1.0.0' });
    const signedIn = await w.login(w.c1, 'teacher', old);
    expect(signedIn.status).toBe(200);
    await w.setRelease({
      ...DEFAULT_PLATFORM_SETTINGS.app_release,
      android: { latest: '1.6.0', min: '1.5.0', soft: null, storeUrl: 'https://play.google.com/store/apps/details?id=live.tadreb.ecms.app' },
    });
    const refused = await w.call('POST', '/api/auth/mobile/login', { app: old, body: loginBody(old) });
    expect(refused).toMatchObject({ status: 426, body: { code: 'app_update_required', message: MOBILE_ERRORS.app_update_required.message } });
    expect((await w.call('POST', '/api/auth/mobile/pair', { app: old, body: { code: '0123456789ABCDEF', device: deviceInfo(old) } })).status).toBe(426);
    expect((await w.call('POST', '/api/auth/mobile/login', { app: current, body: loginBody(current) })).status).toBe(200);
    expect((await w.call('POST', '/api/auth/mobile/login', { app: ios, body: loginBody(ios) })).status).toBe(200);
    // a signed-in old version keeps refreshing (the app shows its own update gate from /api/public/app/version)
    expect((await w.call('POST', '/api/auth/mobile/refresh', { app: old, body: { refreshToken: signedIn.refresh, deviceId: old.id } })).status).toBe(200);
    // the header's version decides (not the body's)
    expect((await w.call('POST', '/api/auth/mobile/login', { app: old, body: loginBody(current) })).status).toBe(426);
    await w.setRelease(null);
    expect((await w.call('POST', '/api/auth/mobile/login', { app: old, body: loginBody(old) })).status).toBe(200);
  });
});
