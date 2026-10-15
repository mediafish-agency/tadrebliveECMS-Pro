/**
 * Q4 · 5 — portal sessions on the REAL API process in PRODUCTION mode (stack.ts: NODE_ENV=production, codes through
 * the fake Odoo behind TLS): at most 5 devices (a 6th sign-in ends the least recently used one), refresh-token reuse
 * ends the whole family, and every way a device ends — logout, «تسجيل الخروج من الأجهزة الأخرى», ending one device,
 * the staff's revocations, a token_version bump, the cap, reuse — refuses that device's OLD access token on its very
 * next call (401), never after its ≤ 15 minutes. One identity can never end another's device. The refresh cookie
 * `__Host-ecms_prt` carries production's attributes on every Set-Cookie (sign-in, rotation, clearing), and the cookie
 * endpoints refuse a call without `X-ECMS: 1` or from another origin.
 */
import { API_LINK, API_LOGOUT, API_REFRESH, API_REQUEST, API_VERIFY, PH, freshIp, issueLink, openStack, sql, type Center, type SignedIn, type Stack, cookieValue } from './stack.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../../../src/auth/refresh-tokens.js';
import { PORTAL_LIMITS, PORTAL_PRIVACY_NOTICE, type PortalSessionDto } from '@ecms/shared';

const s: Stack = await openStack({ mode: 'production' });

afterAll(async () => {
  if (s.up) await s.end();
}, 180_000);

const NAME = '__Host-ecms_prt';
const jar = (v: string | null) => (v ? `${NAME}=${encodeURIComponent(v)}` : null);

/** A device of `phone`: a staff link redeemed (production: the link is https on the center's host). */
async function device(phone: string = PH.guardianA, c: Center = s.a, ua?: string): Promise<SignedIn> {
  const kid = phone === PH.guardianB ? c.seed.students.B1 : c.seed.students.A1;
  const l = await issueLink(s, c, kid, phone);
  expect(l.url).toMatch(new RegExp(`^https://${c.host.replace(/\./g, '\\.')}/portal/login#t=[A-Za-z0-9_-]{43}$`));
  const v = await s.call<SignedIn['body']>('POST', API_LINK, { center: c, body: { token: l.token }, ...(ua ? { userAgent: ua } : {}) });
  expect(v.status, v.text).toBe(200);
  const access = String(v.body.accessToken);
  // the privacy notice, as the SPA posts it after the first sign-in
  expect((await s.call('POST', '/api/portal/me/notice', { center: c, token: access, body: { version: PORTAL_PRIVACY_NOTICE.version } })).status).toBe(200);
  return { status: v.status, body: v.body, refresh: cookieValue(v.setCookie, NAME), setCookie: v.setCookie, access };
}
const next = async (d: SignedIn, c: Center = s.a): Promise<number | string> => {
  const r = await s.call('GET', '/api/portal/children', { center: c, token: d.access });
  return r.status === 200 ? 200 : `${r.status} ${String((r.body as { code?: string }).code)}`;
};
const refresh = (v: string | null, c: Center = s.a) => s.call<{ accessToken: string }>('POST', API_REFRESH, { center: c, cookie: jar(v) });

/** The attributes of one Set-Cookie line. */
function attrs(line: string): { name: string; value: string; flags: string[]; expires: number | null } {
  const [pair, ...rest] = line.split(';').map((p) => p.trim());
  const flags = rest.map((r) => r.toLowerCase());
  const exp = rest.find((r) => /^expires=/i.test(r));
  return { name: pair!.split('=')[0]!, value: decodeURIComponent(pair!.slice(pair!.indexOf('=') + 1)), flags, expires: exp ? Date.parse(exp.slice(8)) : null };
}
const PROD_FLAGS = ['httponly', 'secure', 'samesite=strict', 'path=/'];

beforeEach(async () => {
  if (!s.up) return;
  for (const c of [s.a, s.b]) {
    await c.db.execute(sql`delete from portal_identities`);
    await c.db.execute(sql`delete from portal_auth_attempts`);
  }
});

describe.skipIf(!s.up)('the refresh cookie in production', () => {
  it('sign-in (code through Odoo over TLS, and a link), rotation and clearing: __Host-ecms_prt, HttpOnly, Secure, SameSite=Strict, Path=/, no Domain, 60 days sliding', async () => {
    const since = Date.now();
    const r = await s.call<{ challengeId: string }>('POST', API_REQUEST, { center: s.a, body: { phone: '010 0000 0001' } });
    expect(r.status, r.text).toBe(200);
    const code = await s.codeFor(PH.guardianA, since);
    const v = await s.call<{ accessToken: string }>('POST', API_VERIFY, { center: s.a, body: { challengeId: r.body.challengeId, phone: PH.guardianA, code } });
    expect(v.status, v.text).toBe(200);
    const l = await device();
    const lines = [...v.setCookie, ...l.setCookie];
    const rot = await refresh(l.refresh);
    expect(rot.status).toBe(200);
    lines.push(...rot.setCookie);
    for (const line of lines.filter((x) => x.includes('ecms_prt'))) {
      const a = attrs(line);
      expect(a.name).toBe(NAME);
      for (const f of PROD_FLAGS) expect(a.flags, line).toContain(f);
      expect(a.flags.some((f) => f.startsWith('domain=')), line).toBe(false);
      // sliding: every Set-Cookie carries a fresh 60 days
      expect(Math.abs(a.expires! - Date.now() - PORTAL_LIMITS.refreshTtlDays * 86_400_000)).toBeLessThan(120_000);
    }
    expect(cookieValue(rot.setCookie, NAME)).not.toBe(l.refresh);
    // logout clears it with the same attributes
    const out = await s.call('POST', API_LOGOUT, { center: s.a, cookie: jar(cookieValue(rot.setCookie, NAME)) });
    expect(out.status).toBe(204);
    const cleared = attrs(out.setCookie.find((x) => x.startsWith(`${NAME}=`))!);
    expect(cleared.value).toBe('');
    for (const f of PROD_FLAGS) expect(cleared.flags).toContain(f);
    expect(cleared.expires!).toBeLessThan(Date.now());
    // the development name means nothing in production; the staff's cookie is never set by the portal
    expect((await s.call('POST', API_REFRESH, { center: s.a, cookie: `ecms_prt=${encodeURIComponent(l.refresh!)}` })).status).toBe(204);
    expect(lines.some((x) => /ecms_rt=/.test(x))).toBe(false);
  });

  it('the cookie endpoints refuse a call without X-ECMS: 1 or from another origin (CSRF), and set nothing then', async () => {
    const d = await device();
    const bodies: Record<string, unknown> = {
      [API_REFRESH]: undefined, [API_LOGOUT]: undefined, [API_LINK]: { token: 'Q'.repeat(43) }, [API_REQUEST]: { phone: PH.stranger },
      [API_VERIFY]: { challengeId: '00000000-0000-4000-8000-000000000000', phone: PH.stranger, code: '123456' },
    };
    for (const [path, body] of Object.entries(bodies)) {
      const noHeader = await s.call('POST', path, { center: s.a, cookie: jar(d.refresh), ecms: false, body });
      expect(noHeader, path).toMatchObject({ status: 403, body: { code: 'csrf_header_missing' } });
      expect(noHeader.setCookie, path).toEqual([]);
      for (const origin of ['https://evil.example', `https://${s.b.host}`, 'null']) {
        const bad = await s.call('POST', path, { center: s.a, cookie: jar(d.refresh), origin, body });
        expect(bad, `${path} from ${origin}`).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
      }
    }
    // the device lived through all of that
    expect(await next(d)).toBe(200);
    expect((await s.call('POST', API_REFRESH, { center: s.a, cookie: jar(d.refresh), origin: `https://${s.a.host}` })).status).toBe(200);
  });
});

describe.skipIf(!s.up)('devices: at most 5, the least recently used goes; reuse ends the family', () => {
  it('a 6th sign-in ends the least recently used device at once (its access and its refresh); the other 5 go on', async () => {
    const ds: SignedIn[] = [];
    for (let i = 0; i < 5; i++) ds.push(await device());
    // device 0 is used again (a refresh): device 1 is now the least recently used
    await s.a.db.execute(sql`update portal_sessions set last_used_at = last_used_at - interval '1 minute' * (10 - id)`);
    const r0 = await refresh(ds[0]!.refresh);
    expect(r0.status).toBe(200);
    ds[0] = { ...ds[0]!, refresh: cookieValue(r0.setCookie, NAME), access: r0.body.accessToken };
    const sixth = await device();
    expect(await next(ds[1]!)).toBe('401 token_revoked');
    expect((await refresh(ds[1]!.refresh)).status).toBe(401);
    for (const d of [ds[0]!, ds[2]!, ds[3]!, ds[4]!, sixth]) expect(await next(d)).toBe(200);
    const list = await s.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { center: s.a, token: sixth.access });
    expect(list.body).toHaveLength(PORTAL_LIMITS.maxSessionsPerIdentity);
    expect(list.body.filter((x) => x.current)).toHaveLength(1);
  });

  it('a rotated refresh token presented again (after the 10 s two-tab grace): the whole family ends — the new tokens and the access tokens too', async () => {
    const d = await device();
    const other = await device();
    const r1 = await refresh(d.refresh);
    expect(r1.status).toBe(200);
    const newer = cookieValue(r1.setCookie, NAME);
    expect(await next({ ...d, access: r1.body.accessToken })).toBe(200);
    // within REUSE_GRACE_MS (10 s) the old token is a benign race (two tabs): it gets a successor in the same family
    const race = await refresh(d.refresh);
    expect(race.status).toBe(200);
    expect(JSON.parse(Buffer.from(race.body.accessToken.split('.')[1]!, 'base64url').toString()).fam)
      .toBe(JSON.parse(Buffer.from(r1.body.accessToken.split('.')[1]!, 'base64url').toString()).fam);
    // the stolen old token comes back later
    await s.a.db.execute(sql`update portal_sessions set revoked_at = revoked_at - interval '11 seconds' where token_hash = ${hashToken(d.refresh!)}`);
    const reused = await refresh(d.refresh);
    expect(reused).toMatchObject({ status: 401, body: { code: 'refresh_reused' } });
    expect(reused.setCookie.some((x) => x.startsWith(`${NAME}=;`))).toBe(true);
    expect((await refresh(newer)).status).toBe(401);
    expect((await refresh(cookieValue(race.setCookie, NAME))).status).toBe(401);
    expect(await next({ ...d, access: r1.body.accessToken })).toBe('401 token_revoked');
    expect(await next(d)).toBe('401 token_revoked');
    expect(await next(other)).toBe(200);
  });
});

describe.skipIf(!s.up)('every way a device ends refuses its old access token at once', () => {
  it('logout', async () => {
    const d = await device();
    const keep = await device();
    expect((await s.call('POST', API_LOGOUT, { center: s.a, cookie: jar(d.refresh) })).status).toBe(204);
    expect(await next(d)).toBe('401 token_revoked');
    expect((await s.call('GET', '/api/portal/me', { center: s.a, token: d.access })).status).toBe(401);
    expect(await next(keep)).toBe(200);
  });

  it('«تسجيل الخروج من الأجهزة الأخرى» and ending one device; another identity\'s device can never be ended', async () => {
    const [a, b, c] = [await device(), await device(), await device()];
    const g = await device(PH.guardianB);
    const familyOf = (d: SignedIn) => String(JSON.parse(Buffer.from(d.access.split('.')[1]!, 'base64url').toString()).fam);
    const rowOf = async (d: SignedIn) => ((await s.a.db.execute(sql`select id from portal_sessions where family_id = ${familyOf(d)} and revoked_at is null`)).rows[0] as { id: number }).id;
    const list = await s.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { center: s.a, token: a.access });
    expect(list.body.map((x) => x.id).sort()).toEqual((await Promise.all([a, b, c].map(rowOf))).sort());
    expect(list.body.find((x) => x.current)!.id).toBe(await rowOf(a));
    // guardian B's device: never listed for A, never endable by A (404 like an unknown id)
    const gRow = await rowOf(g);
    expect(list.body.map((x) => x.id)).not.toContain(gRow);
    const foreign = await s.call('DELETE', `/api/portal/sessions/${gRow}`, { center: s.a, token: a.access });
    const unknown = await s.call('DELETE', '/api/portal/sessions/987654', { center: s.a, token: a.access });
    expect(foreign.status).toBe(404);
    expect(foreign.text).toBe(unknown.text);
    expect(await next(g)).toBe(200);
    // one device of A
    expect((await s.call('DELETE', `/api/portal/sessions/${await rowOf(b)}`, { center: s.a, token: a.access })).status).toBe(204);
    expect(await next(b)).toBe('401 token_revoked');
    expect(await next(c)).toBe(200);
    // the others
    expect((await s.call('DELETE', '/api/portal/sessions', { center: s.a, token: a.access })).status).toBe(204);
    expect(await next(c)).toBe('401 token_revoked');
    expect(await next(a)).toBe(200);
    expect(await next(g)).toBe(200);
  });

  it('the staff: one identity (front desk), the whole center (admin) — at once; a teacher or the front desk cannot end every session', async () => {
    const a1 = await device();
    const a2 = await device();
    const g = await device(PH.guardianB);
    const onB = await device(PH.guardianA, s.b);
    const identity = (await s.identityId(s.a, PH.guardianA))!;
    expect((await s.call('DELETE', `/api/portal-admin/sessions/${identity}`, { center: s.a, token: await s.staffToken(s.a, 'teacher') })).status).toBe(403);
    expect((await s.call('DELETE', '/api/portal-admin/sessions', { center: s.a, token: await s.staffToken(s.a, 'secretary') })).status).toBe(403);
    // another center's staff: refused (and the same identity id on B is another person)
    expect((await s.call('DELETE', `/api/portal-admin/sessions/${identity}`, { center: s.a, token: await s.staffToken(s.b, 'admin') })).status).toBe(401);
    expect((await s.call('DELETE', `/api/portal-admin/sessions/${identity}`, { center: s.a, token: await s.staffToken(s.a, 'secretary') })).status).toBe(204);
    expect(await next(a1)).toBe('401 token_revoked');
    expect(await next(a2)).toBe('401 token_revoked');
    expect((await refresh(a1.refresh)).status).toBe(401);
    expect(await next(g)).toBe(200);
    expect(await next(onB, s.b)).toBe(200); // center B's sessions of the same phone are B's
    // signing in again works
    const again = await device();
    expect(await next(again)).toBe(200);
    expect((await s.call('DELETE', '/api/portal-admin/sessions', { center: s.a, token: await s.staffToken(s.a, 'admin') })).status).toBe(204);
    expect(await next(again)).toBe('401 token_revoked');
    expect(await next(g)).toBe('401 token_revoked');
    expect(await next(onB, s.b)).toBe(200);
  });

  it('a token_version bump; a disabled identity (401 portal_revoked, its sign-in refused too)', async () => {
    const d = await device();
    await s.a.db.execute(sql`update portal_identities set token_version = token_version + 1 where phone_e164 = ${PH.guardianA}`);
    expect(await next(d)).toBe('401 token_revoked');
    expect((await refresh(d.refresh)).status).toBe(401);
    const e = await device();
    await s.a.db.execute(sql`update portal_identities set status = 'disabled' where phone_e164 = ${PH.guardianA}`);
    expect(await next(e)).toBe('401 portal_revoked');
    expect((await refresh(e.refresh)).body).toMatchObject({ code: 'portal_revoked' });
    const l = await issueLink(s, s.a, s.a.seed.students.A1, PH.guardianA);
    expect((await s.call('POST', API_LINK, { center: s.a, body: { token: l.token }, ip: freshIp() })).body).toMatchObject({ code: 'portal_revoked' });
  });
});
