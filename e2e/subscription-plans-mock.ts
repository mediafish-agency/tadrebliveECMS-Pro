/**
 * A stand-in for B1's Phase 10 owner endpoints (docs/CONTRACTS.md «Phase 10 — step 0», docs/PHASE10-PLANS-PLAN.md §3.6)
 * in the browser, through Playwright's request routing — W1's e2e (e2e/subscription-plans.spec.ts) runs before B1 lands,
 * against the contract's DTOs and the shared money rule (`saasProrate`). It is NOT the API: every other request (boot,
 * auth, «التعلّم») goes to the real one. OWNER: W1.
 *
 * What it keeps to (the contract's rules 2–5):
 *  - GET subscription / billing answer the world's `view` (with `planState`) and `billing` (with `checkout.plans`,
 *    `addons`, `linesSupported`);
 *  - POST orders `{period, planCode?, addons?}` creates an order with lines (the plan line + one line for the packs),
 *    `expected_gross` = Σ lines; GET orders/:ref answers it (the method list page);
 *  - POST change/quote prorates with `saasProrate(today, [the running period], target)` (one segment; refusals →
 *    `blockedBy`); POST change requires `expectedGross` = the quote's total (else 409 change_quote_changed with the fresh
 *    quote) and creates a `change` order [today, period end]; `world.priceMovesOnce` makes the next change answer 409
 *    with a quote one day later (the day moved);
 *  - PUT renewal writes the next plan / period / packs into `planState` (nextPlan, nextPeriod, nextQuantity) and answers
 *    the view; `world.renewalRefusal` answers 409 renewal_choice_blocked {why};
 *  - «التعلّم»: `world.usage` answers GET usage; `world.uploadRefusal` refuses POST uploads with 409 learn_quota_exceeded.
 */
import type { BrowserContext, Page, Route } from '@playwright/test';
import {
  API, LEARNING_PATHS, SAAS_PLAN_ERRORS, SAAS_STORAGE_ADDON, addDays, saasLineDescription, saasProrate,
  type CenterSubscriptionView, type LearnQuotaExceededDetails, type LrnUsageDto, type SaasCenterBillingView, type SaasChangeQuote, type SaasChangeRequest,
  type SaasCheckoutPlanOption, type SaasCreateOrderRequest, type SaasLineDto, type SaasOrderDto, type SaasOrderView, type SaasPeriod, type SaasRenewalChoiceRequest,
} from '@ecms/shared';

export interface PlansWorld {
  /** Cairo today (the proration's day) */
  today: string;
  view: CenterSubscriptionView;
  billing: SaasCenterBillingView;
  orders: Map<string, SaasOrderDto>;
  /** every request the mock answered: `METHOD path` + its body */
  calls: { call: string; body: unknown }[];
  /** the next POST change answers 409 change_quote_changed with the quote of the next day */
  priceMovesOnce?: boolean;
  renewalRefusal?: string | null;
  usage?: LrnUsageDto | null;
  uploadRefusal?: LearnQuotaExceededDetails | null;
  seq: number;
}

const json = (route: Route, status: number, body: unknown) => route.fulfill({ status, contentType: 'application/json', headers: { 'cache-control': 'no-store' }, body: JSON.stringify(body) });
const refuse = (route: Route, code: keyof typeof SAAS_PLAN_ERRORS | 'learn_quota_exceeded', details?: Record<string, unknown>) => {
  const status = code === 'learn_quota_exceeded' ? 409 : SAAS_PLAN_ERRORS[code].status;
  const message = code === 'learn_quota_exceeded' ? { ar: 'امتلأت مساحة التعلّم.', en: 'Learning storage is full.' } : SAAS_PLAN_ERRORS[code].message;
  return json(route, status, { statusCode: status, code, message, details });
};

const planOf = (w: PlansWorld, code: string | undefined): SaasCheckoutPlanOption | undefined => w.billing.checkout.plans?.find((p) => p.code === (code ?? w.view.plan.code));
const packAddon = (w: PlansWorld) => w.billing.checkout.addons?.find((a) => a.code === SAAS_STORAGE_ADDON);
const priceOf = (prices: { period: SaasPeriod; amountGross: number }[] | undefined, period: SaasPeriod) => prices?.find((p) => p.period === period)?.amountGross ?? 0;

function line(n: number, l: Omit<SaasLineDto, 'lineNo' | 'description'>): SaasLineDto {
  return { ...l, lineNo: n, description: saasLineDescription(l) };
}

function newOrder(w: PlansWorld, kind: string, period: SaasPeriod, start: string, end: string, lines: SaasLineDto[], planCode: string): SaasOrderDto {
  w.seq += 1;
  const ref = `00000000-0000-4000-8000-${String(w.seq).padStart(12, '0')}`;
  const amount = Math.round(lines.reduce((s, l) => s + Math.round(l.amountGross * 100), 0)) / 100;
  const o = {
    ref, number: `ORD-2026-${String(900 + w.seq).padStart(6, '0')}`, kind, state: 'awaiting_payment', period, periodStart: start, periodEnd: end, dueDate: w.today,
    amountGross: amount, amountUntaxed: null, amountTax: null, currency: 'EGP', method: null, attemptNo: 0, attempt: null, payable: true, paymentInProgress: false,
    expiresAt: null, paidAt: null, cancelReason: null, invoice: null, createdAt: new Date().toISOString(), lines, planCode,
  } as unknown as SaasOrderDto;
  w.orders.set(ref, o);
  return o;
}

const orderView = (o: SaasOrderDto): SaasOrderView => ({
  environment: 'test', order: o, methods: [{ code: 'card', savedCards: true }, { code: 'pay_at_fawry', referenceHours: 72 }], display: null,
}) as SaasOrderView;

/** The quote of a change (the contract's rule 4) — exported for the spec's expectations. */
export function quoteFor(w: PlansWorld, req: SaasChangeRequest, today = w.today): SaasChangeQuote {
  const v = w.view;
  const ps = v.planState!;
  const blocked = (why: SaasChangeQuote['blockedBy']): SaasChangeQuote => ({
    available: false, blockedBy: why, periodStart: null, periodEnd: null, lines: [], totalGross: 0, renewalReoffered: false,
    after: { planCode: v.plan.code, addons: {}, learningStorageBytes: ps.learningStorage?.limitBytes ?? null },
  });
  if (!ps.change.available) return blocked(ps.change.blockedBy);
  const period = v.period ?? 'month';
  const current = planOf(w, v.plan.code);
  const target = planOf(w, req.planCode) ?? current!;
  const addon = packAddon(w);
  const have = Object.fromEntries(ps.addons.map((a) => [a.code, a.quantity]));
  const want = { ...have, ...(req.addons ?? {}) };
  if ((want[SAAS_STORAGE_ADDON] ?? 0) > (addon?.maxQuantity ?? 20)) return blocked('addon_max');
  const r = saasProrate(today, [{ start: v.currentPeriodStart!, end: v.currentPeriodEnd!, period, planCode: v.plan.code, planGross: priceOf(current?.prices, period), addons: have }], {
    planCode: target.code,
    planPrices: Object.fromEntries(target.prices.map((p) => [p.period, p.amountGross])),
    addons: want,
    addonPrices: addon ? { [addon.code]: Object.fromEntries(addon.prices.map((p) => [p.period, p.amountGross])) } : {},
  });
  if (!r.ok) return blocked(r.refusal === 'no_days' ? 'not_active' : r.refusal);
  const lines = r.items.map((it, i) => line(i + 1, {
    kind: it.kind, code: it.code, name: it.kind === 'plan' ? target.name : addon!.name, productCode: it.kind === 'plan' ? 'ECMS-LRN-M' : 'ECMS-STG5-M', period: it.period,
    quantity: it.quantity, unitGross: it.unitGross, amountGross: it.amountGross, listGross: it.listGross, prorated: true, periodStart: it.start, periodEnd: it.end,
    days: it.days, periodDays: it.periodDays,
  }));
  const packs = want[SAAS_STORAGE_ADDON] ?? 0;
  const base = target.includedStorageBytes ?? ps.learningStorage?.baseBytes ?? 0;
  return {
    available: true, blockedBy: null, periodStart: r.start, periodEnd: r.end, lines, totalGross: r.totalGross,
    renewalReoffered: !!w.billing.openOrder && w.billing.openOrder.kind === 'renewal',
    after: { planCode: target.code, addons: want, learningStorageBytes: base + packs * (addon?.unitValue ?? 0) },
  };
}

/** Install the mock on a page (or a whole context). Returns nothing: the world is the state. */
export async function installPlansMock(target: Page | BrowserContext, w: PlansWorld): Promise<void> {
  const record = (route: Route) => {
    const req = route.request();
    let body: unknown = null;
    try {
      body = req.postDataJSON();
    } catch {
      body = null;
    }
    w.calls.push({ call: `${req.method()} ${new URL(req.url()).pathname}`, body });
    return body;
  };
  const path = (url: string) => new URL(url).pathname;

  await target.route((url) => path(url.toString()).startsWith('/api/subscription'), async (route) => {
    const req = route.request();
    const p = path(req.url());
    const m = req.method();
    const body = record(route) as Record<string, unknown> | null;
    if (m === 'GET' && p === API.saas.subscription) return json(route, 200, w.view);
    if (m === 'GET' && p === API.saas.subscriptionBilling.view) return json(route, 200, w.billing);
    if (m === 'POST' && p === API.saas.subscriptionOrders.create) {
      const r = body as unknown as SaasCreateOrderRequest;
      const plan = planOf(w, r.planCode)!;
      const addon = packAddon(w);
      const start = w.billing.checkout.periodStart ?? w.today;
      const end = addDays(r.period === 'year' ? addDays(start, 364) : addDays(start, 29), 0);
      const lines: SaasLineDto[] = [line(1, {
        kind: 'plan', code: plan.code, name: plan.name, productCode: plan.code === 'learning' ? `ECMS-LRN-${r.period === 'year' ? 'Y' : 'M'}` : `ECMS-STD-${r.period === 'year' ? 'Y' : 'M'}`,
        period: r.period, quantity: 1, unitGross: priceOf(plan.prices, r.period), amountGross: priceOf(plan.prices, r.period), listGross: priceOf(plan.prices, r.period),
        prorated: false, periodStart: start, periodEnd: end, days: null, periodDays: null,
      })];
      const packs = r.addons?.[SAAS_STORAGE_ADDON] ?? 0;
      if (addon && packs > 0) {
        const unit = priceOf(addon.prices, r.period);
        lines.push(line(2, {
          kind: 'addon', code: addon.code, name: addon.name, productCode: `ECMS-STG5-${r.period === 'year' ? 'Y' : 'M'}`, period: r.period, quantity: packs, unitGross: unit,
          amountGross: Math.round(unit * packs * 100) / 100, listGross: unit, prorated: false, periodStart: start, periodEnd: end, days: null, periodDays: null,
        }));
      }
      const o = newOrder(w, w.view.state === 'trialing' ? 'initial' : 'reactivation', r.period, start, end, lines, plan.code);
      w.billing = { ...w.billing, openOrder: o };
      return json(route, 200, orderView(o));
    }
    const orderRef = /^\/api\/subscription\/orders\/([0-9a-f-]{36})$/.exec(p)?.[1];
    if (m === 'GET' && orderRef) {
      const o = w.orders.get(orderRef);
      return o ? json(route, 200, orderView(o)) : json(route, 404, { statusCode: 404, code: 'order_not_found', message: { ar: 'طلب الاشتراك غير موجود', en: 'Order not found' } });
    }
    if (m === 'POST' && p === API.saas.subscriptionOrders.changeQuote) return json(route, 200, quoteFor(w, (body ?? {}) as SaasChangeRequest));
    if (m === 'POST' && p === API.saas.subscriptionOrders.change) {
      const r = (body ?? {}) as SaasChangeRequest;
      if (w.priceMovesOnce) {
        w.priceMovesOnce = false;
        w.today = addDays(w.today, 1);
        return refuse(route, 'change_quote_changed', { quote: quoteFor(w, r) });
      }
      const q = quoteFor(w, r);
      if (!q.available) return refuse(route, 'plan_change_blocked', { why: q.blockedBy });
      if (r.expectedGross !== q.totalGross) return refuse(route, 'change_quote_changed', { quote: q });
      const o = newOrder(w, 'change', w.view.period ?? 'month', q.periodStart!, q.periodEnd!, q.lines, q.after.planCode);
      w.billing = { ...w.billing, openOrder: o };
      return json(route, 200, orderView(o));
    }
    if (m === 'PUT' && p === API.saas.subscriptionBilling.renewal) {
      if (w.renewalRefusal) return refuse(route, 'renewal_choice_blocked', { why: w.renewalRefusal });
      const r = (body ?? {}) as SaasRenewalChoiceRequest;
      const ps = w.view.planState!;
      const plan = r.planCode ? planOf(w, r.planCode) : null;
      const packs = r.addons?.[SAAS_STORAGE_ADDON];
      const addons = packs === undefined ? ps.addons : (ps.addons.length ? ps.addons : [{
        code: SAAS_STORAGE_ADDON, name: packAddon(w)!.name, limitKey: 'learningStorageBytes' as const, unitValue: packAddon(w)!.unitValue, quantity: 0, nextQuantity: null,
        pendingQuantity: null, pendingFrom: null,
      }]).map((a) => (a.code === SAAS_STORAGE_ADDON ? { ...a, nextQuantity: packs === a.quantity ? null : packs } : a));
      w.view = {
        ...w.view,
        nextPeriod: r.period && r.period !== w.view.period ? r.period : null,
        planState: { ...ps, addons, nextPlan: plan && plan.code !== w.view.plan.code ? { code: plan.code, name: plan.name } : null },
      };
      return json(route, 200, w.view);
    }
    return route.continue();
  });

  await target.route((url) => {
    const p = path(url.toString());
    return p === LEARNING_PATHS.usage || p === LEARNING_PATHS.uploads;
  }, async (route) => {
    const p = path(route.request().url());
    if (p === LEARNING_PATHS.usage && w.usage && route.request().method() === 'GET') return json(route, 200, w.usage);
    if (p === LEARNING_PATHS.uploads && w.uploadRefusal && route.request().method() === 'POST') {
      record(route);
      return refuse(route, 'learn_quota_exceeded', { ...w.uploadRefusal });
    }
    return route.continue();
  });
}
