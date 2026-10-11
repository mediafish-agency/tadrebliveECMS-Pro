/**
 * Self-serve signup end to end over HTTP (docs/SAAS-DESIGN.md §5.4; integration: throw-away platform DB, real center
 * databases `ecms_t_a1…` dropped afterwards, the fake Odoo over HTTP for OTP delivery):
 *  - instant: start (identical answer) → OTP through the fake → verify → signup JWT → slug hold → complete →
 *    provisioned center with a TRIALING subscription → handoff link → POST /api/auth/handoff (single use);
 *  - the signup and handoff audiences are refused by the staff guards;
 *  - an OTP resend really re-sends (a new key, a second delivery, the old code dead);
 *  - one trial per verified phone; the caps switch instant to assisted;
 *  - assisted: the password kept only as a scrypt hash, an `assisted_signup` lead, approval provisions with the hash,
 *    which is then cleared (and at reject); the owner signs in with the password;
 *  - the slug check, a slug race → 409;
 *  - the wizard's language (signups.lang, platform migration 0004) becomes the owner's (user_settings.lang): instant
 *    and assisted, Arabic and English, the complete request's language winning over the start's; the owner the handoff
 *    signs in finds «ابدأ مركزك في خمس خطوات» (GET API.onboarding.state) with nothing done.
 */
import { PLATFORM, centerHost, eventually, runSlug, startHarness, tenantBySlug } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { JwtService } from '@nestjs/jwt';
import { and, eq, sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday, handoffAudience, type AuthResponse, type OnboardingState, type SignupConfigResponse, type SignupSlugCheck,
  type SignupStartResponse, type SignupStatusResponse, type SignupTextsGlobal, type SignupVerifyResponse,
} from '@ecms/shared';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { saveOdooCredentials } from '../../src/commerce/odoo/credentials.js';
import { setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { platformDb } from '../../src/db/platform-db.js';
import {
  cmsGlobals, cmsPageVersions, cmsPages, leads, otpChallenges, platformAudit, saasSubscriptions, signups, subscriptionEvents, tenants,
} from '../../src/db/platform.schema.js';
import pg from 'pg';
import { TokenService } from '../../src/auth/token.service.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const h = await startHarness();
const odoo = await startFakeOdooServer(0);
const PK = `pk_ecms_${'cd34'.repeat(8)}`;

const formToken = () => issueFormToken(new Date(Date.now() - 10_000));
const startBody = (phone: string, extra: Record<string, unknown> = {}) => ({
  ownerName: 'أحمد سامي', phone, consents: { terms: true, privacy: true, marketing: true, versions: { terms: '2026-10', privacy: '2026-10' } },
  planCode: 'standard', period: 'month', cid: 'cid.signup1234', lang: 'ar', formToken: formToken(), utm: { source: 'facebook' }, ...extra,
});
const completeBody = (slug: string, extra: Record<string, unknown> = {}) => ({
  centerNameAr: 'مركز الاختبار الذاتي', centerNameEn: 'Self Test Center', slug, governorate: 'cairo', studentsRange: '50_150', password: 'Owner-pw-2026', ...extra,
});
const lastCode = (phone: string) => [...odoo.fake.deliveries].reverse().find((d) => d.phone === phone)?.code ?? '';
const signupRow = async (publicId: string) => (await platformDb().select().from(signups).where(eq(signups.publicId, publicId)))[0]!;
const backdate = (publicId: string, sec: number) => platformDb().execute(sql`update signups set created_at = created_at - make_interval(secs => ${sec}) where public_id = ${publicId}::uuid`);

describe.skipIf(!h.up)('self-serve signup (integration)', () => {
  let admin: { id: number; token: string };

  beforeAll(async () => {
    admin = await h.adminToken();
    setOtpDeliveryModeForTests('odoo');
    setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
    await saveOdooCredentials({ publicKey: PK, secret: 'fake-odoo-secret-value-0123456789', callbackSecret: null }, platformDb());
  });

  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    setOdooClientOptionsForTests(null);
    await new Promise<void>((r) => odoo.server.close(() => r()));
    await h.dropAll();
  }, 120_000);

  it('signup off (the 0002 default) → 403 signup_closed', async () => {
    const r = await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01011100001') });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe('signup_closed');
    // and only on the platform host
    expect((await h.call('POST', API.saas.signup.start, { host: centerHost('nowhere'), body: startBody('01011100001') })).status).toBe(404);
  });

  it('GET config: mode, the PUBLISHED signup texts, the published legal versions, the sales WhatsApp (no-store, platform host)', async () => {
    const off = await h.call<SignupConfigResponse>('GET', API.saas.signup.config);
    expect(off.status).toBe(200);
    expect(off.headers['cache-control']).toBe('no-store');
    expect(off.body).toEqual({ mode: 'off', texts: null, legalVersions: {}, salesWhatsApp: null });
    expect((await h.call('GET', API.saas.signup.config, { host: centerHost('nowhere') })).status).toBe(404);

    const L = (ar: string, en: string) => ({ ar, en });
    const texts: SignupTextsGlobal = {
      headline: L('ابدأ تجربتك المجانية', 'Start your free trial'), subheadline: L('', ''), termsLabel: L('أوافق على الشروط', 'I accept the terms'),
      privacyLabel: L('أوافق على سياسة الخصوصية', 'I accept the privacy policy'), marketingLabel: L('', ''), successTitle: L('تم', 'Done'),
      successText: L('مركزك جاهز', 'Your center is ready'), assistedSuccessText: L('سنتواصل معك', 'We will contact you'),
    };
    // a draft is never served: only `published`
    await platformDb().insert(cmsGlobals).values({ key: 'signup_texts', draft: { ...texts, headline: L('مسودة', 'Draft') }, published: texts, publishedAt: new Date() });
    const legal = async (slug: string, version: string | null, live: boolean) => {
      const [page] = await platformDb().insert(cmsPages).values({ slug, kind: 'legal', title: L('صفحة', 'Page'), legalVersion: version, status: live ? 'published' : 'draft' }).returning();
      if (!live) return;
      const [v] = await platformDb().insert(cmsPageVersions).values({ pageId: page!.id, versionNo: 1, doc: { sections: [], seo: { title: L('', ''), description: L('', ''), ogImageMediaId: null, noindex: false } } }).returning();
      await platformDb().update(cmsPages).set({ publishedVersionId: v!.id }).where(eq(cmsPages.id, page!.id));
    };
    await legal('legal/terms', '2026-10', true);
    await legal('legal/privacy', '2026-11', true);
    await legal('legal/refund-policy', '1.0', false); // never published: not offered
    await putSetting('brand', { productName: L('ECMS Pro', 'ECMS Pro'), salesWhatsApp: '201001234567', supportEmail: null }, platformDb());
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());

    const on = await h.call<SignupConfigResponse>('GET', API.saas.signup.config);
    expect(on.body).toEqual({ mode: 'instant', texts, legalVersions: { terms: '2026-10', privacy: '2026-11' }, salesWhatsApp: '201001234567' });
    // instant without a way to deliver codes on this server: the wizard is told assisted, as step 1 would answer
    setOtpDeliveryModeForTests('off');
    try {
      expect((await h.call<SignupConfigResponse>('GET', API.saas.signup.config)).body.mode).toBe('assisted');
    } finally {
      setOtpDeliveryModeForTests('odoo');
    }
    await putSetting('signup', { mode: 'off', hourlyCap: 5, dailyCap: 25 }, platformDb());
  });

  describe('instant', () => {
    const phone = '01011100002';
    const e164 = '+201011100002';
    const slug = runSlug('i');
    let signupId = '';
    let token = '';
    let handoffUrl = '';

    beforeAll(async () => {
      await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('start answers the same for any phone and sends the code through Odoo (key otp:<signupId>:1, SMS first)', async () => {
      // the analytics cid is kept because the visitor's consent cookie holds the analytics consent
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone), headers: { cookie: 'ecms_consent=v1.10.1791000000' } });
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ mode: 'instant', otp: { channel: 'sms', resendAfterSec: 60, expiresInSec: 300 } });
      signupId = r.body.signupId;
      expect(odoo.fake.deliveries.at(-1)).toMatchObject({ key: `otp:${signupId}:1`, phone: e164, purpose: 'signup', channel: 'sms' });
      expect(odoo.fake.deliveries.at(-1)!.smsText).toContain(lastCode(e164));
      const row = await signupRow(signupId);
      expect(row).toMatchObject({ status: 'otp_sent', planCode: 'standard', periodPref: 'month', cid: 'cid.signup1234', ownerPasswordHash: null });
      expect(row.consents).toMatchObject({ terms: true, privacy: true, marketing: true, versions: { terms: '2026-10' } });
      expect(row.ipHash).toMatch(/^[0-9a-f]{64}$/);
      // the challenge stores no phone and no code
      const [c] = await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, signupId));
      expect(JSON.stringify(c)).not.toContain('1011100002');
      expect(JSON.stringify(c)).not.toContain(lastCode(e164));
      // a filled honeypot or a too-fast time trap is refused
      expect((await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01011100099', { website: 'x' }) })).body.code).toBe('form_rejected');
      expect((await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01011100099', { formToken: issueFormToken() }) })).body.code).toBe('form_rejected');
      // terms and privacy are required
      expect((await h.call('POST', API.saas.signup.start, { body: startBody('01011100099', { consents: { terms: false, privacy: true } }) })).status).toBe(422);
    });

    it('verify: a wrong code counts an attempt; the right one gives the 30-minute signup token', async () => {
      const bad = await h.call<{ code: string; details: { attemptsLeft: number } }>('POST', API.saas.signup.verify(signupId), { body: { code: lastCode(e164) === '000000' ? '000001' : '000000' } });
      expect(bad.status).toBe(422);
      expect(bad.body).toMatchObject({ code: 'otp_invalid', details: { attemptsLeft: 4 } });
      const ok = await h.call<SignupVerifyResponse>('POST', API.saas.signup.verify(signupId), { body: { code: lastCode(e164) } });
      expect(ok.status).toBe(200);
      expect(ok.body.existingCenters).toEqual([]);
      token = ok.body.token;
      const claims = new JwtService().decode<{ aud: string; exp: number; iat: number; sub: string }>(token);
      expect(claims).toMatchObject({ aud: 'signup', sub: signupId });
      expect(claims.exp - claims.iat).toBe(30 * 60);
      expect((await signupRow(signupId)).status).toBe('verified');
      // a code is good once
      expect((await h.call('POST', API.saas.signup.verify(signupId), { body: { code: lastCode(e164) } })).status).toBe(409);
    });

    it('the signup and handoff audiences are refused by the staff guards', async () => {
      expect((await h.call<{ code: string }>('GET', API.auth.me, { token })).status).toBe(401);
      // even signed with the staff key, those audiences never match `platform` / `t:<id>`
      const staffKey = new JwtService({ secret: process.env['JWT_SECRET'] });
      const tokens = new TokenService(staffKey);
      const forged = await staffKey.signAsync({ ver: 0 }, { subject: '1', audience: 'signup', expiresIn: 60 });
      await expect(tokens.verifyAccess(forged, 'platform')).rejects.toMatchObject({ response: { code: 'token_invalid' } });
      const forgedHandoff = await staffKey.signAsync({ ver: 0 }, { subject: '1', audience: handoffAudience(7), expiresIn: 60 });
      await expect(tokens.verifyAccess(forgedHandoff, 't:7')).rejects.toMatchObject({ response: { code: 'token_invalid' } });
    });

    it('the slug check holds the slug for this signup for 30 minutes', async () => {
      const r = await h.call<SignupSlugCheck>('GET', `${API.saas.signup.slug}?s=${slug}&id=${signupId}`);
      expect(r.body).toEqual({ slug, available: true, problem: null, host: `${slug}.ecms.localhost` });
      const row = await signupRow(signupId);
      expect(row.slug).toBe(slug);
      expect(row.slugReservedUntil!.getTime() - Date.now()).toBeGreaterThan(29 * 60_000);
      // another visitor sees it taken while it is held
      expect((await h.call<SignupSlugCheck>('GET', `${API.saas.signup.slug}?s=${slug}`)).body).toMatchObject({ available: false, problem: 'slug_taken' });
    });

    it('complete needs the token, then provisions the center with a trialing subscription', async () => {
      expect((await h.call<{ code: string }>('POST', API.saas.signup.complete(signupId), { body: completeBody(slug) })).body.code).toBe('signup_token_invalid');
      const r = await h.call<SignupStatusResponse>('POST', API.saas.signup.complete(signupId), { body: completeBody(slug), token });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('provisioning');
      const done = await eventually(async () => {
        const s = await h.call<SignupStatusResponse>('GET', API.saas.signup.status(signupId), { token });
        return s.body.status === 'done' && s.body.handoffUrl ? s.body : null;
      }, 90_000);
      expect(done.provision).toMatchObject({ status: 'active', slug });
      expect(done.centerUrl).toBe(`http://${slug}.ecms.localhost:4300`);
      expect(done.handoffUrl).toMatch(new RegExp(`^http://${slug}\\.ecms\\.localhost:4300/admin/login#handoff=[A-Za-z0-9._-]+$`));
      handoffUrl = done.handoffUrl!;
      // without the signup token, no handoff link
      expect((await h.call<SignupStatusResponse>('GET', API.saas.signup.status(signupId))).body.handoffUrl).toBeNull();

      const t = (await tenantBySlug(slug))!;
      expect(t).toMatchObject({ source: 'signup', access: 'full', plan: 'trial', status: 'active' });
      expect(t.signupId).toBe((await signupRow(signupId)).id);
      const [sub] = await platformDb().select().from(saasSubscriptions).where(eq(saasSubscriptions.tenantId, t.id));
      expect(sub).toMatchObject({ state: 'trialing', billingMode: 'invoice', period: 'month', trialEndsAt: addDays(cairoToday(), 14), priceId: null });
      const events = await platformDb().select().from(subscriptionEvents).where(eq(subscriptionEvents.tenantId, t.id));
      expect(events.map((e) => [e.kind, e.toState, e.actor])).toEqual([['trial_started', 'trialing', 'system']]);
      const row = await signupRow(signupId);
      expect(row).toMatchObject({ status: 'done', ownerPasswordHash: null, tenantId: t.id });

      // the website's starter (Phase 3), before the signup is marked done: DRAFTS of the fixed pages, nothing published,
      // the site switched off — the new center's `/` stays the staff app
      const db = new pg.Client({ host: process.env.DB_HOST, port: Number(process.env.DB_PORT), user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: t.dbName });
      await db.connect();
      try {
        const pages = (await db.query<{ kind: string; status: string; published_version_id: number | null; sections: number }>(
          `select kind, status, published_version_id, jsonb_array_length(draft -> 'sections') as sections from site_pages order by id`)).rows;
        expect(pages.map((p) => p.kind).sort()).toEqual(['about', 'contact', 'courses', 'home', 'register', 'schedule', 'teachers']);
        for (const p of pages) {
          expect(p, p.kind).toMatchObject({ status: 'draft', published_version_id: null });
          expect(p.sections, p.kind).toBeGreaterThan(0);
        }
        expect(Number((await db.query('select count(*) as n from site_page_versions')).rows[0].n)).toBe(0);
        expect((await db.query('select enabled from site_settings')).rows).toEqual([{ enabled: false }]);
      } finally {
        await db.end();
      }
      const pubs = await platformDb().execute(sql`select published, version from site_publications where tenant_id = ${t.id}`);
      expect(pubs.rows.filter((p) => (p as { published: boolean }).published)).toEqual([]);
    }, 120_000);

    it('the handoff: center host only, X-ECMS + Origin, the owner signed in, single use', async () => {
      const host = centerHost(slug);
      const handoff = decodeURIComponent(handoffUrl.split('#handoff=')[1]!);
      // a staff guard never takes the handoff token as a session
      expect((await h.call('GET', API.auth.me, { host, token: handoff })).status).toBe(401);
      expect((await h.call('POST', API.saas.handoff, { host: PLATFORM, body: { token: handoff }, headers: { 'x-ecms': '1', origin: `http://${PLATFORM}:4300` } })).status).toBe(404);
      expect((await h.call('POST', API.saas.handoff, { host, body: { token: handoff } })).status).toBe(403);
      expect((await h.call('POST', API.saas.handoff, { host, body: { token: handoff }, headers: { 'x-ecms': '1', origin: 'http://evil.example' } })).status).toBe(403);
      const ok = await h.call<AuthResponse>('POST', API.saas.handoff, { host, body: { token: handoff }, headers: { 'x-ecms': '1', origin: `http://${host}:4300` } });
      expect(ok.status).toBe(200);
      expect(ok.body.user).toMatchObject({ kind: 'tenant', isOwner: true, login: '01011100002' });
      expect(String(ok.headers['set-cookie'])).toMatch(/ecms_rt=.*HttpOnly/i);
      expect((await h.call('GET', API.auth.me, { host, token: ok.body.accessToken })).status).toBe(200);
      const again = await h.call<{ code: string }>('POST', API.saas.handoff, { host, body: { token: handoff }, headers: { 'x-ecms': '1', origin: `http://${host}:4300` } });
      expect(again.status).toBe(401);
      expect(again.body.code).toBe('handoff_invalid');
    });

    it('the center\'s audit rows never hold the visitor\'s raw ip (only an admin\'s actions do)', async () => {
      const t = (await tenantBySlug(slug))!;
      const rows = await platformDb().select({ action: platformAudit.action, ip: platformAudit.ip, adminId: platformAudit.adminId }).from(platformAudit)
        .where(eq(platformAudit.tenantId, t.id));
      expect(rows.map((r) => r.action).sort()).toEqual(['signup.done', 'signup.handoff', 'tenant.created', 'tenant.provisioned']);
      expect(rows.every((r) => r.ip === null && r.adminId === null)).toBe(true);
    });

    it('one trial per verified phone: the phone sees its center, a second trial is refused', async () => {
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone) });
      expect(r.body.mode).toBe('instant');
      const v = await h.call<SignupVerifyResponse>('POST', API.saas.signup.verify(r.body.signupId), { body: { code: lastCode(e164) } });
      expect(v.body.existingCenters).toEqual([{ slug, nameAr: 'مركز الاختبار الذاتي', nameEn: 'Self Test Center', url: `http://${slug}.ecms.localhost:4300/admin/login` }]);
      const c = await h.call<{ code: string; details: { reason: string } }>('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(runSlug('x')), token: v.body.token });
      expect(c.status).toBe(409);
      expect(c.body).toMatchObject({ code: 'signup_bad_state', details: { reason: 'trial_used' } });
    });
  });

  it('an OTP resend really re-sends: a new key and a second delivery; the old code stops working', async () => {
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    const e164 = '+201011100003';
    const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100003') });
    const id = r.body.signupId;
    const first = lastCode(e164);
    const tooSoon = await h.call<{ code: string; details: { retryAfterSec: number } }>('POST', API.saas.signup.resend(id), { body: {} });
    expect(tooSoon.status).toBe(429);
    expect(tooSoon.body.code).toBe('otp_resend_too_soon');
    expect(tooSoon.body.details.retryAfterSec).toBeGreaterThan(50);
    await platformDb().update(otpChallenges).set({ lastSentAt: new Date(Date.now() - 61_000) }).where(eq(otpChallenges.id, id));
    const again = await h.call<{ channel: string }>('POST', API.saas.signup.resend(id), { body: { lang: 'ar' } });
    expect(again.status).toBe(200);
    expect(again.body.channel).toBe('whatsapp');
    const mine = odoo.fake.deliveries.filter((d) => d.phone === e164);
    expect(mine.map((d) => [d.key, d.channel, d.isResend])).toEqual([[`otp:${id}:1`, 'sms', false], [`otp:${id}:2`, 'whatsapp', true]]);
    const second = lastCode(e164);
    if (second !== first) expect((await h.call('POST', API.saas.signup.verify(id), { body: { code: first } })).status).toBe(422);
    expect((await h.call('POST', API.saas.signup.verify(id), { body: { code: second } })).status).toBe(200);
  });

  it('the hourly / daily caps switch instant to assisted (no code sent)', async () => {
    await putSetting('signup', { mode: 'instant', hourlyCap: 0, dailyCap: 100 }, platformDb());
    const sent = odoo.fake.deliveries.length;
    const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100004') });
    expect(r.body).toMatchObject({ mode: 'assisted', otp: null });
    expect(odoo.fake.deliveries.length).toBe(sent);
    // OTP delivery unavailable (Odoo without the OTP addon) → assisted as well
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    odoo.fake.env.otpInstalled = false;
    const r2 = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100005') });
    expect(r2.body).toMatchObject({ mode: 'assisted', otp: null });
    // the refusal keeps OTP "unavailable" for a while (no call per visitor); a successful «اختبار الاتصال» clears it
    odoo.fake.env.otpInstalled = true;
    expect((await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100012') })).body.mode).toBe('assisted');
    const ping = await h.call<{ ok: boolean; otp: { installed: boolean } }>('POST', API.platform.integrations.odooPing, { token: admin.token });
    expect(ping.body).toMatchObject({ ok: true, otp: { installed: true } });
    expect((await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100013') })).body.mode).toBe('instant');
  });

  it('a failed delivery is otp_delivery_failed with the signup id (resend later); a dry run falls back to assisted', async () => {
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    Object.assign(odoo.fake.env, { sms: false, whatsappAr: false });
    const r = await h.call<{ code: string; details: { signupId: string; resendAfterSec: number } }>('POST', API.saas.signup.start, { body: startBody('01011100014') });
    expect(r.status).toBe(502);
    expect(r.body.code).toBe('otp_delivery_failed');
    const id = r.body.details.signupId;
    expect(r.body.details.resendAfterSec).toBe(60);
    expect((await signupRow(id)).status).toBe('otp_sent');
    const [c] = await platformDb().select().from(otpChallenges).where(eq(otpChallenges.id, id));
    expect(c).toMatchObject({ deliveryStatus: 'failed', deliveryReason: 'sms_not_configured', channel: null });
    // WhatsApp comes back: the resend after the cooldown delivers and the code verifies
    Object.assign(odoo.fake.env, { whatsappAr: true });
    await platformDb().update(otpChallenges).set({ lastSentAt: new Date(Date.now() - 61_000) }).where(eq(otpChallenges.id, id));
    expect((await h.call<{ channel: string }>('POST', API.saas.signup.resend(id), { body: {} })).body.channel).toBe('whatsapp');
    expect((await h.call('POST', API.saas.signup.verify(id), { body: { code: lastCode('+201011100014') } })).status).toBe(200);
    Object.assign(odoo.fake.env, { sms: true });
    // a test environment without a sandbox company delivers nothing (dry run): assisted instead
    Object.assign(odoo.fake.env, { sandbox: false });
    expect((await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100015') })).body).toMatchObject({ mode: 'assisted', otp: null });
    Object.assign(odoo.fake.env, { sandbox: true });
  });

  describe('assisted', () => {
    const slug = runSlug('a');
    let publicId = '';

    beforeAll(async () => {
      await putSetting('signup', { mode: 'assisted', hourlyCap: 5, dailyCap: 25 }, platformDb());
    });

    it('the password is kept only as a scrypt hash; the signup waits for approval with an assisted_signup lead', async () => {
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100006') });
      expect(r.body).toMatchObject({ mode: 'assisted', otp: null });
      publicId = r.body.signupId;
      // a bot posting step 3 right after step 1 is refused (the signup's own time trap)
      expect((await h.call<{ code: string }>('POST', API.saas.signup.complete(publicId), { body: completeBody(slug) })).body.code).toBe('form_rejected');
      await backdate(publicId, 10);
      const c = await h.call<SignupStatusResponse>('POST', API.saas.signup.complete(publicId), { body: completeBody(slug) });
      expect(c.status).toBe(200);
      expect(c.body).toMatchObject({ status: 'awaiting_approval', provision: null, handoffUrl: null });
      const row = await signupRow(publicId);
      expect(row.ownerPasswordHash).toMatch(/^scrypt\$16384\$8\$1\$/);
      expect(JSON.stringify(row)).not.toContain('Owner-pw-2026');
      const [lead] = await platformDb().select().from(leads).where(eq(leads.signupId, row.id));
      expect(lead).toMatchObject({ kind: 'assisted_signup', status: 'new', phoneE164: '+201011100006', centerName: 'مركز الاختبار الذاتي', governorate: 'cairo' });
      expect(row.leadId).toBe(lead!.id);
    });

    it('the held slug: another signup completing with it gets 409 slug_taken', async () => {
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100007') });
      await backdate(r.body.signupId, 10);
      const c = await h.call<{ code: string }>('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(slug) });
      expect(c.status).toBe(409);
      expect(c.body.code).toBe('slug_taken');
    });

    it('a slug race: two signups completing with the same slug at once → exactly one wins, the other 409', async () => {
      const raceSlug = runSlug('r');
      const ids: string[] = [];
      for (const p of ['01011100008', '01011100009']) {
        const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(p) });
        await backdate(r.body.signupId, 10);
        ids.push(r.body.signupId);
      }
      const results = await Promise.all(ids.map((id) => h.call<{ code?: string }>('POST', API.saas.signup.complete(id), { body: completeBody(raceSlug) })));
      expect(results.map((x) => x.status).sort()).toEqual([200, 409]);
      expect(results.find((x) => x.status === 409)!.body.code).toBe('slug_taken');
    });

    it('approve provisions with the stored hash, then clears it; the owner signs in with the password', async () => {
      const row = await signupRow(publicId);
      const forbidden = await h.call('POST', API.platform.signups.action(row.id, 'approve'), { body: {} });
      expect(forbidden.status).toBe(401);
      const r = await h.call<SignupStatusResponse>('POST', API.platform.signups.action(row.id, 'approve'), { token: admin.token, body: {} });
      expect(r.status).toBe(200);
      expect(r.body.status).toBe('provisioning');
      expect((await signupRow(publicId)).ownerPasswordHash).toBeNull(); // the center row holds it now
      await eventually(async () => (await signupRow(publicId)).status === 'done', 90_000);
      const t = (await tenantBySlug(slug))!;
      expect(t).toMatchObject({ source: 'signup', status: 'active' });
      const [lead] = await platformDb().select().from(leads).where(eq(leads.signupId, row.id));
      expect(lead!.tenantId).toBe(t.id);
      const login = await h.call<AuthResponse>('POST', API.auth.login, { host: centerHost(slug), body: { login: '01011100006', password: 'Owner-pw-2026' } });
      expect(login.status).toBe(200);
      expect(login.body.user.isOwner).toBe(true);
      // signed up in Arabic: an Arabic center
      expect((await signupRow(publicId)).lang).toBe('ar');
      expect(login.body.user.settings.lang).toBe('ar');
      // approving twice is a bad state
      expect((await h.call('POST', API.platform.signups.action(row.id, 'approve'), { token: admin.token, body: {} })).status).toBe(409);
      const audit = await platformDb().execute(sql`select action from platform_audit where action like 'signup.%' order by id`);
      expect((audit.rows as { action: string }[]).map((a) => a.action)).toEqual(expect.arrayContaining(['signup.awaiting_approval', 'signup.approved', 'signup.done']));
    }, 120_000);

    it('reject needs a reason, keeps it, and drops the hash', async () => {
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100010') });
      await backdate(r.body.signupId, 10);
      await h.call('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(runSlug('j')) });
      const row = await signupRow(r.body.signupId);
      expect(row.ownerPasswordHash).not.toBeNull();
      expect((await h.call('POST', API.platform.signups.action(row.id, 'reject'), { token: admin.token, body: {} })).status).toBe(422);
      const ok = await h.call<SignupStatusResponse>('POST', API.platform.signups.action(row.id, 'reject'), { token: admin.token, body: { reason: 'بيانات غير مكتملة' } });
      expect(ok.body.status).toBe('rejected');
      expect(await signupRow(r.body.signupId)).toMatchObject({ status: 'rejected', ownerPasswordHash: null, error: 'بيانات غير مكتملة' });
    });
  });

  describe('the wizard\'s language becomes the owner\'s (signups.lang); the handoff lands on the checklist', () => {
    const origin = (host: string) => ({ 'x-ecms': '1', origin: `http://${host}:4300` });

    /** An instant signup through the handoff: the owner's session on the new center. */
    async function instantOwner(phone: string, slug: string, startLang: 'ar' | 'en', completeLang?: 'ar' | 'en') {
      const e164 = `+2${phone}`;
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody(phone, { lang: startLang }) });
      expect(r.body.mode).toBe('instant');
      expect((await signupRow(r.body.signupId)).lang).toBe(startLang);
      const v = await h.call<SignupVerifyResponse>('POST', API.saas.signup.verify(r.body.signupId), { body: { code: lastCode(e164) } });
      const c = await h.call<SignupStatusResponse>('POST', API.saas.signup.complete(r.body.signupId), {
        body: completeBody(slug, completeLang ? { lang: completeLang } : {}), token: v.body.token,
      });
      expect(c.status).toBe(200);
      const done = await eventually(async () => {
        const s = await h.call<SignupStatusResponse>('GET', API.saas.signup.status(r.body.signupId), { token: v.body.token });
        return s.body.status === 'done' && s.body.handoffUrl ? s.body : null;
      }, 90_000);
      const host = centerHost(slug);
      const ok = await h.call<AuthResponse>('POST', API.saas.handoff, { host, body: { token: decodeURIComponent(done.handoffUrl!.split('#handoff=')[1]!) }, headers: origin(host) });
      expect(ok.status).toBe(200);
      return { auth: ok.body, row: await signupRow(r.body.signupId), host };
    }

    beforeAll(async () => {
      await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('instant in English (no language at complete: the start\'s stays): an English owner, who finds the checklist with nothing done', async () => {
      const { auth, row, host } = await instantOwner('01011100020', runSlug('e'), 'en');
      expect(row.lang).toBe('en');
      expect(auth.user).toMatchObject({ isOwner: true, settings: { lang: 'en' } });
      // the same on every later sign-in (the stored settings, not the handoff's answer)
      const me = await h.call<{ settings: { lang: string } }>('GET', API.auth.me, { host, token: auth.accessToken });
      expect(me.body.settings.lang).toBe('en');
      // where the handoff lands (the owner's home): «ابدأ مركزك في خمس خطوات», 0 of 5
      const ob = await h.call<OnboardingState>('GET', API.onboarding.state, { host, token: auth.accessToken });
      expect(ob.status).toBe(200);
      expect(ob.body).toMatchObject({ visible: true, hiddenBy: null, groupId: null });
      expect(ob.body.steps.map((s) => [s.key, s.done])).toEqual([['logo', false], ['students', false], ['group', false], ['cards', false], ['attendance', false]]);
      // «إخفاء القائمة» over HTTP: hidden from then on
      const hidden = await h.call<OnboardingState>('POST', API.onboarding.dismiss, { host, token: auth.accessToken, body: {} });
      expect(hidden.body).toMatchObject({ visible: false, hiddenBy: 'dismissed' });
      expect((await h.call<OnboardingState>('GET', API.onboarding.state, { host, token: auth.accessToken })).body.visible).toBe(false);
    }, 120_000);

    it('instant, switched to Arabic on «بيانات مركزك» (start en, complete ar): an Arabic owner', async () => {
      const { auth, row } = await instantOwner('01011100021', runSlug('w'), 'en', 'ar');
      expect(row.lang).toBe('ar');
      expect(auth.user.settings.lang).toBe('ar');
    }, 120_000);

    it('assisted in English (complete in English): kept on the signup and its lead; approval makes an English owner', async () => {
      await putSetting('signup', { mode: 'assisted', hourlyCap: 5, dailyCap: 25 }, platformDb());
      const slug = runSlug('n');
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100022') });
      expect((await signupRow(r.body.signupId)).lang).toBe('ar');
      await backdate(r.body.signupId, 10);
      const c = await h.call<SignupStatusResponse>('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(slug, { lang: 'en' }) });
      expect(c.body.status).toBe('awaiting_approval');
      const row = await signupRow(r.body.signupId);
      expect(row.lang).toBe('en');
      const [lead] = await platformDb().select().from(leads).where(eq(leads.signupId, row.id));
      expect(lead!.lang).toBe('en');
      // a bad language is refused like any other bad field
      expect((await h.call('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(slug, { lang: 'fr' }) })).status).toBe(422);
      expect((await h.call('POST', API.platform.signups.action(row.id, 'approve'), { token: admin.token, body: {} })).status).toBe(200);
      await eventually(async () => (await signupRow(r.body.signupId)).status === 'done', 90_000);
      const login = await h.call<AuthResponse>('POST', API.auth.login, { host: centerHost(slug), body: { login: '01011100022', password: 'Owner-pw-2026' } });
      expect(login.status).toBe(200);
      expect(login.body.user).toMatchObject({ isOwner: true, settings: { lang: 'en' } });
      // and the owner finds the checklist on the home page
      const ob = await h.call<OnboardingState>('GET', API.onboarding.state, { host: centerHost(slug), token: login.body.accessToken });
      expect(ob.body.visible).toBe(true);
    }, 120_000);
  });

  it('the slug check: shape, reserved words, a center\'s slug; a suggestion from the name', async () => {
    const check = async (q: string) => (await h.call<SignupSlugCheck>('GET', `${API.saas.signup.slug}?${q}`)).body;
    expect(await check('s=Ab')).toMatchObject({ available: false, problem: 'slug_invalid' });
    expect(await check('s=pricing')).toMatchObject({ available: false, problem: 'slug_reserved' });
    const taken = (await platformDb().select({ slug: tenants.slug }).from(tenants).limit(1))[0]!.slug;
    expect(await check(`s=${taken}`)).toMatchObject({ available: false, problem: 'slug_taken' });
    expect(await check(`name=${encodeURIComponent('مركز النور')}`)).toMatchObject({ slug: 'alnor', available: true });
    expect((await h.call('GET', `${API.saas.signup.slug}?s=abc&id=not-a-uuid`)).status).toBe(404);
  });

  it('the sweep: a verified signup abandoned for 24 h becomes a signup_abandoned lead (marketing consent) and expires', async () => {
    const { SignupService } = await import('../../src/commerce/signup/signup.service.js');
    await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
    const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01011100011') });
    await h.call('POST', API.saas.signup.verify(r.body.signupId), { body: { code: lastCode('+201011100011') } });
    await platformDb().execute(sql`update signups set verified_at = now() - interval '25 hours' where public_id = ${r.body.signupId}::uuid`);
    const res = await h.app.get(SignupService).sweep();
    expect(res.abandonedLeads).toBeGreaterThanOrEqual(1);
    const row = await signupRow(r.body.signupId);
    expect(row.status).toBe('expired');
    const [lead] = await platformDb().select().from(leads).where(and(eq(leads.signupId, row.id), eq(leads.kind, 'signup_abandoned')));
    expect(lead).toBeTruthy();
  });
});
