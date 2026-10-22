/**
 * P8-A2 — the app's portal sign-in over HTTP (../mobile/staff-world.ts: the real guards, TenancyModule, PortalModule with
 * A7's resolver, MobileModule, the fake Odoo in log mode): request (the web's answer), verify / link / code →
 * MobilePortalAuthResponse with an `m:p:` token (fam + dev) and a portal_devices row bound to its family; the guard's
 * device check (revoked → 401 token_revoked at once; the center unlisted → the same); «الأجهزة» marks the app's families
 * (`app`), a browser's answer unchanged; refresh (device binding, the absolute cap, the 120 s single-live grace) and
 * logout; the 5 families shared with the web; the staff's revocations end the app devices; login links on the primary
 * host only while listed; «حذف حسابي في البوابة» (a phone and a code identity).
 */
import { PHONES, deviceInfo, listing, newDevice, openWorld, sql, type AppDevice, type World } from '../mobile/staff-world.js';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { JwtService } from '@nestjs/jwt';
import {
  LEARNING_PRIVACY_NOTICE, MOBILE_LIMITS, PORTAL_PRIVACY_NOTICE, mobileAudience, type MobilePortalAuthResponse, type PortalSessionDto,
} from '@ecms/shared';
import { lastLoggedOtp } from '../../src/commerce/otp/otp-delivery.js';
import { platformDb } from '../../src/db/platform-db.js';

const w: World = await openWorld();

afterAll(async () => {
  if (w.up) await w.end();
}, 180_000);

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const jwt = new JwtService({ secret: process.env['JWT_SECRET'] });
const P = '/api/portal/auth/mobile';

async function resetPortal(): Promise<void> {
  await platformDb().execute(sql`delete from otp_challenges`);
  for (const c of [w.c1, w.c2]) {
    await c.db.execute(sql`delete from portal_auth_attempts`);
    await c.db.execute(sql`delete from portal_identities`);
  }
}

/** request + the logged code + verify on a device. */
async function appSignIn(phone: string, d: AppDevice = newDevice(), o: { ip?: string } = {}) {
  const r = await w.call<{ challengeId: string }>('POST', `${P}/request`, { app: d, ip: o.ip, body: { phone } });
  if (r.status !== 200) throw new Error(`request ${r.status} ${r.text}`);
  const code = lastLoggedOtp(phone);
  const v = await w.call<MobilePortalAuthResponse & { code?: string }>('POST', `${P}/verify`, { app: d, ip: o.ip, body: { challengeId: r.body.challengeId, phone, code, device: deviceInfo(d) } });
  return { ...v, device: d };
}
const acceptNotice = (phone: string) => w.c1.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version} where phone_e164 = ${phone}`);
const deviceRow = async (publicId: string) =>
  (await w.c1.db.execute(sql`select * from portal_devices where public_id = ${publicId}::uuid`)).rows[0] as Record<string, unknown> | undefined;

describe.skipIf(!w.up)('the app\'s portal sign-in', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await w.setRelease(null);
    await resetPortal();
  });

  it('request answers like the web\'s; verify → an m:p: token (fam + dev), the body refresh token, a device bound to an app family', async () => {
    const d = newDevice({ label: 'Oppo A78' });
    const req = await w.call<Record<string, unknown>>('POST', `${P}/request`, { app: d, body: { phone: '010 0000 0201' } });
    expect(req.status).toBe(200);
    expect(Object.keys(req.body).sort()).toEqual(['challengeId', 'expiresInSec', 'resendAfterSec']);
    const [ch] = (await platformDb().execute(sql`select device_hash as "deviceHash", purpose from otp_challenges where id = ${String(req.body['challengeId'])}`)).rows as { deviceHash: string; purpose: string }[];
    expect(ch).toEqual({ deviceHash: sha(d.id), purpose: 'portal_login' });
    const code = lastLoggedOtp(PHONES.G1);
    const v = await w.call<MobilePortalAuthResponse>('POST', `${P}/verify`, { app: d, body: { challengeId: req.body['challengeId'], phone: PHONES.G1, code, device: deviceInfo(d) } });
    expect(v.status).toBe(200);
    expect(Object.keys(v.body).sort()).toEqual(['accessToken', 'device', 'expiresIn', 'me', 'refreshExpiresAt', 'refreshToken']);
    expect(v.body.me).toMatchObject({ phoneMasked: '010****0201', studentCount: 2 });
    expect(v.headers['set-cookie']).toBeUndefined();
    expect(v.headers['cache-control']).toBe('no-store');
    const claims = jwt.decode<{ aud: string; fam: string; dev: string }>(v.body.accessToken)!;
    expect(claims.aud).toBe(mobileAudience('portal', w.c1.tenant.id));
    expect(claims.dev).toBe(v.body.device.id);
    const row = await deviceRow(v.body.device.id);
    expect(row).toMatchObject({ family_id: claims.fam, device_hash: sha(d.id), platform: 'android', label: 'Oppo A78', revoked_at: null });
    const s = (await w.c1.db.execute(sql`select device_label from portal_sessions where family_id = ${claims.fam}`)).rows[0] as { device_label: string };
    expect(s.device_label).toBe('تطبيق ECMS Pro على Android');
    // attempts carry the device
    const att = (await w.c1.db.execute(sql`select kind, device_hash from portal_auth_attempts order by id`)).rows as { kind: string; device_hash: string }[];
    expect(att.map((a) => a.device_hash)).toEqual([sha(d.id), sha(d.id)]);
    // the token: portal routes (me before the notice), never a staff route
    expect((await w.call('GET', '/api/portal/me', { token: v.body.accessToken })).status).toBe(200);
    expect((await w.call('GET', '/api/portal/children', { token: v.body.accessToken })).body).toMatchObject({ code: 'portal_notice_required' });
    await acceptNotice(PHONES.G1);
    expect((await w.call('GET', '/api/portal/children', { token: v.body.accessToken })).status).toBe(200);
    expect((await w.call('GET', '/api/auth/me', { token: v.body.accessToken })).status).toBe(401);
    expect((await w.call('GET', '/api/portal/me', { token: v.body.accessToken, center: w.c2 })).status).not.toBe(200);
  });
});

describe.skipIf(!w.up)('the app\'s portal sessions: the guard, «الأجهزة», refresh, logout', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await resetPortal();
  });

  it('«الأجهزة»: the app family carries `app` and the device\'s label; ending it from another device cuts its token at once', async () => {
    const a = await appSignIn(PHONES.G1, newDevice({ label: 'Samsung Galaxy A15' }));
    const b = await appSignIn(PHONES.G1, newDevice({ platform: 'ios', os: '17.5', label: undefined }));
    await acceptNotice(PHONES.G1);
    const list = await w.call<PortalSessionDto[]>('GET', '/api/portal/sessions', { token: a.body.accessToken });
    expect(list.status).toBe(200);
    expect(list.body).toHaveLength(2);
    const mine = list.body.find((x) => x.current)!;
    expect(mine).toMatchObject({ deviceLabel: 'Samsung Galaxy A15', app: { platform: 'android', appVersion: '1.0.0', push: false } });
    const other = list.body.find((x) => !x.current)!;
    expect(other).toMatchObject({ deviceLabel: 'تطبيق ECMS Pro على iOS', app: { platform: 'ios' } });
    expect((await w.call('DELETE', `/api/portal/sessions/${other.id}`, { token: a.body.accessToken })).status).toBe(204);
    expect(await w.call('GET', '/api/portal/me', { token: b.body.accessToken })).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect(await deviceRow(b.body.device.id)).toMatchObject({ revoke_reason: 'others' });
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(200);
  });

  it('the center leaves `apps.mobile`: the m:p: token dies at its next call, the app routes 404; a web portal session is untouched', async () => {
    const a = await appSignIn(PHONES.G3);
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(200);
    await w.setApps(listing([w.c2.tenant.id]));
    expect(await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    expect(await w.call('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } })).toMatchObject({ status: 404, body: { code: 'mobile_disabled' } });
    await w.setApps(listing([w.c1.tenant.id]));
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(200);
  });

  it('refresh: rotates (the 120 s grace: one live row), another device id → 401 device_mismatch (family + device end), the absolute cap → refresh_expired', async () => {
    const a = await appSignIn(PHONES.G1);
    const r1 = await w.call<MobilePortalAuthResponse>('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } });
    expect(r1.status).toBe(200);
    expect(r1.body.device.id).toBe(a.body.device.id);
    const r2 = await w.call<MobilePortalAuthResponse>('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } });
    expect(r2.status).toBe(200);
    const fam = jwt.decode<{ fam: string }>(a.body.accessToken)!.fam;
    const live = (await w.c1.db.execute(sql`select token_hash from portal_sessions where family_id = ${fam} and revoked_at is null`)).rows as { token_hash: string }[];
    expect(live).toEqual([{ token_hash: sha(r2.body.refreshToken) }]);
    // the label stays the app's after a refresh
    expect(((await w.c1.db.execute(sql`select device_label from portal_sessions where token_hash = ${sha(r2.body.refreshToken)}`)).rows[0] as { device_label: string }).device_label).toBe('تطبيق ECMS Pro على Android');
    const thief = newDevice();
    expect(await w.call('POST', `${P}/refresh`, { app: thief, body: { refreshToken: r2.body.refreshToken, deviceId: thief.id } })).toMatchObject({ status: 401, body: { code: 'device_mismatch' } });
    expect(await deviceRow(a.body.device.id)).toMatchObject({ revoke_reason: 'mismatch' });
    expect(await w.call('GET', '/api/portal/me', { token: r2.body.accessToken })).toMatchObject({ status: 401, body: { code: 'token_revoked' } });
    const b = await appSignIn(PHONES.G3);
    await w.c1.db.execute(sql`update portal_devices set hard_expires_at = now() - interval '1 second' where public_id = ${b.body.device.id}::uuid`);
    expect((await w.call('GET', '/api/portal/me', { token: b.body.accessToken })).status).toBe(401);
    expect(await w.call('POST', `${P}/refresh`, { app: b.device, body: { refreshToken: b.body.refreshToken, deviceId: b.device.id } })).toMatchObject({ status: 401, body: { code: 'refresh_expired' } });
    expect(await deviceRow(b.body.device.id)).toMatchObject({ revoke_reason: 'expired' });
  });

  it('reuse after the grace ends the family and the device; logout ends them (`logout`); a web portal token never refreshes here', async () => {
    const a = await appSignIn(PHONES.G1);
    const r1 = await w.call<MobilePortalAuthResponse>('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } });
    await w.c1.db.execute(sql`update portal_sessions set revoked_at = now() - interval '121 seconds' where token_hash = ${sha(a.body.refreshToken)}`);
    expect(await w.call('POST', `${P}/refresh`, { app: a.device, body: { refreshToken: a.body.refreshToken, deviceId: a.device.id } })).toMatchObject({ status: 401, body: { code: 'refresh_reused' } });
    expect(await deviceRow(a.body.device.id)).toMatchObject({ revoke_reason: 'reuse' });
    expect((await w.call('GET', '/api/portal/me', { token: r1.body.accessToken })).status).toBe(401);
    const b = await appSignIn(PHONES.G3);
    expect((await w.call('POST', `${P}/logout`, { app: b.device, body: { refreshToken: b.body.refreshToken, deviceId: b.device.id } })).status).toBe(204);
    expect(await deviceRow(b.body.device.id)).toMatchObject({ revoke_reason: 'logout' });
    expect((await w.call('GET', '/api/portal/me', { token: b.body.accessToken })).status).toBe(401);
    expect((await w.call('POST', `${P}/logout`, { app: b.device, body: { refreshToken: 'A'.repeat(43), deviceId: b.device.id } })).status).toBe(204);
  });
});

describe.skipIf(!w.up)('the 5 families, the staff\'s revocations, links, the code sign-in, the self-erase', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await resetPortal();
  });

  it('web and app share the identity\'s 5 families: a 6th sign-in ends the least recently used (an app device: `cap`)', async () => {
    const first = await appSignIn(PHONES.G1);
    const others = [];
    for (let i = 0; i < 4; i++) others.push(await appSignIn(PHONES.G1));
    await w.c1.db.execute(sql`update portal_sessions set last_used_at = now() - interval '1 day', created_at = now() - interval '2 days' where family_id = ${jwt.decode<{ fam: string }>(first.body.accessToken)!.fam}`);
    // the 6th: a web sign-in (cookie)
    const r = await w.call<{ challengeId: string }>('POST', '/api/portal/auth/request', { ecms: true, body: { phone: PHONES.G1 } });
    const code = lastLoggedOtp(PHONES.G1);
    const v = await w.call('POST', '/api/portal/auth/verify', { ecms: true, body: { challengeId: r.body.challengeId, phone: PHONES.G1, code } });
    expect(v.status).toBe(200);
    expect(await deviceRow(first.body.device.id)).toMatchObject({ revoke_reason: 'cap' });
    expect((await w.call('GET', '/api/portal/me', { token: first.body.accessToken })).status).toBe(401);
    for (const o of others) expect((await w.call('GET', '/api/portal/me', { token: o.body.accessToken })).status).toBe(200);
  });

  it('the staff end an identity\'s sessions (or every session): its app devices end (`identity`), their tokens at once', async () => {
    const a = await appSignIn(PHONES.G1);
    const admin = await w.webToken(w.c1, 'admin');
    const id = ((await w.c1.db.execute(sql`select id from portal_identities where phone_e164 = ${PHONES.G1}`)).rows[0] as { id: number }).id;
    expect((await w.call('DELETE', `/api/portal-admin/sessions/${id}`, { token: admin })).status).toBe(204);
    expect(await deviceRow(a.body.device.id)).toMatchObject({ revoke_reason: 'identity' });
    expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).toBe(401);
    const b = await appSignIn(PHONES.G3);
    expect((await w.call('DELETE', '/api/portal-admin/sessions', { token: admin })).status).toBe(204);
    expect(await deviceRow(b.body.device.id)).toMatchObject({ revoke_reason: 'identity' });
  });

  it('the center switches its portal off: every app device ends at once (`portal_off`, its push token cleared); switching on again signs nobody back in (P8-Q)', async () => {
    const a = await appSignIn(PHONES.G1);
    const b = await appSignIn(PHONES.G3);
    await w.c1.db.execute(sql`update portal_devices set push_token = 'fcm-' || public_id::text, push_token_at = now() where revoked_at is null`);
    const admin = await w.webToken(w.c1, 'admin');
    const put = (enabled: boolean) => w.call('PUT', '/api/portal-admin/settings', { token: admin, body: { enabled } });
    try {
      expect((await put(false)).status).toBe(200);
      for (const x of [a, b]) {
        const row = await deviceRow(x.body.device.id);
        expect(row).toMatchObject({ revoke_reason: 'portal_off', push_token: null });
        expect(row!['revoked_at']).not.toBeNull();
      }
      expect((await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).status).not.toBe(200);
    } finally {
      expect((await put(true)).status).toBe(200);
    }
    expect(await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).toMatchObject({ status: 401 });
    expect(await w.call('POST', `${P}/refresh`, { app: b.device, body: { refreshToken: b.body.refreshToken, deviceId: b.device.id } })).toMatchObject({ status: 401 });
    const live = (await w.c1.db.execute(sql`select count(*)::int as n from portal_devices where revoked_at is null`)).rows[0] as { n: number };
    expect(live.n).toBe(0);
  });

  it('a staff login link: on the primary host while the center is listed (an App Link), the request\'s host otherwise; redeemed by the app', async () => {
    const custom = `portal-${Date.now()}.example.test`;
    await platformDb().execute(sql`insert into tenant_domains (tenant_id, domain, kind, is_primary, verified_at) values (${w.c1.tenant.id}, ${custom}, 'custom', false, now())`);
    const admin = await w.webToken(w.c1, 'admin');
    const issue = (host?: string) => w.call<{ url: string }>('POST', '/api/portal-admin/links', { host, token: admin, body: { studentId: w.c1.students.s1, phone: PHONES.G1 } });
    const listed = await issue(custom);
    expect(listed.status).toBe(200);
    expect(listed.body.url).toMatch(new RegExp(`^http://${w.c1.host.replace(/\./g, '\\.')}:\\d+/portal/login#t=`));
    await w.setApps(listing([]));
    const unlisted = await issue(custom);
    expect(unlisted.body.url).toMatch(new RegExp(`^http://${custom.replace(/\./g, '\\.')}:\\d+/portal/login#t=`));
    await w.setApps(listing([w.c1.tenant.id]));
    const d = newDevice();
    const token = decodeURIComponent(listed.body.url.split('#t=')[1]!);
    // the earlier link was replaced by the later one (one live link per phone): issue a fresh one
    const fresh = await issue();
    const t2 = decodeURIComponent(fresh.body.url.split('#t=')[1]!);
    expect(await w.call('POST', `${P}/link`, { app: d, body: { token, device: deviceInfo(d) } })).toMatchObject({ status: 400, body: { code: 'portal_link_invalid' } });
    const r = await w.call<MobilePortalAuthResponse>('POST', `${P}/link`, { app: d, body: { token: t2, device: deviceInfo(d) } });
    expect(r.status).toBe(200);
    expect(jwt.decode<{ aud: string }>(r.body.accessToken)!.aud).toBe(mobileAudience('portal', w.c1.tenant.id));
    expect((await w.call('POST', `${P}/link`, { app: d, body: { token: t2, device: deviceInfo(d) } })).status).toBe(400);
    await platformDb().execute(sql`delete from tenant_domains where domain = ${custom}`);
  });
});

describe.skipIf(!w.up)('the code sign-in on a device (Phase 9 D24) and «حذف حسابي في البوابة»', () => {
  beforeEach(async () => {
    await w.setApps(listing([w.c1.tenant.id]));
    await resetPortal();
  });

  it('POST …/mobile/code: a student\'s code + PIN → an m:p: token of the CODE identity (study scope), the web\'s answers for a wrong PIN / learning off', async () => {
    const { putSetting } = await import('../../src/commerce/settings/platform-settings.js');
    const { DEFAULT_PLATFORM_SETTINGS, LEARNING_PROCESSOR_NOTICE } = await import('@ecms/shared');
    const { hashPassword } = await import('../../src/auth/password.js');
    const d = newDevice();
    const [{ code }] = (await w.c1.db.execute(sql`select code from students where id = ${w.c1.students.s3}`)).rows as { code: string }[];
    const body = { code, pin: '583920', device: deviceInfo(d) };
    // learning closed: 404 learn_code_off
    expect(await w.call('POST', `${P}/code`, { app: d, body })).toMatchObject({ status: 404, body: { code: 'learn_code_off' } });
    await putSetting('learning', { ...DEFAULT_PLATFORM_SETTINGS.learning, allCenters: false, tenantIds: [w.c1.tenant.id] }, platformDb());
    await w.c1.db.execute(sql`update lrn_settings set processor_notice_version = ${LEARNING_PROCESSOR_NOTICE.version}, processor_notice_accepted_at = now(), enabled = true where id = 1`);
    await w.c1.db.execute(sql`insert into lrn_student_pins (student_id, pin_hash, status, issued_at) values (${w.c1.students.s3}, ${await hashPassword('583920')}, 'active', now()) on conflict (student_id) do update set pin_hash = excluded.pin_hash, status = 'active'`);
    try {
      expect(await w.call('POST', `${P}/code`, { app: d, body: { ...body, pin: '000111' } })).toMatchObject({ status: 401, body: { code: 'learn_code_invalid' } });
      const r = await w.call<MobilePortalAuthResponse>('POST', `${P}/code`, { app: d, body });
      expect(r.status).toBe(200);
      expect(r.body.me).toMatchObject({ phoneMasked: '', studentCount: 0 });
      const claims = jwt.decode<{ aud: string; fam: string }>(r.body.accessToken)!;
      expect(claims.aud).toBe(mobileAudience('portal', w.c1.tenant.id));
      const row = await deviceRow(r.body.device.id);
      expect(row).toMatchObject({ family_id: claims.fam, revoked_at: null });
      const att = (await w.c1.db.execute(sql`select success, device_hash from portal_auth_attempts where kind = 'code_verify' order by id`)).rows as { success: boolean; device_hash: string }[];
      expect(att).toEqual([{ success: false, device_hash: sha(d.id) }, { success: true, device_hash: sha(d.id) }]);
      expect((await w.call('GET', '/api/portal/me', { token: r.body.accessToken })).status).toBe(200);
      // the code identity erases itself: its sessions and device go, the PIN (the center's) stays
      await w.c1.db.execute(sql`update portal_identities set accepted_notice_version = ${PORTAL_PRIVACY_NOTICE.version}, learning_notice_version = ${LEARNING_PRIVACY_NOTICE.version} where kind = 'code'`);
      expect((await w.call('POST', '/api/portal/me/erase', { token: r.body.accessToken, body: { confirm: true } })).status).toBe(204);
      expect(await deviceRow(r.body.device.id)).toBeUndefined();
      expect((await w.c1.db.execute(sql`select count(*)::int as n from portal_identities where kind = 'code'`)).rows[0]).toEqual({ n: 0 });
      expect((await w.c1.db.execute(sql`select count(*)::int as n from lrn_student_pins where student_id = ${w.c1.students.s3}`)).rows[0]).toEqual({ n: 1 });
      expect(await w.call('GET', '/api/portal/me', { token: r.body.accessToken })).toMatchObject({ status: 401 });
    } finally {
      await putSetting('learning', DEFAULT_PLATFORM_SETTINGS.learning, platformDb());
      await w.c1.db.execute(sql`update lrn_settings set enabled = false where id = 1`);
    }
  });

  it('«حذف حسابي في البوابة»: {confirm: true} only; before the notice; the identity, devices and sessions go — its attempts and codes stay (they count its limits; P8-Q), never the student record', async () => {
    const a = await appSignIn(PHONES.G1);
    const b = await appSignIn(PHONES.G1);
    expect((await w.call('POST', '/api/portal/me/erase', { token: a.body.accessToken, body: {} })).status).toBe(422);
    expect((await w.call('POST', '/api/portal/me/erase', { token: a.body.accessToken, body: { confirm: false } })).status).toBe(422);
    expect((await w.call('POST', '/api/portal/me/erase', { token: a.body.accessToken, body: { confirm: true } })).status).toBe(204);
    expect((await w.c1.db.execute(sql`select count(*)::int as n from portal_identities where phone_e164 = ${PHONES.G1}`)).rows[0]).toEqual({ n: 0 });
    expect(await deviceRow(a.body.device.id)).toBeUndefined();
    expect(await deviceRow(b.body.device.id)).toBeUndefined();
    // what the number's sign-in limits and the center's budget count stays (P8-Q: a self-erase never gives codes back)
    expect(((await w.c1.db.execute(sql`select count(*)::int as n from portal_auth_attempts`)).rows[0] as { n: number }).n).toBeGreaterThan(0);
    expect((await platformDb().execute(sql`select count(*)::int as n from otp_challenges where tenant_id = ${w.c1.tenant.id}`)).rows[0]).toEqual({ n: 2 });
    expect((await w.c1.db.execute(sql`select guardian_phone from students where id = ${w.c1.students.s1}`)).rows[0]).toEqual({ guardian_phone: PHONES.G1 });
    expect(await w.call('GET', '/api/portal/me', { token: a.body.accessToken })).toMatchObject({ status: 401, body: { code: 'token_invalid' } });
    expect((await w.call('GET', '/api/portal/me', { token: b.body.accessToken })).status).toBe(401);
    const audit = (await w.c1.db.execute(sql`select user_id, changes from audit_log where model = 'portal-erase' order by id desc limit 1`)).rows[0] as { user_id: number | null; changes: Record<string, unknown> };
    expect(audit.user_id).toBeNull();
    expect(JSON.stringify(audit.changes)).not.toContain(PHONES.G1);
    expect(JSON.stringify(audit.changes)).toContain('"self":true');
    // the number signs in again (a new identity) while it is linked
    expect((await appSignIn(PHONES.G1)).status).toBe(200);
  });
});

describe.skipIf(!w.up)('the gate on the app\'s portal routes', () => {
  beforeEach(async () => {
    await resetPortal();
  });

  it('unlisted → 404 mobile_disabled; listed but the portal closed → 404 portal_disabled; then the client header, the Origin and the version gate', async () => {
    const d = newDevice();
    const body = { phone: PHONES.G1 };
    await w.setApps(listing([w.c2.tenant.id]));
    expect(await w.call('POST', `${P}/request`, { app: d, body })).toMatchObject({ status: 404, body: { code: 'mobile_disabled' } });
    await w.setApps(listing([w.c1.tenant.id]));
    await w.c1.db.execute(sql`update portal_settings set enabled = false`);
    try {
      expect(await w.call('POST', `${P}/request`, { app: d, body })).toMatchObject({ status: 404, body: { code: 'portal_disabled' } });
    } finally {
      await w.c1.db.execute(sql`update portal_settings set enabled = true`);
    }
    expect(await w.call('POST', `${P}/request`, { body })).toMatchObject({ status: 400, body: { code: 'mobile_client_required' } });
    expect(await w.call('POST', `${P}/request`, { app: d, body, origin: 'https://evil.example' })).toMatchObject({ status: 403, body: { code: 'bad_origin' } });
    // the answers carry the portal's no-store + noindex
    const ok = await w.call('POST', `${P}/request`, { app: d, body, origin: 'capacitor://localhost' });
    expect(ok.status).toBe(200);
    expect(ok.headers['x-robots-tag']).toBe('noindex, nofollow');
    expect(ok.headers['access-control-allow-origin']).toBe('capacitor://localhost');
    const { DEFAULT_PLATFORM_SETTINGS } = await import('@ecms/shared');
    await w.setRelease({ ...DEFAULT_PLATFORM_SETTINGS.app_release, android: { latest: '2.0.0', min: '2.0.0', soft: null, storeUrl: null } });
    try {
      for (const route of ['verify', 'link', 'code']) {
        expect(await w.call('POST', `${P}/${route}`, { app: d, body: {} }), route).toMatchObject({ status: 426, body: { code: 'app_update_required' } });
      }
      // request and refresh are not version-gated (a signed-in old version keeps its session; the app shows its own gate)
      expect((await w.call('POST', `${P}/refresh`, { app: d, body: {} })).status).toBe(422);
    } finally {
      await w.setRelease(null);
    }
  });
});
