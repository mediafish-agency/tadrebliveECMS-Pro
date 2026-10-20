/**
 * The console's billing reports (API.platform.billing.{revenue, aging, reconciliation}; `saas-invoice:read`), all of the
 * CURRENT environment (a test environment's figures never mix with production's), Cairo months and dates:
 *  - revenue        by month: invoiced (posted invoices by invoice date — a cancelled one never counted, a credited one
 *                   counts and appears again as credited — gross and count), collected (Odoo payments by
 *                   payment date) with its VAT split (prices include 14 %: net = gross ÷ 1.14, saasNetOf), credited
 *                   (fully reversed invoices), paid count (by the day ECMS applied the payment);
 *  - aging          open invoices by days past their due date (current, 1–30, 31–60, 61–90, 90+) on `asOf`;
 *  - reconciliation the nightly runs (reconcile.ts): the last run, the consecutive clean nights (the enforcement
 *                   shadow → on gate wants ≥ 7) and the findings of the last `days` days.
 * Cart payments (B4; docs/CART-PAYMENTS-PLAN.md §B.7): revenue is unchanged (a paid order's MIRROR invoice is dated the
 * payment day, and its payments are mirrored); aging in cart mode adds the live ORDERS past their due date (rows tagged
 * `source`, amount = expected_gross: nothing is posted in Odoo before the payment); reconciliation lists the order
 * findings of the nightly order reconciliation (order-reconcile.ts) next to the invoice ones.
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_AGING_BUCKETS, cairoToday, round2, saasNetOf,
  type SaasAgingBucket, type SaasAgingReport, type SaasAgingRow, type SaasReconcileMismatch, type SaasReconciliationReport, type SaasRevenueReport, type SaasRevenueRow,
  type SubscriptionState, type OdooMoveState, type OdooPaymentState, type SaasInvoiceState,
} from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { SaasOrderReconcileFinding, SaasOrderState } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import { getSetting } from '../settings/platform-settings.js';
import { currentBillingEnv } from './deployment.js';

const num = (v: unknown): number => (v === null || v === undefined ? 0 : Number(v));

/** `YYYY-MM` months from `from` to `to` inclusive. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [y, m] = from.split('-').map(Number) as [number, number];
  const [ty, tm] = to.split('-').map(Number) as [number, number];
  while ((y < ty || (y === ty && m <= tm)) && out.length < 120) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) {
      m = 1;
      y++;
    }
  }
  return out;
}

/** `YYYY-MM` shifted by `n` months. */
export function shiftMonth(m: string, n: number): string {
  const [y, mo] = m.split('-').map(Number) as [number, number];
  const t = y * 12 + (mo - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}`;
}

export function agingBucket(daysOverdue: number): SaasAgingBucket {
  if (daysOverdue <= 0) return 'current';
  if (daysOverdue <= 30) return '1_30';
  if (daysOverdue <= 60) return '31_60';
  if (daysOverdue <= 90) return '61_90';
  return '90_plus';
}

@Injectable()
export class BillingReportsService {
  async revenue(from: string | null, to: string | null, now: Date = new Date()): Promise<SaasRevenueReport> {
    const environment = currentBillingEnv();
    const thisMonth = cairoToday(now).slice(0, 7);
    const toM = to ?? thisMonth;
    // default: the 12 months ending with `to`
    const fromM = from ?? shiftMonth(toM, -11);
    const start = `${fromM}-01`;
    const end = `${shiftMonth(toM, 1)}-01`;
    const inv = await platformDb().execute(sql`
      select to_char(invoice_date, 'YYYY-MM') as m, count(*)::int as n, sum(expected_gross)::float8 as gross,
             sum(case when state = 'credited' then coalesce(amount_total, expected_gross) else 0 end)::float8 as credited
        from billing_invoices
       where environment = ${environment} and state in ('open', 'paid', 'credited') and invoice_date >= ${start}::date and invoice_date < ${end}::date
       group by 1`);
    const pay = await platformDb().execute(sql`
      select to_char(p.payment_date, 'YYYY-MM') as m, sum(p.amount)::float8 as collected
        from billing_payments p join billing_invoices i on i.id = p.invoice_id
       where i.environment = ${environment} and p.payment_date >= ${start}::date and p.payment_date < ${end}::date
       group by 1`);
    const paid = await platformDb().execute(sql`
      select to_char(paid_at at time zone 'Africa/Cairo', 'YYYY-MM') as m, count(*)::int as n
        from billing_invoices
       where environment = ${environment} and state = 'paid' and paid_at >= (${start}::date)::timestamp at time zone 'Africa/Cairo'
         and paid_at < (${end}::date)::timestamp at time zone 'Africa/Cairo'
       group by 1`);
    const by = <T>(rows: unknown[], m: string): T | undefined => (rows as ({ m: string } & T)[]).find((r) => r.m === m);
    const rows: SaasRevenueRow[] = monthsBetween(fromM, toM).map((month) => {
      const i = by<{ n: number; gross: number; credited: number }>(inv.rows, month);
      const p = by<{ collected: number }>(pay.rows, month);
      const c = by<{ n: number }>(paid.rows, month);
      const collectedGross = round2(num(p?.collected));
      const collectedNet = saasNetOf(collectedGross);
      return {
        month, invoicedGross: round2(num(i?.gross)), invoiceCount: num(i?.n), collectedGross, collectedNet, collectedVat: round2(collectedGross - collectedNet),
        creditedGross: round2(num(i?.credited)), paidCount: num(c?.n),
      };
    });
    const sum = (k: keyof Omit<SaasRevenueRow, 'month'>) => round2(rows.reduce((s, r) => s + r[k], 0));
    return {
      environment, from: fromM, to: toM, currency: 'EGP', rows,
      totals: {
        invoicedGross: sum('invoicedGross'), invoiceCount: sum('invoiceCount'), collectedGross: sum('collectedGross'), collectedNet: sum('collectedNet'),
        collectedVat: sum('collectedVat'), creditedGross: sum('creditedGross'), paidCount: sum('paidCount'),
      },
    };
  }

  async aging(asOf: string | null, now: Date = new Date()): Promise<SaasAgingReport> {
    const environment = currentBillingEnv();
    const day = asOf ?? cairoToday(now);
    const cart = (await getSetting('billing', platformDb())).mode === 'cart';
    // the open invoices (in cart mode: those left from invoice mode) and, in cart mode, the live orders past their due date
    const r = await platformDb().execute(sql`
      select 'invoice' as source, i.id, i.number, i.tenant_id as "tenantId", t.name_ar as "tenantName", to_char(i.due_date, 'YYYY-MM-DD') as "dueDate",
             i.due_date as due, coalesce(i.amount_residual, i.expected_gross)::float8 as residual, (${day}::date - i.due_date)::int as days, s.state
        from billing_invoices i join tenants t on t.id = i.tenant_id join subscriptions s on s.id = i.subscription_id
       where i.environment = ${environment} and i.state = 'open'
      union all
      select 'order' as source, o.id, o.number, o.tenant_id as "tenantId", t.name_ar as "tenantName", to_char(o.due_date, 'YYYY-MM-DD') as "dueDate",
             o.due_date as due, o.expected_gross::float8 as residual, (${day}::date - o.due_date)::int as days, s.state
        from billing_orders o join tenants t on t.id = o.tenant_id join subscriptions s on s.id = o.subscription_id
       where ${cart}::boolean and o.environment = ${environment} and o.state in ('draft', 'awaiting_payment', 'pending') and o.due_date < ${day}::date
       order by due, source, id`);
    const rows: SaasAgingRow[] = (r.rows as { source: 'invoice' | 'order'; id: number; number: string; tenantId: number; tenantName: string; dueDate: string; residual: number; days: number; state: SubscriptionState }[])
      .map((x) => ({
        source: x.source, invoiceId: x.source === 'invoice' ? Number(x.id) : null, orderId: x.source === 'order' ? Number(x.id) : null, number: x.number,
        tenantId: Number(x.tenantId), tenantName: x.tenantName, dueDate: x.dueDate, amountResidual: round2(num(x.residual)),
        daysOverdue: Number(x.days), bucket: agingBucket(Number(x.days)), subscriptionState: x.state,
      }));
    return {
      environment, asOf: day, currency: 'EGP', rows,
      buckets: SAAS_AGING_BUCKETS.map((bucket) => {
        const of = rows.filter((x) => x.bucket === bucket);
        return { bucket, count: of.length, amount: round2(of.reduce((s, x) => s + x.amountResidual, 0)) };
      }),
    };
  }

  async reconciliation(days: number): Promise<SaasReconciliationReport> {
    const environment = currentBillingEnv();
    const runs = await platformDb().execute(sql`
      select received_at as at, outcome from billing_events
       where source = 'reconcile' and type = 'reconcile.run' and environment = ${environment}
       order by received_at desc, id desc limit 60`);
    const list = runs.rows as { at: Date | string; outcome: string | null }[];
    let cleanDays = 0;
    for (const run of list) {
      if (!run.outcome?.startsWith('clean')) break;
      cleanDays++;
    }
    const last = list[0];
    const compared = Number(/c=(\d+)/.exec(last?.outcome ?? '')?.[1] ?? 0);
    // invoice findings (a paid order's findings name its order: they are listed with the orders, never twice)
    const items = await platformDb().execute(sql`
      select 'invoice' as source, e.received_at as at, e.id as eid, e.outcome, i.id, null::int as order_id, i.order_id as mirror_of, i.number, i.tenant_id, i.state,
             i.odoo_state, i.odoo_payment_state
        from billing_events e join billing_invoices i on i.ref::text = e.invoice_ref
       where e.source = 'reconcile' and e.type = 'reconcile' and e.environment = ${environment} and e.order_ref is null
         and e.received_at > now() - make_interval(days => ${days})
      union all
      select 'order' as source, e.received_at as at, e.id as eid, e.outcome, o.invoice_id as id, o.id as order_id, null::int as mirror_of, o.number, o.tenant_id, o.state,
             o.odoo_state, null as odoo_payment_state
        from billing_events e join billing_orders o on o.ref::text = e.order_ref
       where e.source = 'reconcile' and e.type = 'reconcile' and e.environment = ${environment}
         and e.received_at > now() - make_interval(days => ${days})
       order by at desc, eid desc limit 500`);
    return {
      environment, lastRunAt: last ? new Date(last.at).toISOString() : null, lastRunOk: last ? !last.outcome?.startsWith('failed') && !last.outcome?.startsWith('mismatch') : null,
      cleanDays, compared,
      items: (items.rows as {
        source: 'invoice' | 'order'; at: Date | string; outcome: string; id: number | null; order_id: number | null; mirror_of: number | null; number: string; tenant_id: number;
        state: SaasInvoiceState | SaasOrderState; odoo_state: OdooMoveState | string | null; odoo_payment_state: OdooPaymentState | null;
      }[]).map((x) => ({
        source: x.source, invoiceId: x.id === null ? null : Number(x.id), orderId: x.order_id !== null ? Number(x.order_id) : x.mirror_of !== null ? Number(x.mirror_of) : null,
        number: x.number, tenantId: Number(x.tenant_id), kind: x.outcome.replace(/:fixed$/, '') as SaasReconcileMismatch | SaasOrderReconcileFinding,
        ecmsState: x.state, odooState: x.odoo_state, odooPaymentState: x.odoo_payment_state, fixed: x.outcome.endsWith(':fixed'), detectedAt: new Date(x.at).toISOString(),
      })),
    };
  }
}
