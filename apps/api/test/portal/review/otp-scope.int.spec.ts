/**
 * Phase 4 adversarial review (saas-p4-review) — R1: a phone's code allowance is not a platform-wide resource.
 *
 * Before the fix the per-phone send windows (3 / 15 min, 6 / day) summed the phone's challenges of EVERY purpose and
 * EVERY center: anyone could POST six portal code requests for a stranger's number on any open portal — no code needed,
 * any phone, delivered or not — and that number then got `otp_rate_limited` for 24 hours on every other center's portal
 * AND on the platform's signup and «find my center». The portal's windows now count the portal's sends of THIS center
 * only (a linked and an unknown phone are still counted alike there: no enumeration), and signup / find-center count
 * their own two purposes together, as before, without the portal's.
 */
import { API_REQUEST, PHONES, freshIp, openWorld, resetCounters, sql, type Center, type World } from '../auth/world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OtpService } from '../../../src/commerce/otp/otp.service.js';
import { platformDb } from '../../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const request = (c: Center, phone: string, ip?: string) => w.call<{ code?: string; challengeId?: string }>('POST', API_REQUEST, { center: c, body: { phone }, ...(ip ? { ip } : {}) });
const otp = () => w.app.get(OtpService, { strict: false });
const signupCode = (phone: string) => otp().issue({ purpose: 'signup', phoneE164: phone, lang: 'ar', ip: '198.51.100.7', deliver: false });
/** Age every challenge past the 15-minute window (the day window still holds them). */
const past15Minutes = () => platformDb().execute(sql`update otp_challenges set created_at = created_at - interval '16 minutes'`);

/**
 * The phone's six codes of the day on center `c` from ONE address; the seventh is refused there (the limit counts per
 * phone and address since the Phase 4 final follow-up, Q2 — ../final/otp-limits.int.spec.ts has the per-phone ceiling).
 */
async function useUpPortalCodes(c: Center, phone: string): Promise<void> {
  const ip = freshIp();
  for (let i = 0; i < 6; i++) {
    if (i === 3) await past15Minutes();
    const r = await request(c, phone, ip);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  }
  await past15Minutes();
  const seventh = await request(c, phone, ip);
  expect([seventh.status, seventh.body.code]).toEqual([429, 'otp_rate_limited']);
}

describe.skipIf(!w.up)('R1 the per-phone code limits are per center for the portal, and never shared with signup', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('six portal requests for a guardian on center 1 leave the guardian\'s codes on center 2 alone', async () => {
    await useUpPortalCodes(w.c1, PHONES.G1);
    const other = await request(w.c2, PHONES.G1);
    expect(other.status, JSON.stringify(other.body)).toBe(200);
  });

  it('…and an unknown number used up on a portal can still sign up and use «find my center»', async () => {
    await useUpPortalCodes(w.c1, PHONES.NOBODY);
    await expect(signupCode(PHONES.NOBODY)).resolves.toMatchObject({ challengeId: expect.any(String) });
  });

  it('…and the reverse: a number\'s signup codes never spend its portal codes', async () => {
    for (let i = 0; i < 6; i++) {
      if (i === 3) await past15Minutes();
      await signupCode(PHONES.G3);
    }
    await past15Minutes();
    await expect(signupCode(PHONES.G3)).rejects.toMatchObject({ response: { code: 'otp_rate_limited' } });
    const r = await request(w.c1, PHONES.G3);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
  });

  it('within one center a linked and an unknown phone are still limited alike (3 per 15 minutes)', async () => {
    for (const phone of [PHONES.G1, PHONES.NOBODY]) {
      const ip = freshIp();
      for (let i = 0; i < 3; i++) expect((await request(w.c1, phone, ip)).status).toBe(200);
      const fourth = await request(w.c1, phone, ip);
      expect([fourth.status, fourth.body.code]).toEqual([429, 'otp_rate_limited']);
    }
  });
});
