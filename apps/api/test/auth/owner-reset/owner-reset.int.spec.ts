/**
 * «نسيت كلمة المرور؟» of a center OWNER over HTTP (real TenancyModule + AuthModule + OwnerPasswordResetModule on throw-away
 * `pr` databases; world.ts) with the fake OTP sender (OTP_DELIVERY=log: the in-process outbox and the fake Odoo's /__otp;
 * `odoo`: send_otp of the in-process fake Odoo):
 *  - the owner's number gets a code; a new password then works, the old one does not, every old session (refresh
 *    cookie and access token) is over, the lock is cleared; the center's audit_log and platform_audit are written;
 *  - a staff number, an unknown number, another center's owner, a disabled owner, an owner flag without the role: the
 *    IDENTICAL answer and no send (the challenge is still created and counted);
 *  - the limits: 60 s cooldown, 3 / hour per number on a center, 10 / hour per address, 20 / hour per center — alike for
 *    every number; delivery off → 503 for every number;
 *  - codes: 5 wrong → dead; expired; used; replaced by a newer request; another center's; the tries count down;
 *  - the code, the password and the number never in a response; the host, CSRF and validation rules.
 */
import {
  API_CONFIRM, API_REQUEST, NEW_PASSWORD, OLD_PASSWORD, PHONES, ageCodes, freshIp, lastLoggedOtp, local, loggedOtps, login, odoo, openWorld, platformDb,
  resetCodes, setOtpDeliveryModeForTests, setPortalRequestFloorForTests, sql, type Center, type World,
} from './world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { OWNER_RESET_LIMITS, OWNER_RESET_SENT_MESSAGE, type OwnerResetRequestResponse } from '@ecms/shared';
import { phoneHash } from '../../../src/commerce/common/keys.js';
import { hashPassword } from '../../../src/auth/password.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 120_000);

const rows = async <T = Record<string, unknown>>(q: ReturnType<typeof sql>): Promise<T[]> => (await platformDb().execute(q)).rows as T[];
const centerRows = async <T = Record<string, unknown>>(c: Center, q: ReturnType<typeof sql>): Promise<T[]> => (await c.db.execute(q)).rows as T[];

const request = (mobile: string, o: { center?: Center; ip?: string; lang?: 'ar' | 'en' } = {}) =>
  w.call<OwnerResetRequestResponse & { code?: string; details?: Record<string, unknown> }>('POST', API_REQUEST, { center: o.center, ip: o.ip, lang: o.lang, body: { mobile } });
const confirm = (mobile: string, code: string, password = NEW_PASSWORD, o: { center?: Center; ip?: string } = {}) =>
  w.call<{ ok?: true; code?: string; details?: Record<string, unknown>; message?: unknown }>('POST', API_CONFIRM, { center: o.center, ip: o.ip, body: { mobile, code, password } });

/** Codes in the log-mode outbox for a number (newest last). */
const outboxFor = (e164: string) => loggedOtps().filter((o) => o.phoneE164 === e164);
const wrongOf = (code: string) => (code === '000000' ? '111111' : '000000');

/** Put the owner's password and lock back (each test starts from OLD_PASSWORD, no lock, no session). */
async function resetOwner(c: Center): Promise<void> {
  await c.db.execute(sql`update users set password_hash = ${await hashPassword(OLD_PASSWORD)}, failed_logins = 0, locked_until = null where id = ${c.users.owner}`);
  await c.db.execute(sql`delete from user_sessions`);
}

describe.skipIf(!w.up)('owner password reset', () => {
  beforeEach(async () => {
    await resetCodes();
    setOtpDeliveryModeForTests('log');
    setPortalRequestFloorForTests(0);
  });

  it('the owner\'s number gets a code; the new password works, the old one and every old session do not; audit rows', async () => {
    const c = w.c1;
    await resetOwner(c);
    // two signed-in devices of the owner, and a lock from failed sign-ins
    const a = await login(w, c, local(PHONES.OWNER1), OLD_PASSWORD);
    const b = await login(w, c, PHONES.OWNER1, OLD_PASSWORD);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect((await w.call('GET', '/api/auth/me', { center: c, token: a.token })).status).toBe(200);
    await c.db.execute(sql`update users set failed_logins = 7 where id = ${c.users.owner}`);

    const r = await request('010 0111 0001');
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body).toEqual({ ok: true, message: OWNER_RESET_SENT_MESSAGE, resendAfterSec: 60, expiresInSec: 600 });
    const code = lastLoggedOtp(PHONES.OWNER1);
    expect(code).toMatch(/^\d{6}$/);
    // the platform's challenge: purpose password_reset, this center, 10 minutes, 5 tries, no number in clear
    const [ch] = await rows<{ purpose: string; tenantId: number; phoneHash: string; maxAttempts: number; ttl: number; codeHmac: string }>(sql`
      select purpose, tenant_id as "tenantId", phone_hash as "phoneHash", max_attempts as "maxAttempts", code_hmac as "codeHmac",
        round(extract(epoch from expires_at - created_at))::int as ttl from otp_challenges`);
    expect(ch).toMatchObject({ purpose: 'password_reset', tenantId: c.tenant.id, phoneHash: phoneHash(PHONES.OWNER1), maxAttempts: 5, ttl: 600 });
    expect(JSON.stringify(ch)).not.toContain(code!);
    // log mode also posts it to the fake Odoo's /__otp, with its purpose
    await expect.poll(() => odoo.fake.deliveries.some((d) => d.phone === PHONES.OWNER1 && d.code === code && d.purpose === 'password_reset')).toBe(true);

    const done = await confirm(PHONES.OWNER1, code!);
    expect(done.status).toBe(200);
    expect(done.body).toEqual({ ok: true, message: { ar: 'تم تغيير كلمة المرور. سجّل الدخول بكلمة المرور الجديدة.', en: 'Your password was changed. Sign in with your new password.' } });
    expect(done.headers['cache-control']).toBe('no-store');

    // every old session is over: the refresh cookies, the access token (token_version moved)
    for (const s of [a, b]) expect((await w.call('POST', '/api/auth/refresh', { center: c, cookie: s.cookie })).status).toBe(401);
    expect((await w.call('GET', '/api/auth/me', { center: c, token: a.token })).status).toBe(401);
    const sessions = await centerRows<{ live: number }>(c, sql`select count(*) filter (where revoked_at is null)::int as live from user_sessions where user_id = ${c.users.owner}`);
    expect(sessions[0]!.live).toBe(0);
    const [u] = await centerRows<{ failed: number; tokenVersion: number; lockedUntil: unknown }>(c, sql`select failed_logins as failed, token_version as "tokenVersion", locked_until as "lockedUntil" from users where id = ${c.users.owner}`);
    expect(u).toMatchObject({ failed: 0, lockedUntil: null });
    expect(u!.tokenVersion).toBeGreaterThan(0);
    // the old password no longer signs in, the new one does (with the number in either spelling)
    expect((await login(w, c, local(PHONES.OWNER1), OLD_PASSWORD)).status).toBe(401);
    expect((await login(w, c, PHONES.OWNER1, NEW_PASSWORD)).status).toBe(200);
    // the code is single use
    expect((await confirm(PHONES.OWNER1, code!, 'Another#Pass2026')).body.code).toBe('reset_code_invalid');

    // the center's audit_log: the owner as the actor, the password as ***
    const audit = await centerRows<{ userId: number; model: string; recordId: number; action: string; changes: unknown }>(c, sql`
      select user_id as "userId", model, record_id as "recordId", action, changes from audit_log where model = 'user' and record_id = ${c.users.owner}`);
    expect(audit).toEqual([{ userId: c.users.owner, model: 'user', recordId: c.users.owner, action: 'update', changes: { password: ['***', '***'], reset: [null, 'owner_mobile_code'] } }]);
    // platform_audit: auth.owner_password_reset, no number, no code, no ip
    const pa = await rows<{ action: string; tenantId: number; details: Record<string, unknown>; ip: string | null }>(sql`
      select action, tenant_id as "tenantId", details, ip from platform_audit where action = 'auth.owner_password_reset'`);
    expect(pa).toEqual([{ action: 'auth.owner_password_reset', tenantId: c.tenant.id, details: { userId: c.users.owner, channel: 'sms' }, ip: null }]);
    const stored = JSON.stringify({ audit, pa });
    for (const secret of [code!, NEW_PASSWORD, PHONES.OWNER1, local(PHONES.OWNER1)]) expect(stored).not.toContain(secret);
    // the owner's own notification «تم تغيير كلمة المرور»
    const notes = await centerRows(c, sql`select n.kind from notifications n join notification_receipts r on r.notification_id = n.id where r.user_id = ${c.users.owner}`);
    expect(notes).toContainEqual({ kind: 'account.password_reset' });
  });

  it('the owner signing in with the number as the login only (no phone on record) is matched too (center 2)', async () => {
    const c = w.c2;
    await resetOwner(c);
    const r = await request(PHONES.OWNER2, { center: c });
    expect(r.status).toBe(200);
    const code = lastLoggedOtp(PHONES.OWNER2);
    expect(code).toMatch(/^\d{6}$/);
    expect((await confirm(PHONES.OWNER2, code!, NEW_PASSWORD, { center: c })).status).toBe(200);
    expect((await login(w, c, local(PHONES.OWNER2), NEW_PASSWORD)).status).toBe(200);
  });

  it('a staff number, an unknown number, another center\'s owner, a disabled owner, the flag without the role: the identical answer, no send', async () => {
    const owner = await request(PHONES.OWNER1);
    const expected = { status: owner.status, body: owner.body, keys: Object.keys(owner.headers).filter((k) => !['date', 'content-length', 'etag', 'x-request-id'].includes(k)).sort() };
    expect(expected.status).toBe(200);
    const sentBefore = loggedOtps().length;
    for (const mobile of [PHONES.ADMIN1, PHONES.NOBODY, PHONES.OWNER2, PHONES.DISABLED1, PHONES.FLAG_ONLY1]) {
      const before = outboxFor(mobile).length;
      const r = await request(mobile);
      expect({ status: r.status, body: r.body, keys: Object.keys(r.headers).filter((k) => !['date', 'content-length', 'etag', 'x-request-id'].includes(k)).sort() }, mobile).toEqual(expected);
      expect(r.raw.length, mobile).toBe(owner.raw.length);
      expect(outboxFor(mobile), mobile).toHaveLength(before);
    }
    expect(loggedOtps().length).toBe(sentBefore);
    // every one of them still got a challenge on this center (created and counted like the owner's), delivery skipped
    const ch = await rows<{ n: number; skipped: number }>(sql`select count(*)::int as n, (count(*) filter (where delivery_status = 'skipped'))::int as skipped
      from otp_challenges where purpose = 'password_reset' and tenant_id = ${w.c1.tenant.id}`);
    await expect.poll(async () => (await rows<{ skipped: number }>(sql`select (count(*) filter (where delivery_status = 'skipped'))::int as skipped
      from otp_challenges where purpose = 'password_reset'`))[0]!.skipped).toBe(5);
    expect(ch[0]!.n).toBe(6);
    // and the code of any of them confirms nothing (one answer for every number)
    const bad = await confirm(PHONES.ADMIN1, '123456');
    expect(bad.status).toBe(422);
    expect(bad.body.code).toBe('reset_code_invalid');
    // the owner of center 1 asking on center 2: no send there
    const other = await request(PHONES.OWNER1, { center: w.c2 });
    expect(other.body).toEqual(expected.body);
  });

  it('the cooldown and the hourly limit per number (on one center): alike for the owner and an unknown number', async () => {
    for (const mobile of [PHONES.OWNER1, PHONES.NOBODY]) {
      await resetCodes();
      expect((await request(mobile)).status).toBe(200);
      const soon = await request(mobile);
      expect(soon.status, mobile).toBe(429);
      expect(soon.body.code).toBe('reset_too_soon');
      expect(Number(soon.body.details?.['retryAfterSec'])).toBeGreaterThan(50);
      await ageCodes(61);
      expect((await request(mobile)).status).toBe(200);
      await ageCodes(61);
      expect((await request(mobile)).status).toBe(200);
      await ageCodes(61);
      const fourth = await request(mobile);
      expect(fourth.status, mobile).toBe(429);
      expect(fourth.body.code).toBe('reset_rate_limited');
      // the same number on ANOTHER center is its own count
      expect((await request(mobile, { center: w.c2 })).status).toBe(200);
      // an hour later it works again
      await ageCodes(3600);
      expect((await request(mobile)).status).toBe(200);
    }
    // the owner got exactly the codes of the accepted requests
    expect(outboxFor(PHONES.NOBODY)).toHaveLength(0);
  });

  it('10 requests an hour per address, 20 an hour per center', async () => {
    const ip = freshIp();
    let n = 0;
    const number = () => `+2011022${String(++n).padStart(5, '0')}`;
    // the in-memory first line is 5 a minute per host + address: a restart clears it, the DB counts stay
    for (let i = 0; i < 10; i++) {
      if (i && i % 5 === 0) await w.restart();
      expect((await request(number(), { ip })).status).toBe(200);
    }
    await w.restart();
    const ipLimited = await request(number(), { ip });
    expect(ipLimited.status).toBe(429);
    expect(ipLimited.body.code).toBe('reset_rate_limited');
    // the same address on center 2 is still refused (the address counts on every center); another address is not
    expect((await request(number(), { ip, center: w.c2 })).body.code).toBe('reset_rate_limited');
    // the center: 20 requests of every number and address, then refused
    await resetCodes();
    for (let i = 0; i < 20; i++) expect((await request(number())).status).toBe(200);
    const centerLimited = await request(PHONES.OWNER1);
    expect(centerLimited.status).toBe(429);
    expect(centerLimited.body.code).toBe('reset_rate_limited');
    expect((await request(number(), { center: w.c2 })).status).toBe(200);
  });

  it('5 wrong codes kill the code (the tries count down); expired, used, replaced and another center\'s codes fail alike', async () => {
    const c = w.c1;
    await resetOwner(c);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const code = lastLoggedOtp(PHONES.OWNER1)!;
    const left: unknown[] = [];
    for (let i = 0; i < 4; i++) {
      const r = await confirm(PHONES.OWNER1, wrongOf(code));
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('reset_code_invalid');
      left.push(r.body.details?.['attemptsLeft']);
    }
    expect(left).toEqual([4, 3, 2, 1]);
    const fifth = await confirm(PHONES.OWNER1, wrongOf(code));
    expect(fifth.status).toBe(429);
    expect(fifth.body.code).toBe('reset_code_locked');
    // dead: even the right code
    expect((await confirm(PHONES.OWNER1, code)).body.code).toBe('reset_code_locked');
    expect((await login(w, c, PHONES.OWNER1, NEW_PASSWORD)).status).toBe(401);

    // expired (past its 10 minutes)
    await ageCodes(61);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const late = lastLoggedOtp(PHONES.OWNER1)!;
    await platformDb().execute(sql`update otp_challenges set expires_at = now() - interval '1 second' where consumed_at is null and purpose = 'password_reset'`);
    const expired = await confirm(PHONES.OWNER1, late);
    expect(expired.status).toBe(422);
    expect(expired.body).toMatchObject({ code: 'reset_code_invalid' });
    expect(expired.body.details?.['attemptsLeft']).toBeUndefined();

    // a newer request replaces the code: the earlier one stops working, the newer works
    await ageCodes(61);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const one = lastLoggedOtp(PHONES.OWNER1)!;
    await ageCodes(3600);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const two = lastLoggedOtp(PHONES.OWNER1)!;
    const [replaced] = await rows<{ consumed: boolean }>(sql`select consumed_at is not null as consumed from otp_challenges where purpose = 'password_reset' order by created_at desc offset 1 limit 1`);
    expect(replaced).toEqual({ consumed: true });
    if (one !== two) expect((await confirm(PHONES.OWNER1, one)).body.code).toBe('reset_code_invalid');
    // the right code typed on another center is nothing there
    expect((await confirm(PHONES.OWNER1, two, NEW_PASSWORD, { center: w.c2 })).body.code).toBe('reset_code_invalid');
    const ok = await confirm(PHONES.OWNER1, two);
    expect(ok.status).toBe(200);
    // used
    expect((await confirm(PHONES.OWNER1, two, 'Yet-another-2026')).body.code).toBe('reset_code_invalid');
  });

  it('an owner disabled (or demoted) after the code was sent cannot use it', async () => {
    const c = w.c1;
    await resetOwner(c);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const code = lastLoggedOtp(PHONES.OWNER1)!;
    await c.db.execute(sql`update users set active = false where id = ${c.users.owner}`);
    try {
      const r = await confirm(PHONES.OWNER1, code);
      expect(r.status).toBe(422);
      expect(r.body.code).toBe('reset_code_invalid');
    } finally {
      await c.db.execute(sql`update users set active = true where id = ${c.users.owner}`);
    }
    expect((await login(w, c, PHONES.OWNER1, OLD_PASSWORD)).status).toBe(200);
  });

  it('validation comes first and costs no try; the password rule is the owner\'s (8–200)', async () => {
    await resetOwner(w.c1);
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    const code = lastLoggedOtp(PHONES.OWNER1)!;
    const short = await confirm(PHONES.OWNER1, code, 'short');
    expect(short.status).toBe(422);
    expect(short.body).toMatchObject({ code: 'validation' });
    expect(JSON.stringify(short.body)).toContain('password_too_short');
    expect((await confirm(PHONES.OWNER1, '12345', NEW_PASSWORD)).body).toMatchObject({ code: 'validation' });
    expect((await confirm(PHONES.OWNER1, code, 'x'.repeat(201))).body).toMatchObject({ code: 'validation' });
    expect((await request('0123')).body).toMatchObject({ code: 'validation' });
    expect((await w.call('POST', API_REQUEST, { body: {} })).status).toBe(422);
    const [ch] = await rows<{ attempts: number }>(sql`select attempts from otp_challenges where purpose = 'password_reset' and consumed_at is null`);
    expect(ch!.attempts).toBe(0);
    // Arabic-Indic digits in the code are read as 0–9
    const arabic = code.replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]!);
    expect((await confirm(PHONES.OWNER1, arabic)).status).toBe(200);
  });

  it('OTP delivery unavailable → 503 reset_unavailable for every number, nothing stored', async () => {
    setOtpDeliveryModeForTests('off');
    const owner = await request(PHONES.OWNER1);
    const nobody = await request(PHONES.NOBODY);
    const noRid = (b: object) => ({ ...b, details: { ...((b as Record<string, unknown>)['details'] as object), requestId: null } });
    expect(owner.status).toBe(503);
    expect(nobody.status).toBe(503);
    expect(noRid(owner.body)).toEqual(noRid(nobody.body));
    expect(owner.body).toMatchObject({ code: 'reset_unavailable', message: { ar: 'تعذّر إرسال الرمز الآن؛ حاول بعد قليل.' } });
    expect(await rows(sql`select id from otp_challenges`)).toHaveLength(0);
  });

  it('odoo mode: send_otp with purpose password_reset and the platform\'s SMS text; a repeat goes WhatsApp first', async () => {
    setOtpDeliveryModeForTests('odoo');
    odoo.fake.reset();
    expect((await request(PHONES.OWNER1)).status).toBe(200);
    await expect.poll(() => odoo.fake.deliveries.length).toBe(1);
    const d = odoo.fake.deliveries[0]!;
    expect(d).toMatchObject({ phone: PHONES.OWNER1, purpose: 'password_reset', channel: 'sms', lang: 'ar' });
    expect(d.code).toMatch(/^\d{6}$/);
    expect(d.smsText).toBe(`رمز التحقق في ECMS Pro: ${d.code}. صالح لمدة 5 دقائق، لا تشاركه مع أحد.`);
    const [ch] = await rows<{ status: string; channel: string }>(sql`select delivery_status as status, channel from otp_challenges`);
    await expect.poll(async () => (await rows<{ status: string }>(sql`select delivery_status as status from otp_challenges`))[0]!.status).toBe('sent');
    expect(ch).toBeTruthy();
    await ageCodes(61);
    expect((await request(PHONES.OWNER1, { lang: 'en' })).status).toBe(200);
    await expect.poll(() => odoo.fake.deliveries.length).toBe(2);
    expect(odoo.fake.deliveries[1]).toMatchObject({ purpose: 'password_reset', channel: 'whatsapp', lang: 'en' });
    // unknown numbers never reach Odoo
    await request(PHONES.NOBODY);
    await new Promise((r) => setTimeout(r, 200));
    expect(odoo.fake.deliveries).toHaveLength(2);
    // the code works through confirm
    await resetOwner(w.c1);
    expect((await confirm(PHONES.OWNER1, odoo.fake.deliveries[1]!.code)).status).toBe(200);
  });

  it('no code, password or number in any response', async () => {
    await resetOwner(w.c1);
    const bodies: string[] = [];
    const r = await request(PHONES.OWNER1);
    bodies.push(r.raw, JSON.stringify(r.headers));
    const code = lastLoggedOtp(PHONES.OWNER1)!;
    for (const x of [await confirm(PHONES.OWNER1, wrongOf(code)), await confirm(PHONES.OWNER1, code, 'short'), await confirm(PHONES.OWNER1, code)]) {
      bodies.push(x.raw, JSON.stringify(x.headers));
    }
    const all = bodies.join('\n');
    for (const secret of [code, NEW_PASSWORD, PHONES.OWNER1, PHONES.OWNER1.slice(1), local(PHONES.OWNER1)]) expect(all).not.toContain(secret);
  });

  it('center hosts only; X-ECMS and a same-host Origin; the same answer time for every number', async () => {
    expect((await w.call('POST', API_REQUEST, { host: 'ecms.localhost', body: { mobile: PHONES.OWNER1 } })).status).toBe(404);
    expect((await w.call('POST', API_CONFIRM, { host: 'ecms.localhost', body: { mobile: PHONES.OWNER1, code: '123456', password: NEW_PASSWORD } })).status).toBe(404);
    expect((await w.call('POST', API_REQUEST, { ecms: false, body: { mobile: PHONES.OWNER1 } })).status).toBe(403);
    expect((await w.call('POST', API_REQUEST, { origin: 'https://evil.example', body: { mobile: PHONES.OWNER1 } })).status).toBe(403);
    expect((await w.call('POST', API_CONFIRM, { origin: 'https://evil.example', body: { mobile: PHONES.OWNER1, code: '123456', password: NEW_PASSWORD } })).status).toBe(403);
    expect((await w.call('POST', API_REQUEST, { origin: `http://${w.c1.host}:4399`, body: { mobile: PHONES.OWNER1 } })).status).toBe(200);
    expect(outboxFor(PHONES.OWNER1).length).toBeGreaterThan(0);
    // the production floor: no answer leaves before it, owner or not
    await resetCodes();
    setPortalRequestFloorForTests(null);
    const owner = await request(PHONES.OWNER1);
    const nobody = await request(PHONES.NOBODY);
    expect(owner.ms).toBeGreaterThanOrEqual(295);
    expect(nobody.ms).toBeGreaterThanOrEqual(295);
    expect(Math.abs(owner.ms - nobody.ms)).toBeLessThan(150);
    expect(OWNER_RESET_LIMITS.codeTtlSec).toBe(600);
  });
});
