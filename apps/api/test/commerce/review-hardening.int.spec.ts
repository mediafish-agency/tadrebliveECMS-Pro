/**
 * Hardening found by the adversarial review of A1 (integration: throw-away platform DB; center rows only, no center
 * database is provisioned here; the fake Odoo over HTTP):
 *  - collect: no query string or fragment ever reaches GA4 / Meta (page = path, referrer = origin + path), and the
 *    visitor's `ecms_consent` cookie must hold the consent the body claims (Meta: marketing in both);
 *  - signup start keeps the analytics cid only with the stored analytics consent;
 *  - the public POSTs refuse a cross-site (or opaque) Origin: a page elsewhere cannot make its visitors' browsers send
 *    find-center codes to owner phones or start signups;
 *  - a forced state that reduces access is refused while billing is off (§4.2 rule 6); widening is always possible;
 *  - a complete racing an instant start (the code still on its way) leaves an assisted request, never an OTP signup
 *    holding a password hash;
 *  - the sweep settles a signup left in provisioning without its center;
 *  - visitor actions are audited without the visitor's raw ip;
 *  - DB-counted signup start limits (per ip) survive a restart; an exhausted signup budget falls back to assisted.
 */
import { PLATFORM, freshIp, startHarness } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, DEFAULT_PLATFORM_SETTINGS, addDays, cairoToday, type SignupStartResponse } from '@ecms/shared';
import { AnalyticsRelay } from '../../src/commerce/analytics/relay.js';
import { issueFormToken } from '../../src/commerce/common/form-guard.js';
import { ipHash } from '../../src/commerce/common/keys.js';
import { saveOdooCredentials } from '../../src/commerce/odoo/credentials.js';
import { setOdooClientOptionsForTests } from '../../src/commerce/odoo/odoo.service.js';
import { setOtpDeliveryModeForTests } from '../../src/commerce/otp/otp-delivery.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';
import { writePlatformSecret } from '../../src/commerce/settings/secrets.js';
import { SignupService } from '../../src/commerce/signup/signup.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { otpChallenges, platformAudit, saasPlans, saasSubscriptions, signups, tenants } from '../../src/db/platform.schema.js';
import { startFakeOdooServer } from '../fakes/fake-odoo-server.js';

const h = await startHarness();
const odoo = await startFakeOdooServer(0);
const PK = `pk_ecms_${'ef56'.repeat(8)}`;
const SAME_SITE = `http://${PLATFORM}:4300`;
const CONSENT_ALL = 'ecms_consent=v1.11.1791000000';
const CONSENT_ANALYTICS = 'ecms_consent=v1.10.1791000000';

const formToken = () => issueFormToken(new Date(Date.now() - 10_000));
const startBody = (phone: string, extra: Record<string, unknown> = {}) => ({
  ownerName: 'منى عادل', phone, consents: { terms: true, privacy: true, marketing: false }, lang: 'ar', formToken: formToken(), cid: 'cid.review1234', ...extra,
});
const completeBody = (slug: string) => ({ centerNameAr: 'مركز المراجعة', slug, governorate: 'cairo', studentsRange: '50_150', password: 'Owner-pw-2026' });
const signupOf = async (publicId: string) => (await platformDb().select().from(signups).where(eq(signups.publicId, publicId)))[0]!;
const fault = (body: Record<string, unknown>) => fetch(`${odoo.url.replace(/\/ecms\/api\/v1$/, '')}/__faults`, {
  method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
});

describe.skipIf(!h.up)('review hardening (integration)', () => {
  let admin: { id: number; token: string };
  let center = 0;
  let planId = 0;

  beforeAll(async () => {
    admin = await h.adminToken();
    setOtpDeliveryModeForTests('odoo');
    setOdooClientOptionsForTests({ url: odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000 });
    await saveOdooCredentials({ publicKey: PK, secret: 'fake-odoo-secret-value-0123456789', callbackSecret: null }, platformDb());
    const [plan] = await platformDb().select().from(saasPlans).where(eq(saasPlans.code, 'standard'));
    planId = plan!.id;
    const [row] = await platformDb().insert(tenants).values({ slug: 'a1review', nameAr: 'مركز المراجعة', status: 'active', dbName: 'ecms_t_a1_review_1', ownerPhone: '+201077700001' })
      .returning({ id: tenants.id });
    center = row!.id;
    await platformDb().insert(saasSubscriptions).values({ tenantId: center, planId, billingMode: 'invoice', state: 'past_due', trialEndsAt: addDays(cairoToday(), -5), graceEndsAt: addDays(cairoToday(), -2) });
  });

  afterAll(async () => {
    setOtpDeliveryModeForTests(null);
    setOdooClientOptionsForTests(null);
    await new Promise<void>((r) => odoo.server.close(() => r()));
    await h.dropAll();
  }, 120_000);

  describe('collect', () => {
    let sent: { url: string; body: Record<string, unknown> }[] = [];
    let relay: AnalyticsRelay;

    beforeAll(async () => {
      await putSetting('analytics', { ...DEFAULT_PLATFORM_SETTINGS.analytics, ga4Id: 'G-REVIEW123', pixelId: '1234567890', ga4Enabled: true, metaEnabled: true }, platformDb());
      await writePlatformSecret('ga4.api_secret', 'ga4-secret-value', platformDb());
      await writePlatformSecret('meta.capi_token', 'meta-token-value', platformDb());
      relay = h.app.get(AnalyticsRelay);
      relay.reloadConfig();
      relay.fetchImpl = async (url, init) => {
        sent.push({ url: String(url), body: JSON.parse(String(init?.body)) as Record<string, unknown> });
        return new Response(null, { status: 204 });
      };
    });

    const collect = async (cookie: string | null, consent = { version: 1, analytics: true, marketing: true }) => {
      sent = [];
      const r = await h.call('POST', API.publicSite.collect, {
        headers: cookie ? { cookie } : {},
        body: { event: 'page_view', page: '/help?q=01012345678&email=a@b.c#top', referrer: 'https://mail.example/inbox?email=victim@x.com#m', consent, cid: 'cid.review1' },
      });
      expect(r.status).toBe(204);
      await relay.idle();
      return sent;
    };

    it('no query string or fragment reaches GA4 or Meta', async () => {
      const out = await collect(CONSENT_ALL);
      expect(out.map((s) => s.url.split('?')[0])).toEqual(['https://www.google-analytics.com/mp/collect', 'https://graph.facebook.com/v26.0/1234567890/events']);
      const text = JSON.stringify(out.map((s) => s.body));
      expect(text).not.toContain('01012345678');
      expect(text).not.toContain('victim');
      expect(text).not.toContain('#');
      const params = (out[0]!.body['events'] as { params: Record<string, unknown> }[])[0]!.params;
      expect(params).toMatchObject({ page_location: 'http://ecms.localhost:4300/help', page_referrer: 'https://mail.example/inbox' });
      // a referrer that is not an http(s) URL is dropped
      sent = [];
      await h.call('POST', API.publicSite.collect, { headers: { cookie: CONSENT_ALL }, body: {
        event: 'page_view', page: '/', referrer: 'javascript:alert(1)', consent: { version: 1, analytics: true, marketing: false }, cid: 'cid.review1',
      } });
      await relay.idle();
      expect((sent[0]!.body['events'] as { params: Record<string, unknown> }[])[0]!.params['page_referrer']).toBeUndefined();
    });

    it('the stored consent decides: no cookie → nothing; analytics only → GA4, never Meta; marketing only → Meta, never GA4', async () => {
      expect(await collect(null)).toEqual([]);
      expect((await collect('ecms_consent=v1.01.1791000000')).map((s) => s.url.split('?')[0])).toEqual(['https://graph.facebook.com/v26.0/1234567890/events']);
      expect(await collect('ecms_consent=garbage')).toEqual([]);
      expect((await collect(CONSENT_ANALYTICS)).map((s) => s.url.split('?')[0])).toEqual(['https://www.google-analytics.com/mp/collect']);
      // the body's own refusal still wins over the cookie
      expect(await collect(CONSENT_ALL, { version: 1, analytics: false, marketing: false })).toEqual([]);
    });
  });

  describe('signup and find-center', () => {
    beforeAll(async () => {
      await putSetting('signup', { mode: 'assisted', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('the signup keeps the analytics cid only with the stored analytics consent', async () => {
      const none = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700010') });
      expect(none.status).toBe(200);
      expect((await signupOf(none.body.signupId)).cid).toBeNull();
      const marketingOnly = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700011'), headers: { cookie: 'ecms_consent=v1.01.1791000000' } });
      expect((await signupOf(marketingOnly.body.signupId)).cid).toBeNull();
      const ok = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700012'), headers: { cookie: CONSENT_ANALYTICS } });
      expect((await signupOf(ok.body.signupId)).cid).toBe('cid.review1234');
    });

    it('a cross-site or opaque Origin is refused before anything is stored or sent', async () => {
      setOtpDeliveryModeForTests('log');
      const before = (await platformDb().select({ id: otpChallenges.id }).from(otpChallenges)).length;
      for (const origin of ['https://evil.example', 'null', 'http://a1review.ecms.localhost:4300']) {
        const fc = await h.call<{ code: string; details: { reason: string } }>('POST', API.saas.findCenter.start, { body: { phone: '01077700001', lang: 'ar' }, headers: { origin } });
        expect(fc.status).toBe(422);
        expect(fc.body).toMatchObject({ code: 'form_rejected', details: { reason: 'origin' } });
        // the urlencoded form a page elsewhere would post
        expect((await h.call('POST', API.saas.findCenter.start, { form: { phone: '01077700001' }, headers: { origin } })).status).toBe(422);
        expect((await h.call('POST', API.saas.findCenter.verify, { body: { challengeId: '00000000-0000-4000-8000-000000000000', code: '123456' }, headers: { origin } })).status).toBe(422);
        expect((await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01077700013'), headers: { origin } })).body.code).toBe('form_rejected');
      }
      expect((await platformDb().select({ id: otpChallenges.id }).from(otpChallenges)).length).toBe(before);
      expect((await platformDb().select().from(signups).where(eq(signups.phoneE164, '+201077700013'))).length).toBe(0);
      // the platform's own pages (any port) and clients without an Origin go through
      expect((await h.call('POST', API.saas.findCenter.start, { body: { phone: '01077700001', lang: 'ar' }, headers: { origin: SAME_SITE } })).status).toBe(200);
      expect((await h.call('POST', API.saas.findCenter.start, { body: { phone: '01077700002', lang: 'ar' } })).status).toBe(200);
      setOtpDeliveryModeForTests('odoo');
    });

    it('OTP brute force: 5 wrong codes lock the code (even the right one is refused); only a new send unlocks', async () => {
      await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
      const e164 = '+201077700070';
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700070') });
      expect(r.body.mode).toBe('instant');
      const code = () => [...odoo.fake.deliveries].reverse().find((d) => d.phone === e164)!.code;
      const wrong = () => (code() === '000000' ? '000001' : '000000');
      for (let i = 4; i >= 1; i--) {
        const bad = await h.call<{ code: string; details: { attemptsLeft: number } }>('POST', API.saas.signup.verify(r.body.signupId), { body: { code: wrong() } });
        expect(bad.body).toMatchObject({ code: 'otp_invalid', details: { attemptsLeft: i } });
      }
      expect((await h.call<{ code: string }>('POST', API.saas.signup.verify(r.body.signupId), { body: { code: wrong() } })).body.code).toBe('otp_attempts_exceeded');
      const right = await h.call<{ code: string }>('POST', API.saas.signup.verify(r.body.signupId), { body: { code: code() } });
      expect(right.status).toBe(429);
      expect(right.body.code).toBe('otp_attempts_exceeded');
      // a resend (after the cooldown) is a new code with 5 new attempts; the phone limits bound the total
      await platformDb().update(otpChallenges).set({ lastSentAt: new Date(Date.now() - 61_000) }).where(eq(otpChallenges.id, r.body.signupId));
      expect((await h.call('POST', API.saas.signup.resend(r.body.signupId), { body: {} })).status).toBe(200);
      expect((await h.call('POST', API.saas.signup.verify(r.body.signupId), { body: { code: code() } })).status).toBe(200);
      await putSetting('signup', { mode: 'assisted', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('signup start limits are counted in the DB per ip (they survive a restart)', async () => {
      const ip = freshIp();
      const ih = ipHash(ip)!;
      await platformDb().insert(signups).values(Array.from({ length: 10 }, (_, i) => ({
        publicId: crypto.randomUUID(), status: 'expired' as const, phoneE164: `+20107770${String(100 + i)}`, consents: { terms: true, privacy: true, marketing: false }, ipHash: ih,
      })));
      const r = await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01077700020'), ip });
      expect(r.status).toBe(429);
      expect(r.body.code).toBe('signup_rate_limited');
      await h.restart();
      expect((await h.call<{ code: string }>('POST', API.saas.signup.start, { body: startBody('01077700020'), ip })).body.code).toBe('signup_rate_limited');
      // another address is not limited
      expect((await h.call('POST', API.saas.signup.start, { body: startBody('01077700020') })).status).toBe(200);
    });

    it('an exhausted signup budget falls back to assisted (no code sent)', async () => {
      await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
      await putSetting('otp', { ...DEFAULT_PLATFORM_SETTINGS.otp, budgets: { ...DEFAULT_PLATFORM_SETTINGS.otp.budgets, signup: 0 } }, platformDb());
      const sent = odoo.fake.deliveries.length;
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700030') });
      expect(r.body).toMatchObject({ mode: 'assisted', otp: null });
      expect(odoo.fake.deliveries.length).toBe(sent);
      await putSetting('otp', DEFAULT_PLATFORM_SETTINGS.otp, platformDb());
      await putSetting('signup', { mode: 'assisted', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('a complete racing an instant start leaves an assisted request (never an OTP signup holding a password hash)', async () => {
      await putSetting('signup', { mode: 'instant', hourlyCap: 50, dailyCap: 100 }, platformDb());
      // hold the send_otp answer (Odoo acted; the first answer is lost, the same key is replayed)
      await fault({ callname: 'send_otp', kind: 'timeout', delayMs: 1500, applied: true, times: 1 });
      const startP = h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700040') });
      const row = await (async () => {
        for (let i = 0; i < 50; i++) {
          const [s] = await platformDb().select().from(signups).where(eq(signups.phoneE164, '+201077700040'));
          if (s) return s;
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error('no signup row');
      })();
      await platformDb().execute(sql`update signups set created_at = created_at - interval '10 seconds' where id = ${row.id}`);
      const c = await h.call<{ status: string }>('POST', API.saas.signup.complete(row.publicId), { body: completeBody(`a1race${Date.now().toString(36)}`) });
      expect(c.status).toBe(200);
      expect(c.body.status).toBe('awaiting_approval');
      const s = await startP;
      expect(s.status).toBe(200);
      expect(s.body).toMatchObject({ mode: 'assisted', otp: null });
      expect(await signupOf(row.publicId)).toMatchObject({ status: 'awaiting_approval' });
      await putSetting('signup', { mode: 'assisted', hourlyCap: 50, dailyCap: 100 }, platformDb());
    });

    it('visitor actions are audited without the visitor\'s raw ip', async () => {
      const r = await h.call<SignupStartResponse>('POST', API.saas.signup.start, { body: startBody('01077700050') });
      await platformDb().execute(sql`update signups set created_at = created_at - interval '10 seconds' where public_id = ${r.body.signupId}::uuid`);
      const c = await h.call('POST', API.saas.signup.complete(r.body.signupId), { body: completeBody(`a1aud${Date.now().toString(36)}`) });
      expect(c.status).toBe(200);
      const id = (await signupOf(r.body.signupId)).id;
      const rows = await platformDb().select().from(platformAudit).where(and(eq(platformAudit.action, 'signup.awaiting_approval'), sql`(${platformAudit.details}->>'signupId')::int = ${id}`));
      expect(rows).toHaveLength(1);
      expect(rows[0]!.ip).toBeNull();
    });

    it('the sweep settles a signup left in provisioning without its center', async () => {
      const old = new Date(Date.now() - 11 * 60_000);
      const [lost, linked, fresh] = await platformDb().insert(signups).values([
        { publicId: crypto.randomUUID(), status: 'provisioning', phoneE164: '+201077700060', consents: { terms: true, privacy: true, marketing: false }, slug: 'a1orphan', ownerPasswordHash: 'scrypt$x', updatedAt: old },
        { publicId: crypto.randomUUID(), status: 'provisioning', phoneE164: '+201077700061', consents: { terms: true, privacy: true, marketing: false }, slug: 'a1linked', updatedAt: old },
        { publicId: crypto.randomUUID(), status: 'provisioning', phoneE164: '+201077700062', consents: { terms: true, privacy: true, marketing: false }, slug: 'a1fresh' },
      ]).returning();
      const [t] = await platformDb().insert(tenants).values({ slug: 'a1linked', nameAr: 'مركز', status: 'active', dbName: 'ecms_t_a1_linked_1', ownerPhone: '+201077700061', source: 'signup', signupId: linked!.id })
        .returning({ id: tenants.id });
      await h.app.get(SignupService).sweep();
      expect(await signupOf(lost!.publicId)).toMatchObject({ status: 'failed', ownerPasswordHash: null, tenantId: null });
      expect(await signupOf(linked!.publicId)).toMatchObject({ status: 'done', tenantId: t!.id });
      // a provisioning that just started is left alone
      expect(await signupOf(fresh!.publicId)).toMatchObject({ status: 'provisioning' });
      // the failed one no longer holds its slug
      expect((await h.call<{ available: boolean }>('GET', `${API.saas.signup.slug}?s=a1orphan`)).body.available).toBe(true);
    });
  });

  describe('force-state while billing is off', () => {
    const force = (state: string) => h.call<{ code: string; details: { why: string }; subscription: { state: string } }>(
      'POST', API.platform.subscriptions.action(center, 'force-state'), { token: admin.token, body: { reason: 'review', state } });
    const access = async () => (await platformDb().select({ access: tenants.access }).from(tenants).where(eq(tenants.id, center)))[0]!.access;

    it('a state that reduces access is refused; a widening one is not', async () => {
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
      for (const state of ['read_only', 'locked', 'cancelled', 'ended']) {
        const r = await force(state);
        expect(r.status).toBe(409);
        expect(r.body).toMatchObject({ code: 'subscription_override_invalid', details: { why: 'billing_off' } });
      }
      expect(await access()).toBe('full');
      expect((await force('active')).body.subscription.state).toBe('active');
      // once billing is on, an admin may restrict (and lift it again even after billing is switched off)
      await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
      expect((await force('read_only')).body.subscription.state).toBe('read_only');
      expect(await access()).toBe('read_only');
      await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
      expect((await force('past_due')).body.subscription.state).toBe('past_due');
      expect(await access()).toBe('full');
    });
  });
});
