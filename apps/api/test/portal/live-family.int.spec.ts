/**
 * The lead's: an access token lives only while its device's refresh FAMILY is live (PortalAuthGuard; A6's contract
 * request 3, docs/CONTRACTS.md «Phase 4 integration»). Over HTTP on A6's throw-away world (real sign-in flows, real
 * portal_sessions): every way a device ends — logout, «تسجيل الخروج من الأجهزة الأخرى», ending one device, the 5-session
 * cap, refresh-token reuse, an expired family — refuses that device's NEXT data call with its old access token at once
 * (401 token_revoked), never after its ≤ 15 minutes; the other devices keep going, and a rotation (the same family, a
 * new row) keeps the in-flight access token valid.
 */
import {
  API_LOGOUT, API_REFRESH, PHONES, acceptNotice, cookieValue, linkSignIn, openWorld, prtCookie, resetCounters, sql, type SignedIn, type World,
} from './auth/world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS, type PortalSessionDto } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

/** A signed-in device of G1 (two children) with the privacy notice accepted. */
const device = async (): Promise<SignedIn> => {
  const s = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
  expect(s.status).toBe(200);
  await acceptNotice(w.c1, PHONES.G1);
  return s;
};
/** The next data call of a device: 200, or the refusal's code. */
const next = async (s: SignedIn): Promise<number | string> => {
  const r = await w.call('GET', '/api/portal/children', { token: s.access });
  return r.status === 200 ? 200 : `${r.status} ${String(r.body['code'])}`;
};

describe.skipIf(!w.up)('an access token dies with its device (the refresh family), at once', () => {
  beforeEach(async () => {
    await resetCounters(w);
    await w.c1.db.execute(sql`delete from portal_identities`);
  });

  it('logout: the device\'s next data call is 401 token_revoked (and its own routes too)', async () => {
    const a = await device();
    const b = await device();
    expect(await next(a)).toBe(200);
    expect((await w.call('POST', API_LOGOUT, { cookie: prtCookie(a.refresh) })).status).toBe(204);
    expect(await next(a)).toBe('401 token_revoked');
    expect((await w.call('GET', '/api/portal/me', { token: a.access })).body).toMatchObject({ code: 'token_revoked' });
    expect((await w.call('GET', `/api/portal/student/${w.c1.students.s2}/overview`, { token: a.access })).body).toMatchObject({ code: 'token_revoked' });
    expect(await next(b)).toBe(200);
  });

  it('«تسجيل الخروج من الأجهزة الأخرى»: every other device is refused at once, this one goes on', async () => {
    const a = await device();
    const b = await device();
    const c = await device();
    expect((await w.call('DELETE', '/api/portal/sessions', { token: c.access })).status).toBe(204);
    expect(await next(a)).toBe('401 token_revoked');
    expect(await next(b)).toBe('401 token_revoked');
    expect(await next(c)).toBe(200);
  });

  it('ending one device by id: that device is refused at once, the others go on', async () => {
    const a = await device();
    const b = await device();
    const list = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: b.access });
    const aId = list.body.find((s) => !s.current)!.id;
    expect((await w.call('DELETE', `/api/portal/sessions/${aId}`, { token: b.access })).status).toBe(204);
    expect(await next(a)).toBe('401 token_revoked');
    expect(await next(b)).toBe(200);
  });

  it('the 5-session cap: a 6th sign-in ends the least recently used device, refused at once', async () => {
    const devices: SignedIn[] = [];
    for (let i = 0; i < PORTAL_LIMITS.maxSessionsPerIdentity; i++) devices.push(await device());
    // the first device is the least recently used
    await w.c1.db.execute(sql`update portal_sessions set last_used_at = last_used_at - interval '1 hour' where family_id = (
      select family_id from portal_sessions order by id limit 1)`);
    const sixth = await device();
    expect(await next(devices[0]!)).toBe('401 token_revoked');
    for (const d of [...devices.slice(1), sixth]) expect(await next(d)).toBe(200);
  });

  it('refresh-token reuse: the whole family ends — the old AND the rotated access tokens are refused at once', async () => {
    const a = await device();
    const other = await device();
    const r1 = await w.call<{ accessToken: string }>('POST', API_REFRESH, { cookie: prtCookie(a.refresh) });
    expect(r1.status).toBe(200);
    const rotated: SignedIn = { ...a, access: r1.body.accessToken, refresh: cookieValue(r1.setCookie) };
    // a rotation keeps the family: the access token in flight stays valid
    expect(await next(a)).toBe(200);
    expect(await next(rotated)).toBe(200);
    // past REUSE_GRACE_MS the rotated-out token is a theft signal
    await w.c1.db.execute(sql`update portal_sessions set revoked_at = revoked_at - interval '1 minute' where revoked_at is not null`);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(a.refresh) })).body).toMatchObject({ code: 'refresh_reused' });
    expect(await next(a)).toBe('401 token_revoked');
    expect(await next(rotated)).toBe('401 token_revoked');
    expect(await next(other)).toBe(200);
  });

  it('an expired family, and a family of ANOTHER identity in the token, are refused', async () => {
    const a = await device();
    const g3 = await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
    await acceptNotice(w.c1, PHONES.G3);
    const claims = await w.portalTokens.verify(a.access, w.c1.tenant.id);
    const g3Claims = await w.portalTokens.verify(g3.access, w.c1.tenant.id);
    // G3's identity with G1's (live) family: the family must be the token's identity's own
    const forged = await w.portalTokens.sign(w.c1.tenant.id, { identityId: g3Claims.identityId, tokenVersion: g3Claims.tokenVersion, familyId: claims.familyId });
    expect((await w.call('GET', '/api/portal/children', { token: forged })).body).toMatchObject({ code: 'token_revoked' });
    expect(await next(g3)).toBe(200);
    await w.c1.db.execute(sql`update portal_sessions set expires_at = now() - interval '1 second' where family_id = ${claims.familyId}`);
    expect(await next(a)).toBe('401 token_revoked');
  });
});
