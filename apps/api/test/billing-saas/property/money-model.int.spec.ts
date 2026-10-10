/**
 * R1 — the money model: seeded random sequences over the REAL billing + lifecycle (B1 + B3 + B2's access mode) against
 * the in-process fake Odoo, with the money invariants checked after EVERY step (docs/SAAS-DESIGN.md §3.5–3.6, §4.1–4.3;
 * docs/ODOO-ECMS-API.md v1.1 §5, §11, §15). Seeds: R1_SEEDS (comma-separated), steps per seed: R1_STEPS.
 *
 * The world: a throw-away platform DB, the real Nest app (its doorbell receives the fake's signed callbacks), the worker
 * with autoWake off (it runs only when a step drains / a request runs ops now), B3's real sink behind the harness's
 * recording StubSink, the reminders stubbed (centers are platform rows only: an offer comes from the owner's page view,
 * «الاشتراك الآن» or «الدفع الآن»). A simulated clock moves forward (hours to days, often across a Cairo midnight) and is
 * passed to every service that takes `now`; the Odoo ping is recorded at the simulated time while Odoo is healthy.
 *
 * Steps (weighted): checkout (month / year, plan changes), the owner's page view, «الدفع الآن», Odoo-side payments (card,
 * a Pay-at-Fawry reference, paid later, in payment then settled, partial, double, unreconciled, cancelled / credited by
 * the accountant, a tampered total), «إلغاء الرقم المرجعي», the return page, callbacks duplicated / reordered / delayed /
 * held / dropped / lost for good / flushed, forged and replayed doorbells, worker drains, list_events polls and the
 * pay-click pulls, the nightly reconciliation, lifecycle ticks, clock advances, admin overrides (extend-trial, exempt,
 * force-state, set-plan now / at renewal, set-founding) and console invoice actions (cancel, credit, resync,
 * cancel-reference) over HTTP, the owner's cancel / keep, settings (enforcement, billing on/off, the kill switch, the
 * test allowlist, a production deployment), the ODOO_ENV switch both ways (with or without a restart), transport faults
 * (timeouts, dropped answers, 5xx, JSON-RPC errors, request_in_progress), Odoo down, a worker that dies mid-op (its lease
 * expires), app restarts, a misconfigured tax (Odoo's total ≠ the price → paused), a failing lifecycle sink.
 *
 * Invariants after every step:
 *  I1  no extension without a paid pull of the CURRENT environment (the invoice paid in ECMS and in the fake, the
 *      environment current, the amount equal to the list price, the center allowed in a test environment of a production
 *      deployment) — I7 included;
 *  I2  at most one pending / open invoice per (environment, subscription);
 *  I3  current_period_end never decreases;
 *  I4  each paid invoice is applied (`paid` applied event, `period_extended`, the sink) at most once;
 *  I5  a paid invoice's Odoo total equals its expected gross; an amount mismatch is never paid;
 *  I12 an invoice ECMS marks paid had the money for it: Σ its payments (as mirrored by the pull that applied it) ≥ its
 *      total — a credit note never pays a period (R1-F7);
 *  I6  a founding center is never invoiced, moved or extended;
 *  I8  no restriction (an access mode reduced) except by the tick under RESTRICT_OK — enforcement on, billing on (no kill
 *      switch), a successful ping ≤ 24 h, the center allowed, exempt over, a way to pay offered ≥ 3 days earlier (read_only /
 *      locked), no payment under way — or by an admin's force-state;
 *  I9  tenants.access == accessFor(state);
 *  I10 never two Odoo calls in flight for one idempotency key; every Odoo call is of the current environment;
 *  I11 no pay link / PDF link / access token in logs, op results, events, the call log, audit rows, alerts.
 * And at the end of each seed (everything delivered, drained, polled, reconciled):
 *  L1  no payment lost: every invoice Odoo has paid (current environment, the right amount, the center allowed) is paid in
 *      ECMS, or — ECMS voided it, or a credit note settled part of it (R1-F7) — reported (`odoo_paid_ecms_open:<number>`);
 *      a wrong amount is reported, never paid;
 *  L2  no op stuck in flight.
 */
import { CALLBACK_SECRET, CLIENT_SECRET, PUBLIC_KEY, startBillingHarness, type BillingHarness } from '../harness.js';
import { randomUUID } from 'node:crypto';
import { Logger } from '@nestjs/common';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  API, DEFAULT_LIFECYCLE, SUBSCRIPTION_STATES, accessFor, addDays, cairoToday, round2,
  type AccessMode, type OdooEnvironment, type SaasPeriod, type SubscriptionOverride, type SubscriptionState,
} from '@ecms/shared';
import { BillingWorker } from '../../../src/commerce/billing/billing-worker.js';
import { CenterBillingService } from '../../../src/commerce/billing/center-billing.service.js';
import { setBillingDeploymentForTests } from '../../../src/commerce/billing/deployment.js';
import { EnvSwitch } from '../../../src/commerce/billing/env-switch.js';
import { BillingPoller } from '../../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { saasError } from '../../../src/commerce/common/messages.js';
import { LifecycleService } from '../../../src/commerce/lifecycle/lifecycle.service.js';
import { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { setOdooClientOptionsForTests } from '../../../src/commerce/odoo/odoo.service.js';
import { putSetting } from '../../../src/commerce/settings/platform-settings.js';
import { SubscriptionsService } from '../../../src/commerce/subscriptions/subscriptions.service.js';
import { env } from '../../../src/config/env.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { odooCallbackBody, signOdooCallback, type FakeInvoice } from '../../fakes/fake-odoo-server.js';
import { rng, seedsFromEnv, stepsFromEnv, type Rng } from './rng.js';

const h: BillingHarness = await startBillingHarness();

const SEEDS = seedsFromEnv([20261010, 4242, 917]);
const STEPS = stepsFromEnv(250);
const DAY = 86_400_000;
const HOUR = 3_600_000;
const LC = DEFAULT_LIFECYCLE;
const RANK: Record<AccessMode, number> = { full: 0, read_only: 1, billing_only: 2 };

/* ------------------------------------------------------------------ capture: logs (I11) and Odoo calls in flight (I10) */

const logs: string[] = [];
const capture = (level: string) => (...args: unknown[]) => {
  try {
    logs.push(`${level} ${JSON.stringify(args)}`);
  } catch {
    logs.push(`${level} ${String(args)}`);
  }
};
const LEVELS = ['log', 'error', 'warn', 'debug', 'verbose', 'fatal'] as const;
function captureLogs(): void {
  Logger.overrideLogger([...LEVELS]);
  Logger.overrideLogger({ log: capture('log'), error: capture('error'), warn: capture('warn'), debug: capture('debug'), verbose: capture('verbose'), fatal: capture('fatal') });
}
const origConsole = { log: console.log, warn: console.warn, error: console.error, info: console.info };

const inflight = new Map<string, number>();
const overlaps: string[] = [];
/** every Odoo call ECMS made: its environment and idempotency key (I10) */
const sent: { env: string; key: string | null; callname: string }[] = [];
const trackingFetch: typeof fetch = async (input, init) => {
  let key: string | null = null;
  try {
    const b = JSON.parse(String(init?.body)) as { params?: { environment?: string; callname?: string; data?: { idempotency_key?: string } } };
    key = b.params?.data?.idempotency_key ?? null;
    sent.push({ env: String(b.params?.environment), key, callname: String(b.params?.callname) });
  } catch {
    /* not JSON */
  }
  if (key) {
    const n = inflight.get(key) ?? 0;
    if (n > 0) overlaps.push(key);
    inflight.set(key, n + 1);
  }
  try {
    return await fetch(input, init);
  } finally {
    if (key) inflight.set(key, (inflight.get(key) ?? 1) - 1);
  }
};
const clientUp = () => setOdooClientOptionsForTests({ url: h.odoo.url, readTimeoutMs: 3_000, writeTimeoutMs: 3_000, fetch: trackingFetch });
/** Odoo unreachable from ECMS (a closed port: refused at once; a write is in doubt) */
const clientDown = () => setOdooClientOptionsForTests({ url: 'http://127.0.0.1:9/ecms/api/v1', readTimeoutMs: 500, writeTimeoutMs: 500, fetch: trackingFetch });

/* ------------------------------------------------------------------ the world */

interface Svc {
  billing: CenterBillingService;
  worker: BillingWorker;
  subs: SubscriptionsService;
  lb: SubscriptionBilling;
  lifecycle: LifecycleService;
  poller: BillingPoller;
  reconciler: BillingReconciler;
  envSwitch: EnvSwitch;
}
let svc: Svc;
function resolve(): void {
  const app = h.app;
  svc = {
    billing: app.get(CenterBillingService), worker: app.get(BillingWorker), subs: app.get(SubscriptionsService, { strict: false }),
    lb: app.get(SubscriptionBilling, { strict: false }), lifecycle: app.get(LifecycleService, { strict: false }), poller: app.get(BillingPoller),
    reconciler: app.get(BillingReconciler), envSwitch: app.get(EnvSwitch),
  };
  svc.worker.autoWake = false;
  // centers are platform rows only: no in-app reminder can be delivered (an offer comes from the owner's actions)
  app.get(SubscriptionReminders, { strict: false }).run = async () => ({ checked: 0, sent: 0, failed: 0 });
  captureLogs();
}

interface Settings {
  enforcement: 'off' | 'shadow' | 'on';
  billingEnabled: boolean;
  kill: boolean;
  testTenantIds: number[];
  production: boolean;
}
interface Oracle {
  env: OdooEnvironment;
  settings: Settings;
  odooUp: boolean;
  /** refs the fake ever had paid / in payment */
  everPaid: Set<string>;
  now: Date;
  /** fake invoices' tokens (I11) */
  tokens: Set<string>;
}

interface SubSnap {
  id: number;
  tenantId: number;
  state: SubscriptionState;
  billingMode: 'free' | 'invoice';
  currentPeriodEnd: string | null;
  exemptUntil: string | null;
  payOfferedAt: Date | null;
  access: AccessMode;
}
interface InvSnap {
  id: number;
  ref: string;
  number: string;
  subscriptionId: number;
  tenantId: number;
  kind: string;
  state: string;
  environment: OdooEnvironment;
  expectedGross: number;
  amountTotal: number | null;
  periodEnd: string;
  offeredAt: Date | null;
  payClickedAt: Date | null;
  pendingReference: { expires_at: string | null } | null;
  hasPayUrl: boolean;
  reconcileStatus: string | null;
  /** Σ billing_payments (the mirror) */
  received: number;
}
interface Snap {
  subs: Map<number, SubSnap>;
  invs: Map<number, InvSnap>;
  cursor: { env: string | null; at: Date | null; ok: boolean | null };
  maxEventId: number;
}

const d = (v: unknown): Date | null => (v == null ? null : v instanceof Date ? v : new Date(String(v)));

async function snapshot(): Promise<Snap> {
  const s = await platformDb().execute(sql`select s.id, s.tenant_id, s.state, s.billing_mode, s.current_period_end::text as cpe, s.exempt_until::text as ex,
    s.pay_offered_at, t.access from subscriptions s join tenants t on t.id = s.tenant_id`);
  const subs = new Map<number, SubSnap>();
  for (const x of s.rows as Record<string, unknown>[]) {
    subs.set(Number(x['id']), {
      id: Number(x['id']), tenantId: Number(x['tenant_id']), state: x['state'] as SubscriptionState, billingMode: x['billing_mode'] as 'free' | 'invoice',
      currentPeriodEnd: (x['cpe'] as string | null) ?? null, exemptUntil: (x['ex'] as string | null) ?? null, payOfferedAt: d(x['pay_offered_at']), access: x['access'] as AccessMode,
    });
  }
  const i = await platformDb().execute(sql`select id, ref::text as ref, number, subscription_id, tenant_id, kind, state, environment, expected_gross::float8 as eg,
    amount_total::float8 as at, period_end::text as pe, offered_at, pay_clicked_at, pending_reference, pay_url is not null as has_url, reconcile_status,
    coalesce((select sum(p.amount) from billing_payments p where p.invoice_id = billing_invoices.id), 0)::float8 as received from billing_invoices`);
  const invs = new Map<number, InvSnap>();
  for (const x of i.rows as Record<string, unknown>[]) {
    invs.set(Number(x['id']), {
      id: Number(x['id']), ref: String(x['ref']), number: String(x['number']), subscriptionId: Number(x['subscription_id']), tenantId: Number(x['tenant_id']),
      kind: String(x['kind']), state: String(x['state']), environment: x['environment'] as OdooEnvironment, expectedGross: Number(x['eg']),
      amountTotal: x['at'] == null ? null : Number(x['at']), periodEnd: String(x['pe']), offeredAt: d(x['offered_at']), payClickedAt: d(x['pay_clicked_at']),
      pendingReference: (x['pending_reference'] as { expires_at: string | null } | null) ?? null, hasPayUrl: x['has_url'] === true, reconcileStatus: (x['reconcile_status'] as string | null) ?? null,
      received: Number(x['received'] ?? 0),
    });
  }
  const c = (await platformDb().execute(sql`select environment, last_ping_at, last_ping_ok from billing_cursor where id = 1`)).rows[0] as Record<string, unknown> | undefined;
  const m = (await platformDb().execute(sql`select coalesce(max(id), 0)::int as m from subscription_events`)).rows[0] as { m: number };
  return { subs, invs, cursor: { env: (c?.['environment'] as string | null) ?? null, at: d(c?.['last_ping_at']), ok: (c?.['last_ping_ok'] as boolean | null) ?? null }, maxEventId: m.m };
}

/* ------------------------------------------------------------------ the model */

interface Center {
  tenantId: number;
  subscriptionId: number;
  slug: string;
  label: string;
}

type StepKind =
  | 'checkout' | 'view' | 'payClick' | 'oPay' | 'oPending' | 'oPaidLater' | 'oInPayment' | 'oSettle' | 'oPartial' | 'oDouble' | 'oUnreconcile' | 'oCancel'
  | 'oCredit' | 'cancelRef' | 'refresh' | 'callbacks' | 'flush' | 'loseCallbacks' | 'forged' | 'drain' | 'poll' | 'reconcile' | 'tick' | 'advance'
  | 'admin' | 'console' | 'ownerCancel' | 'settings' | 'envSwitch' | 'fault' | 'odooDown' | 'crash' | 'restart' | 'drift' | 'tamper' | 'sinkFail';

const WEIGHTS: (readonly [number, StepKind])[] = [
  [10, 'checkout'], [5, 'view'], [5, 'payClick'], [14, 'oPay'], [4, 'oPending'], [3, 'oPaidLater'], [2, 'oInPayment'], [2, 'oSettle'], [2, 'oPartial'],
  [1, 'oDouble'], [1, 'oUnreconcile'], [1, 'oCancel'], [1, 'oCredit'], [2, 'cancelRef'], [4, 'refresh'], [4, 'callbacks'], [3, 'flush'],
  [1, 'loseCallbacks'], [3, 'forged'], [10, 'drain'], [4, 'poll'], [2, 'reconcile'], [9, 'tick'], [11, 'advance'], [5, 'admin'], [5, 'console'],
  [2, 'ownerCancel'], [3, 'settings'], [1, 'envSwitch'], [3, 'fault'], [1, 'odooDown'], [2, 'crash'], [1, 'restart'], [1, 'drift'], [1, 'tamper'],
  [1, 'sinkFail'],
];

const details = {
  legalName: 'مركز النور التعليمي', legalNameEn: 'Al Nour', phoneE164: '+201012345678', email: 'owner@example.com', taxId: null, nationalId: null,
  address: { governorate: 'القاهرة', city: 'مدينة نصر', street: '15 شارع مكرم عبيد' }, lang: 'ar' as const,
};

/** The code of an expected API refusal (HttpException with a `code`), or null for anything else (a bug: rethrown). */
function apiCode(e: unknown): string | null {
  const r = (e as { response?: { code?: unknown } } | null)?.response;
  return r && typeof r.code === 'string' ? r.code : null;
}

const violations: string[] = [];

describe.skipIf(!h.up)('R1 money model (seeded random sequences, invariants after every step)', () => {
  let admin: { id: number; token: string };
  let prices: { month: number; year: number };
  const o: Oracle = {
    env: 'test', settings: { enforcement: 'on', billingEnabled: true, kill: false, testTenantIds: [], production: false }, odooUp: true,
    everPaid: new Set(), now: new Date(), tokens: new Set(),
  };
  /** current_period_end of every subscription after the last step (I3) */
  const lastEnd = new Map<number, string | null>();
  const stats: Record<string, number> = {};
  const bump = (k: string, n = 1) => (stats[k] = (stats[k] ?? 0) + n);

  beforeAll(async () => {
    console.log = capture('console.log');
    console.warn = capture('console.warn');
    console.info = capture('console.info');
    clientUp();
    resolve();
    prices = await h.prices();
    await h.enableBilling();
    await putSetting('enforcement', 'on', platformDb());
    admin = await h.adminToken();
    h.resetOdoo();
    o.now = new Date();
  }, 120_000);

  afterAll(async () => {
    Object.assign(console, origConsole);
    setBillingDeploymentForTests(null);
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = 'test';
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = false;
    process.stdout.write(`\n[R1 money model] seeds ${SEEDS.join(',')} × ${STEPS} steps; stats ${JSON.stringify(stats)}\n`);
    await h.dropAll();
  }, 180_000);

  /* ---------------------------------------------------------------- helpers */

  const today = () => cairoToday(o.now);
  const allowed = (tenantId: number, s: Settings = o.settings, environment: OdooEnvironment = o.env) =>
    !(environment === 'test' && s.production) || s.testTenantIds.includes(tenantId);

  async function recordPing(): Promise<void> {
    await platformDb().execute(sql`update billing_cursor set last_ping_at = ${o.now}, last_ping_ok = ${o.odooUp && !h.odoo.fake.env.suspended}, environment = coalesce(environment, ${o.env}) where id = 1`);
  }

  async function writeSettings(): Promise<void> {
    await putSetting('billing', { enabled: o.settings.billingEnabled, testTenantIds: o.settings.testTenantIds }, platformDb());
    await putSetting('enforcement', o.settings.enforcement, platformDb());
    (env() as { BILLING_KILL_SWITCH: boolean }).BILLING_KILL_SWITCH = o.settings.kill;
    setBillingDeploymentForTests(o.settings.production ? 'production' : null);
  }

  /** ops due now (a backoff / lease that the simulated time has passed) */
  async function forceDue(expireLeases: boolean): Promise<void> {
    await platformDb().execute(sql`update billing_ops set next_attempt_at = now() where state in ('pending', 'in_doubt') and next_attempt_at > now()`);
    if (expireLeases) await platformDb().execute(sql`update billing_ops set lease_until = now() - interval '1 second' where state = 'in_flight'`);
  }

  async function liveInvoice(c: Center): Promise<InvSnap | null> {
    const r = await platformDb().execute(sql`select id from billing_invoices where subscription_id = ${c.subscriptionId} and environment = ${o.env}
      and state in ('pending', 'open') order by id desc limit 1`);
    const id = (r.rows[0] as { id?: number } | undefined)?.id;
    return id ? (await snapshot()).invs.get(Number(id)) ?? null : null;
  }

  async function invoicesOf(c: Center): Promise<InvSnap[]> {
    return [...(await snapshot()).invs.values()].filter((i) => i.subscriptionId === c.subscriptionId);
  }

  /** fake invoices a payer could pay: posted, not fully paid, of a center of this world whose link was handed out */
  async function payable(cs: Center[], states: readonly string[] = ['not_paid', 'partial']): Promise<FakeInvoice[]> {
    const ours = new Set(cs.map((c) => c.subscriptionId));
    const snap = await snapshot();
    const byRef = new Map([...snap.invs.values()].map((i) => [i.ref, i]));
    return [...h.odoo.fake.invoices.values()].filter((f) => {
      const e = byRef.get(f.ecms_invoice_ref);
      return !!e && ours.has(e.subscriptionId) && f.state === 'posted' && states.includes(f.payment_state) && e.state !== 'pending';
    });
  }

  async function settleCallbacks(): Promise<void> {
    await h.odoo.fake.settle();
  }

  /* ---------------------------------------------------------------- the invariants */

  async function check(step: number, kind: StepKind, before: Snap, target: number | null, seed: number): Promise<void> {
    const after = await snapshot();
    const where = `[seed ${seed} step ${step} ${kind}]`;
    const fail = (m: string) => violations.push(`${where} ${m}`);

    // I9 tenants.access == accessFor(state)
    for (const s of after.subs.values()) if (s.access !== accessFor(s.state)) fail(`I9 tenant ${s.tenantId}: access ${s.access} ≠ accessFor(${s.state})`);

    // I2 one live invoice per (environment, subscription)
    const live = new Map<string, number>();
    for (const i of after.invs.values()) if (i.state === 'pending' || i.state === 'open') live.set(`${i.environment}:${i.subscriptionId}`, (live.get(`${i.environment}:${i.subscriptionId}`) ?? 0) + 1);
    for (const [k, n] of live) if (n > 1) fail(`I2 ${n} live invoices for ${k}`);

    // I5 paid ⇒ the Odoo total equals the list price
    for (const i of after.invs.values()) {
      if (i.state === 'paid' && (i.amountTotal === null || round2(i.amountTotal) !== round2(i.expectedGross))) fail(`I5 invoice ${i.number} paid with total ${i.amountTotal} ≠ ${i.expectedGross}`);
    }

    // I12 newly paid ⇒ the money mirrored with it covers the total (a credit note never pays a period)
    for (const i of after.invs.values()) {
      if (i.state !== 'paid' || before.invs.get(i.id)?.state === 'paid') continue;
      if (round2(i.received) < round2(i.amountTotal ?? i.expectedGross)) fail(`I12 invoice ${i.number} paid with ${i.received} received of ${i.amountTotal}`);
    }

    // I3 current_period_end never decreases
    for (const s of after.subs.values()) {
      const prev = lastEnd.get(s.id);
      if (prev && s.currentPeriodEnd && s.currentPeriodEnd < prev) fail(`I3 subscription ${s.id}: period end ${prev} → ${s.currentPeriodEnd}`);
      lastEnd.set(s.id, s.currentPeriodEnd);
    }

    // I1 / I7: every extension of this step comes from a paid pull of the current environment
    const ev = await platformDb().execute(sql`select id, subscription_id, tenant_id, kind, details from subscription_events where id > ${before.maxEventId}
      and kind in ('paid', 'period_extended') order by id`);
    for (const e of ev.rows as { id: number; subscription_id: number; tenant_id: number; kind: string; details: Record<string, unknown> }[]) {
      const inv = after.invs.get(Number(e.details['invoiceId']));
      if (!inv) {
        fail(`I1 event ${e.id} names an unknown invoice`);
        continue;
      }
      if (e.kind === 'paid' && e.details['applied'] !== true) {
        bump(`paidNotApplied:${String(e.details['why'])}`);
        continue;
      }
      if (e.kind === 'paid') bump(`paidApplied:${inv.kind}`);
      if (inv.state !== 'paid') fail(`I1 ${e.kind} for invoice ${inv.number} in state ${inv.state}`);
      if (inv.environment !== o.env) fail(`I1 ${e.kind} for invoice ${inv.number} of ${inv.environment} while ODOO_ENV=${o.env}`);
      if (!o.everPaid.has(inv.ref)) fail(`I1 ${e.kind} for invoice ${inv.number} Odoo never had paid`);
      if (inv.amountTotal === null || round2(inv.amountTotal) !== round2(inv.expectedGross)) fail(`I1 ${e.kind} for invoice ${inv.number} with a wrong total`);
      if (!allowed(inv.tenantId)) fail(`I7 ${e.kind} for invoice ${inv.number} of a center outside testTenantIds (production deployment, test env)`);
      const b = before.subs.get(e.subscription_id);
      if (b?.billingMode === 'free') fail(`I6 founding subscription ${e.subscription_id} extended by ${inv.number}`);
      if (e.kind === 'period_extended') {
        const a = after.subs.get(e.subscription_id);
        if (a?.currentPeriodEnd !== null && a?.currentPeriodEnd !== undefined && a.currentPeriodEnd < inv.periodEnd) fail(`I1 period end ${a.currentPeriodEnd} < the paid ${inv.periodEnd}`);
      }
    }

    // I4 at most once per invoice (events and the sink)
    const dupPaid = await platformDb().execute(sql`select details->>'invoiceId' as inv, count(*)::int as n from subscription_events where kind = 'paid'
      and (details->>'applied')::boolean group by 1 having count(*) > 1`);
    for (const x of dupPaid.rows as { inv: string; n: number }[]) fail(`I4 invoice ${x.inv} applied ${x.n} times`);
    const dupExt = await platformDb().execute(sql`select details->>'invoiceId' as inv, count(*)::int as n from subscription_events where kind = 'period_extended' group by 1 having count(*) > 1`);
    for (const x of dupExt.rows as { inv: string; n: number }[]) fail(`I4 invoice ${x.inv} extended ${x.n} times`);
    const sinkCount = new Map<number, number>();
    for (const p of h.sink.paid) sinkCount.set(p.invoiceId, (sinkCount.get(p.invoiceId) ?? 0) + 1);
    for (const [id, n] of sinkCount) if (n > 1) fail(`I4 the sink got invoice ${id} ${n} times`);

    // I6 founding: never invoiced, moved or extended while founding
    for (const a of after.subs.values()) {
      const b = before.subs.get(a.id);
      if (!b || b.billingMode !== 'free' || a.billingMode !== 'free') continue;
      if (a.state !== 'active') fail(`I6 founding subscription ${a.id} in state ${a.state}`);
      if (a.currentPeriodEnd !== b.currentPeriodEnd) fail(`I6 founding subscription ${a.id} period ${b.currentPeriodEnd} → ${a.currentPeriodEnd}`);
      for (const i of after.invs.values()) if (i.subscriptionId === a.id && !before.invs.has(i.id)) fail(`I6 founding subscription ${a.id} invoiced (${i.number})`);
    }

    // I8 no restriction without RESTRICT_OK (the tick) or an admin's force-state on that center
    for (const a of after.subs.values()) {
      const b = before.subs.get(a.id);
      if (!b || RANK[accessFor(a.state)] <= RANK[accessFor(b.state)]) continue;
      if (kind === 'admin' && target === a.tenantId) continue;
      if (kind !== 'tick') {
        fail(`I8 subscription ${a.id} restricted ${b.state} → ${a.state} by a ${kind} step`);
        continue;
      }
      const why = restrictBlocker(before, b, a.state);
      if (why) fail(`I8 subscription ${a.id} restricted ${b.state} → ${a.state} although ${why}`);
      bump(`restricted:${a.state}`);
    }

    // I10 Odoo calls: one in flight per key, the current environment only
    if (overlaps.length) fail(`I10 two calls in flight for ${overlaps.splice(0).join(', ')}`);
    for (const c of sent.splice(0)) if (c.env !== o.env) fail(`I10 a ${c.callname} call in ${c.env} while ODOO_ENV=${o.env}`);

    // the fake's paid states (for I1 of the next steps) and its tokens (I11)
    for (const f of h.odoo.fake.invoices.values()) {
      if (f.payment_state === 'paid' || f.payment_state === 'in_payment') o.everPaid.add(f.ecms_invoice_ref);
      if (f.token) o.tokens.add(f.token);
    }
  }

  /** The first RESTRICT_OK condition the BEFORE snapshot did not meet (the tick ran on it), or null. */
  function restrictBlocker(before: Snap, sub: SubSnap, to: SubscriptionState): string | null {
    const s = o.settings;
    const now = o.now;
    if (s.enforcement !== 'on') return `enforcement ${s.enforcement}`;
    if (!s.billingEnabled || s.kill) return 'billing is off';
    const c = before.cursor;
    if (!c.ok || !c.at || (c.env !== null && c.env !== o.env) || now.getTime() - c.at.getTime() > 24 * HOUR) return 'no successful ping within 24 h';
    if (!allowed(sub.tenantId)) return 'the center is not a test tenant';
    if (sub.exemptUntil && sub.exemptUntil >= cairoToday(now)) return 'exempt';
    const live = [...before.invs.values()].filter((i) => i.subscriptionId === sub.id && i.environment === o.env && (i.state === 'pending' || i.state === 'open'))
      .sort((x, y) => y.id - x.id)[0] ?? null;
    if (to === 'read_only' || to === 'locked') {
      const offered = live ? (live.state === 'open' && live.reconcileStatus !== 'mismatch' && live.hasPayUrl ? live.offeredAt : null) : sub.currentPeriodEnd ? null : sub.payOfferedAt;
      if (!offered || now.getTime() - offered.getTime() < LC.offeredMinDays * DAY) return `no way to pay offered ${LC.offeredMinDays} days earlier`;
    }
    if (live) {
      const p = live.pendingReference;
      if (p && (!p.expires_at || Date.parse(p.expires_at) > now.getTime())) return 'a Pay-at-Fawry reference is live';
      if (live.payClickedAt && now.getTime() - live.payClickedAt.getTime() < 2 * HOUR) return '«الدفع الآن» was clicked < 2 h ago';
    }
    return null;
  }

  /* ---------------------------------------------------------------- centers */

  async function centers(r: Rng): Promise<Center[]> {
    const t = today();
    const mk = async (label: string, o2: Parameters<BillingHarness['center']>[0], sqlPatch?: (c: Center) => Promise<void>, withDetails = true): Promise<Center> => {
      const c = await h.center(o2);
      const center = { ...c, label };
      if (withDetails) await svc.billing.saveDetails(c.tenantId, 1, details);
      if (sqlPatch) await sqlPatch(center);
      return center;
    };
    const list = [
      await mk('trial', { trialEndsAt: addDays(t, r.int(1, 6)) }),
      await mk('monthly', { state: 'active', currentPeriodEnd: addDays(t, r.int(0, 8)) }, async (c) => {
        await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month', trial_ends_at = null where id = ${c.subscriptionId}`);
      }),
      await mk('yearly', { state: 'active', currentPeriodEnd: addDays(t, r.int(3, 16)) }, async (c) => {
        await platformDb().execute(sql`update subscriptions set price_id = ${prices.year}, period = 'year', trial_ends_at = null where id = ${c.subscriptionId}`);
      }),
      await mk('lapsed', { state: 'past_due', trialEndsAt: addDays(t, -2) }, async (c) => {
        await platformDb().execute(sql`update subscriptions set grace_ends_at = ${addDays(t, r.int(0, 2))}::date, pay_offered_at = ${new Date(o.now.getTime() - 4 * DAY)}
          where id = ${c.subscriptionId}`);
      }, r.bool(0.7)),
      await mk('readonly', { state: 'read_only', currentPeriodEnd: addDays(t, -10) }, async (c) => {
        await platformDb().execute(sql`update subscriptions set price_id = ${prices.month}, period = 'month', trial_ends_at = null,
          read_only_ends_at = ${addDays(t, r.int(1, 4))}::date where id = ${c.subscriptionId}`);
        await platformDb().execute(sql`update tenants set access = 'read_only' where id = ${c.tenantId}`);
      }),
      await mk('founding', { free: true }),
      await mk('allowlisted', { trialEndsAt: addDays(t, r.int(1, 10)) }),
    ];
    o.settings.testTenantIds = [...new Set([...o.settings.testTenantIds, list[6]!.tenantId, ...(r.bool() ? [list[1]!.tenantId] : [])])];
    await writeSettings();
    return list;
  }

  /* ---------------------------------------------------------------- steps */

  async function step(kind: StepKind, r: Rng, cs: Center[]): Promise<number | null> {
    const c = r.pick(cs);
    const tolerate = async (label: string, fn: () => Promise<unknown>): Promise<void> => {
      try {
        await fn();
        bump(`${label}:ok`);
      } catch (e) {
        const code = apiCode(e);
        if (!code) throw e;
        const why = (e as { response?: { details?: { blockedBy?: string; why?: string } } }).response?.details;
        bump(`${label}:${code}${why?.blockedBy ? `:${why.blockedBy}` : why?.why ? `:${why.why}` : ''}`);
      }
    };
    switch (kind) {
      case 'checkout':
        await tolerate('checkout', () => svc.billing.checkout(c.tenantId, 1, r.pick(['month', 'year'] as SaasPeriod[]), o.now));
        return null;
      case 'view':
        await tolerate('view', () => svc.billing.view(c.tenantId, o.now));
        await tolerate('centerView', () => svc.subs.centerView(c.tenantId, { offerCheckout: (s) => svc.lb.checkoutPossible(platformDb(), s, o.now) }, o.now));
        return null;
      case 'payClick': {
        const inv = await liveInvoice(c);
        if (inv) await tolerate('pay', () => svc.billing.pay(c.tenantId, inv.ref, o.now));
        return null;
      }
      case 'oPay':
      case 'oPending':
      case 'oPaidLater':
      case 'oInPayment':
      case 'oPartial':
      case 'oCancel':
      case 'oCredit': {
        const list = await payable(cs, ['not_paid', 'partial']);
        // mostly what the owner is offered (open in ECMS, this environment); sometimes a link from before (voided, the other environment)
        const offered = await (async () => {
          const snap = await snapshot();
          const open = new Set([...snap.invs.values()].filter((i) => i.state === 'open' && i.environment === o.env).map((i) => i.ref));
          return list.filter((f) => open.has(f.ecms_invoice_ref));
        })();
        const base = offered.length && r.bool(0.75) ? offered : list;
        const pick = kind === 'oPaidLater' ? base.filter((f) => f.pending_transactions.length) : base;
        if (!pick.length) return null;
        const f = r.pick(pick);
        const ref = f.ecms_invoice_ref;
        if (kind === 'oPay') h.odoo.fake.pay(ref, { method: r.pick(['card', 'wallet', 'myfawry', 'bank'] as const) });
        if (kind === 'oPaidLater') h.odoo.fake.pay(ref, { method: 'pay_at_fawry' });
        if (kind === 'oPending') h.odoo.fake.pending(ref, { expiresAt: new Date(o.now.getTime() + r.int(1, 72) * HOUR).toISOString().replace(/\.\d{3}Z$/, 'Z'), refuse: r.bool(0.2) });
        if (kind === 'oInPayment') h.odoo.fake.pay(ref, { method: 'bank', inPayment: true });
        if (kind === 'oPartial') h.odoo.fake.pay(ref, { method: 'manual', amount: round2(f.amount_residual / 2) });
        if (kind === 'oCancel' && !f.pending_transactions.length && f.payment_state === 'not_paid') h.odoo.fake.cancelInOdoo(ref);
        if (kind === 'oCredit' && f.payment_state === 'not_paid') h.odoo.fake.creditInOdoo(ref);
        bump(kind);
        await settleCallbacks();
        if (kind === 'oPending' && r.bool(0.6)) {
          // the payer lands back on the return page (?inv=): the reference is pulled at once
          const e = [...(await snapshot()).invs.values()].find((i) => i.ref === ref);
          if (e && e.environment === o.env) await tolerate('refresh', () => svc.billing.refresh(e.tenantId, ref, o.now));
        }
        return null;
      }
      case 'oSettle': {
        const list = (await payable(cs, ['in_payment']));
        if (list.length) h.odoo.fake.pay(r.pick(list).ecms_invoice_ref, { settle: true });
        await settleCallbacks();
        return null;
      }
      case 'oDouble': {
        const list = await payable(cs, ['paid']);
        if (list.length) h.odoo.fake.pay(r.pick(list).ecms_invoice_ref, { method: 'card', amount: 100 });
        return null;
      }
      case 'oUnreconcile': {
        // the accountant unreconciles a payment in Odoo: paid → not paid (ECMS never goes back: an alert)
        const list = await payable(cs, ['paid', 'in_payment']);
        if (!list.length) return null;
        const f = r.pick(list);
        f.payment_state = 'not_paid';
        f.amount_residual = f.amount_total;
        f.payments = [];
        bump('oUnreconcile');
        return null;
      }
      case 'cancelRef': {
        const inv = await liveInvoice(c);
        if (inv?.pendingReference) await tolerate('cancelRef', () => svc.billing.cancelReference(c.tenantId, inv.ref, 'owner:1'));
        return null;
      }
      case 'refresh': {
        const invs = (await invoicesOf(c)).filter((i) => i.environment === o.env);
        if (invs.length) await tolerate('refresh', () => svc.billing.refresh(c.tenantId, r.pick(invs).ref, o.now));
        return null;
      }
      case 'callbacks': {
        const f = h.odoo.fake;
        f.callbackSettings = {
          duplicate: r.bool(0.3), reorder: r.bool(0.3), badSignature: r.bool(0.1), delayMs: r.bool(0.2) ? r.int(10, 200) : 0, hold: r.bool(0.3),
        };
        f.env.callbackUrl = r.bool(0.15) ? null : h.doorbellUrl(); // null: delivery fails (Odoo retries later = a flush)
        bump('callbacks');
        return null;
      }
      case 'flush': {
        h.odoo.fake.env.callbackUrl = h.doorbellUrl();
        h.odoo.fake.callbackSettings = { ...h.odoo.fake.callbackSettings, badSignature: false };
        await h.odoo.fake.flushCallbacks();
        await settleCallbacks();
        return null;
      }
      case 'loseCallbacks': {
        // Odoo gave up on them (dead after 31 h): only list_events, the return page and the reconciliation are left
        const f = h.odoo.fake as unknown as { held: unknown[]; failed: unknown[] };
        bump('lostCallbacks', f.held.length + f.failed.length);
        f.held = [];
        f.failed = [];
        return null;
      }
      case 'forged':
        await forged(r, cs);
        return null;
      case 'drain':
        if (r.bool(0.3)) await forceDue(false);
        await svc.worker.drain();
        return null;
      case 'poll':
        await svc.poller.pollEvents();
        await svc.poller.pullWatched(o.now);
        return null;
      case 'reconcile':
        // the real clock: its 35-day lookback is over updated_at, which the database writes in real time
        await svc.reconciler.run(new Date());
        return null;
      case 'tick':
        await svc.lifecycle.tick(o.now);
        return null;
      case 'advance': {
        if (r.bool(0.4)) {
          // to just across the next Cairo midnight
          const d0 = cairoToday(o.now);
          let t = o.now.getTime();
          while (cairoToday(new Date(t)) === d0) t += HOUR;
          o.now = new Date(t - r.int(0, 50) * 60_000 + r.int(1, 30) * 60_000);
        } else {
          o.now = new Date(o.now.getTime() + (r.bool(0.3) ? r.int(10, 180) * 60_000 : r.int(1, 96) * HOUR));
        }
        // an outage or a kill switch does not last forever
        if (!o.odooUp && r.bool(0.5)) {
          o.odooUp = true;
          clientUp();
        }
        if (o.settings.kill && r.bool(0.3)) {
          o.settings.kill = false;
          await writeSettings();
        }
        await recordPing();
        await forceDue(true);
        (svc.worker as unknown as { lastProbe: number }).lastProbe = 0; // ≥ 5 minutes passed: a paused worker probes again
        return null;
      }
      case 'admin':
        return admin_(r, c);
      case 'console':
        await consoleAction(r, c);
        return null;
      case 'ownerCancel':
        await tolerate('ownerCancel', () => svc.subs.setCancelAtPeriodEnd(c.tenantId, 1, { cancel: r.bool(0.6), reason: 'R1' }, svc.lb.cancelHooks()));
        return null;
      case 'settings': {
        const s = o.settings;
        const what = r.pick(['enforcement', 'billing', 'kill', 'allowlist', 'deployment'] as const);
        if (what === 'enforcement') s.enforcement = r.weighted([[1, 'off'], [1, 'shadow'], [3, 'on']] as const);
        if (what === 'billing') s.billingEnabled = r.bool(0.8);
        if (what === 'kill') s.kill = r.bool(0.1);
        if (what === 'allowlist') s.testTenantIds = cs.filter(() => r.bool(0.4)).map((x) => x.tenantId);
        if (what === 'deployment') s.production = r.bool(0.3);
        await writeSettings();
        bump(`settings:${what}`);
        return null;
      }
      case 'envSwitch':
        await switchEnv(r, cs);
        return null;
      case 'fault': {
        const callname = r.pick(['create_invoice', 'upsert_customer', 'upsert_product', 'get_invoice', 'cancel_invoice', 'credit_invoice', 'cancel_pending_reference', 'list_events', 'get_invoices', 'refresh_pay_link']);
        const kind2 = r.pick(['timeout', 'drop_response', 'http500', 'rpc_error', 'envelope', 'in_progress'] as const);
        h.odoo.fake.faults.push({ callname, kind: kind2, applied: r.bool(0.6), times: r.int(1, 3), ...(kind2 === 'timeout' ? { delayMs: 3_300 } : {}) });
        bump(`fault:${kind2}`);
        return null;
      }
      case 'odooDown':
        o.odooUp = !o.odooUp;
        if (o.odooUp) clientUp();
        else clientDown();
        await recordPing();
        bump(o.odooUp ? 'odooUp' : 'odooDown');
        return null;
      case 'crash':
        await crash(r);
        return null;
      case 'restart':
        await h.restart();
        resolve();
        bump('restart');
        return null;
      case 'drift':
        h.odoo.fake.env.amountDrift = h.odoo.fake.env.amountDrift ? 0 : r.pick([0.01, 1, 140]);
        bump(`drift:${h.odoo.fake.env.amountDrift}`);
        return null;
      case 'tamper': {
        // Odoo's total of an open invoice changes (an accountant edits it): paying it must never activate
        const snap = await snapshot();
        const open = new Set([...snap.invs.values()].filter((i) => i.state === 'open').map((i) => i.ref));
        const list = (await payable(cs, ['not_paid'])).filter((f) => open.has(f.ecms_invoice_ref));
        if (!list.length) return null;
        const f = r.pick(list);
        f.amount_total = round2(f.amount_total - 1);
        bump('tamper');
        return null;
      }
      case 'sinkFail':
        h.sink.failNext = true;
        await forceDue(false);
        await svc.worker.drain();
        h.sink.failNext = false;
        return null;
    }
  }

  async function admin_(r: Rng, c: Center): Promise<number> {
    const action = r.pick(['extend-trial', 'exempt', 'force-state', 'set-plan', 'set-founding', 'set-founding', 'note'] as SubscriptionOverride[]);
    const body: Record<string, unknown> = { reason: 'R1 model' };
    if (action === 'extend-trial') body['days'] = r.int(1, 20);
    if (action === 'exempt') body['exemptUntil'] = r.bool(0.8) ? addDays(today(), r.int(-3, 10)) : null;
    if (action === 'force-state') body['state'] = r.pick(SUBSCRIPTION_STATES);
    if (action === 'set-plan') Object.assign(body, { planCode: 'standard', period: r.pick(['month', 'year']), when: r.pick(['now', 'renewal']) });
    if (action === 'set-founding') body['founding'] = r.bool(0.5);
    const hooks = svc.lb.overrideHooks((why) => saasError('subscription_override_invalid', { action, why }));
    try {
      await svc.subs.override(c.tenantId, action, body as never, admin.id, hooks);
      bump(`admin:${action}:ok`);
    } catch (e) {
      const code = apiCode(e);
      if (!code) throw e;
      bump(`admin:${action}:${code}`);
    }
    return c.tenantId;
  }

  async function consoleAction(r: Rng, c: Center): Promise<void> {
    if (r.bool(0.4)) {
      // «إصدار فاتورة»: a manual / reactivation invoice, its first day anywhere from two months ago to a month ahead
      const body = {
        kind: r.pick(['manual', 'reactivation'] as const), period: r.pick(['month', 'year'] as const), reason: 'R1 issue',
        ...(r.bool(0.7) ? { periodStart: addDays(today(), r.int(-60, 30)) } : {}),
      };
      const res = await h.call<{ code?: string; details?: { blockedBy?: string } }>('POST', API.platform.billing.issue(c.tenantId), { token: admin.token, body });
      if (res.status >= 500 && res.body?.code !== 'billing_unavailable') violations.push(`console issue for ${c.label}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
      bump(`console:issue:${res.status}${res.body?.details?.blockedBy ? `:${res.body.details.blockedBy}` : ''}`);
      return;
    }
    const invs = (await invoicesOf(c)).filter((i) => i.environment === o.env);
    if (!invs.length) return;
    const inv = r.pick(invs);
    const action = r.pick(['resync', 'cancel', 'credit', 'cancel-reference', 'refresh-link'] as const);
    const body: Record<string, unknown> = { reason: 'R1 console' };
    if (action === 'credit' && r.bool()) body['amount'] = round2(inv.expectedGross / r.pick([1, 2, 4]));
    const res = await h.call<{ code?: string }>('POST', API.platform.billing.invoiceAction(inv.id, action), { token: admin.token, body });
    if (res.status >= 500 && res.body?.code !== 'billing_unavailable') violations.push(`console ${action} on ${inv.number}: HTTP ${res.status} ${JSON.stringify(res.body)}`);
    bump(`console:${action}:${res.status}`);
    const text = JSON.stringify(res.body);
    if (/access_token/.test(text)) violations.push(`I11 console ${action} answered a link with a token`);
  }

  async function forged(r: Rng, cs: Center[]): Promise<void> {
    const invs = [...(await snapshot()).invs.values()].filter((i) => cs.some((c) => c.subscriptionId === i.subscriptionId));
    const ref = invs.length && r.bool(0.8) ? r.pick(invs).ref : r.uuid();
    const variant = r.pick(['bad_secret', 'stale', 'unknown_ref', 'other_env', 'lying', 'replay', 'bad_body'] as const);
    const eventId = variant === 'replay' && h.odoo.fake.events.length ? r.pick(h.odoo.fake.events).event_id : randomUUID();
    const environment: OdooEnvironment = variant === 'other_env' ? (o.env === 'test' ? 'production' : 'test') : o.env;
    const body = variant === 'bad_body'
      ? `{"event_id":"${eventId}","type":"invoice.paid"}`
      : odooCallbackBody({ event_id: eventId, type: 'invoice.paid', occurred_at: new Date().toISOString().replace(/\.\d{3}Z$/, 'Z'), environment, ecms_invoice_ref: variant === 'unknown_ref' ? r.uuid() : ref });
    const ts = String(Math.floor(Date.now() / 1000) - (variant === 'stale' ? 301 + r.int(0, 5000) : 0));
    const sig = signOdooCallback(variant === 'bad_secret' ? `${CALLBACK_SECRET}x` : CALLBACK_SECRET, ts, body);
    const res = await h.call('POST', '/api/public/billing/odoo-events', { raw: body, headers: { 'x-ecms-event-id': eventId, 'x-ecms-timestamp': ts, 'x-ecms-signature': sig } });
    const want = variant === 'bad_secret' || variant === 'stale' ? 401 : variant === 'bad_body' ? 400 : 204;
    if (res.status !== want) violations.push(`doorbell ${variant}: HTTP ${res.status}, expected ${want}`);
    bump(`forged:${variant}:${res.status}`);
  }

  /** A worker claimed a due op, maybe reached Odoo with it, and died (its 2-second lease expires; the next holder resends). */
  async function crash(r: Rng): Promise<void> {
    const token = randomUUID();
    // the seed picks the op (reproducible), not the database
    const due = (await platformDb().execute(sql`select id from billing_ops where environment = ${o.env} and state in ('pending', 'in_doubt') order by id`)).rows as { id: number }[];
    if (!due.length) return;
    const pick = Number(r.pick(due).id);
    const res = await platformDb().execute(sql`
      update billing_ops o set state = 'in_flight', lease_until = now() + interval '2 seconds', lock_token = ${token}::uuid, attempts = o.attempts + 1, updated_at = now()
       where o.id = ${pick} and o.state in ('pending', 'in_doubt')
      returning o.kind, o.params`);
    const op = res.rows[0] as { kind: string; params: Record<string, unknown> } | undefined;
    if (!op) return;
    bump(`crash:${op.kind}`);
    if (!o.odooUp || !r.bool(0.6)) return;
    // the call reached Odoo (applied), the answer never came back
    const callname = op.kind === 'pull_invoice' ? 'get_invoice' : op.kind;
    const data = Object.fromEntries(Object.entries(op.params).filter(([k]) => !k.startsWith('_')));
    h.odoo.fake.handle({ jsonrpc: '2.0', id: 1, method: 'call', params: { publickey: PUBLIC_KEY, callname, environment: o.env, data } }, `Bearer ${CLIENT_SECRET}`);
    await settleCallbacks();
  }

  /** ODOO_ENV flips (the boot of a new deployment): the switch voids the old environment's invoices; issuing never blocks. */
  async function switchEnv(r: Rng, cs: Center[]): Promise<void> {
    const to: OdooEnvironment = o.env === 'test' ? 'production' : 'test';
    (env() as { ODOO_ENV: OdooEnvironment }).ODOO_ENV = to;
    o.env = to;
    if (r.bool(0.5)) {
      await h.restart();
      resolve();
    }
    const res = await svc.envSwitch.run();
    bump(`envSwitch:${res.from}->${res.to}:${res.cancelledInvoices}`);
    await recordPing();
    // an env switch never blocks issuing: nothing live of the new environment is left by the old one
    for (const c of cs) {
      const live = await liveInvoice(c);
      if (live && live.environment !== to) violations.push(`env switch left ${live.number} (${live.environment}) live`);
    }
    const old = await platformDb().execute(sql`select count(*)::int as n from billing_invoices where environment <> ${to} and state in ('pending', 'open')`);
    if ((old.rows[0] as { n: number }).n) violations.push(`env switch left ${(old.rows[0] as { n: number }).n} live invoice(s) of the old environment`);
  }

  /* ---------------------------------------------------------------- the end of a seed */

  async function quiesce(): Promise<void> {
    h.resetOdoo();
    h.odoo.fake.env.amountDrift = 0;
    o.odooUp = true;
    clientUp();
    await recordPing();
    svc.worker.resume();
    h.sink.failNext = false;
    await h.odoo.fake.flushCallbacks();
    await settleCallbacks();
    for (let k = 0; k < 6; k++) {
      await forceDue(true);
      await svc.worker.drain();
      if (k === 2) {
        await svc.poller.pollEvents();
        await svc.poller.pullWatched(o.now);
      }
      if (k === 3) await svc.reconciler.run(new Date());
    }
  }

  async function liveness(seed: number): Promise<void> {
    const where = `[seed ${seed} end]`;
    const snap = await snapshot();
    const byRef = new Map([...snap.invs.values()].map((i) => [i.ref, i]));
    const alerts = new Set(((await platformDb().execute(sql`select kind, subject from ops_alerts`)).rows as { kind: string; subject: string }[]).map((a) => `${a.kind}|${a.subject}`));
    let otherEnv = 0;
    for (const f of h.odoo.fake.invoices.values()) {
      if (f.payment_state !== 'paid' && f.payment_state !== 'in_payment') continue;
      const e = byRef.get(f.ecms_invoice_ref);
      if (!e) continue;
      if (e.environment !== o.env) {
        if (e.state !== 'paid') otherEnv++;
        continue;
      }
      const sub = snap.subs.get(e.subscriptionId);
      const okTenant = allowed(e.tenantId);
      if (round2(f.amount_total) !== round2(e.expectedGross)) {
        // paid in ECMS: I5 already holds that the total ECMS applied was right (an edit in Odoo after the fact is the reconciliation's)
        if (e.state === 'paid') continue;
        if (!alerts.has(`billing_amount_mismatch|${e.number}`) && !alerts.has(`billing_reconcile|amount_mismatch:${e.number}`)) {
          violations.push(`${where} L1 ${e.number}: a wrong total paid in Odoo, not reported`);
        }
        continue;
      }
      if (e.state === 'paid' || !okTenant) continue;
      if ((e.state === 'cancelled' || e.state === 'credited') && alerts.has(`billing_reconcile|odoo_paid_ecms_open:${e.number}`)) continue;
      // settled partly by a credit note (money + credit note = Odoo's `paid`): never applied, reported (R1-F7)
      const money = round2(f.payments.reduce((sum, p) => sum + p.amount, 0));
      if (e.state === 'open' && money < round2(f.amount_total) && alerts.has(`billing_reconcile|odoo_paid_ecms_open:${e.number}`)) {
        bump('creditSettledReported');
        continue;
      }
      violations.push(`${where} L1 lost payment: ${e.number} paid in Odoo (${f.payment_state}), ECMS ${e.state} (${sub?.state}), nothing reported`);
    }
    if (otherEnv) bump('otherEnvPaymentsNotApplied', otherEnv);
    const stuck = await platformDb().execute(sql`select count(*)::int as n from billing_ops where state = 'in_flight'`);
    if ((stuck.rows[0] as { n: number }).n) violations.push(`${where} L2 ${(stuck.rows[0] as { n: number }).n} op(s) stuck in flight`);

    // I11: no secret-bearing link anywhere it must not be
    const tables = await platformDb().execute(sql`
      select 'ops' as t, coalesce(result::text, '') || ' ' || coalesce(last_error, '') as v from billing_ops
      union all select 'events', coalesce(type, '') || ' ' || coalesce(outcome, '') || ' ' || coalesce(invoice_ref, '') from billing_events
      union all select 'calls', row_to_json(c)::text from billing_calls c
      union all select 'audit', coalesce(details::text, '') from platform_audit
      union all select 'sub_events', coalesce(details::text, '') || ' ' || coalesce(reason, '') from subscription_events
      union all select 'alerts', coalesce(details::text, '') || ' ' || subject from ops_alerts`);
    const hay = [...(tables.rows as { t: string; v: string }[]).map((x) => [x.t, x.v] as const), ...logs.map((l) => ['logs', l] as const)];
    for (const [t, v] of hay) {
      if (/access_token/i.test(v)) violations.push(`${where} I11 an access token in ${t}: ${v.slice(0, 160)}`);
      for (const tok of o.tokens) if (tok.length >= 8 && v.includes(tok)) violations.push(`${where} I11 a pay token in ${t}`);
    }
    logs.length = 0;
  }

  /* ---------------------------------------------------------------- the runs */

  for (const seed of SEEDS) {
    it(`seed ${seed}: ${STEPS} random steps, the invariants after every step and liveness at the end`, async () => {
      const r = rng(seed);
      const cs = await centers(r);
      await recordPing();
      let before = await snapshot();
      for (const s of before.subs.values()) lastEnd.set(s.id, s.currentPeriodEnd);
      const trail: string[] = [];
      for (let n = 0; n < STEPS; n++) {
        const kind = r.weighted(WEIGHTS);
        trail.push(kind);
        bump(`step:${kind}`);
        let target: number | null = null;
        try {
          target = await step(kind, r, cs);
        } catch (e) {
          violations.push(`[seed ${seed} step ${n} ${kind}] unexpected error: ${(e as Error).stack?.split('\n').slice(0, 4).join(' | ')}`);
        }
        await check(n, kind, before, target, seed);
        if (violations.length) break;
        before = await snapshot();
      }
      if (!violations.length) {
        await quiesce();
        await check(STEPS, 'drain', before, null, seed);
        await liveness(seed);
      }
      if (violations.length) {
        const out = violations.splice(0);
        throw new Error(`R1 money model, seed ${seed}:\n${out.slice(0, 25).join('\n')}\nlast steps: ${trail.slice(-25).join(' → ')}`);
      }
    }, 900_000);
  }
});
