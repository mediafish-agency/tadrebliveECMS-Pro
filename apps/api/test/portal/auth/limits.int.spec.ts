/**
 * A6 — enumeration and abuse limits over HTTP (throw-away `a6` databases; world.ts):
 *  - a linked and an unknown phone get the SAME answer (status, body shape, headers) in the same time — also when the
 *    access rule answers slower for a linked phone (the timing floor), and for every error (rate limit, lock, budget);
 *  - every limit is counted in the DB and survives a restart (a new app: the in-memory throttles are gone):
 *    3 codes / 15 min and 6 / day per phone, address and center (12 a day per phone from any address: the Phase 4
 *    final follow-up, ../final/otp-limits.int.spec.ts), 60 / hour and 10 / day per address and center (the OTP
 *    service), the center's daily cap, 5 checks per code, 10 failures an hour lock the phone on that address for an
 *    hour (known or unknown phone alike), 60 failed checks an hour lock an ip, 30 link redemptions an hour per ip.
 */
import {
  API_REQUEST, API_VERIFY, PHONES, freshIp, lastLoggedOtp, openWorld, otpSignIn, resetCounters, setPortalRequestFloorForTests, sql, wrongCodes, type Res,
  type World,
} from './world.js';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OTP_LIMITS, PORTAL_LIMITS, type PortalOtpRequestResponse } from '@ecms/shared';
import { ipHash, phoneHash } from '../../../src/commerce/common/keys.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { PORTAL_IP_FAILURES_PER_HOUR } from '../../../src/portal/auth/limits.js';
import { PORTAL_REQUEST_FLOOR_MS } from '../../../src/portal/auth/timing.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const request = (phone: string, ip?: string) => w.call<PortalOtpRequestResponse & { code?: string }>('POST', API_REQUEST, { body: { phone }, ...(ip ? { ip } : {}) });
const verify = (phone: string, challengeId: string, code: string, ip?: string) =>
  w.call<{ code?: string }>('POST', API_VERIFY, { body: { challengeId, phone, code }, ...(ip ? { ip } : {}) });
const BOGUS = '00000000-0000-4000-8000-000000000000';
/** What may differ between two answers that are otherwise the same. */
const VOLATILE = new Set(['date', 'x-request-id', 'etag', 'connection', 'keep-alive']);
const shape = (res: Res<object>) => {
  const r = res as Res<Record<string, unknown>>;
  return {
    status: r.status,
    keys: Object.keys(r.body ?? {}).sort(),
    body: { ...r.body, challengeId: typeof r.body?.['challengeId'], details: r.body?.['details'] ? Object.keys(r.body['details'] as object).sort() : undefined },
    headers: Object.fromEntries(Object.entries(r.headers).filter(([k]) => !VOLATILE.has(k)).sort(([a], [b]) => a.localeCompare(b))),
    setCookie: r.setCookie,
  };
};
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)]!;

describe.skipIf(!w.up)('enumeration: one answer, one time, for linked and unknown phones', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });
  afterEach(() => {
    setPortalRequestFloorForTests(0);
    w.resolver.linkedDelayMs = 0;
  });

  it('the same status, body and headers; a code is delivered to the linked phone only, both challenges counted', async () => {
    const before = { known: lastLoggedOtp(PHONES.G1), unknown: lastLoggedOtp(PHONES.NOBODY) };
    const known = await request(PHONES.G1);
    const unknown = await request(PHONES.NOBODY);
    expect(known.status).toBe(200);
    expect(shape(unknown)).toEqual(shape(known));
    expect(unknown.body.challengeId).not.toBe(known.body.challengeId);
    expect(lastLoggedOtp(PHONES.G1)).not.toBe(before.known);
    expect(lastLoggedOtp(PHONES.NOBODY)).toBe(before.unknown); // nothing delivered
    const rows = (await platformDb().execute(sql`select phone_hash as ph, tenant_id as t, send_count as n from otp_challenges order by created_at`)).rows;
    expect(rows).toEqual([
      { ph: phoneHash(PHONES.G1), t: w.c1.tenant.id, n: 1 },
      { ph: phoneHash(PHONES.NOBODY), t: w.c1.tenant.id, n: 1 },
    ]);
    // a request creates no identity, for either phone
    expect((await w.c1.db.execute(sql`select count(*)::int as n from portal_identities`)).rows[0]).toEqual({ n: 0 });
  });

  it('timing: both answers leave after the floor, even when the access rule is slower for a linked phone', async () => {
    setPortalRequestFloorForTests(PORTAL_REQUEST_FLOOR_MS);
    w.resolver.linkedDelayMs = 80;
    const known: number[] = [];
    const unknown: number[] = [];
    const phones = [PHONES.G1, PHONES.G3, PHONES.ST3];
    for (let i = 0; i < 6; i++) {
      if (i === 3) await resetCounters(w); // 3 codes / 15 min per phone
      const k = await request(phones[i % 3]!);
      const u = await request(`+2012${String(10_000_000 + i).padStart(8, '0')}`);
      expect(shape(u)).toEqual(shape(k));
      known.push(k.ms);
      unknown.push(u.ms);
    }
    for (const ms of [...known, ...unknown]) expect(ms).toBeGreaterThanOrEqual(PORTAL_REQUEST_FLOOR_MS - 5);
    // without the floor the linked answers would be ≥ 80 ms slower
    expect(Math.abs(median(known) - median(unknown))).toBeLessThan(40);
  });

  it('errors are alike too: the per-phone rate limit, the lock and the center\'s daily budget', async () => {
    // one address per phone (the limits count per phone and address)
    const ipK = freshIp();
    const ipU = freshIp();
    for (let i = 0; i < OTP_LIMITS.perPhonePer15Min; i++) {
      expect((await request(PHONES.G1, ipK)).status).toBe(200);
      expect((await request(PHONES.NOBODY, ipU)).status).toBe(200);
    }
    const k = await request(PHONES.G1, ipK);
    const u = await request(PHONES.NOBODY, ipU);
    expect(k.body).toMatchObject({ code: 'otp_rate_limited' });
    expect(shape(u)).toEqual(shape(k));

    // the lock: 10 wrong codes for each phone (an unknown phone has real challenges too)
    await resetCounters(w);
    const lockK = await wrongCodes(w, PHONES.G1, PORTAL_LIMITS.failuresPerHourLock);
    const lockU = await wrongCodes(w, PHONES.NOBODY, PORTAL_LIMITS.failuresPerHourLock);
    const lk = await request(PHONES.G1, lockK);
    const lu = await request(PHONES.NOBODY, lockU);
    expect(lk).toMatchObject({ status: 429, body: { code: 'portal_locked' } });
    expect(shape(lu)).toEqual(shape(lk));

    // the budget
    await resetCounters(w);
    await w.c1.db.execute(sql`update portal_settings set daily_otp_cap = 1`);
    try {
      expect((await request(PHONES.G3)).status).toBe(200);
      const bk = await request(PHONES.G1);
      const bu = await request(PHONES.NOBODY);
      expect(bk).toMatchObject({ status: 503, body: { code: 'otp_budget_exhausted' } });
      expect(shape(bu)).toEqual(shape(bk));
    } finally {
      await w.c1.db.execute(sql`update portal_settings set daily_otp_cap = 5000`);
    }
  });
});

describe.skipIf(!w.up)('limits counted in the DB (they survive a restart)', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('per phone, address and center: 3 codes in 15 minutes, 6 a day — across a restart (another center counts its own: review R1)', async () => {
    const ip = freshIp();
    for (let i = 0; i < 3; i++) expect((await request(PHONES.G1, ip)).status).toBe(200);
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    await w.restart();
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    expect((await w.call('POST', API_REQUEST, { center: w.c2, body: { phone: PHONES.G1 }, ip })).status).toBe(200);
    await platformDb().execute(sql`delete from otp_challenges where tenant_id = ${w.c2.tenant.id}`);
    // 20 minutes later: 3 more, then the day's 6 are used
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '20 minutes', last_sent_at = last_sent_at - interval '20 minutes'`);
    for (let i = 0; i < 3; i++) expect((await request(PHONES.G1, ip)).status).toBe(200);
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '20 minutes', last_sent_at = last_sent_at - interval '20 minutes'`);
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    await w.restart();
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    // the number's own ceiling (12 a day from any address) is not reached: another network still gets a code
    expect((await request(PHONES.G1)).status).toBe(200);
  });

  it('per address and center: 60 codes an hour (the portal\'s own group), across a restart; another center is not affected (Q5)', async () => {
    const ip = freshIp();
    const now = new Date();
    await platformDb().execute(sql`
      insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
      values ('portal_login', ${w.c1.tenant.id}, 'x', 'x', now() + interval '5 minutes', ${OTP_LIMITS.perIpPerHourPortal}, ${ipHash(ip, now)}, now() - interval '30 minutes', now() - interval '30 minutes')`);
    expect((await request(PHONES.G3, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    await w.restart();
    expect((await request(PHONES.ST3, ip)).body).toMatchObject({ code: 'otp_rate_limited' });
    expect((await request(PHONES.ST3)).status).toBe(200); // another network
    expect((await w.call('POST', API_REQUEST, { center: w.c2, body: { phone: PHONES.G1 }, ip })).status).toBe(200);
  });

  it('per address and center: 10 codes a day (its share of the budget, Q1) — answered like the budget, across a restart', async () => {
    const ip = freshIp();
    const now = new Date();
    await platformDb().execute(sql`
      insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
      values ('portal_login', ${w.c1.tenant.id}, 'x', 'x', now() + interval '5 minutes', ${OTP_LIMITS.perIpPerDayPortal - 1}, ${ipHash(ip, now)}, now() - interval '2 minutes', now() - interval '2 minutes')`);
    expect((await request(PHONES.G1, ip)).status).toBe(200);
    expect((await request(PHONES.G3, ip)).body).toMatchObject({ code: 'otp_budget_exhausted' });
    await w.restart();
    expect((await request(PHONES.ST3, ip)).body).toMatchObject({ code: 'otp_budget_exhausted' });
    expect((await request(PHONES.ST3)).status).toBe(200); // another network
  });

  it('the center\'s daily cap (portal_settings.daily_otp_cap), below the platform\'s per-center budget; another center is not affected', async () => {
    await w.c1.db.execute(sql`update portal_settings set daily_otp_cap = 2`);
    try {
      expect((await request(PHONES.G1)).status).toBe(200);
      expect((await request(PHONES.NOBODY)).status).toBe(200); // unknown phones spend the budget too (one answer)
      expect((await request(PHONES.G3)).body).toMatchObject({ code: 'otp_budget_exhausted' });
      await w.restart();
      expect((await request(PHONES.ST3)).body).toMatchObject({ code: 'otp_budget_exhausted' });
      expect((await w.call('POST', API_REQUEST, { center: w.c2, body: { phone: PHONES.G3 } })).status).toBe(200);
    } finally {
      await w.c1.db.execute(sql`update portal_settings set daily_otp_cap = 5000`);
    }
  });

  it('5 checks per code: the 5th wrong code ends the challenge, the right one does not help after it', async () => {
    const r = await request(PHONES.G1);
    const code = lastLoggedOtp(PHONES.G1)!;
    const wrong = code === '111111' ? '222222' : '111111';
    for (let i = 1; i < OTP_LIMITS.maxAttempts; i++) expect((await verify(PHONES.G1, r.body.challengeId, wrong)).body).toMatchObject({ code: 'otp_invalid' });
    expect((await verify(PHONES.G1, r.body.challengeId, wrong)).body).toMatchObject({ code: 'otp_attempts_exceeded' });
    expect((await verify(PHONES.G1, r.body.challengeId, code)).body).toMatchObject({ code: 'otp_attempts_exceeded' });
  });

  it('10 wrong codes in an hour lock the phone on that address for an hour — no code, no check (even the right code), across a restart; then it opens', async () => {
    const ip = freshIp();
    const r = await request(PHONES.G3, ip);
    const code = lastLoggedOtp(PHONES.G3)!;
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours' where id = ${r.body.challengeId}`);
    await wrongCodes(w, PHONES.G3, PORTAL_LIMITS.failuresPerHourLock, { ip });
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours'`);
    expect((await verify(PHONES.G3, r.body.challengeId, code, ip)).body).toMatchObject({ code: 'portal_locked' });
    expect((await request(PHONES.G3, ip)).body).toMatchObject({ code: 'portal_locked' });
    await w.restart();
    expect((await request(PHONES.G3, ip)).body).toMatchObject({ code: 'portal_locked' });
    // the challenge was not touched while locked
    expect((await platformDb().execute(sql`select attempts from otp_challenges where id = ${r.body.challengeId}`)).rows[0]).toEqual({ attempts: 0 });
    // other phones on that address are not locked, nor this phone on another address (per phone and address: Q2)
    expect((await request(PHONES.G1, ip)).status).toBe(200);
    expect((await request(PHONES.G3)).status).toBe(200);
    // 59 minutes later: still locked; 61: open, and the code works
    await w.c1.db.execute(sql`update portal_auth_attempts set at = at - interval '59 minutes' where kind = 'otp_verify'`);
    expect((await request(PHONES.G3, ip)).body).toMatchObject({ code: 'portal_locked' });
    await w.c1.db.execute(sql`update portal_auth_attempts set at = at - interval '2 minutes' where kind = 'otp_verify'`);
    expect((await verify(PHONES.G3, r.body.challengeId, code, ip)).status).toBe(200);
  });

  it('failures spread over more than an hour do not lock; a success starts the count again', async () => {
    const ip = freshIp();
    await wrongCodes(w, PHONES.G1, 6, { ip });
    await w.c1.db.execute(sql`update portal_auth_attempts set at = at - interval '61 minutes'`);
    await wrongCodes(w, PHONES.G1, 6, { ip });
    expect((await request(PHONES.G1, ip)).status).toBe(200);
    // 9 failures, a success, 9 more: never 10 since the success (restarts: the in-memory throttles of one address)
    await w.restart();
    await resetCounters(w);
    await wrongCodes(w, PHONES.G1, 9, { ip });
    expect((await otpSignIn(w, w.c1, PHONES.G1, { ip })).status).toBe(200);
    await platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '25 hours'`);
    await w.restart();
    await wrongCodes(w, PHONES.G1, 9, { ip });
    expect((await request(PHONES.G1, ip)).status).toBe(200);
    await wrongCodes(w, PHONES.G1, 1, { ip });
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ code: 'portal_locked' });
  });

  it('made-up, foreign or exhausted challenges never lock a phone (someone else\'s phone cannot be locked without real codes)', async () => {
    // all from one address: the lock counts per phone and address (restarts: the in-memory throttle of 20 checks a minute)
    const ip = freshIp();
    for (let i = 0; i < 2 * PORTAL_LIMITS.failuresPerHourLock; i++) expect((await verify(PHONES.G1, BOGUS, '123456', ip)).status).toBe(422);
    await w.restart();
    const other = await request(PHONES.G3, ip);
    for (let i = 0; i < PORTAL_LIMITS.failuresPerHourLock; i++) expect((await verify(PHONES.G1, other.body.challengeId, '123456', ip)).status).toBe(422);
    await w.restart();
    const own = await request(PHONES.G1, ip);
    const code = lastLoggedOtp(PHONES.G1)!;
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < OTP_LIMITS.maxAttempts + PORTAL_LIMITS.failuresPerHourLock; i++) await verify(PHONES.G1, own.body.challengeId, wrong, ip);
    // 5 compared codes only: not locked
    expect((await request(PHONES.G1, ip)).status).toBe(200);
    const counted = (await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts where kind = 'otp_verify' and not success and phone_hash = ${phoneHash(PHONES.G1)}`)).rows[0];
    expect(counted).toEqual({ n: OTP_LIMITS.maxAttempts });
  });

  it('an ip with 60 failed checks in an hour is locked for checks (any phone), across a restart; other ips are not', async () => {
    const ip = freshIp();
    const now = new Date();
    await w.c1.db.execute(sql`
      insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'otp_verify', 'p' || g, ${ipHash(ip, now)}, false, now() - interval '10 minutes' from generate_series(1, ${PORTAL_IP_FAILURES_PER_HOUR}) g`);
    const r = await request(PHONES.G1);
    const code = lastLoggedOtp(PHONES.G1)!;
    expect((await verify(PHONES.G1, r.body.challengeId, code, ip)).body).toMatchObject({ code: 'portal_locked' });
    await w.restart();
    expect((await verify(PHONES.G1, r.body.challengeId, code, ip)).body).toMatchObject({ code: 'portal_locked' });
    expect((await verify(PHONES.G1, r.body.challengeId, code)).status).toBe(200);
  });

  it('the in-memory throttle is only a first line: 10 code requests a minute per host + ip', async () => {
    const ip = freshIp();
    const phones = Array.from({ length: 10 }, (_, i) => `+2012${String(20_000_000 + i).padStart(8, '0')}`);
    for (const p of phones) expect((await request(p, ip)).status).toBe(200);
    expect((await request(PHONES.G1, ip)).status).toBe(429); // the throttle (in memory)
    await w.restart();
    // the throttle is gone with the restart; the DB limits are not: those 10 codes were the address's share of the day
    expect((await request(PHONES.G1, ip)).body).toMatchObject({ statusCode: 503, code: 'otp_budget_exhausted' });
    expect((await request(PHONES.G1)).status).toBe(200);
  });
});

describe.skipIf(!w.up)('login links: 30 redemptions an hour per ip (any outcome)', () => {
  it('the 31st is 429 portal_locked even for a valid link, across a restart', async () => {
    await resetCounters(w);
    const ip = freshIp();
    const now = new Date();
    await w.c1.db.execute(sql`
      insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'link', null, ${ipHash(ip, now)}, g % 2 = 0, now() - interval '5 minutes' from generate_series(1, ${PORTAL_LIMITS.linkAttemptsPerIpPerHour - 1}) g`);
    const unknown = await w.call('POST', '/api/portal/auth/link', { body: { token: 'B'.repeat(43) }, ip });
    expect(unknown).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
    const staff = await w.staffToken(w.c1, 'secretary');
    const l = await w.call<{ url: string }>('POST', '/api/portal-admin/links', { token: staff, body: { studentId: w.c1.students.s1, phone: PHONES.G1 } });
    const token = decodeURIComponent(l.body.url.split('#t=')[1]!);
    expect((await w.call('POST', '/api/portal/auth/link', { body: { token }, ip })).body).toMatchObject({ code: 'portal_locked' });
    await w.restart();
    expect((await w.call('POST', '/api/portal/auth/link', { body: { token }, ip })).body).toMatchObject({ code: 'portal_locked' });
    expect((await w.call('POST', '/api/portal/auth/link', { body: { token } })).status).toBe(200); // from another network
  });
});
