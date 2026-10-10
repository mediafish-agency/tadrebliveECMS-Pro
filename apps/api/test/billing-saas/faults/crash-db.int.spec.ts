/**
 * R1 — a worker that dies, two workers that race, and the database failing under the money paths:
 *  - a worker claims an op, Odoo acts, the worker dies before the answer is applied: its lease runs out, the next holder
 *    resends the SAME key, Odoo replays, ECMS applies once (create_invoice, cancel_invoice, a pull of a paid invoice);
 *  - the lease is lost while the first holder still waits for Odoo: the second holder applies, the first one's late
 *    answer changes nothing ("lease lost");
 *  - two workers (two processes) drain the same queue at once: never two calls in flight for one key, one effect in Odoo
 *    per key, every payment applied once;
 *  - a real deadlock (a transaction locking invoice → subscription against the pull's subscription → invoice) and an
 *    injected serialization failure (40001) inside the apply and inside B3's sink: rolled back, retried, applied once;
 *  - the doorbell's insert failing: a non-2xx to Odoo (409 for a serialization failure), which retries; applied once.
 */
import { CLIENT_SECRET, PUBLIC_KEY, startBillingHarness } from '../harness.js';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { and, eq, sql } from 'drizzle-orm';
import { addDays, cairoToday } from '@ecms/shared';
import { invoiceById, invoiceByRef } from '../../../src/commerce/billing/apply.js';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { SaasInvoiceIssuerService } from '../../../src/commerce/billing/issuer.js';
import { SinkResolver } from '../../../src/commerce/billing/sink.js';
import { OdooService, setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb, platformPool } from '../../../src/db/platform-db.js';
import { saasBillingEvents, saasBillingOps } from '../../../src/db/platform.schema.js';

const h = await startBillingHarness();

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};

/** the client's fetch, tracking the calls in flight per idempotency key, and able to hold one answer back */
const inflight = new Map<string, number>();
const overlaps: string[] = [];
let holdKey: string | null = null;
let release: (() => void) | null = null;
let held: Promise<void> | null = null;
const fetchSpy: typeof fetch = async (input, init) => {
  let key: string | null = null;
  try {
    key = (JSON.parse(String(init?.body)) as { params?: { data?: { idempotency_key?: string } } }).params?.data?.idempotency_key ?? null;
  } catch {
    /* not JSON */
  }
  if (key) {
    if ((inflight.get(key) ?? 0) > 0) overlaps.push(key);
    inflight.set(key, (inflight.get(key) ?? 0) + 1);
  }
  try {
    const res = await fetch(input, init);
    if (key && key === holdKey) {
      holdKey = null;
      held = new Promise<void>((r) => (release = r));
      await held;
    }
    return res;
  } finally {
    if (key) inflight.set(key, (inflight.get(key) ?? 1) - 1);
  }
};

describe.skipIf(!h.up)('R1 faults: crashes, races and database failures', () => {
  let billing: CenterBillingService;
  let worker: BillingWorker;
  let issuer: SaasInvoiceIssuerService;

  const due = () => platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt')`);
  const settleOps = async (w: BillingWorker = worker) => {
    for (let i = 0; i < 10; i++) {
      await h.odoo.fake.settle();
      await due();
      await w.drain();
      const left = await platformDb().execute(sql`select 1 from billing_ops where state in ('pending', 'in_doubt', 'in_flight') limit 1`);
      if (!left.rows.length) return;
    }
  };
  /** the unfinished customer / product upserts, in dependency order */
  const upserts = async () => ((await platformDb().execute(sql`select id from billing_ops where kind in ('upsert_customer', 'upsert_product')
    and state in ('pending', 'in_doubt') order by case kind when 'upsert_customer' then 0 else 1 end, id`)).rows as { id: number }[]).map((x) => Number(x.id));
  const openInvoice = async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    const r = await billing.checkout(c.tenantId, 1, 'month');
    return { ...c, ref: r.invoice.ref, id: (await invoiceByRef(platformDb(), r.invoice.ref))!.id };
  };
  /** a worker of another process claims `opId`, (optionally) reaches Odoo with it, and dies: its lease expires */
  const dieHolding = async (opId: number, reachOdoo: boolean) => {
    const token = randomUUID();
    const r = await platformDb().execute(sql`update billing_ops set state = 'in_flight', lease_until = now() + interval '1 second', lock_token = ${token}::uuid,
      attempts = attempts + 1 where id = ${opId} returning kind, params`);
    const op = r.rows[0] as { kind: string; params: Record<string, unknown> };
    if (reachOdoo) {
      const callname = op.kind === 'pull_invoice' ? 'get_invoice' : op.kind;
      const data = Object.fromEntries(Object.entries(op.params).filter(([k]) => !k.startsWith('_')));
      h.odoo.fake.handle({ jsonrpc: '2.0', id: 1, method: 'call', params: { publickey: PUBLIC_KEY, callname, environment: 'test', data } }, `Bearer ${CLIENT_SECRET}`);
    }
    // a claim never takes a live lease
    await worker.drain();
    expect((await worker.opById(opId))!).toMatchObject({ state: 'in_flight', lockToken: token });
    await platformDb().execute(sql`update billing_ops set lease_until = now() - interval '1 second' where id = ${opId}`);
  };

  beforeAll(async () => {
    billing = h.app.get(CenterBillingService);
    worker = h.app.get(BillingWorker);
    worker.autoWake = false;
    issuer = h.app.get(SaasInvoiceIssuerService);
    await h.prices();
    await h.enableBilling();
    setOdooClientOptionsForTests({ url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000, fetch: fetchSpy });
  }, 60_000);

  afterAll(async () => {
    await platformDb().execute(sql`drop trigger if exists r1_fail on billing_invoices; drop trigger if exists r1_fail on subscriptions; drop trigger if exists r1_fail on billing_events`).catch(() => undefined);
    await h.dropAll();
  }, 120_000);

  beforeEach(async () => {
    h.resetOdoo();
    h.sink.reset();
    worker.resume();
    overlaps.length = 0;
    await putSetting('billing', { enabled: true, testTenantIds: [] }, platformDb());
    await h.app.get(OdooService).ping();
  });

  it('a worker dies after Odoo created the invoice: the lease expires, the same key is resent, one invoice, open', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    // queue the invoice without sending it (the issuer only stores ops), then run the upserts only
    const sub = await h.subscriptionOf(c.subscriptionId);
    const { month } = await h.prices();
    const r = await runInPlatformTx((tx) => issuer.issue({
      subscriptionId: sub.id, kind: 'initial', priceId: month, periodStart: addDays(cairoToday(), 5), periodEnd: addDays(cairoToday(), 34),
      invoiceDate: cairoToday(), dueDate: cairoToday(), actor: 'owner:1',
    }, tx), platformDb());
    if (!r.ok) throw new Error(r.reason);
    const ups = await upserts();
    await worker.runNow(ups);
    const [create] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, r.invoiceId), eq(saasBillingOps.kind, 'create_invoice')));
    if (!create) throw new Error('no create_invoice op');
    await dieHolding(create.id, true);
    expect(h.odoo.fake.invoices.get(r.ref)).toBeTruthy(); // Odoo has it; ECMS still pending
    expect((await invoiceById(platformDb(), r.invoiceId))!.state).toBe('pending');
    await settleOps();
    const inv = (await invoiceById(platformDb(), r.invoiceId))!;
    expect(inv.state).toBe('open');
    expect(inv.payUrl).toMatch(/access_token=/);
    const creates = h.odoo.fake.callsOf('create_invoice').filter((x) => x.data['ecms_invoice_ref'] === r.ref);
    expect(creates.map((x) => x.replayed)).toEqual([false, true]);
    expect(new Set(creates.map((x) => x.data['idempotency_key'])).size).toBe(1);
    expect((await worker.opById(create.id))!).toMatchObject({ state: 'done', attempts: 2 });
  });

  it('a worker dies after Odoo cancelled: resent, replayed, voided once; and after a paid pull: applied once', async () => {
    const c = await openInvoice();
    await runInPlatformTx((tx) => issuer.void(c.id, 'admin', 'admin:1', tx), platformDb());
    const [cancel] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, c.id), eq(saasBillingOps.kind, 'cancel_invoice')));
    await dieHolding(cancel!.id, true);
    expect(h.odoo.fake.invoices.get(c.ref)!.state).toBe('cancel');
    await settleOps();
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('cancelled');
    expect(h.sink.voided.filter((v) => v.invoiceId === c.id)).toHaveLength(1);

    const p = await openInvoice();
    h.odoo.fake.callbackSettings.hold = true; // the doorbell is late; the owner's return page queues the pull
    h.odoo.fake.pay(p.ref);
    await runInPlatformTx(async (tx) => {
      const { enqueuePull } = await import('../../../src/commerce/billing/ops.js');
      await enqueuePull(tx, { environment: 'test', ref: p.ref, invoiceId: p.id, tenantId: p.tenantId });
    }, platformDb());
    const [pull] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, p.id), eq(saasBillingOps.kind, 'pull_invoice'), eq(saasBillingOps.state, 'pending')));
    await dieHolding(pull!.id, true);
    await settleOps();
    h.odoo.fake.callbackSettings.hold = false;
    await h.odoo.fake.flushCallbacks();
    await settleOps();
    expect((await invoiceById(platformDb(), p.id))!.state).toBe('paid');
    expect(h.sink.paid.filter((x) => x.invoiceId === p.id)).toHaveLength(1);
  });

  it('the lease is lost while the first holder waits for Odoo: the second applies, the first one\'s late answer changes nothing', async () => {
    const c = await h.center({ trialEndsAt: addDays(cairoToday(), 4) });
    await billing.saveDetails(c.tenantId, 1, details);
    const { month } = await h.prices();
    const sub = await h.subscriptionOf(c.subscriptionId);
    const r = await runInPlatformTx((tx) => issuer.issue({
      subscriptionId: sub.id, kind: 'initial', priceId: month, periodStart: addDays(cairoToday(), 5), periodEnd: addDays(cairoToday(), 34),
      invoiceDate: cairoToday(), dueDate: cairoToday(), actor: 'owner:1',
    }, tx), platformDb());
    if (!r.ok) throw new Error(r.reason);
    await worker.runNow(await upserts());
    const [create] = await platformDb().select().from(saasBillingOps).where(and(eq(saasBillingOps.invoiceId, r.invoiceId), eq(saasBillingOps.kind, 'create_invoice')));
    if (!create) throw new Error('no create_invoice op');
    holdKey = create.opKey;
    const first = worker.runNow([create.id], 20_000);
    // Odoo answered A, but A is stuck before reading it; its lease runs out
    for (let i = 0; i < 100 && !held; i++) await new Promise((res) => setTimeout(res, 20));
    expect(held).not.toBeNull();
    await platformDb().execute(sql`update billing_ops set lease_until = now() - interval '1 second' where id = ${create.id}`);
    const other = new BillingWorker(h.app.get(OdooService), h.app.get(SinkResolver));
    other.autoWake = false;
    await other.drain();
    expect((await invoiceById(platformDb(), r.invoiceId))!.state).toBe('open');
    release!();
    held = null;
    await first;
    const op = (await worker.opById(create.id))!;
    expect(op.state).toBe('done');
    const ev = await platformDb().select().from(saasBillingEvents).where(and(eq(saasBillingEvents.invoiceRef, r.ref), eq(saasBillingEvents.type, 'create_invoice')));
    expect(ev).toHaveLength(1); // applied once (the late answer found the lease gone)
    expect([...h.odoo.fake.invoices.values()].filter((x) => x.ecms_invoice_ref === r.ref)).toHaveLength(1);
    // the only time one key is in flight twice: after a lost lease (by design; Odoo serializes one key and replays)
    expect(overlaps).toEqual([create.opKey]);
  }, 30_000);

  it('two workers drain one queue at once: one call in flight per key, one effect per key, every payment applied once', async () => {
    const cs: Awaited<ReturnType<typeof openInvoice>>[] = [];
    for (let i = 0; i < 8; i++) cs.push(await openInvoice());
    h.odoo.fake.callbackSettings.duplicate = true;
    for (const c of cs) h.odoo.fake.pay(c.ref, { method: 'card' });
    await h.odoo.fake.settle();
    // and a void, a credit and a reference cancellation in the same queue
    const v = await openInvoice();
    await runInPlatformTx((tx) => issuer.void(v.id, 'admin', 'admin:1', tx), platformDb());
    const other = new BillingWorker(h.app.get(OdooService), h.app.get(SinkResolver));
    other.autoWake = false;
    for (let i = 0; i < 6; i++) {
      await due();
      await Promise.all([worker.drain(), other.drain(), worker.drain(), other.drain()]);
      await h.odoo.fake.settle();
    }
    for (const c of cs) {
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    }
    expect((await invoiceById(platformDb(), v.id))!.state).toBe('cancelled');
    expect(overlaps).toEqual([]);
    const writes = h.odoo.fake.calls.filter((x) => typeof x.data['idempotency_key'] === 'string' && x.code === 200 && !x.replayed);
    const byKey = new Map<string, number>();
    for (const w of writes) byKey.set(String(w.data['idempotency_key']), (byKey.get(String(w.data['idempotency_key'])) ?? 0) + 1);
    expect([...byKey.values()].every((n) => n === 1)).toBe(true);
  }, 60_000);

  it('a deadlock (invoice → subscription against the pull\'s subscription → invoice): one side aborted, the payment applied once', async () => {
    const c = await openInvoice();
    h.odoo.fake.pay(c.ref);
    await h.odoo.fake.settle();
    const client = await platformPool().connect();
    let xFailed: string | null = null;
    try {
      await client.query('begin');
      await client.query('select id from billing_invoices where id = $1 for update', [c.id]);
      const drain = worker.drain();
      await new Promise((r) => setTimeout(r, 300)); // the pull holds the subscription and waits for the invoice
      await client.query('select id from subscriptions where id = $1 for update', [c.subscriptionId]).catch((e: { code?: string }) => {
        xFailed = e.code ?? 'error';
      });
      await client.query(xFailed ? 'rollback' : 'commit');
      await drain;
    } finally {
      client.release();
    }
    // a deadlock really happened: X was aborted, or the pull was (and retried)
    const retried = await platformDb().execute(sql`select 1 from billing_ops where invoice_id = ${c.id} and kind = 'pull_invoice' and last_error like 'error:%'`);
    expect(xFailed === '40P01' || retried.rows.length > 0).toBe(true);
    await settleOps();
    expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
    expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    const sub = await h.subscriptionOf(c.subscriptionId);
    expect(sub.state).toBe('active');
    const stuck = await platformDb().execute(sql`select 1 from billing_ops where state = 'in_flight'`);
    expect(stuck.rows).toHaveLength(0);
  }, 30_000);

  for (const where of ['billing_invoices', 'subscriptions'] as const) {
    it(`a serialization failure (40001) inside the apply (${where}): rolled back, retried, applied once`, async () => {
      const c = await openInvoice();
      await platformDb().execute(sql.raw(`
        create sequence if not exists r1_fail_seq;
        select setval('r1_fail_seq', 1, false);
        create or replace function r1_fail() returns trigger language plpgsql as $$
        begin
          if nextval('r1_fail_seq') <= 2 then raise exception 'r1 injected' using errcode = '40001'; end if;
          return new;
        end $$;
        drop trigger if exists r1_fail on ${where};
        create trigger r1_fail before update on ${where} for each row
          when (${where === 'billing_invoices' ? `new.state = 'paid' and old.state = 'open'` : `new.state is distinct from old.state or new.current_period_end is distinct from old.current_period_end`})
          execute function r1_fail();`));
      try {
        h.odoo.fake.pay(c.ref);
        await settleOps();
        expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
        expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
        const ext = await platformDb().execute(sql`select count(*)::int as n from subscription_events where kind = 'period_extended' and details->>'invoiceId' = ${String(c.id)}`);
        expect((ext.rows[0] as { n: number }).n).toBe(1);
        const failedAttempts = await platformDb().execute(sql`select count(*)::int as n from billing_ops where invoice_id = ${c.id} and kind = 'pull_invoice' and last_error like 'error:%'`);
        expect((failedAttempts.rows[0] as { n: number }).n).toBeGreaterThanOrEqual(1);
      } finally {
        await platformDb().execute(sql.raw(`drop trigger if exists r1_fail on ${where}`));
      }
    }, 30_000);
  }

  it('the doorbell cannot record (the insert fails): a non-2xx to Odoo, which retries; the payment applied once', async () => {
    const c = await openInvoice();
    await platformDb().execute(sql.raw(`
      create sequence if not exists r1_fail_seq;
      select setval('r1_fail_seq', 1, false);
      create or replace function r1_fail() returns trigger language plpgsql as $$
      begin
        if nextval('r1_fail_seq') <= 1 then raise exception 'r1 injected' using errcode = '40001'; end if;
        return new;
      end $$;
      drop trigger if exists r1_fail on billing_events;
      create trigger r1_fail before insert on billing_events for each row when (new.source = 'callback') execute function r1_fail();`));
    try {
      h.odoo.fake.pay(c.ref);
      await h.odoo.fake.settle();
      const mine = () => {
        const ids = new Set(h.odoo.fake.events.filter((e) => e.ecms_invoice_ref === c.ref).map((e) => e.event_id));
        return h.odoo.fake.callbackAttempts.filter((a) => ids.has(a.eventId)).map((a) => a.status);
      };
      // the serialization failure maps to 409: not a 2xx, so Odoo retries it
      expect(mine()).toEqual([409]);
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('open');
      await h.odoo.fake.flushCallbacks(); // Odoo's retry after 1 minute
      await settleOps();
      expect(mine()).toEqual([409, 204]);
      expect((await invoiceById(platformDb(), c.id))!.state).toBe('paid');
      expect(h.sink.paid.filter((p) => p.invoiceId === c.id)).toHaveLength(1);
    } finally {
      await platformDb().execute(sql`drop trigger if exists r1_fail on billing_events`);
    }
  }, 30_000);
});
