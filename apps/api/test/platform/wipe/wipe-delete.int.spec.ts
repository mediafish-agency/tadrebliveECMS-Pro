/**
 * «حذف المركز» with invoices (platform/wipe/wipe-billing.ts + wipe.service.ts; center-wipe.ts) on the billing harness
 * (test/billing-saas: a throw-away platform DB, the fake mediafish in process, real provisioned centers; the media,
 * learning and import folders and the safety dumps in a temp folder; the real pg_dump):
 *  - an open invoice (invoice mode) and an order created in mediafish (cart mode) get their cancel ops; the subscription
 *    ends (event `center_deleted`); every billing row is KEPT; the row is archived and scrubbed (slug, names, db_name
 *    kept); the domains, the published site, the OTP codes go; the database is gone from pg_database; the host answers
 *    404; the safety dump is kept;
 *  - a live Pay-at-Fawry reference refuses the delete (409 center_payment_pending) and nothing changes;
 *  - mediafish down: the job still finishes, `center_delete_billing_pending` is raised, and closed by the hourly watch
 *    once the cancellations went through;
 *  - a failure at every step of a delete: before `detach` the center is back in its status, from it on «استكمال»
 *    reaches the same archived end.
 * Skipped when the database is not reachable.
 */
import { addDays, cairoToday, TENANT_WIPE_PLAN, TENANT_WIPE_POINT_OF_NO_RETURN, type TenantWipeStep } from '@ecms/shared';
import { mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const dirs = vi.hoisted(() => {
  const base = `${process.env['TMPDIR'] ?? '/tmp'}/ecms-wipe-del-${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}`;
  process.env['IMPORT_DIR'] = `${base}/imports`;
  return { base };
});

const { DETAILS, startCartHarness } = await import('../../billing-saas/orders/order-harness.js');
const { eventually } = await import('../../billing-saas/harness.js');
const { TenantWipeModule } = await import('../../../src/platform/wipe/wipe.module.js');
const t = await startCartHarness({ imports: [TenantWipeModule] });
const h = t.h;

const { invoiceByRef } = await import('../../../src/commerce/billing/apply.js');
const { BillingWorker } = await import('../../../src/commerce/billing/billing-worker.js');
const { CenterBillingService } = await import('../../../src/commerce/billing/center-billing.service.js');
const { OrderPaymentService } = await import('../../../src/commerce/billing/orders/order-payment.service.js');
const { LocalLearnStore, setLearnStoreForTests } = await import('../../../src/core/storage/learn-store.js');
const { setLocalMediaRootsForTests, setMediaStorageForTests } = await import('../../../src/core/storage/object-store.js');
const { platformDb, withClient } = await import('../../../src/db/platform-db.js');
const S = await import('../../../src/db/platform.schema.js');
const { setVideoStoreForTests } = await import('../../../src/learning/video/video-store.js');
const { setSafetyDumpForTests } = await import('../../../src/platform/wipe/safety-dump.js');
const { WipeBilling } = await import('../../../src/platform/wipe/wipe-billing.js');
const { WipeJobs } = await import('../../../src/platform/wipe/wipe.jobs.js');
const { setWipeFaultForTests, WipeService } = await import('../../../src/platform/wipe/wipe.service.js');

const base = dirs.base;
let phoneSeq = 0;
const phone = () => `0101${String(Date.now() % 1e5).padStart(5, '0')}${String(++phoneSeq).padStart(2, '0')}`.slice(0, 11);

describe.skipIf(!h.up)('«حذف المركز» with invoices (integration, fake mediafish)', () => {
  let wipe: InstanceType<typeof WipeService>;
  let worker: InstanceType<typeof BillingWorker>;
  let adminId = 0;

  const tenantRow = async (id: number) => (await platformDb().select().from(S.tenants).where(eq(S.tenants.id, id)))[0]!;
  const lastJob = async (id: number) => (await platformDb().select().from(S.tenantWipes).where(eq(S.tenantWipes.tenantId, id)).orderBy(S.tenantWipes.id)).at(-1)!;
  const dbExists = async (name: string) => withClient(process.env.PLATFORM_DB!, 'ecms-test', async (c) => ((await c.query('select 1 from pg_database where datname = $1', [name])).rowCount ?? 0) > 0);
  const del = async (tenantId: number, reason = 'إغلاق المركز بطلب المالك') => {
    const job = await wipe.request({ tenantId, kind: 'delete', actor: `admin:${adminId}`, reason });
    await wipe.idle();
    return job;
  };
  /** an invoice-mode center with its open invoice */
  const withInvoice = async () => {
    await t.mode('invoice');
    const c = await h.provisionCenter(phone());
    await h.app.get(CenterBillingService).saveDetails(c.tenantId, 1, DETAILS);
    const r = await h.app.get(CenterBillingService).checkout(c.tenantId, 1, 'month');
    expect(r.invoice.state).toBe('open');
    return { ...c, ref: r.invoice.ref };
  };

  beforeAll(async () => {
    if (!h.up) return;
    await t.boot();
    worker = h.app.get(BillingWorker);
    wipe = h.app.get(WipeService);
    mkdirSync(base, { recursive: true });
    setMediaStorageForTests('local');
    setLocalMediaRootsForTests({ public: join(base, 'files'), private: join(base, 'private') });
    setLearnStoreForTests(new LocalLearnStore(() => join(base, 'learning')));
    setVideoStoreForTests(null);
    setSafetyDumpForTests({ dir: join(base, 'dumps') });
    adminId = (await h.adminToken()).id;
  }, 120_000);

  beforeEach(async () => {
    await t.reset();
  });

  afterAll(async () => {
    await wipe?.idle();
    setWipeFaultForTests(null);
    setMediaStorageForTests(null);
    setLocalMediaRootsForTests({ public: null, private: null });
    setLearnStoreForTests(null);
    setVideoStoreForTests(undefined);
    setSafetyDumpForTests({ dir: null });
    await h.dropAll();
    rmSync(base, { recursive: true, force: true });
  }, 180_000);

  it('an open invoice: the cancel op, the subscription ended, billing kept; the center archived and scrubbed; its database gone; 404', async () => {
    const c = await withInvoice();
    const [inv] = await platformDb().select().from(S.saasInvoices).where(eq(S.saasInvoices.tenantId, c.tenantId));
    await platformDb().insert(S.sitePublications).values({ tenantId: c.tenantId, version: 1, published: true, payload: {} as never });
    const before = await tenantRow(c.tenantId);
    expect((await h.call('GET', '/api/boot', { host: c.host })).status).toBe(200);

    const job = await del(c.tenantId);
    expect(job.kind).toBe('delete');
    const done = await lastJob(c.tenantId);
    expect(done).toMatchObject({ state: 'done', error: null });
    expect(done.steps.map((s) => `${s.step}:${s.state}`)).toEqual(TENANT_WIPE_PLAN.delete.map((s) => `${s}:done`));
    expect(done.dumpFile).toMatch(/\.dump$/);

    // billing: the cancel op queued (sent by the worker after the commit), the rows kept, the subscription ended
    const ops = await platformDb().select().from(S.saasBillingOps).where(and(eq(S.saasBillingOps.tenantId, c.tenantId), eq(S.saasBillingOps.kind, 'cancel_invoice')));
    expect(ops).toHaveLength(1);
    await t.settle();
    expect((await invoiceByRef(platformDb(), c.ref))!.state).toBe('cancelled');
    expect(await platformDb().select({ id: S.saasInvoices.id }).from(S.saasInvoices).where(eq(S.saasInvoices.tenantId, c.tenantId))).toEqual([{ id: inv!.id }]);
    expect((await platformDb().select().from(S.saasBillingCustomers).where(eq(S.saasBillingCustomers.tenantId, c.tenantId))).length).toBeGreaterThan(0);
    const sub = await h.subscriptionOf(c.subscriptionId);
    expect(sub.state).toBe('ended');
    const [ev] = await platformDb().select().from(S.subscriptionEvents).where(and(eq(S.subscriptionEvents.subscriptionId, c.subscriptionId), eq(S.subscriptionEvents.reason, 'center_deleted')));
    expect(ev).toMatchObject({ kind: 'state_changed', toState: 'ended', actor: `admin:${adminId}` });

    // the row: archived and scrubbed, the slug / names / database name kept
    const row = await tenantRow(c.tenantId);
    expect(row).toMatchObject({ status: 'archived', slug: before.slug, nameAr: before.nameAr, dbName: before.dbName, ownerName: null, ownerPhone: null, settings: {}, limits: {}, provisionSteps: [] });
    expect(await platformDb().select().from(S.tenantDomains).where(eq(S.tenantDomains.tenantId, c.tenantId))).toEqual([]);
    expect(await platformDb().select().from(S.sitePublications).where(eq(S.sitePublications.tenantId, c.tenantId))).toEqual([]);
    expect(await dbExists(before.dbName)).toBe(false);
    expect((await h.call('GET', '/api/boot', { host: c.host })).status).toBe(404);
    const audit = (await platformDb().select({ action: S.platformAudit.action }).from(S.platformAudit).where(eq(S.platformAudit.tenantId, c.tenantId))).map((a) => a.action);
    expect(audit).toEqual(expect.arrayContaining(['tenant.delete_requested', 'tenant.deleted']));
    // an archived center cannot be deleted or reset again
    await expect(wipe.request({ tenantId: c.tenantId, kind: 'delete', actor: `admin:${adminId}`, reason: 'مرة أخرى' })).rejects.toMatchObject({ response: { code: 'tenant_bad_state' } });
  }, 120_000);

  it('an order created in mediafish (cart mode): its cancel op', async () => {
    await t.mode('cart');
    const c = await h.provisionCenter(phone());
    await h.app.get(CenterBillingService).saveDetails(c.tenantId, 1, DETAILS);
    const view = await h.app.get(OrderPaymentService).create(c.tenantId, 1, 'month');
    await t.settle();
    expect(['awaiting_payment', 'pending']).toContain((await t.order(view.order.ref)).state);
    await del(c.tenantId);
    expect(await lastJob(c.tenantId)).toMatchObject({ state: 'done' });
    const ops = await platformDb().select().from(S.saasBillingOps).where(and(eq(S.saasBillingOps.tenantId, c.tenantId), eq(S.saasBillingOps.kind, 'cancel_order')));
    expect(ops).toHaveLength(1);
    await t.settle();
    expect((await t.order(view.order.ref)).state).toBe('cancelled');
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('ended');
  }, 120_000);

  it('a live payment reference: 409 center_payment_pending and nothing changes', async () => {
    const c = await withInvoice();
    h.odoo.fake.pending(c.ref, { reference: '9876543210', expiresAt: addDays(cairoToday(), 3) + 'T00:00:00Z' });
    await t.settle();
    await eventually(async () => !!(await invoiceByRef(platformDb(), c.ref))!.pendingReference);
    const before = await tenantRow(c.tenantId);
    await expect(wipe.request({ tenantId: c.tenantId, kind: 'delete', actor: `admin:${adminId}`, reason: 'إغلاق' })).rejects.toMatchObject({ status: 409, response: { code: 'center_payment_pending' } });
    expect(await tenantRow(c.tenantId)).toEqual(before);
    expect(await platformDb().select().from(S.tenantWipes).where(eq(S.tenantWipes.tenantId, c.tenantId))).toEqual([]);
    expect((await invoiceByRef(platformDb(), c.ref))!.state).toBe('open');
    expect((await h.subscriptionOf(c.subscriptionId)).state).not.toBe('ended');
  }, 120_000);

  it('mediafish down: the delete still finishes; the alert stays until the cancellation went through', async () => {
    const c = await withInvoice();
    h.odoo.fake.faults.push({ callname: 'cancel_invoice', kind: 'http500', times: 50 });
    await del(c.tenantId);
    expect(await lastJob(c.tenantId)).toMatchObject({ state: 'done' });
    expect((await tenantRow(c.tenantId)).status).toBe('archived');
    await worker.drain();
    const open = () => platformDb().select().from(S.opsAlerts).where(and(eq(S.opsAlerts.kind, 'center_delete_billing_pending'), eq(S.opsAlerts.subject, `t:${c.tenantId}`), isNull(S.opsAlerts.ackedAt)));
    expect(await open()).toHaveLength(1);
    await h.app.get(WipeJobs).upkeep();
    expect(await open()).toHaveLength(1);
    h.odoo.fake.faults = [];
    await platformDb().update(S.saasBillingOps).set({ state: 'pending', nextAttemptAt: new Date(0) }).where(and(eq(S.saasBillingOps.tenantId, c.tenantId), inArray(S.saasBillingOps.state, ['pending', 'failed', 'in_doubt'])));
    await t.settle();
    await eventually(async () => (await h.app.get(WipeBilling).unfinished(c.tenantId)) === 0 || (await t.settle(), false), 20_000, 300);
    await h.app.get(WipeJobs).upkeep();
    expect(await open()).toEqual([]);
  }, 120_000);

  const steps = TENANT_WIPE_PLAN.delete;
  const noReturn = steps.indexOf(TENANT_WIPE_POINT_OF_NO_RETURN);
  it.each(steps.map((s, i) => [s, i] as [TenantWipeStep, number]))('a delete failing at %s', async (step, i) => {
    const c = await h.provisionCenter(phone());
    setWipeFaultForTests(step);
    await del(c.tenantId);
    const job = await lastJob(c.tenantId);
    expect(job).toMatchObject({ state: 'failed', step });
    if (i < noReturn) {
      expect(await tenantRow(c.tenantId)).toMatchObject({ status: 'active', migrationError: null });
      if (step !== 'billing') expect((await h.subscriptionOf(c.subscriptionId)).state).not.toBe('ended');
      return;
    }
    expect((await tenantRow(c.tenantId)).status).toBe(step === 'finish' ? 'archived' : 'resetting');
    await wipe.resume(c.tenantId, job.id);
    await wipe.idle();
    expect(await lastJob(c.tenantId)).toMatchObject({ id: job.id, state: 'done' });
    expect(await tenantRow(c.tenantId)).toMatchObject({ status: 'archived', migrationError: null, ownerPhone: null });
    expect((await h.subscriptionOf(c.subscriptionId)).state).toBe('ended');
  }, 120_000);
});
