/**
 * Phase 9b item 4 (docs/CONTRACTS.md «Phase 9b — step 0», the worker group): the marketing host's OTP sends count an
 * IPv6 client BY ITS /64 (commerce/common/keys.ts limitAddress / limitIpHash, O2's rule) — the signup's start (its
 * `signups.ip_hash` and the per-address limit of 10 starts an hour; the code's otp_challenges row) and its resend, and
 * the WEB «find my center» (the app's already did, P8-Q) — while an IPv4 address counts as before (its hash unchanged:
 * every existing row keeps its meaning). One client rotating through its /64 no longer escapes; another /64 is never
 * affected. The owner password reset's /64 is test/auth/owner-reset/ipv6.int.spec.ts.
 */
import { startHarness } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { eq, sql } from 'drizzle-orm';
import { API, OTP_LIMITS, type SignupStartResponse } from '@ecms/shared';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { ipHash, limitIpHash } from '../../src/commerce/common/keys.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { SIGNUP_START_LIMITS } from '../../src/commerce/signup/signup.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { otpChallenges, signups } from '../../src/db/platform.schema.js';

const h = await startHarness();
let block = 0;
/** A fresh /64 (2001:db8:9b<n>:0::/64, the documentation prefix): its addresses by their host part. */
const net = () => {
  const b = (++block).toString(16);
  return (host: string) => `2001:db8:9b${b}:0::${host}`;
};
let phoneSeq = 0;
const phone = () => `0107790${String(++phoneSeq).padStart(4, '0')}`;
const startBody = (p: string) => ({
  ownerName: 'منى عادل', phone: p, consents: { terms: true, privacy: true, marketing: false }, lang: 'ar', formToken: issueFormToken(new Date(Date.now() - 10_000)),
});
const signupOf = async (publicId: string) => (await platformDb().select().from(signups).where(eq(signups.publicId, publicId)))[0]!;
const challenge = async (id: string) => (await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, id)))[0]!;

describe.skipIf(!h.up)('the marketing host\'s OTP sends: an IPv6 /64 is ONE address (item 4)', () => {
  beforeAll(async () => {
    setOtpDeliveryModeForTests('log');
    await putSetting('signup', { mode: 'instant', hourlyCap: 500, dailyCap: 1000 }, platformDb());
  });

  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    await h.dropAll();
  }, 120_000);

  it('signup start: the signup and its code are counted by the /64\'s hash; an IPv4 address\'s hash is unchanged', async () => {
    const at = net();
    const a = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone()), ip: at('1') });
    const b = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone()), ip: at('ffff:eeee:dddd:cccc') });
    expect([a.status, b.status]).toEqual([200, 200]);
    expect([a.body.mode, b.body.mode]).toEqual(['instant', 'instant']);
    const now = new Date();
    const want = limitIpHash(at('77'), now);
    expect((await signupOf(a.body.signupId)).ipHash).toBe(want);
    expect((await signupOf(b.body.signupId)).ipHash).toBe(want);
    // the code's challenge row (its id is the signup's public id)
    expect((await challenge(a.body.signupId)).ipHash).toBe(want);
    expect((await challenge(b.body.signupId)).ipHash).toBe(want);
    // IPv4: exactly the hash it always had
    const v4 = '198.51.100.77';
    const c = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone()), ip: v4 });
    expect((await signupOf(c.body.signupId)).ipHash).toBe(ipHash(v4, now));
  });

  it('signup start: 10 starts an hour from one /64 refuse every address of it; another /64 goes on', async () => {
    const at = net();
    for (let i = 1; i <= SIGNUP_START_LIMITS.perIpPerHour; i++) {
      const r = await h.call('POST', API.saas.signup.start, { body: startBody(phone()), ip: at(i.toString(16)) });
      expect(r.status, `start ${i}`).toBe(200);
    }
    // the in-memory first line (10 a minute per address, EcmsThrottlerGuard: by the /64 too since O2) gone with a
    // restart: what refuses now is the DB-counted limit of the signups
    await h.restart();
    const refused = await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody(phone()), ip: at('abcd:1234') });
    expect(refused.status).toBe(429);
    expect(refused.body.code).toBe('signup_rate_limited');
    expect((await h.call('POST', API.saas.signup.start, { body: startBody(phone()), ip: net()('1') })).status).toBe(200);
  });

  it('signup resend: the code\'s row keeps the /64\'s hash from another address of it', async () => {
    const at = net();
    const s = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone()), ip: at('1') });
    expect(s.status).toBe(200);
    // past the resend cooldown
    await platformDb().execute(sql`update otp_challenges set last_sent_at = last_sent_at - interval '10 minutes' where id = ${s.body.signupId}`);
    const r = await h.call('POST', API.saas.signup.resend(s.body.signupId), { body: { lang: 'ar' }, ip: at('9:8:7:6') });
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    const row = await challenge(s.body.signupId);
    expect(row.sendCount).toBe(2);
    expect(row.ipHash).toBe(limitIpHash(at('1'), new Date()));
  });

  it('web find-center: the code is counted by the /64\'s hash; the per-address hourly limit spans the /64', async () => {
    const at = net();
    const r = await h.call<{ challengeId: string }>('POST', API.saas.findCenter.start, { body: { phone: phone(), lang: 'ar' }, ip: at('1') });
    expect(r.status).toBe(200);
    const want = limitIpHash(at('2'), new Date());
    expect((await challenge(r.body.challengeId)).ipHash).toBe(want);
    // the address's hour full (find-center shares the signup group's per-address limit): every address of the /64 is
    // refused, another /64 is not
    await platformDb().execute(sql`
      insert into otp_challenges (id, purpose, phone_hash, ip_hash, code_hmac, attempts, max_attempts, expires_at, send_count, last_sent_at, created_at)
      select gen_random_uuid(), 'find_center', 'ph-' || g, ${want}, 'x', 0, 5, now() + interval '10 minutes', 1, now() - interval '5 minutes', now() - interval '5 minutes'
      from generate_series(1, ${OTP_LIMITS.perIpPerHourSignup}) g`);
    const limited = await h.call<{ code: string }>('POST', API.saas.findCenter.start, { body: { phone: phone(), lang: 'ar' }, ip: at('dead:beef') });
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('otp_rate_limited');
    expect((await h.call('POST', API.saas.findCenter.start, { body: { phone: phone(), lang: 'ar' }, ip: net()('1') })).status).toBe(200);
  });
});
