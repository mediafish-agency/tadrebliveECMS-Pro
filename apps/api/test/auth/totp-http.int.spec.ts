/**
 * «التحقق بخطوتين» over HTTP (A4; a throw-away platform DB through the A3 console harness, skipped without the local
 * Postgres). The clock is faked (Date only) so each sign-in can move to the next 30-second step:
 *  - enrolment: setup → a pending SEALED secret; confirm with a code → on, 10 recovery codes shown once, hashes kept;
 *  - the sign-in step: 401 totp_required (no session, nothing counted), 401 totp_invalid (counted, audited), a code
 *    signs in once (replay refused), a recovery code signs in once (consumed);
 *  - new recovery codes (a current TOTP code only), disable (password + code; counted when wrong);
 *  - mandatory for owner and accounting while billing is live (403 totp_mandatory), the readiness item;
 *  - the owner's reset of a member (sessions end) and of their own TOTP (only with a code);
 *  - the per-account limit lives in the DB: failures made through one app instance lock the account in a new one;
 *  - platform_audit rows never hold a code, a secret or a hash.
 */
import { startConsole, type ConsoleHarness, type StaffMember } from '../platform-admin/console-harness.js';
import { request as httpRequest } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { Test } from '@nestjs/testing';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { and, eq, inArray, isNull, like, or, sql } from 'drizzle-orm';
import {
  API, TOTP_REQUIRED_ROLES, type AuthResponse, type OdooPingResult, type PlatformTotpRecoveryCodes, type PlatformTotpSetupResponse, type PlatformTotpStatus,
} from '@ecms/shared';
import { AuthModule } from '../../src/auth/auth.module.js';
import { totpCode } from '../../src/auth/totp.js';
import { TotpService, resealTotpStates, resetTotpByEmail } from '../../src/auth/totp.service.js';
import { setBillingDeploymentForTests } from '../../src/commerce/billing/deployment.js';
import { BillingReadinessService } from '../../src/commerce/billing/readiness.js';
import type { OdooService } from '../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { createSecretBox, setSecretBoxForTests } from '../../src/core/crypto/secret-box.js';
import { configureApp } from '../../src/core/http/app-setup.js';
import { TenancyModule } from '../../src/core/tenancy/tenancy.module.js';
import { runWithContext } from '../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, platformSessions } from '../../src/db/platform.schema.js';

const KEY = Buffer.alloc(32, 11).toString('base64');
setSecretBoxForTests(createSecretBox(KEY));
const h: ConsoleHarness | null = await startConsole();

type Err = { code: string; message?: { ar: string; en: string }; issues?: { path: string; code: string }[] };

const T = API.auth.totp;
const resetTotp = (id: number) => `/api/platform/staff/${id}/reset-totp`;
/** the next 30-second step (every accepted code moves the member's last step) */
const tick = (sec = 30) => vi.setSystemTime(Date.now() + sec * 1000);
const row = async (id: number) => (await platformDb().select().from(platformAdmins).where(eq(platformAdmins.id, id)))[0]!;
const liveSessions = (id: number) => platformDb().select().from(platformSessions).where(and(eq(platformSessions.adminId, id), isNull(platformSessions.revokedAt)));
const audits = (adminId: number, action: string) =>
  platformDb().select().from(platformAudit).where(and(eq(platformAudit.action, action), or(eq(platformAudit.adminId, adminId), sql`${platformAudit.details}->>'adminId' = ${String(adminId)}`)));

const login = (m: StaffMember, totp?: string) =>
  h!.call<AuthResponse & Err>('POST', API.auth.login, { body: { login: m.email, password: m.password, ...(totp === undefined ? {} : { totp }) } });

async function enrol(m: StaffMember): Promise<{ secret: string; recovery: string[] }> {
  const s = await h!.call<PlatformTotpSetupResponse>('POST', T.setup, { token: m.token });
  expect(s.status).toBe(200);
  const c = await h!.call<PlatformTotpRecoveryCodes>('POST', T.confirm, { token: m.token, body: { code: totpCode(s.body.secret) } });
  expect(c.status).toBe(200);
  return { secret: s.body.secret, recovery: c.body.recoveryCodes };
}

/** every secret and code this spec saw: none may reach platform_audit */
const seen: string[] = [];

describe.skipIf(!h)('two-step verification of the platform staff (HTTP)', () => {
  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.now() });
  });

  afterAll(async () => {
    vi.useRealTimers();
    setBillingDeploymentForTests(null);
    setSecretBoxForTests(null);
    await h?.close();
  }, 60_000);

  it('enrolment: a pending sealed secret; a wrong code is refused (not counted); the right one turns it on with 10 recovery codes', async () => {
    const m = await h!.addStaff('sales', 'enrol');
    const st = await h!.call<PlatformTotpStatus>('GET', T.status, { token: m.token });
    expect(st.status).toBe(200);
    expect(st.body).toEqual({ enabled: false, required: false, recoveryCodesLeft: 0 });
    expect((await h!.call<Err>('POST', T.confirm, { token: m.token, body: { code: '123456' } })).body.code).toBe('totp_not_pending');

    const s = await h!.call<PlatformTotpSetupResponse>('POST', T.setup, { token: m.token });
    expect(s.status).toBe(200);
    expect(s.headers['cache-control']).toBe('no-store');
    expect(s.body.secret).toMatch(/^[A-Z2-7]{32}$/);
    expect(s.body.otpauthUrl).toBe(`otpauth://totp/ECMS%20Pro:${encodeURIComponent(m.email)}?secret=${s.body.secret}&issuer=ECMS%20Pro&algorithm=SHA1&digits=6&period=30`);
    seen.push(s.body.secret);
    let r = await row(m.id);
    expect(r.totpEnabled).toBe(false);
    expect(r.totpSealed).toMatch(/^v1\./);
    expect(r.totpSealed).not.toContain(s.body.secret);

    // a second setup replaces the pending secret
    const s2 = await h!.call<PlatformTotpSetupResponse>('POST', T.setup, { token: m.token });
    expect(s2.body.secret).not.toBe(s.body.secret);
    seen.push(s2.body.secret);
    const stale = await h!.call<Err>('POST', T.confirm, { token: m.token, body: { code: totpCode(s.body.secret) } });
    expect(stale.status).toBe(422);
    expect(stale.body.code).toBe('totp_invalid');
    expect(stale.body.issues).toEqual([{ path: 'code', code: 'totp_invalid' }]);
    expect((await row(m.id)).failedLogins).toBe(0);

    const c = await h!.call<PlatformTotpRecoveryCodes>('POST', T.confirm, { token: m.token, body: { code: ` ${totpCode(s2.body.secret).replace(/./g, (d) => String.fromCharCode(0x0660 + Number(d)))} ` } });
    expect(c.status).toBe(200);
    expect(c.headers['cache-control']).toBe('no-store');
    expect(c.body.recoveryCodes).toHaveLength(10);
    for (const code of c.body.recoveryCodes) expect(code).toMatch(/^[a-z2-9]{4}-[a-z2-9]{4}$/);
    seen.push(...c.body.recoveryCodes);
    r = await row(m.id);
    expect(r.totpEnabled).toBe(true);
    expect(r.recoveryHashes).toHaveLength(10);
    expect(JSON.stringify(r.recoveryHashes)).not.toMatch(new RegExp(c.body.recoveryCodes.map((x) => x.replace('-', '')).join('|')));
    expect((await h!.call<PlatformTotpStatus>('GET', T.status, { token: m.token })).body).toEqual({ enabled: true, required: false, recoveryCodesLeft: 10 });
    expect(await audits(m.id, 'auth.totp_enabled')).toHaveLength(1);

    // on: no new setup, no second confirm
    expect((await h!.call<Err>('POST', T.setup, { token: m.token })).body.code).toBe('totp_already_enabled');
    expect((await h!.call<Err>('POST', T.confirm, { token: m.token, body: { code: totpCode(s2.body.secret) } })).body.code).toBe('totp_already_enabled');
    // the status of a required role
    expect((await h!.call<PlatformTotpStatus>('GET', T.status, { token: h!.staff.accounting.token })).body.required).toBe(true);
    // not signed in
    expect((await h!.call('GET', T.status)).status).toBe(401);
  });

  it('the sign-in step: no code → totp_required (no session, nothing counted); wrong → totp_invalid (counted); right → a session; a used code is refused', async () => {
    const m = await h!.addStaff('support', 'signin');
    const { secret } = await enrol(m);
    seen.push(secret);
    // a failed attempt before: a password-only request must not wash it out
    await platformDb().update(platformAdmins).set({ failedLogins: 3 }).where(eq(platformAdmins.id, m.id));

    const none = await login(m);
    expect(none.status).toBe(401);
    expect(none.body.code).toBe('totp_required');
    expect(none.body.message?.ar).toBe('أدخل رمز التحقق من تطبيق المصادقة');
    expect(none.body.accessToken).toBeUndefined();
    expect(none.headers['set-cookie']).toBeUndefined();
    expect(await liveSessions(m.id)).toHaveLength(0);
    expect((await row(m.id)).failedLogins).toBe(3);
    expect((await login(m, '   ')).body.code).toBe('totp_required');

    // a wrong password is still a wrong password (the second step is never reached)
    const badPw = await h!.call<Err>('POST', API.auth.login, { body: { login: m.email, password: 'wrong-password', totp: totpCode(secret) } });
    expect(badPw.status).toBe(401);
    expect(badPw.body.code).toBe('invalid_credentials');
    expect((await row(m.id)).failedLogins).toBe(4);

    tick();
    const wrong = await login(m, totpCode(secret, Date.now() + 120_000));
    expect(wrong.status).toBe(401);
    expect(wrong.body.code).toBe('totp_invalid');
    expect(wrong.headers['set-cookie']).toBeUndefined();
    expect((await row(m.id)).failedLogins).toBe(5);
    expect((await login(m, 'junk')).body.code).toBe('totp_invalid');
    expect((await row(m.id)).failedLogins).toBe(6);
    const failed = await audits(m.id, 'auth.totp_failed');
    expect(failed.map((a) => a.details)).toEqual([{ step: 'sign_in', method: 'totp' }, { step: 'sign_in', method: 'malformed' }]);

    const code = totpCode(secret);
    const ok = await login(m, code);
    expect(ok.status).toBe(200);
    expect(ok.body.user).toMatchObject({ id: m.id, kind: 'platform', roles: ['support'] });
    expect(ok.headers['set-cookie']?.[0]).toMatch(/^ecms_rt=/);
    expect((await row(m.id)).failedLogins).toBe(0);

    // the same code again, even within its 30 seconds: refused as a replay (and counted)
    const replay = await login(m, code);
    expect(replay.status).toBe(401);
    expect(replay.body.code).toBe('totp_invalid');
    expect(replay.body.message?.ar).toBe('تم استخدام هذا الرمز من قبل. انتظر الرمز التالي ثم حاول مرة أخرى.');
    // the previous step's code is dead too once a later one was used
    expect((await login(m, totpCode(secret, Date.now() - 30_000))).body.code).toBe('totp_invalid');
    tick();
    expect((await login(m, totpCode(secret))).status).toBe(200);

    // two requests racing with one fresh code: exactly one wins
    tick();
    const fresh = totpCode(secret);
    const both = await Promise.all([login(m, fresh), login(m, fresh)]);
    expect(both.map((x) => x.status).sort()).toEqual([200, 401]);
  });

  it('a recovery code signs in once (consumed, audited); its dash and case do not matter', async () => {
    const m = await h!.addStaff('content', 'recovery');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    const first = recovery[0]!;
    const ok = await login(m, first.toUpperCase().replace('-', ' '));
    expect(ok.status).toBe(200);
    expect((await row(m.id)).recoveryHashes).toHaveLength(9);
    const used = await audits(m.id, 'auth.totp_recovery_used');
    expect(used.map((a) => a.details)).toEqual([{ step: 'sign_in', recoveryCodesLeft: 9 }]);
    const again = await login(m, first);
    expect(again.status).toBe(401);
    expect(again.body.code).toBe('totp_invalid');
    expect((await login(m, recovery[1]!)).status).toBe(200);
    expect((await h!.call<PlatformTotpStatus>('GET', T.status, { token: m.token })).body.recoveryCodesLeft).toBe(8);
  });

  it('new recovery codes need a current TOTP code (not a recovery code); the old ones stop working', async () => {
    const m = await h!.addStaff('sales', 'regen');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    const withRecovery = await h!.call<Err>('POST', T.recoveryCodes, { token: m.token, body: { code: recovery[0]! } });
    expect(withRecovery.status).toBe(422);
    expect(withRecovery.body.code).toBe('totp_invalid');
    expect((await row(m.id)).failedLogins).toBe(1);
    tick();
    const r = await h!.call<PlatformTotpRecoveryCodes>('POST', T.recoveryCodes, { token: m.token, body: { code: totpCode(secret) } });
    expect(r.status).toBe(200);
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.body.recoveryCodes).toHaveLength(10);
    expect(r.body.recoveryCodes.some((c) => recovery.includes(c))).toBe(false);
    seen.push(...r.body.recoveryCodes);
    expect((await login(m, recovery[0]!)).body.code).toBe('totp_invalid');
    expect((await login(m, r.body.recoveryCodes[0]!)).status).toBe(200);
    expect(await audits(m.id, 'auth.totp_recovery_regenerated')).toHaveLength(1);
  });

  it('disable: the password and a code; wrong ones are counted; then the sign-in needs no code', async () => {
    const m = await h!.addStaff('support', 'disable');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    tick();
    const badPw = await h!.call<Err>('POST', T.disable, { token: m.token, body: { password: 'nope-nope', code: totpCode(secret) } });
    expect(badPw.status).toBe(422);
    expect(badPw.body.issues).toEqual([{ path: 'password', code: 'wrong_password' }]);
    const badCode = await h!.call<Err>('POST', T.disable, { token: m.token, body: { password: m.password, code: '000000' } });
    expect(badCode.status).toBe(422);
    expect(badCode.body.code).toBe('totp_invalid');
    expect((await row(m.id)).failedLogins).toBe(2);
    expect((await h!.call<Err>('POST', T.disable, { token: m.token, body: { password: m.password } })).status).toBe(422);

    const off = await h!.call('POST', T.disable, { token: m.token, body: { password: m.password, code: totpCode(secret) } });
    expect(off.status).toBe(204);
    const r = await row(m.id);
    expect(r).toMatchObject({ totpEnabled: false, totpSealed: null, recoveryHashes: null });
    expect(await audits(m.id, 'auth.totp_disabled')).toHaveLength(1);
    expect((await login(m)).status).toBe(200);
    expect((await h!.call<Err>('POST', T.disable, { token: m.token, body: { password: m.password, code: '123456' } })).body.code).toBe('totp_not_pending');
  });

  it('mandatory for owner and accounting while billing is live (403 totp_mandatory); other roles and a development deployment may disable', async () => {
    const owner = await h!.addStaff('owner', 'mand-owner');
    const acct = await h!.addStaff('accounting', 'mand-acct');
    const sales = await h!.addStaff('sales', 'mand-sales');
    const keys = { owner: await enrol(owner), acct: await enrol(acct), sales: await enrol(sales) };
    for (const k of Object.values(keys)) seen.push(k.secret, ...k.recovery);
    tick();
    try {
      await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
      setBillingDeploymentForTests('production');
      for (const [m, k] of [[owner, keys.owner], [acct, keys.acct]] as const) {
        const r = await h!.call<Err>('POST', T.disable, { token: m.token, body: { password: m.password, code: totpCode(k.secret) } });
        expect(r.status).toBe(403);
        expect(r.body.code).toBe('totp_mandatory');
        expect(r.body.message?.ar).toContain('أثناء تشغيل الفوترة');
        // refused before anything is checked or counted
        expect((await row(m.id))).toMatchObject({ totpEnabled: true, failedLogins: 0 });
      }
      expect((await h!.call('POST', T.disable, { token: sales.token, body: { password: sales.password, code: totpCode(keys.sales.secret) } })).status).toBe(204);
      // billing on but not a production deployment (local, CI): allowed
      setBillingDeploymentForTests('development');
      expect((await h!.call('POST', T.disable, { token: acct.token, body: { password: acct.password, code: totpCode(keys.acct.secret) } })).status).toBe(204);
      // production, billing off: allowed
      setBillingDeploymentForTests('production');
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
      expect((await h!.call('POST', T.disable, { token: owner.token, body: { password: owner.password, code: totpCode(keys.owner.secret) } })).status).toBe(204);
    } finally {
      setBillingDeploymentForTests(null);
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    }
  });

  it('the owner resets a member (sessions end, audited); their own only with the password and a code — even while billing is live; nobody else may', async () => {
    const owner = h!.staff.owner;
    const m = await h!.addStaff('accounting', 'reset');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    tick();
    const signedIn = await login(m, totpCode(secret));
    expect(signedIn.status).toBe(200);
    expect((await liveSessions(m.id)).length).toBeGreaterThan(0);

    expect((await h!.call<Err>('POST', resetTotp(m.id), { token: h!.staff.support.token, body: {} })).status).toBe(403);
    expect((await h!.call<Err>('POST', resetTotp(999_999), { token: owner.token, body: {} })).body.code).toBe('staff_not_found');
    const r = await h!.call('POST', resetTotp(m.id), { token: owner.token, body: {} });
    expect(r.status).toBe(204);
    expect(await row(m.id)).toMatchObject({ totpEnabled: false, totpSealed: null, recoveryHashes: null });
    expect(await liveSessions(m.id)).toHaveLength(0);
    // the access token died with the token version
    expect((await h!.call('GET', T.status, { token: signedIn.body.accessToken })).status).toBe(401);
    const a = await audits(m.id, 'staff.totp_reset');
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ adminId: owner.id, details: { adminId: m.id, email: m.email, self: false, wasEnabled: true } });
    // nothing left to reset
    expect((await h!.call<Err>('POST', resetTotp(m.id), { token: owner.token, body: {} })).body.code).toBe('totp_not_pending');
    // the member signs in with the password alone and enrols again
    expect((await login(m)).status).toBe(200);

    // the owner's own TOTP: never without a code; with the password and a recovery code, even while billing is live
    const me = await h!.addStaff('owner', 'self');
    const mine = await enrol(me);
    seen.push(mine.secret, ...mine.recovery);
    try {
      await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
      setBillingDeploymentForTests('production');
      const bare = await h!.call<Err>('POST', resetTotp(me.id), { token: me.token, body: {} });
      expect(bare.status).toBe(422);
      expect(bare.body.issues).toEqual([{ path: 'code', code: 'required' }]);
      const wrong = await h!.call<Err>('POST', resetTotp(me.id), { token: me.token, body: { password: me.password, code: '111111' } });
      expect(wrong.body.code).toBe('totp_invalid');
      const self = await h!.call('POST', resetTotp(me.id), { token: me.token, body: { password: me.password, code: mine.recovery[3]! } });
      expect(self.status).toBe(204);
      expect(await row(me.id)).toMatchObject({ totpEnabled: false, totpSealed: null });
      // the owner's own session goes on
      expect((await h!.call('GET', T.status, { token: me.token })).status).toBe(200);
      expect((await audits(me.id, 'staff.totp_reset'))[0]).toMatchObject({ adminId: me.id, details: { self: true } });
    } finally {
      setBillingDeploymentForTests(null);
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    }
  });

  it('the readiness item totp_enrolled: satisfied once every active owner / accounting account enrolled; a reset un-satisfies it', async () => {
    const ping: OdooPingResult = {
      ok: false, error: 'not_configured', environment: 'test', dryRun: false, company: null, currency: null, journalOk: false, journal: null, taxOk: false, tax: null,
      outstandingAccountOk: false, portalPaymentEnabled: false, providers: [], otp: { installed: false, sms: false, whatsappAr: false, whatsappEn: false },
      schemaVersion: null, clockSkewSec: null, billingReady: false, checkedAt: new Date().toISOString(),
    };
    const readiness = new BillingReadinessService({ ping: async () => ping, config: async () => ({ data: null, error: 'not_configured' }) } as unknown as OdooService);
    const item = async () => (await readiness.check()).items.find((i) => i.key === 'totp_enrolled')!;
    expect((await item()).ok).toBe(false);

    const required = await platformDb().select().from(platformAdmins)
      .where(and(eq(platformAdmins.active, true), inArray(platformAdmins.role, [...TOTP_REQUIRED_ROLES]), eq(platformAdmins.totpEnabled, false)));
    for (const r of required) {
      const token = await h!.tokenFor(r.id);
      const s = await h!.call<PlatformTotpSetupResponse>('POST', T.setup, { token });
      seen.push(s.body.secret);
      expect((await h!.call('POST', T.confirm, { token, body: { code: totpCode(s.body.secret) } })).status).toBe(200);
    }
    const all = await item();
    expect(all.ok).toBe(true);
    expect(all.detail).toMatch(/^(\d+)\/\1$/);

    expect((await h!.call('POST', resetTotp(h!.staff.accounting.id), { token: h!.staff.owner.token, body: {} })).status).toBe(204);
    expect((await item()).ok).toBe(false);
  });

  it('the per-account limit lives in the DB: failures through one app and a restarted one lock the account; the right code waits', async () => {
    const m = await h!.addStaff('content', 'limit');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    tick();
    for (let i = 0; i < 6; i++) expect((await login(m, '000000')).body.code).toBe('totp_invalid');
    expect((await row(m.id)).failedLogins).toBe(6);

    // a second, freshly started API process on the same database (nothing kept in memory carries over)
    const moduleRef = await Test.createTestingModule({ imports: [TenancyModule, AuthModule] }).compile();
    const app2 = configureApp(moduleRef.createNestApplication<NestExpressApplication>({ logger: ['error'] }));
    await app2.listen(0, '127.0.0.1');
    const port2 = (app2.getHttpServer().address() as AddressInfo).port;
    let ip = 0;
    const login2 = (totp: string) =>
      new Promise<{ status: number; body: Err }>((resolve, reject) => {
        const payload = JSON.stringify({ login: m.email, password: m.password, totp });
        const req = httpRequest({
          host: '127.0.0.1', port: port2, method: 'POST', path: API.auth.login,
          headers: { host: 'ecms.localhost', 'content-type': 'application/json', 'x-ecms': '1', 'x-forwarded-for': `10.99.0.${++ip}` },
        }, (res) => {
          let raw = '';
          res.setEncoding('utf8');
          res.on('data', (c: string) => (raw += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, body: JSON.parse(raw) as Err }));
        });
        req.on('error', reject);
        req.end(payload);
      });
    try {
      for (let i = 0; i < 3; i++) expect((await login2('000000')).status).toBe(401);
      const tenth = await login2('000000');
      expect(tenth.status).toBe(429);
      expect(tenth.body.code).toBe('account_locked');
      expect((await row(m.id)).lockedUntil!.getTime()).toBeGreaterThan(Date.now());
      // locked: even the right code (and the right password) waits, on either instance
      expect((await login2(totpCode(secret))).status).toBe(429);
      expect((await login(m, totpCode(secret))).status).toBe(429);
      expect((await h!.call('POST', T.recoveryCodes, { token: m.token, body: { code: totpCode(secret) } })).status).toBe(429);
      expect((await audits(m.id, 'auth.totp_failed')).some((a) => (a.details as { locked?: boolean }).locked)).toBe(true);
    } finally {
      await app2.close();
    }
    // the lock over: the right code signs in and resets the counter
    await platformDb().update(platformAdmins).set({ lockedUntil: sql`now() - interval '1 second'` }).where(eq(platformAdmins.id, m.id));
    tick();
    expect((await login(m, totpCode(secret))).status).toBe(200);
    expect(await row(m.id)).toMatchObject({ failedLogins: 0, lockedUntil: null });
  });

  it('a center host is refused (403 totp_platform_only); a center sign-in never asks for a code', async () => {
    const svc = new TotpService();
    const centerCtx = {
      kind: 'tenant' as const, tenant: null, db: null, platformDb: platformDb(), lang: 'ar' as const, host: 'x.ecms.localhost',
      user: { id: 1, name: 'x', kind: 'tenant' as const, isOwner: true, roles: [], perms: new Set<string>(['*']), teacherId: null, tokenVersion: 0 },
    };
    const calls: (() => Promise<unknown>)[] = [() => svc.status(), () => svc.setup(), () => svc.confirm('123456'), () => svc.disable('pw', '123456'), () => svc.regenerateRecoveryCodes('123456')];
    for (const call of calls) {
      await expect(runWithContext(centerCtx, call)).rejects.toMatchObject({ response: { code: 'totp_platform_only' }, status: 403 });
    }
  });

  it('ECMS_SECRET_KEY rotation: an old key still opens (and the state is resealed with the new one); with the key gone only recovery codes sign in', async () => {
    const m = await h!.addStaff('accounting', 'rotate');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    const NEW_KEY = Buffer.alloc(32, 12).toString('base64');
    const kidOf = async () => (await row(m.id)).totpSealed!.split('.')[1];
    const oldKid = await kidOf();
    try {
      // rotated: the old key is kept for opening (ECMS_SECRET_KEYS_OLD)
      setSecretBoxForTests(createSecretBox(NEW_KEY, [KEY]));
      tick();
      expect((await login(m, totpCode(secret))).status).toBe(200);
      const newKid = await kidOf();
      expect(newKid).not.toBe(oldKid);
      expect(newKid).toBe(createSecretBox(NEW_KEY).currentKid);
      // the others on the old key: resealed in one go (the reseal CLI's helper); `check` only counts
      const box = createSecretBox(NEW_KEY, [KEY]);
      const counted = await resealTotpStates(platformDb(), box, true);
      expect(counted.resealed).toBeGreaterThan(0);
      expect(counted.failed).toBe(0);
      const done = await resealTotpStates(platformDb(), box);
      expect(done.resealed).toBe(counted.resealed);
      expect((await resealTotpStates(platformDb(), box)).resealed).toBe(0);
      // the old key dropped too early, or no key at all: TOTP codes fail, a recovery code still signs in
      setSecretBoxForTests(createSecretBox(Buffer.alloc(32, 13).toString('base64')));
      tick();
      expect((await login(m, totpCode(secret))).body.code).toBe('totp_invalid');
      expect((await login(m, recovery[0]!)).status).toBe(200);
      setSecretBoxForTests(createSecretBox(null));
      expect((await login(m, recovery[1]!)).status).toBe(200);
      // nothing new can be set up without a key
      const other = await h!.addStaff('sales', 'nokey');
      const noKey = await h!.call<Err>('POST', T.setup, { token: other.token });
      expect(noKey.status).toBe(503);
      expect(noKey.body.code).toBe('secret_server_key_missing');
    } finally {
      // the states resealed above stay readable for the tests after this one
      setSecretBoxForTests(createSecretBox(KEY, [NEW_KEY]));
    }
  });

  it('the server\'s last resort (platform-admin.js reset-totp): TOTP off, lock lifted, sessions revoked, audited', async () => {
    const m = await h!.addStaff('owner', 'cli');
    const { secret, recovery } = await enrol(m);
    seen.push(secret, ...recovery);
    tick();
    expect((await login(m, totpCode(secret))).status).toBe(200);
    await platformDb().update(platformAdmins).set({ lockedUntil: sql`now() + interval '10 minutes'` }).where(eq(platformAdmins.id, m.id));
    expect(await resetTotpByEmail(platformDb(), 'nobody@test.local')).toBeNull();
    expect(await resetTotpByEmail(platformDb(), m.email.toUpperCase())).toEqual({ id: m.id, wasEnabled: true });
    expect(await row(m.id)).toMatchObject({ totpEnabled: false, totpSealed: null, recoveryHashes: null, lockedUntil: null, failedLogins: 0 });
    expect(await liveSessions(m.id)).toHaveLength(0);
    expect((await h!.call('GET', T.status, { token: m.token })).status).toBe(401);
    expect((await audits(m.id, 'staff.totp_reset'))[0]).toMatchObject({ adminId: null, details: { adminId: m.id, by: 'cli', wasEnabled: true } });
    expect((await login(m)).status).toBe(200);
  });

  it('platform_audit never holds a code, a secret or a hash', async () => {
    const rows = await platformDb().select().from(platformAudit).where(or(like(platformAudit.action, 'auth.totp%'), eq(platformAudit.action, 'staff.totp_reset')));
    expect(rows.length).toBeGreaterThan(10);
    const text = JSON.stringify(rows);
    for (const s of seen) expect(text).not.toContain(s.replace('-', ''));
    for (const s of seen) expect(text).not.toContain(s);
    expect(text).not.toMatch(/scrypt\$|v1\.[0-9a-f]{8}\./);
  });
});
