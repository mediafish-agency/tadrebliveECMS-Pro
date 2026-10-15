/**
 * Phase 4 final follow-up — sessions (docs/CONTRACTS.md «Phase 4 final follow-up», docs/PORTAL.md §6, §12), over HTTP on
 * throw-away `a6` databases (../auth/world.ts):
 *  Q3  a center switching its portal OFF (enabled true → false) ends every device of every number in the same
 *      transaction (token_version + 1, every family revoked): switched on again, nobody is signed in. The platform
 *      taking the portal away from a center (the `portal` setting) is a PAUSE: put back, the devices go on;
 *  Q7  «تسجيل الخروج» and «تسجيل الخروج من الأجهزة الأخرى» racing a refresh of the device they end also end the
 *      successor that refresh just issued (the identity's advisory lock: the refresh, the sign-outs and the sign-ins of
 *      one identity run one at a time, and a refresh re-reads its token after the wait); concurrent sign-ins never
 *      leave more than 5 live devices.
 * The races are made deterministic: the refresh's rotation runs in a transaction the test holds open (the same
 * PortalSessionStore the API's refresh uses), the sign-out is sent meanwhile, the transaction commits, then we look.
 */
import {
  API_LOGOUT, API_REFRESH, API_REQUEST, API_VERIFY, PHONES, cookieValue, freshIp, lastLoggedOtp, openWorld, otpSignIn, prtCookie, resetCounters, sql,
  type Center, type SignedIn, type World,
} from '../auth/world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, PORTAL_LIMITS } from '@ecms/shared';
import { drizzle } from 'drizzle-orm/node-postgres';
import { RefreshTokens, hashToken } from '../../../src/auth/refresh-tokens.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../../src/db/platform-db.js';
import * as tenantSchema from '../../../src/db/tenant.schema.js';
import type { TenantConn } from '../../../src/db/types.js';
import { PortalSessionStore } from '../../../src/portal/auth/sessions.js';
import { PORTAL_REFRESH_TTL_MS } from '../../../src/portal/contracts.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const signIn = (phone: string = PHONES.G1, c: Center = w.c1) => otpSignIn(w, c, phone, { ip: freshIp() });
const refresh = (token: string | null, c: Center = w.c1) => w.call<{ accessToken?: string; code?: string }>('POST', API_REFRESH, { center: c, cookie: prtCookie(token) });
const me = (access: string, c: Center = w.c1) => w.call<{ code?: string }>('GET', '/api/portal/me', { center: c, token: access });
const revokedAt = async (token: string, c: Center = w.c1) =>
  ((await c.db.execute(sql`select revoked_at as "revokedAt" from portal_sessions where token_hash = ${hashToken(token)}`)).rows[0] as { revokedAt: Date | null } | undefined)?.revokedAt;
const liveFamilies = async (phone: string, c: Center = w.c1) => Number(((await c.db.execute(sql`
  select count(distinct s.family_id)::int as n from portal_sessions s join portal_identities i on i.id = s.identity_id
  where i.phone_e164 = ${phone} and s.revoked_at is null and s.expires_at > now()`)).rows[0] as { n: number }).n);
const settings = async (body: Record<string, unknown>, c: Center = w.c1) =>
  w.call('PUT', '/api/portal-admin/settings', { center: c, token: await w.staffToken(c, 'owner'), body });

/** A refresh's rotation in a transaction the test holds open (the API's own store and rules); commit() ends it. */
async function rotateHeldOpen(c: Center, token: string): Promise<{ successor: string; commit: () => Promise<void> }> {
  const client = await c.pool.connect();
  await client.query('begin');
  try {
    const tx = drizzle({ client, schema: tenantSchema, casing: 'snake_case' }) as unknown as TenantConn;
    const r = await new RefreshTokens(new PortalSessionStore(tx, 'ar'), () => new Date(), PORTAL_REFRESH_TTL_MS).rotate(token, {});
    if (!r.ok) throw new Error(`rotation refused: ${r.reason}`);
    return {
      successor: r.token,
      commit: async () => {
        await client.query('commit');
        client.release();
      },
    };
  } catch (e) {
    await client.query('rollback').catch(() => undefined);
    client.release();
    throw e;
  }
}

beforeEach(async () => {
  if (!w.up) return;
  await resetCounters(w);
  // every test starts open (a failed one may have left the portal off) with no live device
  await putSetting('portal', { ...DEFAULT_PLATFORM_SETTINGS.portal, allCenters: true, tenantIds: [] }, platformDb());
  for (const c of [w.c1, w.c2]) {
    await c.db.execute(sql`update portal_settings set enabled = true, daily_otp_cap = 5000`);
    await c.db.execute(sql`update portal_sessions set revoked_at = now() where revoked_at is null`);
  }
});

describe.skipIf(!w.up)('Q3 a center switching its portal off ends every session; the platform\'s de-list is a pause', () => {
  it('enabled true → false: every identity\'s token_version + 1 and every device revoked in the same transaction — switched on again, nobody is signed in', async () => {
    const a = await signIn(PHONES.G1);
    const b = await signIn(PHONES.G1);
    const other = await signIn(PHONES.G3);
    for (const s of [a, b, other]) expect(s.status).toBe(200);
    const versions = async () => (await w.c1.db.execute(sql`select phone_e164 as p, token_version as v from portal_identities order by id`)).rows as { p: string; v: number }[];
    const before = await versions();

    expect((await settings({ enabled: false })).status).toBe(200);
    expect((await versions()).map((r) => r.v)).toEqual(before.map((r) => r.v + 1));
    expect(Number(((await w.c1.db.execute(sql`select count(*)::int as n from portal_sessions where revoked_at is null`)).rows[0] as { n: number }).n)).toBe(0);
    // closed meanwhile
    expect((await me(a.access)).body).toMatchObject({ code: 'portal_disabled' });

    expect((await settings({ enabled: true })).status).toBe(200);
    for (const s of [a, b, other]) {
      expect((await me(s.access)).status).toBe(401);
      expect((await refresh(s.refresh)).status).toBe(401);
    }
    // a new sign-in works as ever
    const again = await signIn(PHONES.G1);
    expect(again.status).toBe(200);
    expect((await me(again.access)).status).not.toBe(401);
  });

  it('a change that keeps the portal on (a section, the cap) ends nobody', async () => {
    const a = await signIn(PHONES.G1);
    expect((await settings({ dailyOtpCap: 4000 })).status).toBe(200);
    expect((await settings({ dailyOtpCap: 5000 })).status).toBe(200);
    expect((await refresh(a.refresh)).status).toBe(200);
  });

  it('the platform taking the portal away is a pause: put back, the same devices go on', async () => {
    const a = await signIn(PHONES.G1);
    await putSetting('portal', { allCenters: false, tenantIds: [w.c2.tenant.id] }, platformDb());
    try {
      expect((await me(a.access)).body).toMatchObject({ code: 'portal_disabled' });
      expect((await refresh(a.refresh)).body).toMatchObject({ code: 'portal_disabled' });
    } finally {
      await putSetting('portal', { ...DEFAULT_PLATFORM_SETTINGS.portal, allCenters: true, tenantIds: [] }, platformDb());
    }
    expect((await me(a.access)).status).toBe(200);
    expect((await refresh(a.refresh)).status).toBe(200);
  });
});

describe.skipIf(!w.up)('Q7 a sign-out racing a refresh ends the refresh\'s successor too; concurrent sign-ins keep the cap', () => {
  it('«تسجيل الخروج» while the device\'s refresh is rotating: the successor is ended as well', async () => {
    const s = await signIn(PHONES.G1);
    const held = await rotateHeldOpen(w.c1, s.refresh!);
    const logout = w.call('POST', API_LOGOUT, { cookie: prtCookie(s.refresh) });
    await new Promise((r) => setTimeout(r, 300));
    await held.commit();
    expect((await logout).status).toBe(204);
    expect(await revokedAt(held.successor)).toBeTruthy();
    expect((await refresh(held.successor)).status).toBe(401);
    expect(await liveFamilies(PHONES.G1)).toBe(0);
  });

  it('«تسجيل الخروج من الأجهزة الأخرى» while another device\'s refresh is rotating: that device\'s successor is ended as well', async () => {
    const here = await signIn(PHONES.G1);
    const there = await signIn(PHONES.G1);
    const held = await rotateHeldOpen(w.c1, there.refresh!);
    const endOthers = w.call('DELETE', '/api/portal/sessions', { token: here.access });
    await new Promise((r) => setTimeout(r, 300));
    await held.commit();
    expect((await endOthers).status).toBe(204);
    expect(await revokedAt(held.successor)).toBeTruthy();
    expect((await refresh(held.successor)).status).toBe(401);
    // this device goes on
    expect(await liveFamilies(PHONES.G1)).toBe(1);
    expect((await refresh(here.refresh)).status).toBe(200);
  });

  it('ending one device by id while its refresh is rotating: the successor is ended as well', async () => {
    const here = await signIn(PHONES.G1);
    const there = await signIn(PHONES.G1);
    const id = Number(((await w.c1.db.execute(sql`select id from portal_sessions where token_hash = ${hashToken(there.refresh!)}`)).rows[0] as { id: number }).id);
    const held = await rotateHeldOpen(w.c1, there.refresh!);
    const endOne = w.call('DELETE', `/api/portal/sessions/${id}`, { token: here.access });
    await new Promise((r) => setTimeout(r, 300));
    await held.commit();
    expect((await endOne).status).toBe(204);
    expect((await refresh(held.successor)).status).toBe(401);
    expect(await liveFamilies(PHONES.G1)).toBe(1);
  });

  it('a refresh arriving after the sign-out (its token already revoked) is refused and starts nothing', async () => {
    const s = await signIn(PHONES.G1);
    expect((await w.call('POST', API_LOGOUT, { cookie: prtCookie(s.refresh) })).status).toBe(204);
    expect((await refresh(s.refresh)).status).toBe(401);
    expect(await liveFamilies(PHONES.G1)).toBe(0);
  });

  it(`concurrent sign-ins never leave more than ${PORTAL_LIMITS.maxSessionsPerIdentity} live devices`, async () => {
    for (let i = 0; i < PORTAL_LIMITS.maxSessionsPerIdentity - 1; i++) expect((await signIn(PHONES.G1)).status).toBe(200);
    // six codes, then six verifications at once
    const pending: { challengeId: string; code: string; ip: string }[] = [];
    for (let i = 0; i < 6; i++) {
      const ip = freshIp();
      const before = lastLoggedOtp(PHONES.G1);
      const r = await w.call<{ challengeId: string }>('POST', API_REQUEST, { body: { phone: PHONES.G1 }, ip });
      expect(r.status).toBe(200);
      await expect.poll(() => lastLoggedOtp(PHONES.G1)).not.toBe(before);
      pending.push({ challengeId: r.body.challengeId, code: lastLoggedOtp(PHONES.G1)!, ip });
    }
    const results = await Promise.all(pending.map((p) => w.call('POST', API_VERIFY, { body: { challengeId: p.challengeId, phone: PHONES.G1, code: p.code }, ip: p.ip })));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await liveFamilies(PHONES.G1)).toBe(PORTAL_LIMITS.maxSessionsPerIdentity);
  });

  it('two tabs refreshing the same token at once still both go on (the benign race), one family', async () => {
    const s: SignedIn = await signIn(PHONES.G1);
    const [x, y] = await Promise.all([refresh(s.refresh), refresh(s.refresh)]);
    expect([x.status, y.status]).toEqual([200, 200]);
    expect(await liveFamilies(PHONES.G1)).toBe(1);
    expect(cookieValue(x.setCookie)).not.toBe(cookieValue(y.setCookie));
  });
});
