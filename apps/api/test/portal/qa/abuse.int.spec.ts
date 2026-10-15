/**
 * Q4 · 4 — OTP abuse limits across API PROCESS restarts (stack.ts: `restart()` kills the process and starts a new one —
 * the in-memory throttles, caches and outbox are gone, only the databases remain). Every limit of docs/SAAS-DESIGN.md
 * §7 «Login» / §3.7 holds through restarts between its phases:
 *  - per phone: 3 codes / 15 min and 6 / day, per center (the review's R1) and per address (the final follow-up's Q2;
 *    12 a day per phone from any address), never shared with signup / find-center;
 *  - 5 checks per code;
 *  - 10 wrong codes in an hour lock the phone on that address for 60 minutes (no code, no check — the right code
 *    included);
 *  - per IP and center: 10 codes a day (its share of the center's budget, Q1 — reached over two processes: the in-memory
 *    first line allows 10 a minute) and 60 an hour (Q5); per IP: 60 failed checks an hour, 30 login-link redemptions an
 *    hour;
 *  - the center's daily cap (`daily_otp_cap`), with its own ops alert; another center is not affected;
 *  - the portal budget never starves signup or find-center (the platform's per-purpose budgets), and the reverse.
 */
import {
  API_LINK, API_REQUEST, API_VERIFY, PH, bulkPhone, freshIp, issueLink, openStack, platformDb, resetCounters, sql, unknownPhone, type Center, type Stack,
} from './stack.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, OTP_LIMITS, PORTAL_LIMITS } from '@ecms/shared';
import { issueFormToken } from '../../../src/commerce/common/form-guard.js';
import { ipHash } from '../../../src/commerce/common/keys.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { PORTAL_IP_FAILURES_PER_HOUR } from '../../../src/portal/auth/limits.js';

const s: Stack = await openStack({ bulk: 80 });

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const request = (phone: string, o: { center?: Center; ip?: string } = {}) =>
  s.call<{ challengeId: string; code?: string }>('POST', API_REQUEST, { center: o.center ?? s.a, ip: o.ip ?? freshIp(), body: { phone } });
const verify = (phone: string, challengeId: string, code: string, o: { center?: Center; ip?: string } = {}) =>
  s.call<{ code?: string; details?: { attemptsLeft?: number } }>('POST', API_VERIFY, { center: o.center ?? s.a, ip: o.ip ?? freshIp(), body: { challengeId, phone, code } });
const age = (what: 'otp_challenges' | 'portal_auth_attempts', interval: string, c: Center = s.a) =>
  what === 'otp_challenges'
    ? platformDb().execute(sql`update otp_challenges set created_at = created_at - ${interval}::interval, last_sent_at = last_sent_at - ${interval}::interval`)
    : c.db.execute(sql`update portal_auth_attempts set at = at - ${interval}::interval`);
const wrongOf = (code: string) => (code === '000000' ? '000001' : '000000');

const OTP = DEFAULT_PLATFORM_SETTINGS.otp;
const setBudgets = (b: Partial<typeof OTP.budgets>) => putSetting('otp', { ...OTP, budgets: { ...OTP.budgets, portalPerCenterDaily: 5000, ...b } }, platformDb());

beforeEach(async () => {
  if (!s.up) return;
  await resetCounters(s);
  await setBudgets({});
});

describe.skipIf(!s.up)('per phone, per code, the lock — across process restarts', () => {
  // one address throughout: the limits hold whether they count per number or per (number, address)
  it('3 codes / 15 min, then 6 a day — the 4th refused after a restart; per center (the other center sends); the next day open again', async () => {
    const g = PH.guardianA;
    const ip = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePer15Min; i++) expect((await request(g, { ip })).status).toBe(200);
    await s.restart();
    expect((await request(g, { ip })).body).toMatchObject({ code: 'otp_rate_limited' });
    // the review's R1: a number's portal codes are counted per center — center B has sent it none
    expect((await request(g, { center: s.b, ip })).status).toBe(200);
    await platformDb().execute(sql`delete from otp_challenges where tenant_id = ${s.b.tenant.id}`);
    await age('otp_challenges', '20 minutes');
    for (let i = 0; i < OTP_LIMITS.perPhonePerDay - OTP_LIMITS.perPhonePer15Min; i++) expect((await request(g, { ip })).status).toBe(200);
    await age('otp_challenges', '20 minutes');
    await s.restart();
    expect((await request(g, { ip })).body).toMatchObject({ code: 'otp_rate_limited' });
    // per (number, address) since the final follow-up (Q2): the guardian on another network still gets a code
    expect((await request(g)).status).toBe(200);
    await age('otp_challenges', '24 hours');
    expect((await request(g, { ip })).status).toBe(200);
  }, 120_000);

  it('5 checks per code: 4 wrong, a restart, the 5th ends the challenge — the right code after it does not work', async () => {
    const since = Date.now();
    const r = await request(PH.guardianB);
    const code = await s.codeFor(PH.guardianB, since);
    for (let i = 1; i < OTP_LIMITS.maxAttempts; i++) {
      expect((await verify(PH.guardianB, r.body.challengeId, wrongOf(code))).body).toMatchObject({ code: 'otp_invalid', details: { attemptsLeft: OTP_LIMITS.maxAttempts - i } });
    }
    await s.restart();
    expect((await verify(PH.guardianB, r.body.challengeId, wrongOf(code))).body).toMatchObject({ code: 'otp_attempts_exceeded' });
    expect((await verify(PH.guardianB, r.body.challengeId, code)).body).toMatchObject({ code: 'otp_attempts_exceeded' });
  }, 60_000);

  it('10 wrong codes in an hour lock the phone for 60 minutes through restarts (the right code too); minute 61 opens it', async () => {
    const phone = PH.guardianA;
    const ip = freshIp(); // one address throughout (the lock holds whether it counts per number or per (number, address))
    const since = Date.now();
    const keep = await request(phone, { ip });
    const code = await s.codeFor(phone, since);
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${keep.body.challengeId}`);
    for (let left = PORTAL_LIMITS.failuresPerHourLock; left > 0;) {
      const r = await request(phone, { ip });
      expect(r.status, r.text).toBe(200);
      await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
      for (let i = 0; i < OTP_LIMITS.maxAttempts && left > 0; i++, left--) await verify(phone, r.body.challengeId, '999999', { ip });
    }
    await s.restart();
    expect((await request(phone, { ip })).body).toMatchObject({ code: 'portal_locked' });
    expect((await verify(phone, keep.body.challengeId, code, { ip })).body).toMatchObject({ code: 'portal_locked' });
    // a locked phone is locked on its center; the other center counts its own failures
    expect((await request(phone, { center: s.b })).status).toBe(200);
    await age('portal_auth_attempts', '59 minutes');
    await s.restart();
    expect((await request(phone, { ip })).body).toMatchObject({ code: 'portal_locked' });
    await age('portal_auth_attempts', '2 minutes');
    expect((await verify(phone, keep.body.challengeId, code, { ip })).status).toBe(200);
  }, 120_000);
});

describe.skipIf(!s.up)('per IP — counted in the DB across six processes', () => {
  it(`${OTP_LIMITS.perIpPerDayPortal} codes a day from one address on a center (its share of the budget, Q1), over two processes; the next refused like the budget; another address and the other center go on`, async () => {
    const ip = freshIp();
    for (let phase = 0; phase < 2; phase++) {
      for (let j = 0; j < OTP_LIMITS.perIpPerDayPortal / 2; j++) {
        const r = await request(bulkPhone(phase * 10 + j), { ip });
        expect(r.status, `phase ${phase} #${j}: ${r.text}`).toBe(200);
      }
      await s.restart();
    }
    const r = await request(bulkPhone(71), { ip });
    expect(r).toMatchObject({ status: 503, body: { code: 'otp_budget_exhausted' } });
    // the same answer for a number nobody links (no oracle)
    expect((await request(unknownPhone(71), { ip })).body).toMatchObject({ code: 'otp_budget_exhausted' });
    expect((await request(bulkPhone(72))).status).toBe(200);
    expect((await request(bulkPhone(73), { ip, center: s.b })).status).toBe(200);
    expect(OTP_LIMITS.perIpPerDayPortal).toBe(10);
  }, 180_000);

  it(`${OTP_LIMITS.perIpPerHourPortal} codes an hour from one address, per center (Q5), across a restart`, async () => {
    const ip = freshIp();
    await platformDb().execute(sql`
      insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
      values ('portal_login', ${s.a.tenant.id}, 'synthetic', 'x', now() + interval '5 minutes', ${OTP_LIMITS.perIpPerHourPortal}, ${ipHash(ip, new Date())},
        now() - interval '30 minutes', now() - interval '30 minutes')`);
    expect((await request(bulkPhone(74), { ip })).body).toMatchObject({ code: 'otp_rate_limited' });
    await s.restart();
    expect((await request(bulkPhone(74), { ip })).body).toMatchObject({ code: 'otp_rate_limited' });
    expect((await request(bulkPhone(74), { ip, center: s.b })).status).toBe(200);
    expect(OTP_LIMITS.perIpPerHourPortal).toBe(60);
  }, 60_000);

  it(`${PORTAL_IP_FAILURES_PER_HOUR} failed checks an hour from one address lock its checks (any phone, the right code too), across restarts`, async () => {
    const ip = freshIp();
    const BOGUS = '00000000-0000-4000-8000-000000000000';
    for (let phase = 0; phase < 3; phase++) {
      for (let j = 0; j < 20; j++) expect((await verify(unknownPhone(j), BOGUS, '123456', { ip })).status).toBe(422);
      await s.restart();
    }
    const since = Date.now();
    const r = await request(PH.guardianB);
    const code = await s.codeFor(PH.guardianB, since);
    expect((await verify(PH.guardianB, r.body.challengeId, code, { ip })).body).toMatchObject({ code: 'portal_locked' });
    expect((await verify(PH.guardianB, r.body.challengeId, code)).status).toBe(200);
  }, 120_000);

  it(`${PORTAL_LIMITS.linkAttemptsPerIpPerHour} login-link redemptions an hour from one address (any outcome): the next valid link is refused, across restarts`, async () => {
    const ip = freshIp();
    for (let phase = 0; phase < 3; phase++) {
      for (let j = 0; j < 10; j++) expect((await s.call('POST', API_LINK, { center: s.a, ip, body: { token: 'Q'.repeat(43) } })).status).toBe(400);
      await s.restart();
    }
    const l = await issueLink(s, s.a, s.a.seed.students.A1, PH.guardianA);
    expect((await s.call('POST', API_LINK, { center: s.a, ip, body: { token: l.token } })).body).toMatchObject({ code: 'portal_locked' });
    await s.restart();
    expect((await s.call('POST', API_LINK, { center: s.a, ip, body: { token: l.token } })).body).toMatchObject({ code: 'portal_locked' });
    expect((await s.call('POST', API_LINK, { center: s.a, body: { token: l.token } })).status).toBe(200);
  }, 120_000);
});

describe.skipIf(!s.up)('budgets: the center\'s cap, and the portal never starves signup', () => {
  it('the center\'s daily cap: 3 codes, a restart, the 4th refused (503) with a per-center alert; the other center sends', async () => {
    const admin = await s.staffToken(s.a, 'admin');
    expect((await s.call('PUT', '/api/portal-admin/settings', { center: s.a, token: admin, body: { dailyOtpCap: 3 } })).status).toBe(200);
    try {
      await platformDb().execute(sql`delete from ops_alerts where kind = 'otp_budget'`);
      for (let i = 0; i < 3; i++) expect((await request(i === 1 ? unknownPhone(1) : bulkPhone(i))).status).toBe(200); // unknown phones spend it too
      await s.restart();
      expect((await request(bulkPhone(3))).body).toMatchObject({ code: 'otp_budget_exhausted' });
      expect((await request(bulkPhone(3), { center: s.b })).status).toBe(200);
      const alerts = (await platformDb().execute(sql`select subject, severity from ops_alerts where kind = 'otp_budget' order by id`)).rows;
      expect(alerts).toContainEqual({ subject: `portal_login:t${s.a.tenant.id}`, severity: 'critical' });
      expect(alerts.some((a) => (a as { subject: string }).subject === `portal_login:t${s.b.tenant.id}`)).toBe(false);
    } finally {
      expect((await s.call('PUT', '/api/portal-admin/settings', { center: s.a, token: admin, body: { dailyOtpCap: 5000 } })).status).toBe(200);
    }
  }, 60_000);

  const signupBody = (phone: string) => ({
    ownerName: 'منى عادل', phone, consents: { terms: true, privacy: true, marketing: false }, lang: 'ar', formToken: issueFormToken(new Date(Date.now() - 10_000)),
  });

  it('every center\'s portal budget spent: signup and find-center still send their codes (and the reverse: a spent signup budget leaves the portal sending)', async () => {
    await setBudgets({ portalPerCenterDaily: 2 });
    await putSetting('signup', { mode: 'instant', hourlyCap: 1000, dailyCap: 1000 }, platformDb());
    const owner = '+201277700001';
    await platformDb().execute(sql`update tenants set owner_phone = ${owner} where id = ${s.a.tenant.id}`);
    for (const c of [s.a, s.b]) {
      for (let i = 0; i < 2; i++) expect((await request(bulkPhone(10 + i), { center: c })).status).toBe(200);
      expect((await request(bulkPhone(12), { center: c })).body).toMatchObject({ code: 'otp_budget_exhausted' });
    }
    await s.restart();
    // signup: an instant start with a code, delivered
    const since = Date.now();
    const signupPhone = '+201277700002';
    const st = await s.call<{ mode: string; otp: unknown }>('POST', '/api/public/signup/start', { host: 'ecms.localhost', body: signupBody('01277700002') });
    expect(st.status, st.text).toBe(200);
    expect(st.body).toMatchObject({ mode: 'instant', otp: { expiresInSec: 300 } });
    expect(await s.codeFor(signupPhone, since)).toMatch(/^\d{6}$/);
    // find-center: the owner's code, delivered
    const fc = await s.call('POST', '/api/public/find-center/start', { host: 'ecms.localhost', body: { phone: '01277700001', lang: 'ar' } });
    expect(fc.status, fc.text).toBe(200);
    expect(await s.codeFor(owner, since)).toMatch(/^\d{6}$/);
    const purposes = (await platformDb().execute(sql`select purpose, count(*)::int as n from otp_challenges group by purpose order by purpose`)).rows;
    expect(purposes).toEqual([{ purpose: 'find_center', n: 1 }, { purpose: 'portal_login', n: 4 }, { purpose: 'signup', n: 1 }]);

    // the reverse: the signup budget spent → a new signup falls back to «assisted»; the portal still sends
    await setBudgets({ signup: 1 });
    const st2 = await s.call<{ mode: string; otp: unknown }>('POST', '/api/public/signup/start', { host: 'ecms.localhost', body: signupBody('01277700003') });
    expect(st2.body).toMatchObject({ mode: 'assisted', otp: null });
    expect((await request(bulkPhone(13))).status).toBe(200);
  }, 60_000);

  // Q4-B1 (found by Q4, fixed by the review's R1 — saas-p4-review 523e345): the per-phone limits used to count every
  // purpose together while the portal counts a send for a number linked to NOBODY (nothing delivered: the
  // anti-enumeration rule), so any open portal was a free way to lock any number out of signup and find-center for a
  // day (6 portal requests, nothing sent; signup start then answered 429 otp_rate_limited). The portal's allowance is
  // now its own (per center), never shared with signup / find-center. Fails on saas-q4 alone until R1 is merged.
  it('Q4-B1: portal requests for a number nobody links never use up that number\'s signup / find-center codes', async () => {
    await putSetting('signup', { mode: 'instant', hourlyCap: 1000, dailyCap: 1000 }, platformDb());
    const victim = '+201277700009';
    const attacker = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePerDay; i++) {
      if (i === OTP_LIMITS.perPhonePer15Min) await age('otp_challenges', '20 minutes');
      expect((await request(victim, { ip: attacker })).status).toBe(200); // never delivered: nobody links it
    }
    const st = await s.call<{ mode: string; code?: string }>('POST', '/api/public/signup/start', { host: 'ecms.localhost', body: signupBody('01277700009') });
    expect(st.status, st.text).toBe(200);
    expect(st.body).toMatchObject({ mode: 'instant' });
    expect((await s.call('POST', '/api/public/find-center/start', { host: 'ecms.localhost', body: { phone: '01277700009', lang: 'ar' } })).status).toBe(200);
  }, 60_000);
});
