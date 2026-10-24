/**
 * A6 — staff login links, devices «الأجهزة» and the staff's session views / revocations, over HTTP (throw-away `a6`
 * databases; world.ts):
 *  - a link is absolute on the center's own host (token in the fragment), sha256 at rest, 24 h, one use, bound to its
 *    phone and the student it was issued for; unknown / used / expired / malformed / another center's → one answer;
 *  - ≤ 5 live devices per identity (a 6th sign-in ends the least recently used); «تسجيل الخروج من الأجهزة الأخرى»;
 *  - token_version + 1 (staff) ends every session at its next call; a corrected guardian phone ends access at once;
 *  - staff vs portal token isolation; permissions (portal:access / portal:manage, never a teacher-limited user).
 */
import {
  API_LINK, API_REFRESH, IPHONE_SAFARI, PHONES, acceptNotice, cookieValue, issueLink, linkSignIn, openWorld, otpSignIn, prtCookie, resetCounters, sql, wrongCodes,
  type World,
} from './world.js';
import { createHash } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_LIMITS, PORTAL_LINK_TOKEN_RE, forbiddenPortalKeys, type PortalAdminSessionDto, type PortalLoginLinkResponse, type PortalSessionDto } from '@ecms/shared';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

describe.skipIf(!w.up)('staff login links «رابط الدخول إلى البوابة»', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('issued for a phone linked to the student: absolute URL on the center\'s host, the token in the fragment, a wa.me message; only its sha256 stored', async () => {
    const r = await w.call<PortalLoginLinkResponse>('POST', '/api/portal-admin/links', { token: await w.staffToken(w.c1, 'secretary'), body: { studentId: w.c1.students.s1, phone: '01000000101' } });
    expect(r.status).toBe(200);
    expect(r.body.url).toMatch(new RegExp(`^http://${w.c1.host.replace(/\./g, '\\.')}:4341/portal/login#t=[A-Za-z0-9_-]{43}$`));
    const token = r.body.url.split('#t=')[1]!;
    expect(PORTAL_LINK_TOKEN_RE.test(token)).toBe(true);
    const hours = (new Date(r.body.expiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(PORTAL_LIMITS.loginLinkTtlHours - 0.1);
    expect(hours).toBeLessThanOrEqual(PORTAL_LIMITS.loginLinkTtlHours);
    expect(r.body.message).toContain(r.body.url);
    expect(r.body.message).toContain('مركز الأمل 1');
    expect(r.body.message).toContain('24 ساعة');
    const rows = (await w.c1.db.execute(sql`select token_hash as h, phone_e164 as phone, student_id as s, created_by as by, used_at as used from portal_login_links`)).rows;
    expect(rows).toEqual([{ h: sha256(token), phone: PHONES.G1, s: w.c1.students.s1, by: w.c1.users.secretary, used: null }]);
    expect(JSON.stringify(rows)).not.toContain(token);
    // audited without the token or the phone
    const audit = (await w.c1.db.execute(sql`select model, action, changes from audit_log where model = 'portal-login-link'`)).rows;
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(token);
    expect(JSON.stringify(audit)).not.toContain('0101');
  });

  it('refused for a phone that does not see the student (another student\'s guardian, a blocked pair, an unknown student)', async () => {
    const staff = await w.staffToken(w.c1, 'admin');
    for (const body of [
      { studentId: w.c1.students.s3, phone: PHONES.G1 },
      { studentId: 999_999, phone: PHONES.G1 },
      { studentId: w.c1.students.s1, phone: PHONES.NOBODY },
    ]) {
      expect((await w.call('POST', '/api/portal-admin/links', { token: staff, body })).body, JSON.stringify(body)).toMatchObject({ code: 'portal_phone_not_linked' });
    }
    await w.c1.db.execute(sql`insert into portal_blocks (phone_e164, student_id, reason) values (${PHONES.G1}, ${w.c1.students.s2}, 'test')`);
    try {
      expect((await w.call('POST', '/api/portal-admin/links', { token: staff, body: { studentId: w.c1.students.s2, phone: PHONES.G1 } })).status).toBe(422);
    } finally {
      await w.c1.db.execute(sql`delete from portal_blocks`);
    }
    expect((await w.call('POST', '/api/portal-admin/links', { token: staff, body: { studentId: w.c1.students.s1, phone: '0223456789' } })).body).toMatchObject({ code: 'validation' });
  });

  it('one live link per phone: a new link ends the phone\'s earlier unused one (another phone\'s stays)', async () => {
    const first = await issueLink(w, w.c1, w.c1.students.s1, PHONES.G1);
    const other = await issueLink(w, w.c1, w.c1.students.s3, PHONES.G3);
    const second = await issueLink(w, w.c1, w.c1.students.s2, PHONES.G1);
    expect((await w.call('POST', API_LINK, { body: { token: first.token } })).body).toMatchObject({ code: 'portal_link_invalid' });
    expect((await w.call('POST', API_LINK, { body: { token: second.token } })).status).toBe(200);
    expect((await w.call('POST', API_LINK, { body: { token: other.token } })).status).toBe(200);
  });

  it('one use: the first redemption signs in (cookie + token), the second is portal_link_invalid', async () => {
    const l = await issueLink(w, w.c1, w.c1.students.s1, PHONES.G1);
    const a = await w.call<{ accessToken: string; me: { studentCount: number } }>('POST', API_LINK, { body: { token: l.token } });
    expect(a.status).toBe(200);
    expect(a.body.me.studentCount).toBe(2);
    expect(cookieValue(a.setCookie)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(200);
    const b = await w.call('POST', API_LINK, { body: { token: l.token } });
    expect(b).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
    expect(b.setCookie).toEqual([]);
    const [row] = (await w.c1.db.execute(sql`select used_at as u from portal_login_links where token_hash = ${sha256(l.token)}`)).rows as { u: Date | null }[];
    expect(row!.u).not.toBeNull();
  });

  it('one answer for unknown, expired, malformed and another center\'s links', async () => {
    const l = await issueLink(w, w.c1, w.c1.students.s1, PHONES.G1);
    const expired = await issueLink(w, w.c1, w.c1.students.s3, PHONES.G3);
    await w.c1.db.execute(sql`update portal_login_links set created_at = created_at - interval '25 hours', expires_at = expires_at - interval '25 hours' where token_hash = ${sha256(expired.token)}`);
    const answers = await Promise.all([
      w.call('POST', API_LINK, { body: { token: 'C'.repeat(43) } }),
      w.call('POST', API_LINK, { body: { token: expired.token } }),
      w.call('POST', API_LINK, { body: { token: 'short' } }),
      w.call('POST', API_LINK, { body: {} }),
      w.call('POST', API_LINK, { body: { token: l.token }, center: w.c2 }),
    ]);
    for (const r of answers) expect(r).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
    // the center-2 attempt consumed nothing on center 1
    expect((await w.call('POST', API_LINK, { body: { token: l.token } })).status).toBe(200);
  });

  it('bound to the phone and its student: a phone that sees nobody now → portal_no_access (link kept); another student only → portal_link_invalid', async () => {
    const l = await issueLink(w, w.c1, w.c1.students.s3, PHONES.G3);
    await w.c1.db.execute(sql`update students set guardian_phone = null where id = ${w.c1.students.s3}`);
    try {
      expect((await w.call('POST', API_LINK, { body: { token: l.token } })).body).toMatchObject({ code: 'portal_no_access' });
    } finally {
      await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.G3} where id = ${w.c1.students.s3}`);
    }
    // the refused sign-in left the link usable
    const l2 = await issueLink(w, w.c1, w.c1.students.s2, PHONES.G1);
    await w.c1.db.execute(sql`insert into portal_blocks (phone_e164, student_id) values (${PHONES.G1}, ${w.c1.students.s2})`);
    try {
      expect((await w.call('POST', API_LINK, { body: { token: l2.token } })).body).toMatchObject({ code: 'portal_link_invalid' });
    } finally {
      await w.c1.db.execute(sql`delete from portal_blocks`);
    }
    expect((await w.call('POST', API_LINK, { body: { token: l.token } })).status).toBe(200);
    // failures were counted (one per refused redemption) for the ip only: a link failure never locks its phone
    const fails = (await w.c1.db.execute(sql`select count(*)::int as n, count(phone_hash)::int as phones from portal_auth_attempts where kind = 'link' and not success`)).rows[0];
    expect(fails).toEqual({ n: 2, phones: 0 });
  });

  it('a valid link still signs in a phone locked by failed codes (the center\'s way back in)', async () => {
    const ip = await wrongCodes(w, PHONES.G3, PORTAL_LIMITS.failuresPerHourLock);
    expect((await w.call('POST', '/api/portal/auth/request', { body: { phone: PHONES.G3 }, ip })).body).toMatchObject({ code: 'portal_locked' });
    expect((await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3, { ip })).status).toBe(200);
  });

  it('permissions: portal:access issues links (admin, secretary); never a teacher, an accountant, nor a teacher-limited user with the desk role', async () => {
    for (const [user, status] of [['owner', 200], ['admin', 200], ['secretary', 200], ['teacher', 403], ['accountant', 403], ['teacherDesk', 403]] as const) {
      const r = await w.call('POST', '/api/portal-admin/links', { token: await w.staffToken(w.c1, user), body: { studentId: w.c1.students.s1, phone: PHONES.G1 } });
      expect(r.status, user).toBe(status);
    }
  });
});

describe.skipIf(!w.up)('devices «الأجهزة» and the 5-session cap', () => {
  beforeEach(async () => {
    await resetCounters(w);
    await w.c1.db.execute(sql`delete from portal_identities`);
  });

  it('a 6th sign-in ends the least recently used device; the list marks this device', async () => {
    const devices = [];
    for (let i = 0; i < PORTAL_LIMITS.maxSessionsPerIdentity; i++) devices.push(await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1));
    // the first device refreshes: now the second is the least recently used
    await w.c1.db.execute(sql`update portal_sessions set last_used_at = last_used_at - interval '1 hour'`);
    const r = await w.call('POST', API_REFRESH, { cookie: prtCookie(devices[0]!.refresh) });
    expect(r.status).toBe(200);
    devices[0] = { ...devices[0]!, refresh: cookieValue(r.setCookie) };
    const sixth = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1, { userAgent: IPHONE_SAFARI });
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(devices[1]!.refresh) })).status).toBe(401);
    for (const d of [devices[0]!, devices[2]!, devices[3]!, devices[4]!]) expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(d.refresh) })).status).toBe(200);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(sixth.refresh), userAgent: IPHONE_SAFARI })).status).toBe(200);
    await acceptNotice(w.c1, PHONES.G1);
    const list = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: sixth.access });
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(PORTAL_LIMITS.maxSessionsPerIdentity);
    expect(forbiddenPortalKeys(list.body)).toEqual([]);
    expect(list.body.filter((s) => s.current)).toHaveLength(1);
    expect(list.body.find((s) => s.current)!.deviceLabel).toBe('Safari على iPhone');
    for (const s of list.body) expect(Object.keys(s).sort()).toEqual(['createdAt', 'current', 'deviceLabel', 'id', 'lastUsedAt']);
  });

  it('Q1: a device\'s label reads in the READER\'s language — the portal\'s list and the staff\'s, whatever the sign-in\'s language', async () => {
    const WINDOWS_EDGE = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36 Edg/128.0.0.0';
    // signed in on the Arabic page (stored «Safari على iPhone»), then on the English one (stored "Edge on Windows")
    const ar = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1, { userAgent: IPHONE_SAFARI, lang: 'ar' });
    await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1, { userAgent: WINDOWS_EDGE, lang: 'en' });
    expect((await w.c1.db.execute(sql`select device_label from portal_sessions order by id`)).rows.map((r) => r['device_label']))
      .toEqual(['Safari على iPhone', 'Edge on Windows']);
    await acceptNotice(w.c1, PHONES.G1);
    const labels = async (lang: 'ar' | 'en') => {
      const r = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: ar.access, lang });
      expect(r.status).toBe(200);
      return r.body.map((s) => s.deviceLabel).sort();
    };
    expect(await labels('en')).toEqual(['Edge on Windows', 'Safari on iPhone']);
    expect(await labels('ar')).toEqual(['Edge على Windows', 'Safari على iPhone']);
    const staff = async (lang: 'ar' | 'en') => {
      const r = await w.call<PortalAdminSessionDto[]>('GET', `/api/portal-admin/sessions?studentId=${w.c1.students.s1}`, { token: await w.staffToken(w.c1, 'secretary'), lang });
      expect(r.status).toBe(200);
      return r.body.map((s) => s.deviceLabel).sort();
    };
    expect(await staff('en')).toEqual(['Edge on Windows', 'Safari on iPhone']);
    expect(await staff('ar')).toEqual(['Edge على Windows', 'Safari على iPhone']);
  });

  it('«تسجيل الخروج من الأجهزة الأخرى»: every other device ends, this one stays; ending one device by id; another identity\'s session is 404', async () => {
    const a = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const b = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const c = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const other = await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
    // before the notice too (the identity's own routes)
    expect((await w.call('DELETE', '/api/portal/sessions', { token: c.access })).status).toBe(204);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(a.refresh) })).status).toBe(401);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(b.refresh) })).status).toBe(401);
    const cr = await w.call<{ accessToken: string }>('POST', API_REFRESH, { cookie: prtCookie(c.refresh) });
    expect(cr.status).toBe(200);
    const d = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const list = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: cr.body.accessToken });
    expect(list.body).toHaveLength(2);
    const dId = list.body.find((s) => !s.current)!.id;
    const otherList = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: other.access });
    expect((await w.call('DELETE', `/api/portal/sessions/${otherList.body[0]!.id}`, { token: c.access })).status).toBe(404);
    expect((await w.call('DELETE', '/api/portal/sessions/abc', { token: c.access })).status).toBe(400);
    expect((await w.call('DELETE', `/api/portal/sessions/${dId}`, { token: c.access })).status).toBe(204);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(d.refresh) })).status).toBe(401);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(other.refresh) })).status).toBe(200);
  });
});

describe.skipIf(!w.up)('revocation and live access', () => {
  beforeEach(async () => {
    await resetCounters(w);
    await w.c1.db.execute(sql`delete from portal_identities`);
  });

  it('staff end one identity (token_version + 1): its access tokens die at the next call, refresh too; others keep going', async () => {
    const g1 = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const g3 = await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
    const identityId = (await w.portalTokens.verify(g1.access, w.c1.tenant.id)).identityId;
    expect((await w.call('GET', '/api/portal/me', { token: g1.access })).status).toBe(200);
    expect((await w.call('DELETE', `/api/portal-admin/sessions/${identityId}`, { token: await w.staffToken(w.c1, 'secretary') })).status).toBe(204);
    expect((await w.call('GET', '/api/portal/me', { token: g1.access })).body).toMatchObject({ code: 'token_revoked' });
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(g1.refresh) })).status).toBe(401);
    expect((await w.call('GET', '/api/portal/me', { token: g3.access })).status).toBe(200);
    // a stale family that was NOT revoked (stamped with the old version) cannot mint tokens either
    await w.c1.db.execute(sql`update portal_sessions set revoked_at = null where identity_id = ${identityId}`);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(g1.refresh) })).body).toMatchObject({ code: 'refresh_invalid' });
    // signing in again works, at the new version
    const again = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    expect((await w.portalTokens.verify(again.access, w.c1.tenant.id)).tokenVersion).toBe(1);
    expect((await w.call('DELETE', '/api/portal-admin/sessions/999999', { token: await w.staffToken(w.c1, 'admin') })).body).toMatchObject({ code: 'not_found' });
    const audit = (await w.c1.db.execute(sql`select changes from audit_log where model = 'portal-identity' and record_id = ${identityId}`)).rows;
    expect(audit).toEqual([{ changes: { tokenVersion: [0, 1] } }]);
  });

  it('staff end EVERY portal session (portal:manage only): all identities bumped', async () => {
    const g1 = await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
    const g3 = await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
    expect((await w.call('DELETE', '/api/portal-admin/sessions', { token: await w.staffToken(w.c1, 'secretary') })).status).toBe(403);
    expect((await w.call('DELETE', '/api/portal-admin/sessions', { token: await w.staffToken(w.c1, 'admin') })).status).toBe(204);
    for (const s of [g1, g3]) {
      expect((await w.call('GET', '/api/portal/me', { token: s.access })).body).toMatchObject({ code: 'token_revoked' });
      expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) })).status).toBe(401);
    }
  });

  it('a corrected guardian phone → 401 portal_no_access on the very next call (the resolver is live)', async () => {
    const g3 = await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
    expect((await w.call('GET', '/api/portal/me', { token: g3.access })).status).toBe(200);
    await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.CONTACT} where id = ${w.c1.students.s3}`);
    try {
      expect((await w.call('GET', '/api/portal/me', { token: g3.access })).body).toMatchObject({ code: 'portal_no_access' });
      expect((await w.call('GET', '/api/portal/sessions', { token: g3.access })).body).toMatchObject({ code: 'portal_no_access' });
      expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(g3.refresh) })).body).toMatchObject({ code: 'portal_no_access' });
    } finally {
      await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.G3} where id = ${w.c1.students.s3}`);
    }
  });

  it('staff list a student\'s live sessions (guardian, own and second-guardian phones), newest first', async () => {
    await w.c1.db.execute(sql`insert into portal_contacts (student_id, phone_e164, relation) values (${w.c1.students.s3}, ${PHONES.CONTACT}, 'الأم')`);
    try {
      await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.G3);
      await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.ST3);
      await linkSignIn(w, w.c1, w.c1.students.s3, PHONES.CONTACT);
      await linkSignIn(w, w.c1, w.c1.students.s1, PHONES.G1);
      const r = await w.call<PortalAdminSessionDto[]>('GET', `/api/portal-admin/sessions?studentId=${w.c1.students.s3}`, { token: await w.staffToken(w.c1, 'secretary') });
      expect(r.status).toBe(200);
      expect(r.body.map((s) => s.phone).sort()).toEqual([PHONES.G3, PHONES.ST3, PHONES.CONTACT].sort());
      expect(r.body[0]!.phone).toBe(PHONES.CONTACT);
      for (const s of r.body) expect(Object.keys(s).sort()).toEqual(['createdAt', 'deviceLabel', 'identityId', 'lastUsedAt', 'phone']);
      expect((await w.call('GET', '/api/portal-admin/sessions', { token: await w.staffToken(w.c1, 'secretary') })).status).toBe(422);
      expect((await w.call('GET', '/api/portal-admin/sessions?studentId=abc', { token: await w.staffToken(w.c1, 'secretary') })).status).toBe(422);
      expect((await w.call('GET', `/api/portal-admin/sessions?studentId=${w.c1.students.s3}`, { token: await w.staffToken(w.c1, 'teacherDesk') })).status).toBe(403);
      expect((await w.call('GET', `/api/portal-admin/sessions?studentId=${w.c1.students.s3}`, { token: await w.staffToken(w.c1, 'accountant') })).status).toBe(403);
    } finally {
      await w.c1.db.execute(sql`delete from portal_contacts`);
    }
  });
});

describe.skipIf(!w.up)('token isolation (both directions) with real sessions', () => {
  it('a portal token never opens a staff route; a staff token never a portal one; center 1\'s token never center 2', async () => {
    await resetCounters(w);
    const s = await otpSignIn(w, w.c1, PHONES.G1);
    expect(s.status).toBe(200);
    for (const [method, path] of [['GET', '/api/auth/me'], ['POST', '/api/portal-admin/links'], ['GET', '/api/portal-admin/sessions?studentId=1'], ['DELETE', '/api/portal-admin/sessions']] as const) {
      expect((await w.call(method, path, { token: s.access, body: method === 'POST' ? { studentId: 1, phone: PHONES.G1 } : undefined })).body, path).toMatchObject({ code: 'token_invalid' });
    }
    for (const user of ['owner', 'admin', 'secretary'] as const) {
      const staff = await w.staffToken(w.c1, user);
      for (const path of ['/api/portal/me', '/api/portal/sessions']) expect((await w.call('GET', path, { token: staff })).body, `${user} ${path}`).toMatchObject({ code: 'token_invalid' });
    }
    expect((await w.call('GET', '/api/portal/me', { center: w.c2, token: s.access })).body).toMatchObject({ code: 'token_invalid' });
    // a staff refresh cookie is not a portal session
    expect((await w.call('POST', API_REFRESH, { cookie: `ecms_rt=${s.refresh}` })).status).toBe(204);
  });
});
