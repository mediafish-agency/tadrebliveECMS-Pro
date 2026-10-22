/**
 * P8-A2 — the limits table of docs/PHASE8-APPS-PLAN.md §2.11 for the app's portal sign-in (portal/auth/limits.ts,
 * commerce/otp: the device key), over HTTP (../mobile/staff-world.ts):
 *   | codes per (number, network)  web 3 / 15 min, 6 / day per (number, address)  | app: per (number, DEVICE)              |
 *   | codes per number             12 / day                                       | unchanged                              |
 *   | the center budget's share    10 / day per address                           | 5 / day per device AND 30 / day per address |
 *   | locks after failures         (number, address) 10 / h → 60 min; address 60 / h | (number, device) 10 / h; device 30 / h; address 120 / h |
 * Every per-device counter has its address's ceiling: 50 device ids from one address stop at it. The web's limits are
 * unchanged beside them. And app_find_center's 5 an hour per device (the OTP service, for P8-A4).
 */
import { PHONES, deviceInfo, listing, newDevice, openWorld, sql, type World } from '../mobile/staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { MOBILE_LIMITS, OTP_LIMITS, PORTAL_LIMITS } from '@ecms/shared';
import { lastLoggedOtp } from '../../src/commerce/otp/otp-delivery.js';
import { phoneHash, limitIpHash } from '../../src/commerce/common/keys.js';
import { platformDb } from '../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const P = '/api/portal/auth/mobile';
let n = 0;
const addr = () => `203.0.114.${++n}`;
/** A phone nobody knows (E.164, distinct per call). */
let k = 0;
const strangerPhone = () => `+2011${String(30000000 + ++k).padStart(8, '0')}`;

async function reset(): Promise<void> {
  await platformDb().execute(sql`delete from otp_challenges`);
  await w.c1.db.execute(sql`delete from portal_auth_attempts`);
}
const request = (phone: string, d = newDevice(), ip = addr()) => w.call<{ challengeId?: string; code?: string }>('POST', `${P}/request`, { app: d, ip, body: { phone } });
const verify = (phone: string, challengeId: string, code: string, d = newDevice(), ip = addr()) =>
  w.call<{ code?: string }>('POST', `${P}/verify`, { app: d, ip, body: { challengeId, phone, code, device: deviceInfo(d) } });

describe.skipIf(!w.up)('the app\'s portal limits (§2.11)', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await reset();
  });

  it('codes per (number, DEVICE): 3 in 15 minutes per device — another device on the same address still gets its own', async () => {
    const ip = addr();
    const d = newDevice();
    const out: number[] = [];
    for (let i = 0; i < 4; i++) out.push((await request(PHONES.G1, d, ip)).status);
    expect(out).toEqual([200, 200, 200, 429]);
    expect((await request(PHONES.G1, d, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    expect((await request(PHONES.G1, newDevice(), ip)).status).toBe(200);
  });

  it('the center budget\'s share: 5 a day per device, then 503 otp_budget_exhausted for that device only', async () => {
    const ip = addr();
    const d = newDevice();
    const out: number[] = [];
    for (let i = 0; i < 6; i++) out.push((await request(strangerPhone(), d, ip)).status);
    expect(out).toEqual([200, 200, 200, 200, 200, 503]);
    expect((await request(strangerPhone(), newDevice(), ip)).status).toBe(200);
  });

  it('50 device ids from ONE address stop at the address\'s share (30 a day) — the web\'s 10 per address is unchanged', async () => {
    const ip = addr();
    const out: number[] = [];
    for (let i = 0; i < 50; i++) out.push((await request(strangerPhone(), newDevice(), ip)).status);
    expect(out.filter((s) => s === 200)).toHaveLength(MOBILE_LIMITS.portalOtp.perIpPerDayCenter);
    expect(out.slice(MOBILE_LIMITS.portalOtp.perIpPerDayCenter).every((s) => s === 503)).toBe(true);
    // the web on a fresh address: its 10 a day
    const webIp = addr();
    const web: number[] = [];
    for (let i = 0; i < 11; i++) web.push((await w.call('POST', '/api/portal/auth/request', { ecms: true, ip: webIp, body: { phone: strangerPhone() } })).status);
    expect(web.filter((s) => s === 200)).toHaveLength(OTP_LIMITS.perIpPerDayPortal);
  });

  it('the number\'s 12 a day stays, whatever devices ask', async () => {
    const out: number[] = [];
    for (let i = 0; i < 13; i++) out.push((await request(PHONES.G3, newDevice())).status);
    expect(out.filter((s) => s === 200)).toHaveLength(OTP_LIMITS.perPhonePerDayPortal);
    expect(out[12]).toBe(429);
  });

  it('locks: (number, device) after 10 failures an hour (that device only); a device after 30 (any number); an address after 120', async () => {
    const d = newDevice();
    const ip = addr();
    const now = new Date();
    const fail = (o: { phone?: string | null; device?: string | null; ip?: string }) =>
      w.c1.db.execute(sql`insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at, device_hash)
        values ('otp_verify', ${o.phone ? phoneHash(o.phone) : null}, ${limitIpHash(o.ip ?? ip, now)}, false, now(), ${o.device ?? null})`);
    for (let i = 0; i < PORTAL_LIMITS.failuresPerHourLock; i++) await fail({ phone: PHONES.G1, device: sha(d.id), ip: addr() });
    expect(await request(PHONES.G1, d, ip)).toMatchObject({ status: 429, body: { code: 'portal_locked' } });
    expect((await request(PHONES.G1, newDevice(), ip)).status).toBe(200);
    // the web from that address is not locked by the app's device failures counted elsewhere
    // a device's own lock: 30 failures (any number) → its verify answers 429
    const d2 = newDevice();
    for (let i = 0; i < MOBILE_LIMITS.portalLock.deviceFailuresPerHour; i++) await fail({ phone: null, device: sha(d2.id), ip: addr() });
    const r = await request(PHONES.G3, newDevice(), ip);
    expect((await verify(PHONES.G3, String(r.body.challengeId), lastLoggedOtp(PHONES.G3)!, d2, ip))).toMatchObject({ status: 429, body: { code: 'portal_locked' } });
    // an address: 120 failures from it lock the app's checks there; the web's 60 locked it already
    const ip3 = addr();
    for (let i = 0; i < MOBILE_LIMITS.portalLock.ipFailuresPerHour - 1; i++) await fail({ phone: null, device: null, ip: ip3 });
    const r3 = await request(PHONES.G3, newDevice(), addr());
    expect((await verify(PHONES.G3, String(r3.body.challengeId), lastLoggedOtp(PHONES.G3)!, newDevice(), ip3)).status).toBe(200);
    await fail({ phone: null, device: null, ip: ip3 });
    const r4 = await request(PHONES.G1, newDevice(), addr());
    expect(await verify(PHONES.G1, String(r4.body.challengeId), lastLoggedOtp(PHONES.G1)!, newDevice(), ip3)).toMatchObject({ status: 429, body: { code: 'portal_locked' } });
  });

  it('a wrong code counts for (number, device): the 10th failure locks that device for the number', async () => {
    const d = newDevice();
    const ip = addr();
    let locked = false;
    for (let round = 0; round < 3 && !locked; round++) {
      const r = await request(PHONES.G1, newDevice(), addr());
      for (let i = 0; i < 5; i++) {
        const v = await verify(PHONES.G1, String(r.body.challengeId), '000000', d, ip);
        if (v.status === 429 && v.body.code === 'portal_locked') {
          locked = true;
          break;
        }
      }
    }
    expect(locked).toBe(true);
    const rows = (await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts where device_hash = ${sha(d.id)} and not success and phone_hash = ${phoneHash(PHONES.G1)}`)).rows[0] as { n: number };
    expect(rows.n).toBe(PORTAL_LIMITS.failuresPerHourLock);
  });
});

describe.skipIf(!w.up)('app_find_center per device (the OTP service; P8-A4 calls it with the device)', () => {
  it('5 an hour per device; another device from the same address still gets one (the address\'s 40 an hour above)', async () => {
    const { OtpService } = await import('../../src/commerce/otp/otp.service.js');
    const otp = w.app.get(OtpService);
    await platformDb().execute(sql`delete from otp_challenges where purpose = 'app_find_center'`);
    const dh = sha(newDevice().id);
    const send = (deviceHash: string, ip = '203.0.115.9') =>
      otp.issue({ purpose: 'app_find_center', phoneE164: strangerPhone(), lang: 'ar', ip, deliver: false, deviceHash }).then(() => 'ok', (e: { response?: { code?: string } }) => e.response?.code ?? 'error');
    const out: string[] = [];
    for (let i = 0; i < OTP_LIMITS.perDevicePerHourAppFind + 1; i++) out.push(await send(dh));
    expect(out).toEqual([...Array(OTP_LIMITS.perDevicePerHourAppFind).fill('ok'), 'otp_rate_limited']);
    expect(await send(sha(newDevice().id))).toBe('ok');
    const rows = (await platformDb().execute(sql`select count(*)::int as n from otp_challenges where purpose = 'app_find_center' and device_hash = ${dh}`)).rows[0];
    expect(rows).toEqual({ n: OTP_LIMITS.perDevicePerHourAppFind });
  });
});
