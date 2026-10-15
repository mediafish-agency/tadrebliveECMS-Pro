/**
 * A6 — what leaves the process, in PRODUCTION mode (isProd() mocked true for this file: the verbose request log, the
 * `__Host-` cookie, https URLs): every sign-in path (codes through the fake Odoo, OTP_DELIVERY=odoo, so no code is ever
 * logged by design; failures, locks, the off mode's 503, links, refresh, logout, the staff's actions) runs with every
 * log level on while stdout / stderr / console are captured, and no phone (in any format), code or token appears in
 * them. And the production refresh cookie: `__Host-ecms_prt`, HttpOnly, Secure, SameSite=Strict, Path=/, no Domain.
 */
import { vi } from 'vitest';

vi.mock('../../../src/config/env.js', async (orig) => ({ ...(await orig<typeof import('../../../src/config/env.js')>()), isProd: () => true }));

import {
  API_LINK, API_LOGOUT, API_REFRESH, API_REQUEST, API_VERIFY, PHONES, cookieValue, odoo, openWorld, resetCounters, setOtpDeliveryModeForTests, wrongCodes, type World,
} from './world.js';
import { afterAll, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS, PORTAL_PRIVACY_NOTICE, type PortalAuthResponse, type PortalLoginLinkResponse, type PortalOtpRequestResponse } from '@ecms/shared';

const w: World = await openWorld({ logLevels: ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] });

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const NAME = '__Host-ecms_prt';
const jar = (v: string | null) => (v ? `${NAME}=${encodeURIComponent(v)}` : null);

/** Everything written to stdout / stderr / console while `fn` runs. */
async function capture(fn: () => Promise<void>): Promise<string> {
  const out: string[] = [];
  const keep = (chunk: unknown) => out.push(typeof chunk === 'string' ? chunk : Buffer.isBuffer(chunk) ? chunk.toString('utf8') : String(chunk));
  const spies = [
    vi.spyOn(process.stdout, 'write').mockImplementation(((c: unknown) => (keep(c), true)) as typeof process.stdout.write),
    vi.spyOn(process.stderr, 'write').mockImplementation(((c: unknown) => (keep(c), true)) as typeof process.stderr.write),
    ...(['log', 'info', 'warn', 'error', 'debug'] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => keep(a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')))),
  ];
  try {
    await fn();
    await new Promise((r) => setTimeout(r, 300)); // background deliveries and their bookkeeping
  } finally {
    for (const s of spies) s.mockRestore();
  }
  return out.join('\n');
}

/** Every way a phone could be written: E.164, without +, local, without the leading 0. */
const phoneForms = (e164: string) => [e164, e164.slice(1), `0${e164.slice(3)}`, e164.slice(3)];

describe.skipIf(!w.up)('production mode: no phone, code or token in any log line', () => {
  it('the whole sign-in surface, with every log level on', async () => {
    await resetCounters(w);
    setOtpDeliveryModeForTests('odoo');
    const secrets: string[] = [];
    let cookieLine = '';
    let linkUrl = '';
    const log = await capture(async () => {
      // a linked and an unknown phone ask for a code
      const known = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: '010 0000 0101' } });
      expect(known.status).toBe(200);
      expect((await w.call('POST', API_REQUEST, { body: { phone: PHONES.NOBODY } })).status).toBe(200);
      await expect.poll(() => odoo.fake.deliveries.find((d) => d.key === `otp:${known.body.challengeId}:1`)).toBeTruthy();
      const code = odoo.fake.deliveries.find((d) => d.key === `otp:${known.body.challengeId}:1`)!.code;
      secrets.push(code);
      // failures, then the right code
      await w.call('POST', API_VERIFY, { body: { challengeId: known.body.challengeId, phone: PHONES.G1, code: code === '999999' ? '888888' : '999999' } });
      await w.call('POST', API_VERIFY, { body: { challengeId: known.body.challengeId, phone: PHONES.G3, code } });
      const v = await w.call<PortalAuthResponse>('POST', API_VERIFY, { body: { challengeId: known.body.challengeId, phone: PHONES.G1, code } });
      expect(v.status).toBe(200);
      cookieLine = v.setCookie.find((c) => c.startsWith(`${NAME}=`)) ?? '';
      const refresh = cookieValue(v.setCookie, NAME)!;
      secrets.push(v.body.accessToken, refresh);
      // the session's own routes, the notice, devices, refresh, logout
      expect((await w.call('GET', '/api/portal/me', { token: v.body.accessToken })).status).toBe(200);
      expect((await w.call('POST', '/api/portal/me/notice', { token: v.body.accessToken, body: { version: PORTAL_PRIVACY_NOTICE.version } })).status).toBe(200);
      expect((await w.call('GET', '/api/portal/sessions', { token: v.body.accessToken })).status).toBe(200);
      // the development cookie name means nothing in production
      expect((await w.call('POST', API_REFRESH, { cookie: `ecms_prt=${refresh}` })).status).toBe(204);
      const r = await w.call<PortalAuthResponse>('POST', API_REFRESH, { cookie: jar(refresh) });
      expect(r.status).toBe(200);
      const rotated = cookieValue(r.setCookie, NAME)!;
      secrets.push(r.body.accessToken, rotated);
      expect((await w.call('POST', API_REFRESH, { cookie: jar('Z'.repeat(43)) })).status).toBe(401);
      expect((await w.call('POST', API_LOGOUT, { cookie: jar(rotated) })).status).toBe(204);
      // a staff link (the URL is https on the center's host), its redemption, its replay
      const l = await w.call<PortalLoginLinkResponse>('POST', '/api/portal-admin/links', { token: await w.staffToken(w.c1, 'secretary'), body: { studentId: w.c1.students.s3, phone: PHONES.ST3 } });
      expect(l.status).toBe(200);
      linkUrl = l.body.url;
      const token = decodeURIComponent(l.body.url.split('#t=')[1]!);
      secrets.push(token);
      const redeemed = await w.call<PortalAuthResponse>('POST', API_LINK, { body: { token } });
      expect(redeemed.status).toBe(200);
      secrets.push(redeemed.body.accessToken, cookieValue(redeemed.setCookie, NAME)!);
      expect((await w.call('POST', API_LINK, { body: { token } })).status).toBe(400);
      // staff views and revocations
      expect((await w.call('GET', `/api/portal-admin/sessions?studentId=${w.c1.students.s3}`, { token: await w.staffToken(w.c1, 'secretary') })).status).toBe(200);
      const identityId = (await w.portalTokens.verify(redeemed.body.accessToken, w.c1.tenant.id)).identityId;
      expect((await w.call('DELETE', `/api/portal-admin/sessions/${identityId}`, { token: await w.staffToken(w.c1, 'admin') })).status).toBe(204);
      expect((await w.call('GET', '/api/portal/me', { token: redeemed.body.accessToken })).status).toBe(401);
      // a lock, and the off mode's 503 (an expected state: a warning without a stack, the final follow-up's mapError)
      const lockedIp = await wrongCodes(w, PHONES.G3, PORTAL_LIMITS.failuresPerHourLock);
      expect((await w.call('POST', API_REQUEST, { body: { phone: PHONES.G3 }, ip: lockedIp })).status).toBe(429);
      setOtpDeliveryModeForTests('off');
      expect((await w.call('POST', API_REQUEST, { body: { phone: PHONES.G1 } })).status).toBe(503);
    });
    setOtpDeliveryModeForTests('log');

    expect(log.length).toBeGreaterThan(0); // the verbose request log did write
    expect(log).toContain('/api/portal/auth/request');
    expect((log.match(/\[http\]/g) ?? []).length).toBeGreaterThan(10); // every request's line (the world prints every level)
    // the off mode's 503 is an expected state: one warning (no stack), its request line a warning too — no error line
    expect(log).toContain('expected unavailable');
    expect(log).not.toMatch(/\bERROR\b/);
    expect(log).not.toContain('stack');
    for (const phone of [PHONES.G1, PHONES.G3, PHONES.ST3, PHONES.NOBODY]) {
      for (const form of phoneForms(phone)) expect(log.includes(form), `phone ${form} in the logs`).toBe(false);
    }
    for (const s of secrets) {
      expect(s.length).toBeGreaterThan(5);
      expect(log.includes(s), 'a code or token in the logs').toBe(false);
    }

    // the production cookie and URL
    const attrs = cookieLine.split(';').map((a) => a.trim().toLowerCase());
    expect(cookieLine.startsWith(`${NAME}=`)).toBe(true);
    for (const a of ['httponly', 'secure', 'samesite=strict', 'path=/']) expect(attrs).toContain(a);
    expect(attrs.some((a) => a.startsWith('domain='))).toBe(false);
    expect(linkUrl).toMatch(new RegExp(`^https://${w.c1.host.replace(/\./g, '\\.')}/portal/login#t=[A-Za-z0-9_-]{43}$`));
  });
});
