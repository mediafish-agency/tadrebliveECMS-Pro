/**
 * R1 — transport faults on every Odoo write and on the pulls (docs/ODOO-ECMS-API.md v1.1 §1, §5, §15): for each write op
 * (upsert_customer, upsert_product, create_invoice, cancel_invoice, credit_invoice, cancel_pending_reference) × each fault
 * of the fake (a timeout after or before Odoo acted, a dropped answer, HTTP 500, a JSON-RPC error, a broken envelope,
 * `request_in_progress`): the op is resent with the SAME key until Odoo answers, Odoo acts exactly ONCE, ECMS applies the
 * answer once, nothing is ever sent under another key. Then: a burst of 5xx makes an op `dead` after 8 attempts (a
 * critical alert), and «مزامنة» re-runs it under its key; faults on get_invoice delay a payment, never lose or double it.
 */
import { startBillingHarness } from '../harness.js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { API, addDays, cairoToday } from '@ecms/shared';
import { invoiceById, invoiceByRef } from '../../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { SaasInvoiceIssuerService } from '../../../src/commerce/billing/issuer.js';
import { OdooService, setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { opsAlerts, saasBillingOps } from '../../../src/db/platform.schema.js';
import type { FakeOdooFault } from '../../fakes/fake-odoo-server.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};

/** a short client timeout for this suite: a `timeout` fault holds the answer 1.2 s, the client gives up after 0.8 s */
const TIMEOUT_MS = 800;
const FAULTS: (Omit<FakeOdooFault, 'callname'> & { label: string })[] = [
  { label: 'timeout after Odoo acted', kind: 'timeout', applied: true, delayMs: 1_200 },
  { label: 'timeout before Odoo acted', kind: 'timeout', applied: false, delayMs: 1_200 },
  { label: 'dropped answer', kind: 'drop_response' },
  { label: 'HTTP 500 after Odoo acted', kind: 'http500', applied: true },
  { label: 'HTTP 500 before Odoo acted', kind: 'http500', applied: false },
  { label: 'JSON-RPC error after Odoo acted', kind: 'rpc_error', applied: true },
  { label: 'JSON-RPC error before Odoo acted', kind: 'rpc_error', applied: false },
  { label: 'a broken envelope after Odoo acted', kind: 'envelope', applied: true },
  { label: 'request_in_progress', kind: 'in_progress' },
];

describe.skipIf(!h.up)('R1 faults: transport on every write, the same key until Odoo answers', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;
  let issuer: SaasInvoiceIssuerService;
  let admin: { id: number; token: string };

  const settleOps = async (where = sql`true`) => {
    for (let i = 0; i < 12; i++) {
      await h.odoo.fake.settle();
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
      const left = await platformDb().execute(sql`select 1 from billing_ops where state in ('pending', 'in_doubt', 'in_flight') and (${where}) limit 1`);
      if (!left.rows.length) return;
    }
  };
  const keysOf = (callname: string) => h.odoo.fake.callsOf(callname).map((c) => String(c.data['idempotency_key']));
  const effective = (callname: string) => h.odoo.fake.callsOf(callname).filter((c) => c.code === 200 && !c.replayed);

  /** a center with its details and an open invoice (no fault) */
  const openInvoice = async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    const r = await billing.checkout(c.tenantId, 1, 'month');
    return { ...c, ref: r.invoice.ref, id: (await invoiceByRef(platformDb(), r.invoice.ref))!.id };
  };

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    issuer = h.app.get(SaasInvoiceIssuerService);
    await h.prices();
    await h.enableBilling();
    admin = await h.adminToken();
    setOdooClientOptionsForTests({ url: h.odoo.url, readTimeoutMs: TIMEOUT_MS, writeTimeoutMs: TIMEOUT_MS });
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await h.app.get(OdooService).ping();
  });

  for (const f of FAULTS) {
    it(`create_invoice + its upserts — ${f.label}: one customer, one product, one invoice, open with its link`, async () => {
      const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
      await billing.saveDetails(c.tenantId, 1, details);
      for (const callname of ['upsert_customer', 'upsert_product', 'create_invoice']) h.odoo.fake.faults.push({ callname, ...f });
      const first = await billing.checkout(c.tenantId, 1, 'month').catch((e: { response?: { code?: string } }) => e.response?.code);
      await settleOps();
      const [inv] = (await platformDb().execute(sql`select id, ref::text as ref from billing_invoices where tenant_id = ${c.tenantId}`)).rows as { id: number; ref: string }[];
      const row = (await invoiceById(platformDb(), Number(inv!.id)))!;
      expect(row.state).toBe('open');
      expect(row.payUrl).toMatch(/access_token=/);
      // Odoo acted once per write; every resend carried the first key
      const mine = (callname: string) => h.odoo.fake.callsOf(callname).filter((x) => JSON.stringify(x.data).includes(String(c.tenantId)) || x.data['ecms_invoice_ref'] === row.ref);
      expect(new Set(mine('create_invoice').map((x) => x.data['idempotency_key']))).toEqual(new Set([`ecms-test-create_invoice-${row.ref}-1`]));
      expect(mine('create_invoice').filter((x) => x.code === 200 && !x.replayed)).toHaveLength(1);
      expect([...h.odoo.fake.invoices.values()].filter((x) => x.ecms_invoice_ref === row.ref)).toHaveLength(1);
      expect([...h.odoo.fake.customers.keys()].filter((k) => k === `ecms:test-b1:test:${c.tenantId}`)).toHaveLength(1);
      expect(new Set(mine('upsert_customer').map((x) => x.data['idempotency_key'])).size).toBe(1);
      const ops = await platformDb().select().from(saasBillingOps).where(eq(saasBillingOps.tenantId, c.tenantId));
      expect(ops.every((o) => o.state === 'done')).toBe(true);
      // the checkout answered the link, or said «try again» — never an error of another kind
      expect(typeof first === 'string' ? first : 'ok').toMatch(/^(ok|billing_unavailable)$/);
      // a retried checkout answers the same invoice
      const again = await billing.checkout(c.tenantId, 1, 'month');
      expect(again.invoice.ref).toBe(row.ref);
    }, 60_000);

    it(`cancel_invoice — ${f.label}: cancelled once in Odoo, voided once in ECMS (the sink once)`, async () => {
      const c = await openInvoice();
      h.odoo.fake.faults.push({ callname: 'cancel_invoice', ...f });
      const v = await runInPlatformTx((tx) => issuer.void(c.id, 'admin', 'admin:1', tx), platformDb());
      expect(v).toBe('queued');
      await settleOps();
      expect((await invoiceById(platformDb(), c.id))!).toMatchObject({ state: 'cancelled', cancelReason: 'admin' });
      expect(h.odoo.fake.invoices.get(c.ref)!.state).toBe('cancel');
      expect(new Set(keysOf('cancel_invoice').filter((k) => k.includes(c.ref)))).toEqual(new Set([`ecms-test-cancel_invoice-${c.ref}-1`]));
      expect(h.odoo.fake.events.filter((e) => e.ecms_invoice_ref === c.ref && e.type === 'invoice.cancelled')).toHaveLength(1);
      expect(h.sink.voided.filter((x) => x.invoiceId === c.id)).toHaveLength(1);
    }, 60_000);

    it(`credit_invoice — ${f.label}: one credit note in Odoo`, async () => {
      const c = await openInvoice();
      h.odoo.fake.faults.push({ callname: 'credit_invoice', ...f });
      const res = await h.call('POST', API.platform.billing.invoiceAction(c.id, 'credit'), { token: admin.token, body: { reason: 'R1 credit', amount: 570 } });
      expect([200, 503]).toContain(res.status);
      await settleOps();
      const inv = h.odoo.fake.invoices.get(c.ref)!;
      expect(inv.credit_notes).toHaveLength(1);
      expect(inv.credit_notes[0]!.amount_total).toBe(570);
      expect(new Set(keysOf('credit_invoice').filter((k) => k.includes(c.ref)))).toEqual(new Set([`ecms-test-credit_invoice-${c.ref}-1`]));
      const after = (await invoiceById(platformDb(), c.id))!;
      expect(after.state).toBe('open'); // half credited: still open in both
      expect(after.amountResidual).toBe(570);
    }, 60_000);

    it(`cancel_pending_reference — ${f.label}: the reference cancelled once, then a card payment applies once`, async () => {
      const c = await openInvoice();
      h.odoo.fake.pending(c.ref, { reference: '1234567890' });
      await settleOps();
      expect((await invoiceById(platformDb(), c.id))!.pendingReference).toMatchObject({ reference: '1234567890' });
      h.odoo.fake.faults.push({ callname: 'cancel_pending_reference', ...f });
      const r = await billing.cancelReference(c.tenantId, c.ref, 'owner:1').catch((e: { response?: { code?: string } }) => e.response?.code);
      if (typeof r === 'string') expect(r).toBe('billing_unavailable');
      await settleOps();
      expect(h.odoo.fake.invoices.get(c.ref)!.pending_transactions).toHaveLength(0);
      expect((await invoiceById(platformDb(), c.id))!.pendingReference).toBeNull();
      expect(new Set(keysOf('cancel_pending_reference').filter((k) => k.includes(c.ref)))).toEqual(new Set([`ecms-test-cancel_pending_reference-${c.ref}-1`]));
      h.odoo.fake.pay(c.ref, { method: 'card' });
      await settleOps();
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    }, 60_000);

    it(`get_invoice — ${f.label}: the payment is applied once, late but never lost`, async () => {
      const c = await openInvoice();
      h.odoo.fake.faults.push({ callname: 'get_invoice', ...f, times: 3 });
      h.odoo.fake.pay(c.ref, { method: 'card' });
      await settleOps();
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
      const sub = await h.subscriptionOf(c.subscriptionId);
      expect(sub.state).toBe('active');
    }, 60_000);
  }

  it('a 5xx burst: create_invoice goes dead after 8 attempts (critical alert); «مزامنة» re-runs the same key: one invoice', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    h.odoo.fake.faults.push({ callname: 'create_invoice', kind: 'http500', applied: true, times: 50 });
    await billing.checkout(c.tenantId, 1, 'month').catch(() => undefined);
    for (let i = 0; i < 12; i++) {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
    }
    const [op] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.tenantId, c.tenantId), eq(saasBillingOps.kind, 'create_invoice')));
    expect(op).toMatchObject({ state: 'dead', attempts: 8 });
    const dead = await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'billing_op_dead'), eq(opsAlerts.subject, `create_invoice:${op!.subjectRef}`)));
    expect(dead[0]?.severity).toBe('critical');
    const inv = (await invoiceById(platformDb(), op!.invoiceId!))!;
    expect(inv.state).toBe('pending');
    // Odoo made the invoice on the first attempt; the 7 resends were replays under the same key
    expect([...h.odoo.fake.invoices.values()].filter((x) => x.ecms_invoice_ref === inv.ref)).toHaveLength(1);
    expect(new Set(keysOf('create_invoice').filter((k) => k.includes(inv.ref))).size).toBe(1);
    h.odoo.fake.faults = [];
    const rs = await h.call('POST', API.platform.billing.invoiceAction(inv.id, 'resync'), { token: admin.token, body: { reason: 'Odoo is back' } });
    expect(rs.status).toBe(200);
    await settleOps();
    expect((await invoiceById(platformDb(), inv.id))!.state).toBe('open');
    expect([...h.odoo.fake.invoices.values()].filter((x) => x.ecms_invoice_ref === inv.ref)).toHaveLength(1);
    expect(effective('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === inv.ref)).toHaveLength(1);
  }, 60_000);

  it('a pull burst: get_invoice fails 10 times in a row — the pull dies (critical), the reconciliation still applies the payment once', async () => {
    const c = await openInvoice();
    h.odoo.fake.faults.push({ callname: 'get_invoice', kind: 'http500', times: 50 });
    h.odoo.fake.pay(c.ref);
    await h.odoo.fake.settle();
    for (let i = 0; i < 12; i++) {
      await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
      await worker.drain();
    }
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
    const dead = await platformDb().select().from(opsAlerts).where(and(eq(opsAlerts.kind, 'billing_op_dead'), eq(opsAlerts.subject, `pull_invoice:${c.ref}`)));
    expect(dead[0]?.severity).toBe('critical');
    h.odoo.fake.faults = [];
    const { BillingReconciler } = await import('../../../src/commerce/billing/reconcile.js');
    const run = await h.app.get(BillingReconciler).run();
    expect(run.ok).toBe(true);
    expect(run.fixed).toBeGreaterThanOrEqual(1);
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
  }, 60_000);
});
