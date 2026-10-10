/**
 * R1 — property suites over the PURE money rules (no database; seeded, R1_SEEDS overrides the seeds):
 *  - the lifecycle state machine (@ecms/shared nextSubscriptionState): no restriction without RESTRICT_OK, a founding
 *    subscription never moves, a payment always reactivates, a timer never grants access;
 *  - the lifecycle dates (lifecycle.ts): restriction windows start the day they happen, grace is anchored on the
 *    scheduled end, a renewal always starts the day after the paid period, offers / payments in progress;
 *  - the invoice periods (period.ts): never empty, a month is 28–31 days and a year 365–366, contiguous chains, the
 *    checkout's first day never overlaps a paid period, a due date never before the invoice date;
 *  - the doorbell's HMAC (callback.ts): only the exact bytes, the exact secret and a timestamp within ±300 s verify;
 *  - the ONE mapping of a pulled invoice and the reconciliation's comparison: only a paid Odoo state pays, and the only
 *    automatic fix is "Odoo paid, ECMS open, the amount equal";
 *  - the access gate (subscription-access.ts): billing_only lets only the owner through @BillingAccess; read_only never
 *    lets an untagged write through;
 *  - the op keys (keys.ts): the environment is in every key (D5), ≤ 128 characters, the customer hash ignores key order.
 */
import '../../core/test-env.js';
import { describe, expect, it } from 'vitest';
import {
  ACCESS_MODES, DEFAULT_LIFECYCLE, ENFORCEMENT_MODES, ODOO_CALLBACK_HEADERS, ODOO_CALLBACK_SKEW_SEC, ODOO_ENVIRONMENTS, ODOO_MOVE_STATES,
  ODOO_PAYMENT_STATES, SAAS_INVOICE_STATES, SUBSCRIPTION_EVENTS, SUBSCRIPTION_STATES, accessFor, addDays, isAccessRestriction, nextSubscriptionState,
  saasBillingOpKey, saasInvoiceStateFromOdoo, type OdooInvoice, type SubscriptionState,
} from '@ecms/shared';
import { accessRefusal } from '../../../src/auth/subscription-access.js';
import type { AccessTag } from '../../../src/auth/decorators.js';
import { odooCallbackSignature, parseOdooCallbackBody, verifyOdooCallback } from '../../../src/commerce/billing/callback.js';
import { activePending, invoicePayable } from '../../../src/commerce/billing/dto.js';
import { createInvoiceOpKey, customerSyncHash, type CustomerWire } from '../../../src/commerce/billing/keys.js';
import { addMonthsClamped, checkoutPlan, dueDateFor, saasPeriodEnd } from '../../../src/commerce/billing/period.js';
import { compareInvoice } from '../../../src/commerce/billing/reconcile.js';
import {
  daysBetween, dueEvent, invoiceOfferable, offeredSince, paymentInProgress, PAY_CLICK_GRACE_MS, renewalStart, timersOnMove, type LifecycleDates,
} from '../../../src/commerce/lifecycle/lifecycle.js';
import { forAll, randomDate, seedsFromEnv, type Rng } from './rng.js';

const SEEDS = seedsFromEnv([20261010, 1, 77]);
const N = 3000;
const LC = DEFAULT_LIFECYCLE;

const maybeDate = (r: Rng, p = 0.8): string | null => (r.bool(p) ? randomDate(r, '2026-01-01', '2027-12-31') : null);
const lifecycleDates = (r: Rng): LifecycleDates => ({
  state: r.pick(SUBSCRIPTION_STATES), billingMode: r.bool(0.85) ? 'invoice' : 'free', trialEndsAt: maybeDate(r), currentPeriodEnd: maybeDate(r),
  graceEndsAt: maybeDate(r), readOnlyEndsAt: maybeDate(r), lockedEndsAt: maybeDate(r),
});

describe('R1 properties: the lifecycle state machine', () => {
  for (const seed of SEEDS) {
    it(`no restriction without RESTRICT_OK; founding never moves; paid always reactivates (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const state = r.pick(SUBSCRIPTION_STATES);
        const event = r.pick(SUBSCRIPTION_EVENTS);
        const c = {
          billingMode: r.bool(0.8) ? ('invoice' as const) : ('free' as const), enforcement: r.pick(ENFORCEMENT_MODES), billingReady: r.bool(),
          payOffered: r.bool(), exemptOver: r.bool(), cancelAtPeriodEnd: r.bool(),
        };
        const res = nextSubscriptionState(state, event, c);
        if (c.billingMode === 'free') {
          expect(res).toEqual({ kind: 'none', from: state });
          return;
        }
        if (res.kind === 'move' || res.kind === 'shadow') {
          const restricts = isAccessRestriction(accessFor(res.from), accessFor(res.to));
          if (restricts) {
            expect(c.enforcement).toBe(res.kind === 'move' ? 'on' : 'shadow');
            expect(c.billingReady).toBe(true);
            expect(c.exemptOver).toBe(true);
            if (res.to === 'read_only' || res.to === 'locked') expect(c.payOffered).toBe(true);
          } else {
            expect(res.kind).toBe('move'); // widening or keeping access is never shadowed or blocked
          }
          // a timer never grants (only a payment brings a center back to `active`)
          if (event !== 'paid') expect(res.to).not.toBe('active');
        }
        if (res.kind === 'blocked') expect(isAccessRestriction(accessFor(res.from), accessFor(res.to))).toBe(true);
        if (event === 'paid' && state !== 'active') expect(res).toEqual({ kind: 'move', from: state, to: 'active' });
        if (event === 'paid' && state === 'active') expect(res.kind).toBe('none');
      });
    });
  }

  it('accessFor is total and every state has exactly one mode', () => {
    for (const s of SUBSCRIPTION_STATES) expect(ACCESS_MODES).toContain(accessFor(s));
  });
});

describe('R1 properties: lifecycle dates', () => {
  for (const seed of SEEDS) {
    it(`timers: a restriction window starts on the day of the move, grace is anchored on the scheduled end, free has none (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const s = lifecycleDates(r);
        const today = randomDate(r, '2026-01-01', '2027-12-31');
        const ev = dueEvent(s, today);
        if (s.billingMode === 'free') expect(ev).toBeNull();
        // an event is never early
        if (ev === 'trial_end') expect(s.trialEndsAt! <= today).toBe(true);
        if (ev === 'period_end') expect(s.currentPeriodEnd! < today).toBe(true);
        if (ev === 'grace_end') expect(s.graceEndsAt! <= today).toBe(true);
        if (ev === 'read_only_end') expect(s.readOnlyEndsAt! <= today).toBe(true);
        if (ev === 'locked_end') expect(s.lockedEndsAt! <= today).toBe(true);
        const to = r.pick(SUBSCRIPTION_STATES);
        const t = timersOnMove(s, to, today, LC);
        if (to === 'read_only') expect(t.readOnlyEndsAt).toBe(addDays(today, LC.readOnlyDays));
        if (to === 'locked') expect(t.lockedEndsAt).toBe(addDays(today, LC.lockedDays));
        if (to === 'cancelled') expect(t.readOnlyEndsAt).toBe(addDays(today, LC.cancelledReadOnlyDays));
        if (to === 'past_due' && s.state === 'trialing') expect(t.graceEndsAt).toBe(addDays(s.trialEndsAt ?? today, LC.trialGraceDays));
        if (to === 'past_due' && s.state !== 'trialing') {
          expect(t.graceEndsAt).toBe(addDays(s.currentPeriodEnd ? addDays(s.currentPeriodEnd, 1) : today, LC.paidGraceDays));
        }
        // a restriction window is never shorter than its setting
        for (const k of ['readOnlyEndsAt', 'lockedEndsAt'] as const) if (t[k]) expect(daysBetween(today, t[k]!)).toBeGreaterThanOrEqual(1);
      });
    });

    it(`renewals start the day after the paid period, never for founding / trials / cancelling / locked (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const f = {
          billingMode: r.bool(0.85) ? ('invoice' as const) : ('free' as const), state: r.pick(SUBSCRIPTION_STATES), period: r.pick(['month', 'year', null] as const),
          currentPeriodEnd: maybeDate(r), cancelAtPeriodEnd: r.bool(0.2),
        };
        const today = randomDate(r, '2026-01-01', '2027-12-31');
        const start = renewalStart(f, today, LC);
        if (start === null) return;
        expect(f.billingMode).toBe('invoice');
        expect(f.cancelAtPeriodEnd).toBe(false);
        expect(['active', 'past_due', 'read_only']).toContain(f.state);
        expect(start).toBe(addDays(f.currentPeriodEnd!, 1));
        expect(today >= addDays(f.currentPeriodEnd!, -(f.period === 'year' ? LC.renewalLeadDaysYearly : LC.renewalLeadDaysMonthly))).toBe(true);
      });
    });

    it(`offers and payments in progress: only an offerable invoice offers; a live reference or a click < 2 h holds a restriction (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const now = new Date(Date.parse('2026-11-01T10:00:00Z') + r.int(-5, 5) * 86_400_000);
        const live = r.bool(0.7) ? {
          state: r.pick(SAAS_INVOICE_STATES), reconcileStatus: r.pick([null, 'ok', 'fixed', 'mismatch']), payUrl: r.bool(0.8) ? 'https://x/ecms/pay/1?access_token=t' : null,
          offeredAt: r.bool(0.7) ? new Date(now.getTime() - r.int(0, 10) * 86_400_000) : null,
          payClickedAt: r.bool(0.5) ? new Date(now.getTime() - r.int(0, 5) * 3_600_000) : null,
          pendingReference: r.bool(0.4) ? { expires_at: r.bool(0.8) ? new Date(now.getTime() + r.int(-3, 3) * 86_400_000).toISOString() : null } : null,
        } : null;
        const s = { currentPeriodEnd: maybeDate(r, 0.5), payOfferedAt: r.bool(0.5) ? new Date(now.getTime() - r.int(0, 10) * 86_400_000) : null };
        const checkout = r.bool();
        const since = offeredSince(s, live, checkout);
        if (live && !invoiceOfferable(live)) expect(since).toBeNull();
        if (live && invoiceOfferable(live)) expect(since).toBe(live.offeredAt);
        if (!live && s.currentPeriodEnd) expect(since).toBeNull();
        if (!live && !s.currentPeriodEnd && !checkout) expect(since).toBeNull();
        const inProgress = paymentInProgress(live, now);
        if (live && (live.state === 'open' || live.state === 'pending')) {
          const p = live.pendingReference;
          const refLive = !!p && (!p.expires_at || Date.parse(p.expires_at) > now.getTime());
          const clicked = !!live.payClickedAt && now.getTime() - live.payClickedAt.getTime() < PAY_CLICK_GRACE_MS;
          expect(inProgress).toBe(refLive || clicked);
        } else {
          expect(inProgress).toBe(false);
        }
      });
    });
  }
});

describe('R1 properties: invoice periods', () => {
  for (const seed of SEEDS) {
    it(`a month is 28–31 days and a year 365–366; chains are contiguous; due ≥ invoice date (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const start = randomDate(r);
        const period = r.pick(['month', 'year'] as const);
        const end = saasPeriodEnd(start, period);
        const len = daysBetween(start, end) + 1;
        if (period === 'month') expect(len >= 28 && len <= 31).toBe(true);
        else expect(len >= 365 && len <= 366).toBe(true);
        expect(addMonthsClamped(start, 0)).toBe(start);
        // a renewal chain never overlaps or leaves a gap (each period starts the day after the previous end)
        let s = start;
        for (let i = 0; i < 6; i++) {
          const e = saasPeriodEnd(s, period);
          expect(e >= s).toBe(true);
          const next = addDays(e, 1);
          expect(daysBetween(e, next)).toBe(1);
          s = next;
        }
        const invoiceDate = randomDate(r);
        const kind = r.pick(['initial', 'renewal', 'reactivation', 'manual'] as const);
        expect(dueDateFor(kind, start, invoiceDate) >= invoiceDate).toBe(true);
      });
    });

    it(`the checkout never invoices a day already paid for (renewal after the period end; reactivation from today) (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const today = randomDate(r, '2026-01-01', '2027-12-31');
        const state = r.pick(SUBSCRIPTION_STATES);
        const s = { state, trialEndsAt: maybeDate(r), currentPeriodEnd: maybeDate(r, 0.6) };
        const plan = checkoutPlan(s, today);
        if (s.currentPeriodEnd && (state === 'active' || state === 'past_due' || state === 'read_only')) {
          expect(plan).toEqual({ kind: 'renewal', periodStart: addDays(s.currentPeriodEnd, 1) });
        }
        if (state === 'cancelled' || state === 'locked' || state === 'ended') expect(plan).toEqual({ kind: 'reactivation', periodStart: today });
        if (state === 'trialing') {
          expect(plan.kind).toBe('initial');
          expect(plan.periodStart >= today).toBe(true);
        }
      });
    });
  }

  /**
   * FINDING R1-F6 (B3 residual "one free day"): lifecycle.ts defines a trial as covering [start, trial_ends_at) — it is
   * over ON trial_ends_at — but checkoutPlan() starts a trial-time checkout's paid period on trial_ends_at + 1, so the day
   * trial_ends_at is covered by neither (the subscription is `active` that day, before its period starts). One free day per
   * converted trial (≈ 3.3 % of the first month). Expected to fail until the lead decides (proposed: `periodStart:
   * s.trialEndsAt`). Flip `it.fails` → `it` with the fix.
   */
  it.fails('R1-F6: a trial paid during the trial is invoiced from the first day the trial no longer covers', () => {
    forAll(SEEDS[0]!, 200, (r) => {
      const today = randomDate(r, '2026-01-01', '2027-12-31');
      const trialEndsAt = addDays(today, r.int(1, 14));
      const s: LifecycleDates = { state: 'trialing', billingMode: 'invoice', trialEndsAt, currentPeriodEnd: null, graceEndsAt: null, readOnlyEndsAt: null, lockedEndsAt: null };
      // the first day that is not trial any more: dueEvent says the trial ended
      let firstUncovered = today;
      while (dueEvent(s, firstUncovered) !== 'trial_end') firstUncovered = addDays(firstUncovered, 1);
      expect(checkoutPlan(s, today).periodStart).toBe(firstUncovered);
    });
  });
});

describe('R1 properties: the doorbell HMAC', () => {
  const body = (ref: string, eventId: string, env: string) =>
    `{"event_id":"${eventId}","type":"invoice.paid","occurred_at":"2026-10-08T10:15:30Z","environment":"${env}","data":{"ecms_invoice_ref":"${ref}"}}`;
  for (const seed of SEEDS) {
    it(`only the exact bytes, secret and a timestamp within ±300 s verify (seed ${seed})`, () => {
      forAll(seed, 1500, (r) => {
        const secret = Array.from({ length: r.int(16, 64) }, () => r.pick([...'0123456789abcdef'])).join('');
        const eventId = r.uuid();
        const raw = Buffer.from(body(r.uuid(), eventId, r.pick(ODOO_ENVIRONMENTS)), 'utf8');
        const now = 1_791_454_530 + r.int(-100_000, 100_000);
        const ts = now + r.int(-600, 600);
        const sig = odooCallbackSignature(secret, String(ts), raw);
        const headers = { [ODOO_CALLBACK_HEADERS.eventId]: eventId, [ODOO_CALLBACK_HEADERS.timestamp]: String(ts), [ODOO_CALLBACK_HEADERS.signature]: sig };
        const ok = verifyOdooCallback(headers, raw, secret, now);
        expect(ok.ok).toBe(Math.abs(now - ts) <= ODOO_CALLBACK_SKEW_SEC);
        if (Math.abs(now - ts) > ODOO_CALLBACK_SKEW_SEC) return;
        // one flipped byte anywhere in the body, the wrong secret, another timestamp, a mangled signature: refused
        const flipped = Buffer.from(raw);
        const at = r.int(0, flipped.length - 1);
        flipped[at] = flipped[at]! ^ (1 << r.int(0, 6));
        expect(verifyOdooCallback(headers, flipped, secret, now).ok).toBe(false);
        expect(verifyOdooCallback(headers, raw, `${secret}x`, now).ok).toBe(false);
        expect(verifyOdooCallback({ ...headers, [ODOO_CALLBACK_HEADERS.timestamp]: String(ts + 1) }, raw, secret, now).ok).toBe(false);
        const hex = sig.slice(3).split('');
        const i = r.int(0, hex.length - 1);
        hex[i] = hex[i] === '0' ? '1' : '0';
        expect(verifyOdooCallback({ ...headers, [ODOO_CALLBACK_HEADERS.signature]: `v1=${hex.join('')}` }, raw, secret, now).ok).toBe(false);
        expect(verifyOdooCallback({ ...headers, [ODOO_CALLBACK_HEADERS.signature]: undefined }, raw, secret, now).ok).toBe(false);
        // a verified body parses with the header's event id
        expect(parseOdooCallbackBody(raw)?.eventId).toBe(eventId);
      });
    });
  }
});

const odooInv = (r: Rng, env: 'test' | 'production', total: number): OdooInvoice => ({
  ecms_invoice_ref: r.uuid(), move_id: r.int(1, 9999), name: 'ECMS/2026/00001', environment: env, state: r.pick(ODOO_MOVE_STATES),
  payment_state: r.pick(ODOO_PAYMENT_STATES), currency: 'EGP', amount_total: total, amount_untaxed: 0, amount_tax: 0, amount_residual: 0,
  overpaid_amount: r.bool(0.1) ? r.int(1, 100) : 0, invoice_date: '2026-10-01', due_date: '2026-10-01', period_start: '2026-10-01', period_end: '2026-10-31',
  payments: [], pending_transactions: [], credit_notes: [], pdf_url: null,
});

describe('R1 properties: the pulled state and the reconciliation', () => {
  for (const seed of SEEDS) {
    it(`only paid / in_payment pays; the only automatic fix is Odoo paid, ECMS open, the same amount and environment (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const env = r.pick(ODOO_ENVIRONMENTS);
        const expected = r.pick([1140, 11400, 999.99]);
        const odoo = r.bool(0.1) ? null : odooInv(r, r.bool(0.9) ? env : env === 'test' ? 'production' : 'test', r.bool(0.85) ? expected : expected + r.pick([0.01, -0.01, 1, 140]));
        const inv = { state: r.pick(SAAS_INVOICE_STATES), expectedGross: expected, environment: env };
        if (odoo) expect(saasInvoiceStateFromOdoo(odoo) === 'paid').toBe(odoo.payment_state === 'paid' || odoo.payment_state === 'in_payment');
        const c = compareInvoice(inv, odoo);
        if (c.fix) {
          expect(odoo).not.toBeNull();
          expect(saasInvoiceStateFromOdoo(odoo!)).toBe('paid');
          expect(inv.state).toBe('open');
          expect(odoo!.amount_total).toBe(expected);
          expect(odoo!.environment).toBe(env);
        }
        if (odoo && odoo.environment === env && inv.state === 'paid' && saasInvoiceStateFromOdoo(odoo) !== 'paid') expect(c.findings).toContain('ecms_paid_odoo_unpaid');
        if (odoo && odoo.environment !== env) expect(c.findings).toEqual(['environment_mismatch']);
        if (!odoo && (inv.state === 'open' || inv.state === 'paid')) expect(c.findings).toEqual(['missing_in_odoo']);
        if (odoo && odoo.environment === env && odoo.amount_total !== expected) expect(c.findings).toContain('amount_mismatch');
      });
    });

    /**
     * FINDING R1-F2 (fixed with this test): money Odoo received for an invoice ECMS voided — a local void (the ODOO_ENV
     * switch, a void of an op ECMS believed never sent), or a cancel Odoo later undid — was invisible to the nightly
     * reconciliation: compareInvoice() returned no finding (`reconcile_status = 'ok'`), so with the doorbell lost the
     * payment was never reported. It must be a finding (`odoo_paid_ecms_open`, never fixed automatically).
     */
    it(`Odoo paid while ECMS voided is always a finding, never a fix (seed ${seed})`, () => {
      forAll(seed, 500, (r) => {
        const env = r.pick(ODOO_ENVIRONMENTS);
        const odoo = { ...odooInv(r, env, 1140), state: 'posted' as const, payment_state: r.pick(['paid', 'in_payment'] as const) };
        const c = compareInvoice({ state: r.pick(['cancelled', 'credited'] as const), expectedGross: 1140, environment: env }, odoo);
        expect(c.fix).toBe(false);
        expect(c.findings).toContain('odoo_paid_ecms_open');
      });
    });
  }
});

describe('R1 properties: the access gate', () => {
  const TAGS: (AccessTag | undefined)[] = [undefined, 'read', 'read_only', 'billing'];
  for (const seed of SEEDS) {
    it(`billing_only: the owner on @BillingAccess only; read_only: never an untagged write; full: everything (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const mode = r.pick(ACCESS_MODES);
        const tag = r.pick(TAGS);
        const method = r.pick(['GET', 'HEAD', 'OPTIONS', 'POST', 'PUT', 'PATCH', 'DELETE', 'get', 'post']);
        const owner = r.bool();
        const refusal = accessRefusal(mode, tag, method, owner);
        const read = ['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase());
        if (mode === 'full') expect(refusal).toBeNull();
        if (mode === 'read_only') expect(refusal).toBe(!tag && !read ? 'subscription_read_only' : null);
        if (mode === 'billing_only') expect(refusal).toBe(tag === 'billing' && owner ? null : 'subscription_billing_only');
      });
    });
  }
});

describe('R1 properties: op keys and what the owner is offered', () => {
  for (const seed of SEEDS) {
    it(`keys carry the environment (D5), stay ≤ 128; the customer hash ignores key order (seed ${seed})`, () => {
      forAll(seed, 1000, (r) => {
        const ref = r.uuid();
        const t = createInvoiceOpKey('test', ref);
        const p = createInvoiceOpKey('production', ref);
        expect(t).not.toBe(p);
        expect(t.length).toBeLessThanOrEqual(128);
        expect(() => saasBillingOpKey('test', 'pull_invoice', 'x'.repeat(200), 1)).toThrow();
        const w: CustomerWire = {
          ecms_ref: `ecms:i:test:${r.int(1, 999)}`, name: 'مركز', name_en: r.bool() ? 'Center' : null, phone_e164: '+201012345678', email: null, vat: null,
          national_id: null, address: r.bool() ? { governorate: 'القاهرة', city: null, street: null } : null, lang: r.pick(['ar', 'en'] as const),
        };
        const shuffled = Object.fromEntries(r.shuffle(Object.entries(w))) as unknown as CustomerWire;
        expect(customerSyncHash(shuffled)).toBe(customerSyncHash(w));
      });
    });

    it(`«الدفع الآن» is offered only for an open, amount-checked invoice with a link and no live reference (seed ${seed})`, () => {
      forAll(seed, N, (r) => {
        const inv = {
          state: r.pick(SAAS_INVOICE_STATES), reconcileStatus: r.pick([null, 'ok', 'fixed', 'mismatch']), payUrl: r.bool(0.8) ? 'https://x?access_token=y' : null,
          pendingReference: r.bool(0.3) ? { method: 'pay_at_fawry' as const, reference: '1', expires_at: r.bool() ? new Date(Date.now() + r.int(-3, 3) * 86_400_000).toISOString() : null } : null,
        } as unknown as Parameters<typeof invoicePayable>[0];
        const usable = r.bool(0.8);
        const payable = invoicePayable(inv, usable);
        if (payable) {
          expect(usable).toBe(true);
          expect(inv.state).toBe('open');
          expect(inv.reconcileStatus).not.toBe('mismatch');
          expect(inv.payUrl).toBeTruthy();
          expect(activePending(inv)).toBeNull();
        }
      });
    });
  }
});

/** the states as the lifecycle sees them (a typo here would make the properties vacuous) */
it('R1 sanity: every state and event is exercised', () => {
  const seen = new Set<SubscriptionState>();
  forAll(SEEDS[0]!, 500, (r) => {
    seen.add(r.pick(SUBSCRIPTION_STATES));
  });
  expect(seen.size).toBe(SUBSCRIPTION_STATES.length);
});
