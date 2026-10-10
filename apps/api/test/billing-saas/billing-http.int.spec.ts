/**
 * The billing routes over HTTP (the app is created with `{ rawBody: true }`, harness.ts): a real center database and
 * owner for the center host routes (API.saas.subscriptionBilling.* except cancel — owner-only, @BillingAccess), the
 * console routes (API.platform.billing.* — @PlatformApi + @Can: reads `saas-invoice:read`, actions / issue
 * `saas-invoice:manage`, readiness `integrations:test`; every action needs a reason and is audited; no answer carries a
 * pay or PDF link), and the `billing` setting's write rule (testTenantIds owner-only; `enabled: true` in production only
 * with the readiness checklist passing).
 */
import { startBillingHarness } from './harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday,
  type SaasAdminInvoiceActionResponse, type SaasAgingReport, type SaasBillingDetails, type SaasBillingReadiness, type SaasCenterBillingView,
  type SaasCheckoutResponse, type SaasInvoiceAdminDetail, type SaasInvoiceRefreshResponse, type SaasPayResponse, type SaasReconciliationReport,
  type SaasRevenueReport,
} from '@ecms/shared';
import { purgeBillingTables } from '../../src/commerce/billing/billing-retention.js';
import { BillingWorker } from '../../src/commerce/billing/billing-worker.js';
import { hashPassword } from '../../src/auth/password.js';
import { platformDb } from '../../src/db/platform-db.js';
import { platformAdmins, platformAudit, saasBillingOps, saasInvoices, subscriptionEvents } from '../../src/db/platform.schema.js';
import { setBillingRuleProductionForTests } from '../../src/platform/settings/billing-rule.js';
import { putSetting } from '../../src/commerce/settings/platform-settings.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour Center', phone: '01012345678', email: 'owner@example.com', taxId: '123-456-789', nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar',
};

describe.skipIf(!h.up)('billing routes (HTTP)', () => {
  let center: Awaited<ReturnType<typeof h.provisionCenter>>;
  let admin: { id: number; token: string };
  let supportToken = '';
  let salesToken = '';
  let invoiceRef = '';
  let invoiceId = 0;

  beforeAll(async () => {
    h.app.get(BillingWorker).autoWake = false;
    await h.prices();
    await h.enableBilling();
    admin = await h.adminToken();
    const mk = async (role: 'support' | 'sales') => {
      const [a] = await platformDb().insert(platformAdmins).values({
        email: `b1-${role}-${Date.now().toString(36)}@test.local`, name: `B1 ${role}`, role, passwordHash: await hashPassword('Platform-pw-123'),
      }).returning();
      return h.tokens.signAccess(a!.id, 0, 'platform');
    };
    supportToken = await mk('support');
    salesToken = await mk('sales');
    center = await h.provisionCenter('01033300001');
  }, 120_000);

  afterAll(async () => {
    setBillingRuleProductionForTests(null);
    await h.dropAll();
  }, 120_000);

  it('the center page: owner only; checkout needs billing details first', async () => {
    const anon = await h.call('GET', API.saas.subscriptionBilling.view, { host: center.host });
    expect(anon.status).toBe(401);
    const staff = await h.call<{ code: string }>('GET', API.saas.subscriptionBilling.view, { host: center.host, token: center.staffToken });
    expect(staff.status).toBe(403);
    expect(staff.body.code).toBe('owner_only');
    const v = await h.call<SaasCenterBillingView>('GET', API.saas.subscriptionBilling.view, { host: center.host, token: center.ownerToken });
    expect(v.status).toBe(200);
    expect(v.body).toMatchObject({
      environment: 'test', details: null, openInvoice: null, invoices: [],
      checkout: { available: false, blockedBy: 'details_required', periods: [{ period: 'month', amountGross: 1140 }, { period: 'year', amountGross: 11400 }], periodStart: addDays(cairoToday(), 14) }, // trial_ends_at (R1-F6)
    });
    const blocked = await h.call<{ code: string }>('POST', API.saas.subscriptionBilling.checkout, { host: center.host, token: center.ownerToken, body: { period: 'month' } });
    expect(blocked.status).toBe(422);
    expect(blocked.body.code).toBe('details_required');
    // not a center route on the platform host
    expect((await h.call('GET', API.saas.subscriptionBilling.view, { token: center.ownerToken })).status).toBeGreaterThanOrEqual(400);
  });

  it('«بيانات الفاتورة»: validated, stored per environment, queued to Odoo (upsert_customer)', async () => {
    const bad = await h.call<{ code: string }>('PUT', API.saas.subscriptionBilling.details, {
      host: center.host, token: center.ownerToken, body: { ...details, phone: '12345', nationalId: '123' },
    });
    expect(bad.status).toBe(422);
    const ok = await h.call<SaasBillingDetails>('PUT', API.saas.subscriptionBilling.details, { host: center.host, token: center.ownerToken, body: details });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ legalName: 'مركز النور التعليمي', phone: '+201012345678', taxId: '123-456-789', syncedAt: null, syncFailed: false, lang: 'ar' });
    const ops = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, center.tenantId), eq(saasBillingOps.kind, 'upsert_customer')));
    expect(ops).toHaveLength(1);
    expect(ops[0]!.params).toMatchObject({ ecms_ref: `ecms:test-b1:test:${center.tenantId}`, phone_e164: '+201012345678', vat: '123-456-789' });
    // the same data again: the same key, no second op
    await h.call('PUT', API.saas.subscriptionBilling.details, { host: center.host, token: center.ownerToken, body: details });
    expect(await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, center.tenantId), eq(saasBillingOps.kind, 'upsert_customer')))).toHaveLength(1);
  });

  it('«الاشتراك الآن» → the pay link; «الدفع الآن»; «تحديث حالة الدفع»; no pending reference to cancel', async () => {
    const r = await h.call<SaasCheckoutResponse>('POST', API.saas.subscriptionBilling.checkout, { host: center.host, token: center.ownerToken, body: { period: 'month' } });
    expect(r.status).toBe(200);
    expect(r.body.payUrl).toMatch(/\/ecms\/pay\/\d+\?access_token=/);
    expect(r.body.invoice).toMatchObject({ state: 'open', kind: 'initial', payable: true, amountGross: 1140 });
    invoiceRef = r.body.invoice.ref;
    invoiceId = (await platformDb().select().from(saasInvoices).where(eq(saasInvoices.ref, invoiceRef)))[0]!.id;
    const bad = await h.call<{ code: string }>('POST', API.saas.subscriptionBilling.checkout, { host: center.host, token: center.ownerToken, body: { period: 'week' } });
    expect(bad.status).toBe(422);

    const pay = await h.call<SaasPayResponse>('POST', API.saas.subscriptionBilling.pay(invoiceRef), { host: center.host, token: center.ownerToken });
    expect(pay.status).toBe(200);
    expect(pay.body.payUrl).toBe(r.body.payUrl);
    expect((await h.call('POST', API.saas.subscriptionBilling.pay('not-a-uuid'), { host: center.host, token: center.ownerToken })).status).toBe(404);
    expect((await h.call('POST', API.saas.subscriptionBilling.pay('00000000-0000-4000-8000-000000000000'), { host: center.host, token: center.ownerToken })).status).toBe(404);
    expect((await h.call('POST', API.saas.subscriptionBilling.pay(invoiceRef), { host: center.host, token: center.staffToken })).status).toBe(403);

    const none = await h.call<{ code: string }>('POST', API.saas.subscriptionBilling.cancelReference(invoiceRef), { host: center.host, token: center.ownerToken });
    expect(none.status).toBe(409);
    expect(none.body.code).toBe('no_pending_reference');

    h.odoo.fake.pay(invoiceRef, { method: 'card' });
    await h.odoo.fake.settle();
    const ref = await h.call<SaasInvoiceRefreshResponse>('POST', API.saas.subscriptionBilling.refresh(invoiceRef), { host: center.host, token: center.ownerToken });
    expect(ref.status).toBe(200);
    expect(ref.body.invoice).toMatchObject({ state: 'paid', payable: false });
    expect(ref.body.subscription).toMatchObject({ state: 'active' }); // the stub sink (B3 not merged)
    const v = await h.call<SaasCenterBillingView>('GET', API.saas.subscriptionBilling.view, { host: center.host, token: center.ownerToken });
    expect(v.body.invoices.map((i) => [i.ref, i.state])).toEqual([[invoiceRef, 'paid']]);
    expect(v.body.invoices[0]!.pdfUrl).toMatch(/report_type=pdf/); // the owner's PDF
    expect(JSON.stringify(v.body)).not.toContain('/ecms/pay/'); // never the pay link in a view
  }, 60_000);

  it('the console: invoice detail (no links with a token), roles, reasons, actions audited', async () => {
    const d = await h.call<SaasInvoiceAdminDetail>('GET', API.platform.billing.invoice(invoiceId), { token: admin.token });
    expect(d.status).toBe(200);
    expect(d.body.invoice).toMatchObject({ id: invoiceId, tenantId: center.tenantId, state: 'paid', environment: 'test', odooUrl: expect.stringMatching(/\/odoo\/account\.move\/\d+$/) });
    expect(d.body.payments).toEqual([expect.objectContaining({ amount: 1140, method: 'card' })]);
    expect(JSON.stringify(d.body)).not.toMatch(/access_token/);
    expect((await h.call('GET', API.platform.billing.invoice(invoiceId), { token: supportToken })).status).toBe(200);
    expect((await h.call('GET', API.platform.billing.invoice(invoiceId), { token: salesToken })).status).toBe(403);
    expect((await h.call('GET', API.platform.billing.invoice(999_999), { token: admin.token })).status).toBe(404);
    // actions: manage only, a reason required
    expect((await h.call('POST', API.platform.billing.invoiceAction(invoiceId, 'resync'), { token: supportToken, body: { reason: 'x' } })).status).toBe(403);
    const noReason = await h.call<{ code: string }>('POST', API.platform.billing.invoiceAction(invoiceId, 'resync'), { token: admin.token, body: { reason: ' ' } });
    expect(noReason.status).toBe(422);
    expect(noReason.body.code).toBe('billing_reason_required');
    const rs = await h.call<SaasAdminInvoiceActionResponse>('POST', API.platform.billing.invoiceAction(invoiceId, 'resync'), { token: admin.token, body: { reason: 'تحقق من الحالة' } });
    expect(rs.status).toBe(200);
    expect(rs.body.queued).toBe(true);
    const [audit] = await platformDb().select().from(platformAudit).where(eq(platformAudit.action, 'billing.invoice.resync'));
    expect(audit).toMatchObject({ tenantId: center.tenantId, adminId: admin.id, details: expect.objectContaining({ reason: 'تحقق من الحالة' }) });
    const tl = await platformDb().select().from(subscriptionEvents).where(and(eq(subscriptionEvents.tenantId, center.tenantId), eq(subscriptionEvents.kind, 'admin_override')));
    expect(tl.some((e) => (e.details as { action?: string }).action === 'invoice.resync')).toBe(true);
    // a paid invoice cannot be cancelled; a credit amount is checked
    const cancel = await h.call<{ code: string }>('POST', API.platform.billing.invoiceAction(invoiceId, 'cancel'), { token: admin.token, body: { reason: 'x' } });
    expect(cancel.status).toBe(409);
    const credit = await h.call<{ code: string }>('POST', API.platform.billing.invoiceAction(invoiceId, 'credit'), { token: admin.token, body: { reason: 'x', amount: 0.001 } });
    expect(credit.status).toBe(422);
    expect(credit.body.code).toBe('credit_amount_invalid');
    const unknown = await h.call('POST', `/api/platform/billing/invoices/${invoiceId}/delete`, { token: admin.token, body: { reason: 'x' } });
    expect(unknown.status).toBe(404);
  }, 60_000);

  it('console reports: revenue (collected, VAT, net), AR aging, reconciliation, readiness', async () => {
    const rev = await h.call<SaasRevenueReport>('GET', `${API.platform.billing.revenue}?from=${cairoToday().slice(0, 7)}&to=${cairoToday().slice(0, 7)}`, { token: admin.token });
    expect(rev.status).toBe(200);
    expect(rev.body.rows[0]).toMatchObject({ invoiceCount: 1, invoicedGross: 1140, collectedGross: 1140, collectedNet: 1000, collectedVat: 140, paidCount: 1 });
    const ag = await h.call<SaasAgingReport>('GET', API.platform.billing.aging, { token: admin.token });
    expect(ag.status).toBe(200);
    expect(ag.body.buckets.map((b) => b.bucket)).toEqual(['current', '1_30', '31_60', '61_90', '90_plus']);
    const rec = await h.call<SaasReconciliationReport>('GET', `${API.platform.billing.reconciliation}?days=7`, { token: admin.token });
    expect(rec.status).toBe(200);
    expect(rec.body).toMatchObject({ environment: 'test', cleanDays: 0, lastRunAt: null });
    const ready = await h.call<SaasBillingReadiness>('GET', API.platform.billing.readiness, { token: admin.token });
    expect(ready.status).toBe(200);
    const item = (k: string) => ready.body.items.find((i) => i.key === k);
    expect(item('credentials')?.ok).toBe(true);
    expect(item('callback_secret')?.ok).toBe(true);
    expect(item('billing_addon')?.ok).toBe(true);
    expect(item('prices_set')?.ok).toBe(true);
    expect(item('callback_seen')).toMatchObject({ ok: true, required: false });
    expect(item('totp_enrolled')).toMatchObject({ ok: false, required: true }); // nobody enrolled TOTP (A4)
    expect(ready.body.ready).toBe(false);
    expect((await h.call('GET', API.platform.billing.readiness, { token: supportToken })).status).toBe(403);
  }, 60_000);

  it('the console issues an invoice (manual) through the same issuer; a founding center is refused', async () => {
    const c = await h.center({ state: 'past_due', currentPeriodEnd: addDays(cairoToday(), -3) });
    await h.call('PUT', API.saas.subscriptionBilling.details, { host: center.host, token: center.ownerToken, body: details }); // unrelated center: no effect on c
    const noDetails = await h.call<{ code: string }>('POST', API.platform.billing.issue(c.tenantId), { token: admin.token, body: { kind: 'manual', period: 'month', reason: 'تسوية' } });
    // the owner's phone on the tenant row is enough to make the invoice out
    expect(noDetails.status).toBe(200);
    expect((noDetails.body as unknown as SaasAdminInvoiceActionResponse).invoice).toMatchObject({ kind: 'manual', state: 'open', periodStart: addDays(cairoToday(), -2) });
    const f = await h.center({ free: true });
    const refused = await h.call<{ code: string; details: { blockedBy: string } }>('POST', API.platform.billing.issue(f.tenantId), { token: admin.token, body: { kind: 'manual', period: 'month', reason: 'x' } });
    expect(refused.status).toBe(409);
    expect(refused.body.details.blockedBy).toBe('founding');
  }, 60_000);

  it('retention: the call log after 90 days; a finished customer upsert loses its personal data after 30 days; invoices stay', async () => {
    await platformDb().execute(sql`update billing_calls set at = now() - interval '91 days' where id = (select min(id) from billing_calls)`);
    await platformDb().execute(sql`update billing_ops set updated_at = now() - interval '31 days' where kind = 'upsert_customer' and state = 'done' and tenant_id = ${center.tenantId}`);
    const invoicesBefore = (await platformDb().select().from(saasInvoices)).length;
    const r = await purgeBillingTables();
    expect(r.calls).toBe(1);
    expect(r.scrubbed).toBeGreaterThanOrEqual(1);
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, center.tenantId), eq(saasBillingOps.kind, 'upsert_customer')));
    expect(op!.params).toEqual({ idempotency_key: op!.opKey, scrubbed: true });
    expect((await platformDb().select().from(saasInvoices)).length).toBe(invoicesBefore);
    expect((await purgeBillingTables()).scrubbed).toBe(0); // once
  });

  it('the billing setting: testTenantIds owner-only; enabling in production needs «جاهزية الفوترة»', async () => {
    await putSetting('billing', { enabled: false, testTenantIds: [] }, platformDb());
    const get = async () => (await h.call<{ version: number }>('GET', API.platform.settings('billing'), { token: admin.token })).body.version;
    setBillingRuleProductionForTests(true);
    const enable = await h.call<{ code: string; details: { failed: string[] } }>('PUT', API.platform.settings('billing'), {
      token: admin.token, body: { value: { enabled: true, testTenantIds: [] }, version: await get() },
    });
    expect(enable.status).toBe(422);
    expect(enable.body.code).toBe('readiness_failed');
    expect(enable.body.details.failed).toContain('totp_enrolled');
    // the owner may set the test centers (billing stays off)
    const ids = await h.call<{ value: { testTenantIds: number[] } }>('PUT', API.platform.settings('billing'), {
      token: admin.token, body: { value: { enabled: false, testTenantIds: [center.tenantId] }, version: await get() },
    });
    expect(ids.status).toBe(200);
    expect(ids.body.value.testTenantIds).toEqual([center.tenantId]);
    // TOTP enrolled for every owner / accounting account → the checklist passes (the ping, addon, prices… are green)
    await platformDb().update(platformAdmins).set({ totpEnabled: true });
    const ok = await h.call<{ value: { enabled: boolean } }>('PUT', API.platform.settings('billing'), {
      token: admin.token, body: { value: { enabled: true, testTenantIds: [center.tenantId] }, version: await get() },
    });
    expect(ok.status).toBe(200);
    expect(ok.body.value.enabled).toBe(true);
    setBillingRuleProductionForTests(null);
  }, 60_000);
});
