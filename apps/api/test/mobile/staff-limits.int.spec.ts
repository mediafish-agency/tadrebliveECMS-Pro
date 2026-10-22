/**
 * P8-A1 — the throttler's device tracker and the named `ip` throttler (auth/guards/throttler.guard.ts; docs/PHASE8-APPS-PLAN.md
 * §2.11, §7 «Rate-limit bypass by device rotation») over HTTP (staff-world.ts):
 *   - an app request (X-ECMS-Client + X-ECMS-Device) on a LISTED center is counted per host + address + device, with a
 *     per-address ceiling: the global 300 / 1,200, the app's login 10 / 40, refresh 30 / 600;
 *   - rotating device ids from one address stops at the address's ceiling (50 ids → the 41st login is 429);
 *   - a web route keeps its own limit as the address's ceiling whatever app headers it gets (the web login: 10);
 *   - a web request, an app request without a device id, and ANY request while the app is OFF are counted exactly as
 *     before (no `-ip` header);
 *   - p9-fix's IPv6 keying stays: the addresses of one /64 share every ceiling.
 */
import { deviceInfo, listing, newDevice, openWorld, passwordOf, type World } from './staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MOBILE_LIMITS } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

let n = 0;
const addr = () => `203.0.113.${++n}`;
const badLogin = (ip: string, d = newDevice(), path = '/api/auth/mobile/login') =>
  w.call('POST', path, { ip, app: d, body: { login: 'nobody-at-all', password: 'nope', device: deviceInfo(d) } });

describe.skipIf(!w.up)('rate limits for app clients', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
  });

  it('an app request on a listed center: per device (300) with the address\'s ceiling (1,200); the web and the OFF center as before', async () => {
    const d = newDevice();
    // (the throttler runs before the auth guard: a 401 carries its headers)
    const app = await w.call('GET', '/api/auth/me', { app: d, ip: addr() });
    expect(app.headers['x-ratelimit-limit']).toBe('300');
    expect(app.headers['x-ratelimit-limit-ip']).toBe(String(MOBILE_LIMITS.throttle.perIpPerMin));
    const web = await w.call('GET', '/api/auth/me', { ip: addr() });
    expect(web.headers['x-ratelimit-limit']).toBe('300');
    expect(web.headers['x-ratelimit-limit-ip']).toBeUndefined();
    // no device id: counted as a web request
    expect((await w.call('GET', '/api/auth/me', { app: d, noDeviceHeader: true, ip: addr() })).headers['x-ratelimit-limit-ip']).toBeUndefined();
    // a malformed device id: the same
    expect((await w.call('GET', '/api/auth/me', { ip: addr(), headers: { 'x-ecms-client': 'ECMS-App/1.0.0 (android 14; 1)', 'x-ecms-device': 'nope' } })).headers['x-ratelimit-limit-ip']).toBeUndefined();
    // a route that skips the throttler skips the address's ceiling too (the boot)
    expect((await w.call('GET', '/api/boot', { app: d, ip: addr() })).headers['x-ratelimit-limit-ip']).toBeUndefined();
    // the center not listed: the app's headers change nothing
    const off = await w.call('GET', '/api/auth/me', { app: d, ip: addr(), center: w.c2 });
    expect(off.headers['x-ratelimit-limit-ip']).toBeUndefined();
    expect(off.headers['x-ratelimit-remaining']).toBeDefined();
  });

  it('the app\'s login: 10 a minute per device, 40 per address — 50 rotating device ids stop at the address\'s ceiling', async () => {
    const ip = addr();
    const d = newDevice();
    const same: number[] = [];
    for (let i = 0; i < 11; i++) same.push((await badLogin(ip, d)).status);
    expect(same.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(same[10]).toBe(429);
    // another device from the same address still gets through (until the address's 40)
    expect((await badLogin(ip)).status).toBe(401);
    const rotating: number[] = [];
    for (let i = 0; i < 50; i++) rotating.push((await badLogin(ip)).status);
    // the address counted 10 + 1 passes (the blocked 11th stopped at its device's limit): 40 in all pass, then 429
    const passed = rotating.filter((s) => s === 401).length;
    expect(10 + 1 + passed).toBe(MOBILE_LIMITS.staffLogin.perIpPerMin);
    expect(rotating.slice(passed).every((s) => s === 429)).toBe(true);
    // a fresh address is not affected
    expect((await badLogin(addr())).status).toBe(401);
  });

  it('the web login keeps its 10 a minute per address whatever app headers it is sent', async () => {
    const ip = addr();
    const out: number[] = [];
    for (let i = 0; i < 12; i++) {
      const d = newDevice();
      out.push((await w.call('POST', '/api/auth/login', { ip, app: d, ecms: true, body: { login: 'nobody-at-all', password: 'nope' } })).status);
    }
    expect(out.slice(0, 10).every((s) => s === 401)).toBe(true);
    expect(out.slice(10)).toEqual([429, 429]);
  });

  it('refresh: 30 a minute per device (the address\'s ceiling 600)', async () => {
    const d = newDevice();
    const s = await w.login(w.c1, 'teacher', d, { ip: addr() });
    expect(s.status).toBe(200);
    const ip = addr();
    const statuses: number[] = [];
    let first: Record<string, unknown> = {};
    for (let i = 0; i < 31; i++) {
      const r = await w.call('POST', '/api/auth/mobile/refresh', { ip, app: d, body: { refreshToken: 'A'.repeat(43), deviceId: d.id } });
      if (i === 0) first = r.headers;
      statuses.push(r.status);
    }
    expect(first['x-ratelimit-limit']).toBe(String(MOBILE_LIMITS.refresh.perDevicePerMin));
    expect(first['x-ratelimit-limit-ip']).toBe(String(MOBILE_LIMITS.refresh.perIpPerMin));
    expect(statuses.slice(0, 30).every((x) => x === 401)).toBe(true);
    expect(statuses[30]).toBe(429);
  });

  it('IPv6: the addresses of one /64 share the address\'s ceiling (p9-fix\'s keying kept)', async () => {
    const out: number[] = [];
    for (let i = 0; i < 42; i++) out.push((await badLogin(`2001:db8:77:1::${(i + 1).toString(16)}`)).status);
    expect(out.slice(0, 40).every((s) => s === 401)).toBe(true);
    expect(out.slice(40)).toEqual([429, 429]);
    // another /64: its own
    expect((await badLogin('2001:db8:77:2::1')).status).toBe(401);
    void passwordOf;
  });
});
