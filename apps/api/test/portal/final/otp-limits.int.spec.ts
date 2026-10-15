/**
 * Phase 4 final follow-up — the portal's code limits as the main session DECIDED them (docs/CONTRACTS.md «Phase 4 final
 * follow-up», docs/PORTAL.md §6), over HTTP on throw-away `a6` databases (../auth/world.ts; every call has its own
 * client address unless a test names one):
 *  Q2  the send limits count per (number, address) — 3 / 15 min, 6 / day — under a per-number ceiling of 12 a day per
 *      center from any address; the wrong-code lock (10 an hour → 60 minutes) per (number, address). A stranger's
 *      requests or wrong codes from their own network no longer stop the guardian's codes, and brute force stays bounded:
 *      ≤ 12 codes a day reach a number of a center, ≤ 5 checks each — at most 60 compared guesses a day at 10^6 codes;
 *  Q1  one address takes at most 10 codes a day of a center's budget, delivered or not, refused exactly like an
 *      exhausted budget (503 otp_budget_exhausted, the same for a linked and an unknown number: no oracle);
 *  Q5  the per-address hourly code limit (60) is per center, not platform-wide.
 */
import { API_REQUEST, API_VERIFY, PHONES, freshIp, lastLoggedOtp, openWorld, otpSignIn, resetCounters, sql, type Center, type Res, type World } from '../auth/world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OTP_LIMITS, PORTAL_LIMITS } from '@ecms/shared';
import { ipHash, phoneHash } from '../../../src/commerce/common/keys.js';
import { platformDb } from '../../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

type Answer = { challengeId: string; code?: string; details?: Record<string, unknown> };
const request = (phone: string, o: { ip?: string; center?: Center; resendOf?: string } = {}) =>
  w.call<Answer>('POST', API_REQUEST, { center: o.center, body: { phone, ...(o.resendOf ? { resendOf: o.resendOf } : {}) }, ip: o.ip ?? freshIp() });
const verify = (phone: string, challengeId: string, code: string, ip?: string) =>
  w.call<{ code?: string; details?: { attemptsLeft?: number } }>('POST', API_VERIFY, { body: { challengeId, phone, code }, ip: ip ?? freshIp() });
const past15Minutes = () => platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '16 minutes', last_sent_at = last_sent_at - interval '16 minutes'`);
const refused = (r: Res<Answer>) => [r.status, r.body.code];
const wrongOf = (code: string) => (code === '000000' ? '000001' : '000000');
/** `n` codes already sent today by `ip` on center `c` (one challenge row; the per-phone windows never see it). */
const sentToday = (c: Center, ip: string, n: number) => platformDb().execute(sql`
  insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
  values ('portal_login', ${c.tenant.id}, 'synthetic', 'x', now() + interval '5 minutes', ${n}, ${ipHash(ip, new Date())}, now() - interval '1 minute', now() - interval '1 minute')`);

beforeEach(async () => {
  if (!w.up) return;
  await resetCounters(w);
  await platformDb().execute(sql`delete from ops_alerts where kind = 'otp_budget'`);
});

describe.skipIf(!w.up)('Q2 the send limits count per (number, address), under a per-number ceiling', () => {
  it('3 codes in 15 minutes from one address, the 4th refused there — the same number from another address still gets its code', async () => {
    const stranger = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePer15Min; i++) expect((await request(PHONES.G1, { ip: stranger })).status).toBe(200);
    expect(refused(await request(PHONES.G1, { ip: stranger }))).toEqual([429, 'otp_rate_limited']);
    const before = lastLoggedOtp(PHONES.G1);
    const own = await request(PHONES.G1, { ip: freshIp() });
    expect(own.status, JSON.stringify(own.body)).toBe(200);
    await expect.poll(() => lastLoggedOtp(PHONES.G1)).not.toBe(before); // delivered: the guardian can sign in
  });

  it('6 a day from one address; 12 a day for the number from any address (the 13th refused from a fresh one); another center counts its own', async () => {
    const a = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePerDay; i++) {
      if (i === OTP_LIMITS.perPhonePer15Min) await past15Minutes();
      expect((await request(PHONES.NOBODY, { ip: a })).status).toBe(200);
    }
    await past15Minutes();
    expect(refused(await request(PHONES.NOBODY, { ip: a }))).toEqual([429, 'otp_rate_limited']);
    // other addresses: up to the number's ceiling of the day on this center
    let sent = OTP_LIMITS.perPhonePerDay;
    while (sent < OTP_LIMITS.perPhonePerDayPortal) {
      const r = await request(PHONES.NOBODY);
      expect(r.status, `send #${sent + 1}: ${JSON.stringify(r.body)}`).toBe(200);
      sent++;
    }
    expect(refused(await request(PHONES.NOBODY))).toEqual([429, 'otp_rate_limited']);
    expect(refused(await request(PHONES.NOBODY, { ip: freshIp() }))).toEqual([429, 'otp_rate_limited']);
    // the other center has sent it nothing
    expect((await request(PHONES.NOBODY, { center: w.c2 })).status).toBe(200);
    // a day later the number is open again
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '24 hours', last_sent_at = last_sent_at - interval '24 hours'`);
    expect((await request(PHONES.NOBODY)).status).toBe(200);
    expect(OTP_LIMITS.perPhonePerDayPortal).toBe(12);
  });

  it('10 wrong codes from one address lock the number on THAT address for an hour; the guardian on their own network signs in', async () => {
    const attacker = freshIp();
    for (let left = PORTAL_LIMITS.failuresPerHourLock; left > 0;) {
      const r = await request(PHONES.G1, { ip: attacker });
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
      const wrong = wrongOf(lastLoggedOtp(PHONES.G1)!);
      for (let i = 0; i < OTP_LIMITS.maxAttempts && left > 0; i++, left--) await verify(PHONES.G1, r.body.challengeId, wrong, attacker);
    }
    expect(refused(await request(PHONES.G1, { ip: attacker }))).toEqual([429, 'portal_locked']);
    // the guardian, elsewhere: a code and a sign-in
    const home = freshIp();
    expect((await otpSignIn(w, w.c1, PHONES.G1, { ip: home })).status).toBe(200);
    // the attacker's address is still locked (a success elsewhere does not reset it)
    expect(refused(await request(PHONES.G1, { ip: attacker }))).toEqual([429, 'portal_locked']);
    // and the failures were recorded with the phone AND the address
    const rows = (await w.c1.db.execute(sql`
      select count(*)::int as n from portal_auth_attempts
      where kind = 'otp_verify' and not success and phone_hash = ${phoneHash(PHONES.G1)} and ip_hash = ${ipHash(attacker, new Date())}`)).rows[0];
    expect(rows).toEqual({ n: PORTAL_LIMITS.failuresPerHourLock });
  });

  it('brute force stays bounded: from any number of addresses, ≤ 12 codes a day reach a number (resends included), ≤ 5 checks each — ≤ 60 compared guesses', async () => {
    const phone = PHONES.G3; // linked: every code is really delivered
    let codes = 0;
    let compared = 0;
    let lastId = '';
    for (let attempt = 0; attempt < 3 * OTP_LIMITS.perPhonePerDayPortal; attempt++) {
      // a new address every time (no per-address limit is ever reached); every other one re-sends the last challenge
      const ip = freshIp();
      if (lastId && attempt % 2 === 1) await platformDb().execute(sql`update otp_challenges set last_sent_at = last_sent_at - interval '2 minutes' where id = ${lastId}`);
      const r = await request(phone, { ip, ...(lastId && attempt % 2 === 1 ? { resendOf: lastId } : {}) });
      if (r.status !== 200) {
        expect(refused(r), JSON.stringify(r.body)).toEqual([429, 'otp_rate_limited']);
        continue;
      }
      codes++;
      lastId = r.body.challengeId;
      const right = lastLoggedOtp(phone)!;
      // every check this code allows, each from yet another address, all wrong; the 6th is refused unchecked
      for (let i = 0; i < OTP_LIMITS.maxAttempts + 1; i++) {
        const v = await verify(phone, r.body.challengeId, wrongOf(right), freshIp());
        if (v.body.code === 'otp_invalid' || (v.body.code === 'otp_attempts_exceeded' && i === OTP_LIMITS.maxAttempts - 1)) compared++;
        if (i === OTP_LIMITS.maxAttempts) expect(v.body.code).toBe('otp_attempts_exceeded');
      }
    }
    expect(codes).toBe(OTP_LIMITS.perPhonePerDayPortal);
    expect(compared).toBe(OTP_LIMITS.perPhonePerDayPortal * OTP_LIMITS.maxAttempts);
    expect(compared).toBeLessThanOrEqual(60);
    // what the DB counts: the number's sends of the day on this center
    const sends = (await platformDb().execute(sql`
      select coalesce(sum(send_count), 0)::int as n from otp_challenges where purpose = 'portal_login' and tenant_id = ${w.c1.tenant.id} and phone_hash = ${phoneHash(phone)}`)).rows[0];
    expect(sends).toEqual({ n: OTP_LIMITS.perPhonePerDayPortal });
  }, 60_000);
});

describe.skipIf(!w.up)('Q1 one address takes at most its share of a center\'s daily budget', () => {
  it('10 codes a day per address and center, delivered or not; the 11th answers like an exhausted budget, for a linked and an unknown number alike', async () => {
    const ip = freshIp();
    await sentToday(w.c1, ip, OTP_LIMITS.perIpPerDayPortal - 3);
    // three real ones: two for numbers nobody links (never delivered, still counted), one for a guardian
    expect((await request('+201277700101', { ip })).status).toBe(200);
    expect((await request('+201277700102', { ip })).status).toBe(200);
    expect((await request(PHONES.G1, { ip })).status).toBe(200);
    const linked = await request(PHONES.G3, { ip });
    const unknown = await request('+201277700103', { ip });
    expect(refused(linked)).toEqual([503, 'otp_budget_exhausted']);
    // one answer (a request id aside, if any)
    const plain = (r: Res<Answer>) => ({ status: r.status, code: r.body.code, message: (r.body as { message?: unknown }).message });
    expect(plain(unknown)).toEqual(plain(linked));
    // another address goes on; the same address on another center too
    expect((await request(PHONES.G3)).status).toBe(200);
    expect((await request(PHONES.G1, { ip, center: w.c2 })).status).toBe(200);
    // the ops: a warning for this center's share (no personal data), never the budget's critical alert
    const alerts = (await platformDb().execute(sql`select subject, severity from ops_alerts where kind = 'otp_budget' order by id`)).rows;
    expect(alerts).toEqual([{ subject: `portal_login:t${w.c1.tenant.id}:ip_share`, severity: 'warning' }]);
    expect(OTP_LIMITS.perIpPerDayPortal).toBe(10);
  });

  it('the share is a Cairo day: yesterday\'s codes of the address do not count', async () => {
    const ip = freshIp();
    await sentToday(w.c1, ip, OTP_LIMITS.perIpPerDayPortal);
    expect(refused(await request(PHONES.G1, { ip }))).toEqual([503, 'otp_budget_exhausted']);
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours', last_sent_at = last_sent_at - interval '25 hours'`);
    expect((await request(PHONES.G1, { ip })).status).toBe(200);
  });
});

describe.skipIf(!w.up)('Q5 the per-address hourly limit is per center', () => {
  it('60 codes in an hour from one address on center 1 leave center 2 open to that address', async () => {
    const ip = freshIp();
    await platformDb().execute(sql`
      insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
      values ('portal_login', ${w.c1.tenant.id}, 'synthetic', 'x', now() + interval '5 minutes', ${OTP_LIMITS.perIpPerHourPortal}, ${ipHash(ip, new Date())},
        now() - interval '30 minutes', now() - interval '30 minutes')`);
    expect(refused(await request(PHONES.G1, { ip }))).toEqual([429, 'otp_rate_limited']);
    expect((await request(PHONES.G1, { ip, center: w.c2 })).status).toBe(200);
  });
});
