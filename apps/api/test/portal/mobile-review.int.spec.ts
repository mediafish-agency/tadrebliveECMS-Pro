/**
 * P8-A2 — the App Review account (APP_REVIEW_TENANT / _PHONE / _CODE; the owner's decision, docs/PHASE8-APPS-PLAN.md
 * §6.6): on THAT center only, THAT number signs in from the app with the fixed code — no code is sent to the (fictitious)
 * number, the sign-in is logged (masked) and raises an ops alert; the web's verify never takes the fixed code, another
 * center never does, another number never does, and the locks count its failures like any number's.
 */
import { PHONES, RUN, deviceInfo, listing, newDevice, openWorld, sql, type World } from '../mobile/staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import type { MobilePortalAuthResponse } from '@ecms/shared';

// the review center is center 1 of this world (its slug is known before env() is first read)
process.env.APP_REVIEW_TENANT = `p8m${RUN}1`;
process.env.APP_REVIEW_PHONE = PHONES.G3;
process.env.APP_REVIEW_CODE = '481920';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const P = '/api/portal/auth/mobile';
const { platformDb } = await import('../../src/db/platform-db.js');
const { lastLoggedOtp } = await import('../../src/commerce/otp/otp-delivery.js');

describe.skipIf(!w.up)('the App Review account', () => {
  beforeEach(async () => {
    await w.setApps(listing('all'));
    await platformDb().execute(sql`delete from otp_challenges`);
    for (const c of [w.c1, w.c2]) await c.db.execute(sql`delete from portal_auth_attempts`);
  });

  it('the review number on the review center: the fixed code signs the app in; nothing is sent; an ops alert', async () => {
    const d = newDevice();
    const before = lastLoggedOtp(PHONES.G3);
    const r = await w.call<{ challengeId: string }>('POST', `${P}/request`, { app: d, body: { phone: PHONES.G3 } });
    expect(r.status).toBe(200);
    expect(lastLoggedOtp(PHONES.G3)).toBe(before);
    const v = await w.call<MobilePortalAuthResponse>('POST', `${P}/verify`, { app: d, body: { challengeId: r.body.challengeId, phone: PHONES.G3, code: '481920', device: deviceInfo(d) } });
    expect(v.status).toBe(200);
    expect(v.body.me.studentCount).toBe(1);
    const alerts = (await platformDb().execute(sql`select kind, subject from ops_alerts where kind = 'app_review_sign_in'`)).rows;
    expect(alerts).toEqual([{ kind: 'app_review_sign_in', subject: `p8m${RUN}1` }]);
    // the challenge is consumed: the same code again is refused
    expect((await w.call('POST', `${P}/verify`, { app: d, body: { challengeId: r.body.challengeId, phone: PHONES.G3, code: '481920', device: deviceInfo(d) } })).status).toBe(422);
  });

  it('never elsewhere: the web\'s verify, another center, another number', async () => {
    const d = newDevice();
    const web = await w.call<{ challengeId: string }>('POST', '/api/portal/auth/request', { ecms: true, body: { phone: PHONES.G3 } });
    expect((await w.call('POST', '/api/portal/auth/verify', { ecms: true, body: { challengeId: web.body.challengeId, phone: PHONES.G3, code: '481920' } })).status).toBe(422);
    const other = await w.call<{ challengeId: string }>('POST', `${P}/request`, { app: d, center: w.c2, body: { phone: PHONES.G3 } });
    expect((await w.call('POST', `${P}/verify`, { app: d, center: w.c2, body: { challengeId: other.body.challengeId, phone: PHONES.G3, code: '481920', device: deviceInfo(d) } })).status).toBe(422);
    const g1 = await w.call<{ challengeId: string }>('POST', `${P}/request`, { app: d, body: { phone: PHONES.G1 } });
    expect((await w.call('POST', `${P}/verify`, { app: d, body: { challengeId: g1.body.challengeId, phone: PHONES.G1, code: '481920', device: deviceInfo(d) } })).status).toBe(422);
  });
});
