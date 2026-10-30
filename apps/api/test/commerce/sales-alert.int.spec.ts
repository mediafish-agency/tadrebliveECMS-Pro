/**
 * The new-trial alert to the sales phone (@ecms/shared sales.ts; commerce/signup/sales-alert.ts; integration: the billing
 * harness — a throw-away platform DB, the real SaasBillingModule and the fake mediafish over HTTP): a signup that
 * reaches `done` (SignupService.status → reconcile → markDone, the trigger every path goes through) queues ONE
 * `send_notification` op of the template `sales_new_trial` when the platform setting `sales.trialAlert` is on:
 *  - off (the default) → nothing queued, the signup done;
 *  - on → exactly one op: the sales phone, lang ar, WhatsApp first, the six params as short strings, dedupe
 *    `<tenantId>.sales_new_trial` (asking again queues nothing more); the worker delivers it to mediafish;
 *  - mediafish without the template (`template_not_found`) → the op fails once, the next alerts are not queued (in-app
 *    rule of queueNotification), every signup still done;
 *  - an issuer that throws, or none (billing module not loaded) → the signup still done;
 *  - the setting's validation over HTTP (GET|PUT API.platform.settings('sales')): E.164, an Egyptian number a mobile,
 *    a phone required to switch it on, owner only (settings:platform).
 * Skipped without the local Postgres.
 */
import { startBillingHarness } from '../billing-saas/harness.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, SALES_ALERT_DEFAULT_PHONE, type PlatformSettingDto, type SaasUtm } from '@ecms/shared';
import { hashPassword } from '../../src/auth/password.js';
import { BillingWorker } from '../../src/commerce/billing/billing-worker.js';
import type { SaasInvoiceIssuer } from '../../src/commerce/billing/contracts.js';
import { InvoiceIssuerRef } from '../../src/commerce/lifecycle/subscription-billing.js';
import { OdooService } from '../../src/commerce/odoo/odoo.service.js';
import { getSetting, putSetting } from '../../src/commerce/settings/platform-settings.js';
import { queueSalesTrialAlert, signupSource } from '../../src/commerce/signup/sales-alert.js';
import { SignupService } from '../../src/commerce/signup/signup.service.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, saasBillingOps, signups, tenants } from '../../src/db/platform.schema.js';

const h = await startBillingHarness();

const SALES_PHONE = SALES_ALERT_DEFAULT_PHONE;

/** A signup in `provisioning` whose center is active (as the provisioning callback leaves it). */
async function provisioningSignup(o: { planCode?: string | null; utm?: SaasUtm | null; governorate?: string; ownerName?: string } = {}) {
  const c = await h.center();
  const [t] = await platformDb().select().from(tenants).where(eq(tenants.id, c.tenantId));
  const phone = `+2010${String(c.tenantId).padStart(8, '0')}`;
  const [s] = await platformDb().insert(signups).values({
    publicId: randomUUID(), status: 'provisioning', phoneE164: phone, ownerName: o.ownerName ?? 'أحمد سامي', centerNameAr: t!.nameAr, slug: t!.slug,
    governorate: o.governorate ?? 'giza', studentsRange: '50_150', planCode: o.planCode === undefined ? 'learning' : o.planCode,
    consents: { terms: true, privacy: true, marketing: false }, utm: o.utm === undefined ? { source: 'facebook', content: 'attend-vid15_v3' } : o.utm,
    tenantId: c.tenantId, lang: 'ar',
  }).returning();
  await platformDb().update(tenants).set({ signupId: s!.id }).where(eq(tenants.id, c.tenantId));
  return { signup: s!, tenant: t!, phone };
}

const opsOf = (tenantId: number) => platformDb().select().from(saasBillingOps)
  .where(and(eq(saasBillingOps.kind, 'send_notification'), eq(saasBillingOps.tenantId, tenantId))).orderBy(saasBillingOps.id);
const statusOf = async (publicId: string) => (await h.app.get(SignupService).status(publicId, null)).status;
const signupStatus = async (id: number) => (await platformDb().select({ status: signups.status }).from(signups).where(eq(signups.id, id)))[0]!.status;
const alertOn = (phone: string | null = SALES_PHONE) => putSetting('sales', { trialAlert: { enabled: true, phone } }, platformDb());

describe.skipIf(!h.up)('the new-trial alert to the sales phone (integration)', () => {
  let worker: BillingWorker;
  let issuerRef: InvoiceIssuerRef;

  beforeAll(async () => {
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    issuerRef = h.app.get(InvoiceIssuerRef);
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    issuerRef.override = undefined;
    h.resetOdoo();
    await h.app.get(OdooService).ping(); // a healthy ping with the OTP bridge (queueNotification needs it)
    await putSetting('sales', { trialAlert: { enabled: false, phone: SALES_PHONE } }, platformDb());
  });

  it('is off by default (no row): the signup is done, nothing is queued', async () => {
    await platformDb().execute(sql`delete from platform_settings where key = 'sales'`);
    expect(await getSetting('sales', platformDb())).toEqual({ trialAlert: { enabled: false, phone: '+201125353363' }, activationNudges: { enabled: false } });
    const { signup, tenant } = await provisioningSignup();
    expect(await statusOf(signup.publicId)).toBe('done');
    expect(await opsOf(tenant.id)).toEqual([]);
  });

  it('on: exactly one send_notification op — the template, the sales phone, lang ar, the six params — delivered by the worker', async () => {
    await alertOn();
    const { signup, tenant } = await provisioningSignup();
    expect(await statusOf(signup.publicId)).toBe('done');
    const ops = await opsOf(tenant.id);
    expect(ops).toHaveLength(1);
    expect(ops[0]).toMatchObject({ subjectRef: `${tenant.id}.sales_new_trial`, state: 'pending', environment: 'test' });
    expect(ops[0]!.params).toEqual({
      idempotency_key: ops[0]!.opKey, phone_e164: SALES_PHONE, template_code: 'sales_new_trial', lang: 'ar', prefer: 'whatsapp_first',
      params: {
        center: tenant.nameAr, owner_name: 'أحمد سامي', owner_phone: `010${String(tenant.id).padStart(8, '0')}`, governorate: 'الجيزة',
        plan: 'باقة التعلّم', source: 'facebook / attend-vid15_v3',
      },
    });
    // the worker sends it: mediafish gets one notification with those params
    await worker.drain();
    const sent = h.odoo.fake.notifications.filter((n) => n.templateCode === 'sales_new_trial');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ phone: SALES_PHONE, lang: 'ar', params: expect.objectContaining({ center: tenant.nameAr, source: 'facebook / attend-vid15_v3' }) });
    expect((await opsOf(tenant.id))[0]!.state).toBe('done');
  });

  it('dedupe: asking again for the same center queues nothing more; the next center gets its own', async () => {
    await alertOn();
    const a = await provisioningSignup();
    expect(await statusOf(a.signup.publicId)).toBe('done');
    // a second ask (a retried reconcile, a replayed callback) for the same center
    const issuer = issuerRef.get()!;
    expect(await queueSalesTrialAlert(issuer, a.signup, a.tenant)).toBe('queued');
    expect(await opsOf(a.tenant.id)).toHaveLength(1);
    // asking the status again: the signup is done already, no second alert
    expect(await statusOf(a.signup.publicId)).toBe('done');
    expect(await opsOf(a.tenant.id)).toHaveLength(1);
    const b = await provisioningSignup({ planCode: null, utm: null, governorate: 'alexandria' });
    expect(await statusOf(b.signup.publicId)).toBe('done');
    const [op] = await opsOf(b.tenant.id);
    // no plan preference: the center's subscription plan; no campaign: «مباشر»
    expect(op!.params['params']).toMatchObject({ governorate: 'الإسكندرية', plan: 'الباقة الأساسية', source: 'مباشر' });
  });

  it('an empty phone, a missing billing module or a throwing issuer: nothing queued, the signup done anyway', async () => {
    // a phone is required to switch it on (the schema), so an empty phone only exists switched off
    await expect(putSetting('sales', { trialAlert: { enabled: true, phone: null } }, platformDb())).rejects.toThrow(/invalid value/);
    await alertOn();

    issuerRef.override = null; // SaasBillingModule not loaded
    const none = await provisioningSignup();
    expect(await statusOf(none.signup.publicId)).toBe('done');
    expect(await opsOf(none.tenant.id)).toEqual([]);

    issuerRef.override = { queueNotification: async () => { throw new Error('mediafish exploded'); } } as unknown as SaasInvoiceIssuer;
    const boom = await provisioningSignup();
    expect(await statusOf(boom.signup.publicId)).toBe('done');
    expect(await signupStatus(boom.signup.id)).toBe('done');
    expect(await opsOf(boom.tenant.id)).toEqual([]);

    // a database failure inside the alert's own transaction rolls back that transaction only
    issuerRef.override = {
      queueNotification: async (_r: unknown, tx: { execute: (q: unknown) => Promise<unknown> }) => { await tx.execute(sql`select 1 / 0`); return true; },
    } as unknown as SaasInvoiceIssuer;
    const db = await provisioningSignup();
    expect(await statusOf(db.signup.publicId)).toBe('done');
    expect(await opsOf(db.tenant.id)).toEqual([]);
  });

  it('mediafish without the template: the op fails `template_not_found`; later alerts are not queued; signups still done', async () => {
    await alertOn();
    h.odoo.fake.env.templates = {}; // the module is not upgraded yet: no sales_new_trial
    const first = await provisioningSignup();
    expect(await statusOf(first.signup.publicId)).toBe('done');
    await worker.drain();
    expect((await opsOf(first.tenant.id))[0]).toMatchObject({ state: 'failed', lastError: 'template_not_found' });
    expect(h.odoo.fake.notifications.filter((n) => n.templateCode === 'sales_new_trial')).toEqual([]);

    const next = await provisioningSignup();
    expect(await statusOf(next.signup.publicId)).toBe('done');
    expect(await opsOf(next.tenant.id)).toEqual([]);
    h.odoo.fake.env.templates = null;
  });

  it('mediafish not connected (no healthy ping with the OTP bridge): nothing queued', async () => {
    await alertOn();
    h.odoo.fake.env.otpInstalled = false;
    await h.app.get(OdooService).ping();
    const s = await provisioningSignup();
    expect(await statusOf(s.signup.publicId)).toBe('done');
    expect(await opsOf(s.tenant.id)).toEqual([]);
    h.odoo.fake.env.otpInstalled = true;
  });

  it('the source: utm source / content, the first touch without them, else «مباشر»', () => {
    expect(signupSource({ utm: { source: 'facebook', content: 'wa-img_v3' }, utmFirst: null })).toBe('facebook / wa-img_v3');
    expect(signupSource({ utm: { source: 'google' }, utmFirst: null })).toBe('google');
    expect(signupSource({ utm: null, utmFirst: { source: 'tiktok', landing: '/' } })).toBe('tiktok');
    expect(signupSource({ utm: { medium: 'cpc' }, utmFirst: null })).toBe('مباشر');
    expect(signupSource({ utm: null, utmFirst: null })).toBe('مباشر');
  });

  describe('the setting over HTTP (API.platform.settings(\'sales\'))', () => {
    let owner = '';
    let sales = '';

    beforeAll(async () => {
      owner = (await h.adminToken()).token;
      const [a] = await platformDb().insert(platformAdmins).values({
        email: `sales-${Date.now().toString(36)}@test.local`, name: 'Sales', role: 'sales', passwordHash: await hashPassword('Platform-pw-123'),
      }).returning();
      sales = await h.tokens.signAccess(a!.id, 0, 'platform');
    });

    const put = (value: unknown, version: number, token = owner) => h.call<{ code: string; issues?: { path: string; code: string; message?: string }[] }>(
      'PUT', API.platform.settings('sales'), { token, body: { value, version } });

    it('reads the default; saves a valid value; refuses a bad phone, an Egyptian non-mobile, on without a phone', async () => {
      await platformDb().execute(sql`delete from platform_settings where key = 'sales'`);
      const got = await h.call<PlatformSettingDto<'sales'>>('GET', API.platform.settings('sales'), { token: owner });
      expect(got.status).toBe(200);
      expect(got.body).toMatchObject({ key: 'sales', value: { trialAlert: { enabled: false, phone: '+201125353363' } }, version: 0 });

      for (const phone of ['01125353363', '+20112535336', '+20212345678', '201125353363', '+0123456789', 'x'.repeat(10)]) {
        const r = await put({ trialAlert: { enabled: true, phone } }, 0);
        expect(r.status, phone).toBe(422);
        expect(r.body.code, phone).toBe('validation');
      }
      const noPhone = await put({ trialAlert: { enabled: true, phone: null } }, 0);
      expect(noPhone.status).toBe(422);
      expect(noPhone.body.issues?.map((i) => i.path)).toContain('value.trialAlert.phone');

      const ok = await put({ trialAlert: { enabled: true, phone: '+201001234567' } }, 0);
      expect(ok.status).toBe(200);
      expect(await getSetting('sales', platformDb())).toEqual({ trialAlert: { enabled: true, phone: '+201001234567' }, activationNudges: { enabled: false } });
      // a mobile abroad is E.164 too; off with no phone is fine
      expect((await put({ trialAlert: { enabled: true, phone: '+966501234567' } }, 1)).status).toBe(200);
      expect((await put({ trialAlert: { enabled: false, phone: null } }, 2)).status).toBe(200);
    });

    it('owner only: the sales role may not read or write it', async () => {
      expect((await h.call('GET', API.platform.settings('sales'), { token: sales })).status).toBe(403);
      expect((await put({ trialAlert: { enabled: false, phone: SALES_PHONE } }, 3, sales)).status).toBe(403);
    });
  });
});
