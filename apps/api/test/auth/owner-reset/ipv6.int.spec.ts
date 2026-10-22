/**
 * Phase 9b item 4 (docs/CONTRACTS.md «Phase 9b — step 0», the worker group): the owner password reset's code sends count
 * an IPv6 client BY ITS /64 (commerce/common/keys.ts limitAddress, O2's rule) — the code's otp_challenges row, and
 * OWNER_RESET_LIMITS.perIpPerHour (10 an hour, on every center) — while an IPv4 address counts as before (its hash
 * unchanged). One client rotating through its /64 no longer escapes; another /64 is never affected.
 */
import { API_REQUEST, PHONES, openWorld, platformDb, resetCodes, setOtpDeliveryModeForTests, setPortalRequestFloorForTests, sql, type Center, type World } from './world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OWNER_RESET_LIMITS, type OwnerResetRequestResponse } from '@ecms/shared';
import { ipHash, limitIpHash, phoneHash } from '../../../src/commerce/common/keys.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

let block = 0;
/** A fresh /64 (2001:db8:9c<n>:0::/64, the documentation prefix): its addresses by their host part. */
const net = () => {
  const b = (++block).toString(16);
  return (host: string) => `2001:db8:9c${b}:0::${host}`;
};
const request = (mobile: string, ip: string, center?: Center) =>
  w.call<OwnerResetRequestResponse & { code?: string }>('POST', API_REQUEST, { center, ip, body: { mobile } });
const ipHashOf = async (e164: string) => ((await platformDb().execute(sql`
  select ip_hash as "ipHash" from otp_challenges where purpose = 'password_reset' and phone_hash = ${phoneHash(e164)} order by created_at desc limit 1`)).rows[0] as { ipHash: string } | undefined)?.ipHash;

describe.skipIf(!w.up)('the owner password reset: an IPv6 /64 is ONE address (item 4)', () => {
  beforeEach(async () => {
    await resetCodes();
    setOtpDeliveryModeForTests('log');
    setPortalRequestFloorForTests(0);
  });

  it('the code is counted by the /64\'s hash; an IPv4 address\'s hash is unchanged', async () => {
    const at = net();
    expect((await request(PHONES.OWNER1, at('1'))).status).toBe(200);
    expect(await ipHashOf(PHONES.OWNER1)).toBe(limitIpHash(at('abcd:ef01:2345:6789'), new Date()));
    await resetCodes();
    expect((await request(PHONES.OWNER1, '198.51.100.9')).status).toBe(200);
    expect(await ipHashOf(PHONES.OWNER1)).toBe(ipHash('198.51.100.9', new Date()));
  });

  it(`${OWNER_RESET_LIMITS.perIpPerHour} requests an hour from one /64 refuse every address of it (on every center); another /64 goes on`, async () => {
    const at = net();
    let n = 0;
    const number = () => `+2011023${String(++n).padStart(5, '0')}`;
    for (let i = 1; i <= OWNER_RESET_LIMITS.perIpPerHour; i++) {
      // the in-memory first line (5 a minute per host + address — the /64 there too) cleared by a restart
      if (i > 1 && (i - 1) % 5 === 0) await w.restart();
      expect((await request(number(), at(i.toString(16)))).status, `request ${i}`).toBe(200);
    }
    await w.restart();
    const limited = await request(number(), at('beef:cafe'));
    expect(limited.status).toBe(429);
    expect(limited.body.code).toBe('reset_rate_limited');
    expect((await request(number(), at('77'), w.c2)).body.code).toBe('reset_rate_limited');
    expect((await request(number(), net()('1'))).status).toBe(200);
  });
});
