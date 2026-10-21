/**
 * O2 (p9-fix; docs/CONTRACTS.md «Phase 9 — fixes»): every per-address limit of the portal's sign-in counts an IPv6
 * client BY ITS /64 (commerce/common/keys.ts limitAddress) — the rows written and the windows read (portal/auth/limits.ts),
 * the code sends the OTP service counts for the portal, the in-memory first line (EcmsThrottlerGuard) — while an IPv4
 * address counts as it is, its hash unchanged (every existing portal spec seeds IPv4 rows with ipHash()). One client
 * rotating through its /64 no longer escapes: the 60 failed checks an hour, the 30 link redemptions, the (phone, address)
 * lock, the 60 codes an hour per address. Another /64 (another subscriber) is never affected.
 */
import {
  API_LINK, API_REQUEST, API_VERIFY, PHONES, issueLink, lastLoggedOtp, openWorld, resetCounters, sql, wrongCodes, type World,
} from './world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OTP_LIMITS, PORTAL_LIMITS, type PortalOtpRequestResponse } from '@ecms/shared';
import { ipHash, limitAddress, limitIpHash, phoneHash } from '../../../src/commerce/common/keys.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { PORTAL_IP_FAILURES_PER_HOUR, ipHashesSince } from '../../../src/portal/auth/limits.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

let block = 0;
/** A fresh /64 (2001:db8:<n>:0::/64, the documentation prefix): its addresses by their host part (≤ 3 groups). */
const net = () => {
  const b = (++block).toString(16);
  return (host: string) => `2001:db8:${b}:0::${host}`;
};
const request = (phone: string, ip: string) => w.call<PortalOtpRequestResponse & { code?: string }>('POST', API_REQUEST, { body: { phone }, ip });
const verify = (phone: string, challengeId: string, code: string, ip: string) => w.call<{ code?: string }>('POST', API_VERIFY, { body: { challengeId, phone, code }, ip });

describe('limitAddress / limitIpHash (the address a limit counts)', () => {
  it('IPv4 as it is (its hash = ipHash: no stored row changes meaning); IPv6 by its /64, whatever the spelling; IPv4-mapped = the IPv4', () => {
    const now = new Date();
    expect(limitAddress('198.51.100.7')).toBe('198.51.100.7');
    expect(limitIpHash('198.51.100.7', now)).toBe(ipHash('198.51.100.7', now));
    expect(limitIpHash('198.51.100.7', now)).not.toBe(limitIpHash('198.51.100.8', now));
    expect(limitAddress('::ffff:198.51.100.7')).toBe('198.51.100.7');
    const same = ['2001:db8:1:2::1', '2001:db8:1:2:ffff:ffff:ffff:ffff', '2001:0db8:0001:0002:0:0:0:9', '2001:DB8:1:2:abcd::', '2001:db8:1:2::1%eth0'];
    for (const a of same) expect(limitAddress(a), a).toBe('2001:db8:1:2::/64');
    expect(new Set(same.map((a) => limitIpHash(a, now))).size).toBe(1);
    expect(limitIpHash('2001:db8:1:3::1', now)).not.toBe(limitIpHash('2001:db8:1:2::1', now));
    expect(limitAddress('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(limitAddress(null)).toBeNull();
    expect(limitIpHash('', now)).toBeNull();
    // the windows read the same keys the rows are written with
    expect(ipHashesSince('2001:db8:1:2::77', now, 3_600_000)).toContain(limitIpHash('2001:db8:1:2::1', now));
  });
});

describe.skipIf(!w.up)('the portal\'s per-address limits: an IPv6 /64 is ONE address', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('the rows: a failed check from any address of a /64 is written with the /64\'s hash', async () => {
    const at = net();
    const r = await request(PHONES.G1, at('1'));
    expect(r.status).toBe(200);
    const code = lastLoggedOtp(PHONES.G1)!;
    expect((await verify(PHONES.G1, r.body.challengeId, code === '000000' ? '000001' : '000000', at('aaaa:bbbb:cccc'))).status).toBe(422);
    const rows = (await w.c1.db.execute(sql`select kind, ip_hash as "ipHash" from portal_auth_attempts order by id`)).rows as { kind: string; ipHash: string }[];
    expect(rows.map((x) => x.kind)).toEqual(['otp_request', 'otp_verify']);
    expect(new Set(rows.map((x) => x.ipHash))).toEqual(new Set([limitIpHash(at('ffff'), new Date())]));
    // the code send the OTP service counted (otp_challenges): the /64's hash too
    const [c] = (await platformDb().execute(sql`select ip_hash as "ipHash" from otp_challenges where id = ${r.body.challengeId}`)).rows as { ipHash: string }[];
    expect(c!.ipHash).toBe(limitIpHash(at('9'), new Date()));
  });

  it('60 failed checks an hour from one /64 lock every address of it for checks; another /64 is not locked', async () => {
    const at = net();
    const now = new Date();
    await w.c1.db.execute(sql`
      insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'otp_verify', 'p' || g, ${limitIpHash(at('1'), now)}, false, now() - interval '10 minutes' from generate_series(1, ${PORTAL_IP_FAILURES_PER_HOUR}) g`);
    const r = await request(PHONES.G1, net()('1'));
    const code = lastLoggedOtp(PHONES.G1)!;
    expect((await verify(PHONES.G1, r.body.challengeId, code, at('dead:beef:1'))).body).toMatchObject({ code: 'portal_locked' });
    expect((await verify(PHONES.G1, r.body.challengeId, code, net()('1'))).status).toBe(200);
  });

  it('a phone locked on an address is locked on its whole /64 (10 wrong codes spread over it); the guardian\'s own network is not', async () => {
    const at = net();
    let i = 0;
    // 10 wrong codes, two from each of five addresses of the attacker's /64
    for (let k = 0; k < 5; k++) await wrongCodes(w, PHONES.G3, 2, { ip: at(`${++i}:${i}`) });
    expect((await request(PHONES.G3, at('ffff:1'))).body).toMatchObject({ code: 'portal_locked' });
    expect((await request(PHONES.G3, net()('1'))).status).toBe(200);
    const failures = (await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts where kind = 'otp_verify' and not success and phone_hash = ${phoneHash(PHONES.G3)}`)).rows[0];
    expect(failures).toEqual({ n: PORTAL_LIMITS.failuresPerHourLock });
  }, 60_000);

  it('the login links: 30 redemptions an hour per /64', async () => {
    const at = net();
    const now = new Date();
    await w.c1.db.execute(sql`
      insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'link', null, ${limitIpHash(at('5'), now)}, false, now() - interval '5 minutes' from generate_series(1, ${PORTAL_LIMITS.linkAttemptsPerIpPerHour}) g`);
    const l = await issueLink(w, w.c1, w.c1.students.s1, PHONES.G1);
    expect((await w.call('POST', API_LINK, { body: { token: l.token }, ip: at('6:7:8') })).body).toMatchObject({ code: 'portal_locked' });
    expect((await w.call('POST', API_LINK, { body: { token: l.token }, ip: net()('6') })).status).toBe(200);
  });

  it('the code sends the OTP service counts: 60 an hour per /64 and center', async () => {
    const at = net();
    const now = new Date();
    await platformDb().execute(sql`
      insert into otp_challenges (purpose, tenant_id, phone_hash, code_hmac, expires_at, send_count, ip_hash, created_at, last_sent_at)
      values ('portal_login', ${w.c1.tenant.id}, 'x', 'x', now() + interval '5 minutes', ${OTP_LIMITS.perIpPerHourPortal}, ${limitIpHash(at('1'), now)}, now() - interval '30 minutes', now() - interval '30 minutes')`);
    expect((await request(PHONES.G3, at('2:3:4'))).body).toMatchObject({ code: 'otp_rate_limited' });
    expect((await request(PHONES.G3, net()('2'))).status).toBe(200);
  });

  it('IPv4 is unchanged: two addresses of one /24 count apart', async () => {
    const now = new Date();
    await w.c1.db.execute(sql`
      insert into portal_auth_attempts (kind, phone_hash, ip_hash, success, at)
      select 'otp_verify', 'p' || g, ${ipHash('203.0.113.10', now)}, false, now() - interval '10 minutes' from generate_series(1, ${PORTAL_IP_FAILURES_PER_HOUR}) g`);
    const r = await request(PHONES.G1, '203.0.113.99');
    const code = lastLoggedOtp(PHONES.G1)!;
    expect((await verify(PHONES.G1, r.body.challengeId, code, '203.0.113.10')).body).toMatchObject({ code: 'portal_locked' });
    expect((await verify(PHONES.G1, r.body.challengeId, code, '203.0.113.11')).status).toBe(200);
  });

  it('the in-memory first line (EcmsThrottlerGuard) counts the /64 too: 10 code requests a minute per host + /64', async () => {
    await w.restart(); // a fresh throttler
    const at = net();
    const phones = Array.from({ length: 10 }, (_, i) => `+2012${String(30_000_000 + i).padStart(8, '0')}`);
    for (const [i, p] of phones.entries()) expect((await request(p, at(`${i + 1}:1`))).status, p).toBe(200);
    expect((await request(PHONES.G1, at('ffff:ffff'))).status).toBe(429);
    expect((await request(PHONES.G1, net()('1'))).status).toBe(200);
  });
});
