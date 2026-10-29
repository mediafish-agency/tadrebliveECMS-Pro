/**
 * A6 sign-in over HTTP (real AuthModule + PortalModule + TenancyModule on throw-away `a6` databases; world.ts): the code
 * request, verify, the identity at first sign-in, me / the privacy notice, refresh rotation with family reuse detection,
 * logout, the refresh cookie's attributes, CSRF on every cookie / code endpoint, the delivery modes (log through the fake
 * Odoo's /__otp, odoo with WhatsApp first and SMS only when the center allows it, off → «اطلب رابط الدخول من المركز»).
 */
import {
  API_LOGOUT, API_REFRESH, API_REQUEST, API_VERIFY, PHONES, acceptNotice, cookieValue, lastLoggedOtp, odoo, openWorld, otpSignIn, prtCookie, resetCounters,
  setOtpDeliveryModeForTests, sql, type World,
} from './world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { PORTAL_ERRORS, PORTAL_LIMITS, PORTAL_PRIVACY_NOTICE, forbiddenPortalKeys, type PortalAuthResponse, type PortalMe, type PortalOtpRequestResponse } from '@ecms/shared';
import { phoneHash } from '../../../src/commerce/common/keys.js';
import { platformDb } from '../../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

describe.skipIf(!w.up)('portal sign-in: request → verify → session', () => {
  beforeEach(async () => {
    await resetCounters(w);
    setOtpDeliveryModeForTests('log');
  });

  it('a linked phone gets a code (log mode → the fake Odoo outbox too); verify creates the identity and a device session', async () => {
    const before = lastLoggedOtp(PHONES.G1);
    const r = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: '010 0000 0101' } });
    expect(r.status).toBe(200);
    expect(Object.keys(r.body).sort()).toEqual(['challengeId', 'expiresInSec', 'resendAfterSec']);
    expect(r.body).toMatchObject({ resendAfterSec: 60, expiresInSec: 300 });
    const code = lastLoggedOtp(PHONES.G1);
    expect(code).toMatch(/^\d{6}$/);
    expect(code).not.toBe(before);
    // the platform's challenge: purpose portal_login, this center, no phone in clear
    const [ch] = (await platformDb().execute(sql`select purpose, tenant_id as "tenantId", phone_hash as "phoneHash" from otp_challenges where id = ${r.body.challengeId}`)).rows as { purpose: string; tenantId: number; phoneHash: string }[];
    expect(ch).toEqual({ purpose: 'portal_login', tenantId: w.c1.tenant.id, phoneHash: phoneHash(PHONES.G1) });
    // log mode also posts the code to the fake Odoo's /__otp
    await expect.poll(() => odoo.fake.deliveries.some((d) => d.phone === PHONES.G1 && d.code === code && d.purpose === 'portal_login')).toBe(true);

    expect((await w.c1.db.execute(sql`select 1 from portal_identities where phone_e164 = ${PHONES.G1}`)).rows).toHaveLength(0);
    const v = await w.call<PortalAuthResponse>('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } });
    expect(v.status).toBe(200);
    expect(forbiddenPortalKeys(v.body)).toEqual([]);
    expect(forbiddenPortalKeys(r.body)).toEqual([]);
    expect(v.headers['cache-control']).toBe('no-store');
    expect(v.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(v.body.expiresIn).toBe(PORTAL_LIMITS.accessTtlSec);
    expect(v.body.me).toEqual({ phoneMasked: '010****0101', lang: 'ar', notice: { required: PORTAL_PRIVACY_NOTICE.version, accepted: null }, studentCount: 2 });
    const claims = await w.portalTokens.verify(v.body.accessToken, w.c1.tenant.id);
    const [identity] = (await w.c1.db.execute(sql`select id, token_version as "tokenVersion", lang, last_login_at as "lastLoginAt" from portal_identities where phone_e164 = ${PHONES.G1}`)).rows as { id: number; tokenVersion: number; lang: string; lastLoginAt: Date }[];
    expect(identity).toMatchObject({ id: claims.identityId, tokenVersion: 0, lang: 'ar' });
    expect(identity!.lastLoginAt).toBeTruthy();
    expect(claims.familyId).toMatch(/^[0-9a-f-]{36}\.v0$/);
    const refresh = cookieValue(v.setCookie)!;
    const sessions = (await w.c1.db.execute(sql`select family_id as "familyId", device_label as "deviceLabel", ua_hash as "uaHash", ip_hash as "ipHash", token_hash as "tokenHash" from portal_sessions where identity_id = ${identity!.id}`)).rows as Record<string, string>[];
    expect(sessions).toHaveLength(1);
    expect(sessions[0]).toMatchObject({ familyId: claims.familyId, deviceLabel: 'Chrome على Android' });
    expect(sessions[0]!['uaHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(sessions[0]!['ipHash']).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(sessions)).not.toContain(refresh);
    // the code is consumed
    expect((await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } })).body).toMatchObject({ code: 'otp_invalid' });
  });

  it('the refresh cookie: ecms_prt (development name), HttpOnly, SameSite=Strict, Path=/, host-only, 60 days', async () => {
    const s = await otpSignIn(w, w.c1, PHONES.G3);
    expect(s.status).toBe(200);
    const line = s.setCookie.find((c) => c.startsWith('ecms_prt='))!;
    expect(line).toBeTruthy();
    const attrs = line.split(';').map((a) => a.trim().toLowerCase());
    expect(attrs).toContain('httponly');
    expect(attrs).toContain('samesite=strict');
    expect(attrs).toContain('path=/');
    expect(attrs.some((a) => a.startsWith('domain='))).toBe(false);
    expect(attrs).not.toContain('secure'); // plain-http development: `__Host-ecms_prt` + Secure in production (logs.int.spec.ts)
    const expires = new Date(line.split(/;\s*/).find((a) => a.toLowerCase().startsWith('expires='))!.slice(8));
    expect(Math.round((expires.getTime() - Date.now()) / 86_400_000)).toBe(PORTAL_LIMITS.refreshTtlDays);
    expect(s.setCookie.some((c) => c.startsWith('ecms_rt=') || c.startsWith('__Host-ecms_rt='))).toBe(false); // never the staff's cookie
    expect(s.refresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('a student\'s own phone signs in too (allow_students), and not once the center turns it off', async () => {
    expect((await otpSignIn(w, w.c1, PHONES.ST3)).body.me).toMatchObject({ studentCount: 1, phoneMasked: '011****0103' });
    await w.c1.db.execute(sql`update portal_settings set allow_students = false`);
    try {
      await resetCounters(w);
      // the request answers the same (no code is delivered), verify of a guessed code fails
      const before = lastLoggedOtp(PHONES.ST3);
      const r = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: PHONES.ST3 } });
      expect(r.status).toBe(200);
      expect(lastLoggedOtp(PHONES.ST3)).toBe(before);
    } finally {
      await w.c1.db.execute(sql`update portal_settings set allow_students = true`);
    }
  });

  it('verify refuses a challenge of another phone, of another center, a wrong code (attempts left), and the phone no longer linked', async () => {
    const r = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: PHONES.G1 } });
    const code = lastLoggedOtp(PHONES.G1)!;
    // another phone with this challenge: otp_invalid, nothing consumed
    expect((await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G3, code } })).body).toMatchObject({ code: 'otp_invalid' });
    // the same challenge on center 2: otp_invalid, not consumed there
    expect((await w.call('POST', API_VERIFY, { center: w.c2, body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } })).body).toMatchObject({ code: 'otp_invalid' });
    const wrong = code === '000000' ? '000001' : '000000';
    const bad = await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code: wrong } });
    expect(bad).toMatchObject({ status: 422, body: { code: 'otp_invalid', details: { attemptsLeft: 4 } } });
    // the guardian phone is corrected on the record between the request and the code: no session, no identity change
    await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.CONTACT} where guardian_phone = ${PHONES.G1}`);
    try {
      const v = await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } });
      expect(v).toMatchObject({ status: 401, body: { code: 'portal_no_access', message: PORTAL_ERRORS.portal_no_access.message } });
      expect(v.setCookie).toEqual([]);
    } finally {
      await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.G1} where guardian_phone = ${PHONES.CONTACT}`);
    }
    // counted in the DB (HMACs only): the foreign phone's attempt for the ip alone, the compared wrong code for the
    // phone, then the verified code (refused later for having no student) as a success
    const rows = (await w.c1.db.execute(sql`select success, phone_hash as ph, ip_hash as ih from portal_auth_attempts where kind = 'otp_verify' order by id`)).rows as { success: boolean; ph: string | null; ih: string }[];
    expect(rows.map((x) => [x.success, x.ph])).toEqual([[false, null], [false, phoneHash(PHONES.G1)], [true, phoneHash(PHONES.G1)]]);
    expect(rows.every((x) => /^[0-9a-f]{64}$/.test(x.ih))).toBe(true);
  });

  it('resend: a NEW code for the same challenge after the cooldown; another center\'s challenge cannot be re-sent here', async () => {
    const r = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: PHONES.G1 } });
    expect((await w.call('POST', API_REQUEST, { body: { phone: PHONES.G1, resendOf: r.body.challengeId } })).body).toMatchObject({ code: 'otp_resend_too_soon' });
    await platformDb().execute(sql`update otp_challenges set last_sent_at = last_sent_at - interval '61 seconds' where id = ${r.body.challengeId}`);
    expect((await w.call('POST', API_REQUEST, { center: w.c2, body: { phone: PHONES.G1, resendOf: r.body.challengeId } })).body).toMatchObject({ code: 'otp_invalid' });
    const first = lastLoggedOtp(PHONES.G1);
    const again = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone: PHONES.G1, resendOf: r.body.challengeId } });
    expect(again.status).toBe(200);
    expect(again.body.challengeId).toBe(r.body.challengeId);
    const code = lastLoggedOtp(PHONES.G1)!;
    if (first !== code) {
      expect((await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code: first } })).body).toMatchObject({ code: 'otp_invalid' });
    }
    expect((await w.call('POST', API_VERIFY, { body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } })).status).toBe(200);
  });

  it('me, then the privacy notice (409 for another version), then data calls get past the notice', async () => {
    await w.c1.db.execute(sql`update portal_identities set accepted_notice_version = null, accepted_at = null where phone_e164 = ${PHONES.G1}`);
    const s = await otpSignIn(w, w.c1, PHONES.G1, { lang: 'en' });
    const me = await w.call<PortalMe>('GET', '/api/portal/me', { token: s.access });
    expect(forbiddenPortalKeys(me.body)).toEqual([]);
    // «الجولة الإرشادية»: GET me also carries this identity's tours (a new identity: automatic tours on, nothing seen)
    expect(me.body).toEqual({
      phoneMasked: '010****0101', lang: 'en', notice: { required: PORTAL_PRIVACY_NOTICE.version, accepted: null }, studentCount: 2, tours: { auto: true, seen: {} },
    });
    expect(Object.keys(me.body)).not.toContain('phone');
    expect((await w.call('GET', '/api/portal/children', { token: s.access })).body).toMatchObject({ code: 'portal_notice_required' });
    const outdated = await w.call('POST', '/api/portal/me/notice', { token: s.access, body: { version: PORTAL_PRIVACY_NOTICE.version + 1 } });
    expect(outdated).toMatchObject({ status: 409, body: { code: 'portal_notice_outdated', details: { current: PORTAL_PRIVACY_NOTICE.version } } });
    expect((await w.call('POST', '/api/portal/me/notice', { token: s.access, body: {} })).status).toBe(422);
    const ok = await w.call<PortalMe>('POST', '/api/portal/me/notice', { token: s.access, body: { version: PORTAL_PRIVACY_NOTICE.version } });
    expect(ok).toMatchObject({ status: 200, body: { notice: { accepted: PORTAL_PRIVACY_NOTICE.version }, studentCount: 2 } });
    const [row] = (await w.c1.db.execute(sql`select accepted_notice_version as v, accepted_at as at from portal_identities where phone_e164 = ${PHONES.G1}`)).rows as { v: number; at: Date }[];
    expect(row!.v).toBe(PORTAL_PRIVACY_NOTICE.version);
    // accepting again keeps the first acceptance time
    await w.call('POST', '/api/portal/me/notice', { token: s.access, body: { version: PORTAL_PRIVACY_NOTICE.version } });
    const [again] = (await w.c1.db.execute(sql`select accepted_at as at from portal_identities where phone_e164 = ${PHONES.G1}`)).rows as { at: Date }[];
    expect(new Date(again!.at).getTime()).toBe(new Date(row!.at).getTime());
    // past the gate's notice step: A7's route answers (its own status, whatever it is now — never the notice error)
    expect((await w.call('GET', '/api/portal/children', { token: s.access })).body).not.toMatchObject({ code: 'portal_notice_required' });
  });
});

describe.skipIf(!w.up)('portal sessions: refresh rotation, reuse detection, logout', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('204 without any cookie; a rotated cookie (60 days again) and a new access token of the same family', async () => {
    const none = await w.call('POST', API_REFRESH);
    expect(none.status).toBe(204);
    expect(none.body).toBeNull();
    expect(none.setCookie).toEqual([]);
    const s = await otpSignIn(w, w.c1, PHONES.G1);
    const r = await w.call<PortalAuthResponse>('POST', API_REFRESH, { cookie: prtCookie(s.refresh) });
    expect(r.status).toBe(200);
    expect(forbiddenPortalKeys(r.body)).toEqual([]);
    expect(r.headers['cache-control']).toBe('no-store');
    const next = cookieValue(r.setCookie)!;
    expect(next).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(next).not.toBe(s.refresh);
    const a = await w.portalTokens.verify(s.access, w.c1.tenant.id);
    const b = await w.portalTokens.verify(r.body.accessToken, w.c1.tenant.id);
    expect(b).toEqual(a);
    expect(r.body.me).toMatchObject({ phoneMasked: '010****0101', studentCount: 2 });
    // the family keeps its sign-in time; the new row carries the last use
    const rows = (await w.c1.db.execute(sql`select created_at as c, last_used_at as u, revoked_at as r from portal_sessions where family_id = ${a.familyId} order by id`)).rows as { c: Date; u: Date; r: Date | null }[];
    expect(rows).toHaveLength(2);
    expect(new Date(rows[1]!.c).getTime()).toBe(new Date(rows[0]!.c).getTime());
    expect(rows[0]!.r).not.toBeNull();
    expect(rows[1]!.r).toBeNull();
  });

  it('a reused (already rotated) token revokes the whole family: the current cookie dies too', async () => {
    const s = await otpSignIn(w, w.c1, PHONES.G1);
    const r1 = await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) });
    const current = cookieValue(r1.setCookie)!;
    // within REUSE_GRACE_MS a second tab's refresh is a benign race; past it, the old token is a theft signal
    await w.c1.db.execute(sql`update portal_sessions set revoked_at = revoked_at - interval '1 minute' where revoked_at is not null`);
    const reused = await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) });
    expect(reused).toMatchObject({ status: 401, body: { code: 'refresh_reused' } });
    expect(cookieValue(reused.setCookie)).toBe(''); // cleared
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(current) })).status).toBe(401);
  });

  it('refresh: unknown / empty cookie 401 refresh_invalid / refresh_missing; a cookie of center 1 means nothing on center 2', async () => {
    expect((await w.call('POST', API_REFRESH, { cookie: 'ecms_prt=' })).body).toMatchObject({ code: 'refresh_missing' });
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie('x'.repeat(43)) })).body).toMatchObject({ code: 'refresh_invalid' });
    const s = await otpSignIn(w, w.c1, PHONES.G1);
    expect((await w.call('POST', API_REFRESH, { center: w.c2, cookie: prtCookie(s.refresh) })).body).toMatchObject({ code: 'refresh_invalid' });
    // the staff's cookie is not the portal's
    expect((await w.call('POST', API_REFRESH, { cookie: `ecms_rt=${s.refresh}` })).status).toBe(204);
  });

  it('logout: 204, the family revoked, the cookie cleared; logout without a cookie is 204 too', async () => {
    const s = await otpSignIn(w, w.c1, PHONES.G1);
    const out = await w.call('POST', API_LOGOUT, { cookie: prtCookie(s.refresh) });
    expect(out.status).toBe(204);
    expect(cookieValue(out.setCookie)).toBe('');
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) })).status).toBe(401);
    expect((await w.call('POST', API_LOGOUT)).status).toBe(204);
  });

  it('a new sign-in on the same browser ends the browser\'s previous portal session', async () => {
    const a = await otpSignIn(w, w.c1, PHONES.G1);
    const b = await otpSignIn(w, w.c1, PHONES.G3, { cookie: prtCookie(a.refresh) });
    expect(b.status).toBe(200);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(a.refresh) })).status).toBe(401);
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(b.refresh) })).status).toBe(200);
  });

  it('a phone that no longer sees any student: refresh 401 portal_no_access and its family ends; a disabled identity 401 portal_revoked', async () => {
    const s = await otpSignIn(w, w.c1, PHONES.G3);
    await w.c1.db.execute(sql`update students set guardian_phone = null where guardian_phone = ${PHONES.G3}`);
    try {
      const r = await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) });
      expect(r).toMatchObject({ status: 401, body: { code: 'portal_no_access' } });
      expect(cookieValue(r.setCookie)).toBe('');
    } finally {
      await w.c1.db.execute(sql`update students set guardian_phone = ${PHONES.G3} where code = 'ST00003'`);
    }
    // the refused refresh committed its revocation (one transaction): no live row is left in that family
    const fam = (await w.portalTokens.verify(s.access, w.c1.tenant.id)).familyId;
    expect((await w.c1.db.execute(sql`select count(*)::int as n from portal_sessions where family_id = ${fam} and revoked_at is null`)).rows[0]).toEqual({ n: 0 });
    expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(s.refresh) })).status).toBe(401);
    const t = await otpSignIn(w, w.c1, PHONES.G3);
    await w.c1.db.execute(sql`update portal_identities set status = 'disabled' where phone_e164 = ${PHONES.G3}`);
    try {
      expect((await w.call('POST', API_REFRESH, { cookie: prtCookie(t.refresh) })).body).toMatchObject({ code: 'portal_revoked' });
      // and a code for a disabled identity: verified, then refused — nothing changes on the identity
      await resetCounters(w);
      const v = await otpSignIn(w, w.c1, PHONES.G3);
      expect(v).toMatchObject({ status: 401, body: { code: 'portal_revoked' } });
    } finally {
      await w.c1.db.execute(sql`update portal_identities set status = 'active' where phone_e164 = ${PHONES.G3}`);
    }
  });
});

describe.skipIf(!w.up)('CSRF: every sign-in POST needs X-ECMS: 1 and a same-host Origin', () => {
  it('missing header → 403 csrf_header_missing; a foreign Origin → 403 bad_origin; the center\'s own Origin passes', async () => {
    await resetCounters(w);
    for (const path of [API_REQUEST, API_VERIFY, API_REFRESH, API_LOGOUT, '/api/portal/auth/link']) {
      const body = path === API_REQUEST ? { phone: PHONES.G1 } : path === API_VERIFY ? { challengeId: '00000000-0000-4000-8000-000000000000', phone: PHONES.G1, code: '123456' } : { token: 'A'.repeat(43) };
      expect((await w.call('POST', path, { body, ecms: false })).body, path).toMatchObject({ code: 'csrf_header_missing' });
      expect((await w.call('POST', path, { body, origin: 'https://evil.example' })).body, path).toMatchObject({ code: 'bad_origin' });
      expect((await w.call('POST', path, { body, origin: `https://${w.c2.host}` })).body, path).toMatchObject({ code: 'bad_origin' });
    }
    expect((await w.call('POST', API_REQUEST, { body: { phone: PHONES.G1 }, origin: `http://${w.c1.host}:4341` })).status).toBe(200);
  });

  it('a landline or garbage is 422 validation (the same for every value), never echoing the phone', async () => {
    for (const phone of ['0223456789', '12', '+44 7700 900123']) {
      const r = await w.call('POST', API_REQUEST, { body: { phone } });
      expect(r).toMatchObject({ status: 422, body: { code: 'validation', issues: [{ path: 'phone', code: 'invalid_phone' }] } });
      expect(JSON.stringify(r.body)).not.toContain(phone);
    }
  });
});

describe.skipIf(!w.up)('delivery: OTP_DELIVERY off, and odoo (WhatsApp first; SMS only when the center allows it)', () => {
  beforeEach(async () => {
    await resetCounters(w);
  });

  it('off: 503 portal_otp_unavailable for every phone — «اطلب رابط الدخول من المركز» — and nothing is created', async () => {
    setOtpDeliveryModeForTests('off');
    try {
      const known = await w.call('POST', API_REQUEST, { body: { phone: PHONES.G1 } });
      const unknown = await w.call('POST', API_REQUEST, { body: { phone: PHONES.NOBODY } });
      expect(known).toMatchObject({ status: 503, body: { code: 'portal_otp_unavailable' } });
      // the same answer (a 5xx carries its own request id: AllExceptionsFilter)
      const strip = (b: Record<string, unknown>) => ({ ...b, details: undefined });
      expect(strip(unknown.body)).toEqual(strip(known.body));
      expect(String((known.body as { message: { ar: string } }).message.ar)).toContain('اطلب رابط الدخول من المركز');
      expect((await platformDb().execute(sql`select count(*)::int as n from otp_challenges`)).rows[0]).toEqual({ n: 0 });
      // the public config tells the SPA the same (the lead's controller)
      expect((await w.call('GET', '/api/portal/auth/config')).body).toMatchObject({ otp: { available: false } });
    } finally {
      setOtpDeliveryModeForTests('log');
    }
  });

  it('odoo: whatsapp_only by default (no SMS even when WhatsApp cannot deliver); whatsapp_first once the center allows SMS', async () => {
    setOtpDeliveryModeForTests('odoo');
    const callOf = (challengeId: string) => odoo.fake.callsOf('send_otp').find((c) => String(c.data['idempotency_key']) === `otp:${challengeId}:1`);
    const deliveryOf = (challengeId: string) => odoo.fake.deliveries.find((d) => d.key === `otp:${challengeId}:1`);
    const request = async (phone: string) => {
      const r = await w.call<PortalOtpRequestResponse>('POST', API_REQUEST, { body: { phone } });
      expect(r.status).toBe(200);
      return r.body.challengeId;
    };
    try {
      const a = await request(PHONES.G1);
      await expect.poll(() => callOf(a)).toBeTruthy();
      expect(callOf(a)!.data).toMatchObject({ prefer: 'whatsapp_only', purpose: 'portal_login', phone_e164: PHONES.G1, code: '[redacted]' });
      expect(deliveryOf(a)).toMatchObject({ phone: PHONES.G1, channel: 'whatsapp' });

      odoo.fake.env.whatsappAr = false;
      const b = await request(PHONES.G3);
      await expect.poll(() => callOf(b)).toBeTruthy();
      expect(deliveryOf(b)).toBeUndefined(); // WhatsApp unusable and no SMS allowed: not sent
      await expect.poll(async () => (await platformDb().execute(sql`select delivery_status as s from otp_challenges where id = ${b}`)).rows[0]).toEqual({ s: 'failed' });

      await w.c1.db.execute(sql`update portal_settings set sms_fallback = true`);
      const c = await request(PHONES.ST3);
      await expect.poll(() => deliveryOf(c)).toBeTruthy();
      expect(callOf(c)!.data).toMatchObject({ prefer: 'whatsapp_first' });
      expect(deliveryOf(c)).toMatchObject({ phone: PHONES.ST3, channel: 'sms' });

      // an unknown phone: counted, never sent
      const d = await request(PHONES.NOBODY);
      await expect.poll(async () => (await platformDb().execute(sql`select delivery_status as s from otp_challenges where id = ${d}`)).rows[0]).toEqual({ s: 'skipped' });
      expect(callOf(d)).toBeUndefined();
      expect(odoo.fake.callsOf('send_otp').some((x) => x.data['phone_e164'] === PHONES.NOBODY)).toBe(false);
    } finally {
      odoo.fake.env.whatsappAr = true;
      await w.c1.db.execute(sql`update portal_settings set sms_fallback = false`);
      setOtpDeliveryModeForTests('log');
    }
  });
});

describe.skipIf(!w.up)('notice acceptance needs the identity\'s own session', () => {
  it('a staff token never accepts a notice or reads me', async () => {
    const staff = await w.staffToken(w.c1, 'admin');
    expect((await w.call('GET', '/api/portal/me', { token: staff })).body).toMatchObject({ code: 'token_invalid' });
    expect((await w.call('POST', '/api/portal/me/notice', { token: staff, body: { version: 1 } })).body).toMatchObject({ code: 'token_invalid' });
    await acceptNotice(w.c1, PHONES.G1);
  });
});
