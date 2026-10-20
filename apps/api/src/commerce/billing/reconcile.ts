/**
 * The nightly reconciliation (docs/SAAS-DESIGN.md §3.5; SAAS_BILLING_LIMITS.reconcileAtCairo 03:00 over
 * reconcileLookbackDays 35): `get_invoices` (≤ 100 refs a call) over every invoice of the CURRENT environment that is
 * open or changed in the last 35 days, compared with ECMS:
 *
 *   odoo_paid_ecms_open    Odoo paid / in payment, ECMS open → FIXED automatically: the pull is applied (apply.ts,
 *                          source `reconcile`; the amount check and the money check still hold) — the only automatic
 *                          fix; Odoo paid while ECMS voided it (cancelled / credited), or paid partly by a credit note
 *                          (R1-F7) → the same finding, never fixed (a human decides);
 *   ecms_paid_odoo_unpaid  ECMS paid, Odoo not                ┐
 *   amount_mismatch        amount_total ≠ expected_gross      │
 *   missing_in_odoo        ECMS open / paid, Odoo unknown     │ a critical ops_alert `billing_reconcile`
 *   cancelled_in_odoo      Odoo cancelled, ECMS not           │ (subject `<mismatch>:<invoice number>`) each —
 *   credited_in_odoo       Odoo reversed, ECMS not            │ nothing else is changed
 *   overpaid               money above the total              │
 *   environment_mismatch   Odoo's environment ≠ the invoice's ┘
 *
 * Each invoice gets `reconcile_status` (ok / fixed / mismatch); each finding a billing_events row (source
 * `reconcile`, outcome = the mismatch); each run one `reconcile.run` row (outcome `clean`, `mismatch:<n>` or
 * `failed:<why>`), from which the console's report counts the consecutive clean nights (the shadow → on gate wants ≥ 7).
 * Cart payments: the ORDERS are compared in the same run (orders/order-reconcile.ts, get_orders), their findings and
 * fixes counted with the invoices'. Without any order nothing more is called (invoice mode is unchanged).
 */
import { Injectable, Logger } from '@nestjs/common';
import {
  SAAS_BILLING_LIMITS, round2, saasInvoiceStateFromOdoo,
  type OdooInvoice, type SaasReconcileMismatch,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { runInPlatformTx } from '../../core/tenancy/tenant-context.js';
import { platformDb } from '../../db/platform-db.js';
import { raiseOpsAlert } from '../../platform/ops-alerts.js';
import { OdooTransportError } from '../odoo/odoo-client.js';
import { OdooService } from '../odoo/odoo.service.js';
import { applyPulled, invoicesWhere, lockInvoice, recordEvent, type InvoiceRow } from './apply.js';
import { BillingWorker } from './billing-worker.js';
import { currentBillingEnv } from './deployment.js';
import { OrderReconciler, type OrderFinding } from './orders/order-reconcile.js';
import { SinkResolver } from './sink.js';

export interface ReconcileResult {
  compared: number;
  fixed: number;
  mismatches: { kind: SaasReconcileMismatch | OrderFinding; number: string }[];
  ok: boolean;
  error?: string;
}

/** The Cairo wall clock `HH:MM` and date of an instant. */
export function cairoClock(now: Date): { date: string; time: string } {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Cairo', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '00';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, time: `${get('hour') === '24' ? '00' : get('hour')}:${get('minute')}` };
}

/** Is a nightly run due now (after 03:00 Cairo, none yet this Cairo day)? */
export function reconcileDue(now: Date, lastRunAt: Date | null): boolean {
  const c = cairoClock(now);
  if (c.time < SAAS_BILLING_LIMITS.reconcileAtCairo) return false;
  return !lastRunAt || cairoClock(lastRunAt).date < c.date;
}

/** What one invoice's comparison finds (pure; `odoo` null = not known to Odoo). Exported for the unit specs. */
export function compareInvoice(inv: Pick<InvoiceRow, 'state' | 'expectedGross' | 'environment'>, odoo: OdooInvoice | null): { fix: boolean; findings: SaasReconcileMismatch[] } {
  if (!odoo) return { fix: false, findings: inv.state === 'open' || inv.state === 'paid' ? ['missing_in_odoo'] : [] };
  const findings: SaasReconcileMismatch[] = [];
  if (odoo.environment !== inv.environment) return { fix: false, findings: ['environment_mismatch'] };
  const target = saasInvoiceStateFromOdoo(odoo);
  const amountOk = round2(odoo.amount_total) === round2(inv.expectedGross);
  if (!amountOk) findings.push('amount_mismatch');
  if (odoo.overpaid_amount > 0) findings.push('overpaid');
  let fix = false;
  if (target === 'paid' && inv.state === 'open') {
    if (amountOk) fix = true;
  } else if (target === 'paid' && (inv.state === 'cancelled' || inv.state === 'credited')) {
    // money received for an invoice ECMS voided (a local void — the ODOO_ENV switch, a never-sent void — or a cancel Odoo
    // later undid): never applied automatically, always reported (the doorbell's apply.ts raises the same `paid_after_void`)
    findings.push('odoo_paid_ecms_open');
  } else if (inv.state === 'paid' && target !== 'paid') findings.push('ecms_paid_odoo_unpaid');
  else if (target === 'cancelled' && inv.state !== 'cancelled') findings.push('cancelled_in_odoo');
  else if (target === 'credited' && inv.state !== 'credited' && inv.state !== 'cancelled') findings.push('credited_in_odoo');
  return { fix, findings };
}

@Injectable()
export class BillingReconciler {
  private readonly log = new Logger('BillingReconcile');

  constructor(
    private readonly odoo: OdooService,
    private readonly worker: BillingWorker,
    private readonly sinks: SinkResolver,
    private readonly orders: OrderReconciler,
  ) {}

  /** The nightly run when due (billing-jobs.ts checks every 5 minutes). */
  async runIfDue(now: Date = new Date()): Promise<ReconcileResult | null> {
    const r = await platformDb().execute(sql`select last_reconcile_at as at from billing_cursor where id = 1`);
    const at = (r.rows[0] as { at: Date | string | null } | undefined)?.at ?? null;
    if (!reconcileDue(now, at ? new Date(at) : null)) return null;
    return this.run(now);
  }

  async run(now: Date = new Date()): Promise<ReconcileResult> {
    const env = currentBillingEnv();
    const out: ReconcileResult = { compared: 0, fixed: 0, mismatches: [], ok: false };
    const finish = async (ok: boolean, error?: string): Promise<ReconcileResult> => {
      out.ok = ok;
      if (error) out.error = error;
      await runInPlatformTx(async (tx) => {
        await recordEvent(tx, {
          source: 'reconcile', type: 'reconcile.run', environment: env, invoiceRef: null,
          outcome: !ok ? `failed:${error ?? 'error'}:c=${out.compared}` : out.mismatches.length ? `mismatch:${out.mismatches.length}:c=${out.compared}` : `clean:c=${out.compared}`,
        });
        await tx.execute(sql`update billing_cursor set last_reconcile_at = ${now}, last_reconcile_ok = ${ok && !out.mismatches.length}, updated_at = now() where id = 1`);
      }, platformDb());
      this.log.log({ msg: 'billing reconciliation', compared: out.compared, fixed: out.fixed, mismatches: out.mismatches.length, ok, error });
      return out;
    };
    if (this.worker.readsPaused) return finish(false, 'paused'); // a write pause lets the reads go on (R1-F4)
    const client = await this.odoo.client(platformDb());
    if (!client) return finish(false, 'not_configured');
    const since = new Date(now.getTime() - SAAS_BILLING_LIMITS.reconcileLookbackDays * 86_400_000);
    const list = await invoicesWhere(platformDb(), sql`environment = ${env} and state not in ('pending', 'failed') and (state = 'open' or updated_at > ${since})`, 10_000);
    let failedInvoices = 0;
    for (let i = 0; i < list.length; i += SAAS_BILLING_LIMITS.getInvoicesMax) {
      const batch = list.slice(i, i + SAAS_BILLING_LIMITS.getInvoicesMax);
      let res;
      try {
        res = await this.odoo.billingSlot(() => client.getInvoices(batch.map((b) => b.ref)));
      } catch (e) {
        if (!(e instanceof OdooTransportError)) throw e;
        return finish(false, `transport:${e.kind}`);
      }
      if (res.outcome.kind === 'error') return finish(false, res.outcome.error);
      if (res.dryRun) return finish(true);
      const byRef = new Map(res.data!.invoices.map((x) => [x.ecms_invoice_ref, x]));
      for (const inv of batch) {
        out.compared++;
        try {
          await this.one(inv, byRef.get(inv.ref) ?? null, out);
        } catch (e) {
          // one invoice's failure (a deadlock, a sink error) never ends the night for the others; the run is not clean
          failedInvoices++;
          this.log.warn({ msg: 'billing reconciliation: invoice not compared', invoiceId: inv.id, err: e instanceof Error ? loggableError(e).msg : String(e) });
        }
      }
    }
    // the orders of cart payments, in the same night
    const or = await this.orders.run(client, now);
    out.compared += or.compared;
    out.fixed += or.fixed;
    out.mismatches.push(...or.findings);
    if (or.error) return finish(false, `orders:${or.error}`);
    if (or.failed) failedInvoices += or.failed;
    return failedInvoices ? finish(false, `invoices_failed:${failedInvoices}`) : finish(true);
  }

  private async one(listed: InvoiceRow, odoo: OdooInvoice | null, out: ReconcileResult): Promise<void> {
    await runInPlatformTx(async (tx) => {
      const inv = await lockInvoice(tx, listed.id);
      if (!inv) return;
      // ECMS moved since the listing (a doorbell applied a payment, a void): Odoo's answer may predate it — compared
      // again next night, never reported from a stale pair
      if (inv.state !== listed.state) return;
      const c = compareInvoice(inv, odoo);
      let fixed = false;
      if (c.fix && odoo) {
        const r = await applyPulled(tx, inv, odoo, { sink: this.sinks }, { source: 'reconcile', eventType: 'reconcile' });
        fixed = r.outcome === 'applied';
        if (r.outcome === 'amount_mismatch' && !c.findings.includes('amount_mismatch')) c.findings.push('amount_mismatch');
        // Odoo paid by money AND a credit note (R1-F7): never applied, reported like a payment ECMS cannot apply
        if (r.outcome === 'credit_settled' && !c.findings.includes('odoo_paid_ecms_open')) c.findings.push('odoo_paid_ecms_open');
      }
      for (const kind of c.findings) {
        out.mismatches.push({ kind, number: inv.number });
        await recordEvent(tx, { source: 'reconcile', type: 'reconcile', environment: inv.environment, invoiceRef: inv.ref, outcome: kind });
        await raiseOpsAlert({
          kind: 'billing_reconcile', severity: 'critical', subject: `${kind}:${inv.number}`,
          details: { ecmsState: inv.state, odooState: odoo?.state ?? null, odooPaymentState: odoo?.payment_state ?? null, expectedGross: inv.expectedGross, amountTotal: odoo?.amount_total ?? null },
        }, tx);
      }
      if (fixed) {
        out.fixed++;
        await recordEvent(tx, { source: 'reconcile', type: 'reconcile', environment: inv.environment, invoiceRef: inv.ref, outcome: 'odoo_paid_ecms_open:fixed' });
      }
      const status = c.findings.length ? 'mismatch' : fixed ? 'fixed' : 'ok';
      await tx.execute(sql`update billing_invoices set reconcile_status = ${status} where id = ${inv.id}`);
    }, platformDb());
  }
}
