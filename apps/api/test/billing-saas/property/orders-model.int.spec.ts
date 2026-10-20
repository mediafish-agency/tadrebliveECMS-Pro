/**
 * Cart payments, the property suite (B1; docs/CART-PAYMENTS-PLAN.md §D): random sequences over a few centers in cart
 * mode — orders created and re-created for another period, every method started (the test cards, references, wallets,
 * myFawry), Fawry's answers (kiosk, 3DS approve / decline, wallet approve / refuse, expiry, late and unbooked bookings,
 * the cron), doorbells duplicated / held and reordered / lost, polls, resets, voids, the watched pulls, the nightly
 * reconciliation, faults on init_payment / create_order / get_order — with the invariants checked after EVERY step:
 *   P1  at most one PAID order per (subscription, period start), each with exactly one mirror invoice of its own ref;
 *   P2  sink calls = paid orders (never twice, never for an order that is not paid — paid after void included);
 *   P3  no state ever moves backwards: paid stays paid, a void order never becomes live or paid again;
 *   P4  at most one live order per (environment, subscription); an attempt never holds card data or a phone.
 * A failure prints its seed: `R1_SEEDS=<seed> R1_STEPS=<n> npx vitest run …/orders-model.int.spec.ts`.
 */
import { CARDS, startCartHarness } from '../orders/order-harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import { WalletPhone } from '../../../src/commerce/billing/orders/card-input.js';
import type { PayInput } from '../../../src/commerce/billing/orders/order-payment.service.js';
import { BillingPoller } from '../../../src/commerce/billing/poll.js';
import { BillingReconciler } from '../../../src/commerce/billing/reconcile.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb } from '../../../src/db/platform-db.js';
import { rng, seedsFromEnv, stepsFromEnv, type Rng } from './rng.js';

const t = await startCartHarness();
const h = t.h;

const SEEDS = seedsFromEnv([20261020, 77]);
const STEPS = stepsFromEnv(120);
const LIVE = ['draft', 'awaiting_payment', 'pending'];
const VOID = ['cancelled', 'expired', 'failed'];

interface Center {
  tenantId: number;
  subscriptionId: number;
}

describe.skipIf(!h.up)('cart payments: the order model (property, fake Odoo v1.2)', () => {
  beforeAll(async () => {
    await t.boot();
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  for (const seed of SEEDS) {
    it(`seed ${seed}: ${STEPS} random steps keep P1–P4`, async () => {
      await t.reset();
      const r = rng(seed);
      const centers: Center[] = [];
      for (let i = 0; i < 3; i++) centers.push(await t.center());
      const history = new Map<number, string[]>();
      let clock = 0;
      const stats: Record<string, number> = {};
      const bump = (k: string) => (stats[k] = (stats[k] ?? 0) + 1);

      const orders = async () => (await platformDb().execute(sql`select id, ref::text as ref, subscription_id, period_start::text as ps, state, invoice_id, attempt
        from billing_orders where tenant_id = any(${sql.param(centers.map((c) => c.tenantId))}::int[]) order by id`)).rows as {
        id: number; ref: string; subscription_id: number; ps: string; state: string; invoice_id: number | null; attempt: Record<string, unknown> | null;
      }[];
      const liveOf = async (c: Center) => (await orders()).find((o) => o.subscription_id === c.subscriptionId && LIVE.includes(o.state)) ?? null;

      const check = async (step: number, what: string) => {
        const all = await orders();
        const fail = (m: string) => {
          throw new Error(`[seed ${seed} step ${step} ${what}] ${m}; stats ${JSON.stringify(stats)}`);
        };
        const paid = all.filter((o) => o.state === 'paid');
        const byPeriod = new Map<string, number>();
        for (const o of paid) {
          const k = `${o.subscription_id}:${o.ps}`;
          byPeriod.set(k, (byPeriod.get(k) ?? 0) + 1);
          if (byPeriod.get(k)! > 1) fail(`P1 two paid orders for ${k}`);
          if (!o.invoice_id) fail(`P1 paid order ${o.id} without its mirror`);
        }
        const mirrors = (await platformDb().execute(sql`select order_id, count(*)::int as n, bool_and(ref = (select invoice_ref from billing_orders b where b.id = order_id)) as same
          from billing_invoices where order_id = any(${sql.param(all.map((o) => o.id))}::int[]) group by order_id`)).rows as { order_id: number; n: number; same: boolean }[];
        for (const m of mirrors) {
          if (Number(m.n) !== 1) fail(`P1 order ${m.order_id} has ${m.n} mirrors`);
          if (!m.same) fail(`P1 order ${m.order_id}'s mirror has another ref`);
        }
        for (const o of all) {
          const calls = t.sinkCalls(o.id);
          if (calls > 1) fail(`P2 order ${o.id} reached the sink ${calls} times`);
          if (calls === 1 && o.state !== 'paid') fail(`P2 order ${o.id} reached the sink while ${o.state}`);
          if (calls === 0 && o.state === 'paid') fail(`P2 paid order ${o.id} never reached the sink`);
          const hst = history.get(o.id) ?? [];
          const prev = hst.at(-1);
          if (prev && prev !== o.state) {
            if (prev === 'paid') fail(`P3 order ${o.id} left paid for ${o.state}`);
            if (VOID.includes(prev)) fail(`P3 order ${o.id} left ${prev} for ${o.state}`);
            if (prev !== 'draft' && o.state === 'draft') fail(`P3 order ${o.id} went back to draft`);
          }
          if (prev !== o.state) history.set(o.id, [...hst, o.state]);
          const ALLOWED = ['key', 'n', 'method', 'state', 'reference', 'expires_at', 'error', 'token_id', 'started_at'];
          if (o.attempt && Object.keys(o.attempt).some((k) => !ALLOWED.includes(k))) fail(`P4 order ${o.id}'s attempt has keys ${Object.keys(o.attempt).join(',')}`);
          if (/4000000000|4111111111|1012345678/.test(o.attempt ? JSON.stringify(o.attempt) : '')) fail(`P4 order ${o.id}'s attempt holds an input`);
        }
        for (const c of centers) {
          if (all.filter((o) => o.subscription_id === c.subscriptionId && LIVE.includes(o.state)).length > 1) fail(`P4 two live orders for subscription ${c.subscriptionId}`);
        }
      };

      const tryIt = async (k: string, fn: () => Promise<unknown>) => {
        try {
          await fn();
          bump(`${k}:ok`);
        } catch (e) {
          const code = (e as { response?: { code?: string } }).response?.code;
          if (!code) throw e;
          bump(`${k}:${code}`);
        }
      };

      // v1.3: a card is added on Fawry's plugin (here: straight into the fake) and charged by its token; before the
      // center's customer exists in Odoo there is no card to add (myFawry instead)
      const customerOf = (tenantId: number) => [...h.odoo.fake.customers.keys()].find((k) => k.endsWith(`:${tenantId}`)) ?? null;
      const cardOf = (x: Rng, tenantId: number): PayInput => {
        const customer = customerOf(tenantId);
        return customer ? { method: 'card', tokenId: h.odoo.fake.addSavedCard(customer, x.pick([CARDS.threeDs, CARDS.declined, CARDS.mastercard, CARDS.frictionless])).tokenId } : { method: 'myfawry' };
      };

      for (let step = 0; step < STEPS; step++) {
        const c = r.pick(centers);
        const live = await liveOf(c);
        const action = r.weighted<string>([
          [6, 'create'], [10, 'pay'], [8, 'fawry'], [5, 'callbacks'], [6, 'poll'], [3, 'reset'], [2, 'void'], [6, 'drain'], [2, 'watch'], [1, 'reconcile'],
          [2, 'cron'], [2, 'fault'], [2, 'advance'],
        ]);
        bump(`step:${action}`);
        switch (action) {
          case 'create':
            await tryIt('create', () => t.pay.create(c.tenantId, 1, r.bool(0.8) ? 'month' : 'year'));
            break;
          case 'pay': {
            if (!live) break;
            const m = r.pick(['card', 'saved', 'pay_at_fawry', 'wallet_r2p', 'wallet_qr', 'myfawry'] as const);
            const token = h.odoo.fake.tokens.find((x) => x.active && x.customerRef.endsWith(`:${c.tenantId}`));
            await tryIt(`pay:${m}`, () => t.pay.pay(c.tenantId, 1, live.ref,
              m === 'card' ? cardOf(r, c.tenantId)
                : m === 'saved' ? (token ? { method: 'card', tokenId: token.tokenId } : { method: 'myfawry' })
                  : m === 'wallet_r2p' ? { method: 'wallet', subtype: 'r2p', phone: WalletPhone.of('01012345678') }
                    : m === 'wallet_qr' ? { method: 'wallet', subtype: 'qr' } : { method: m }, new Date(Date.now() + clock * 1000)));
            break;
          }
          case 'fawry': {
            const mine = [...h.odoo.fake.orders.values()].filter((o) => centers.some((x) => o.customerRef.endsWith(`:${x.tenantId}`)));
            const fo = live ? h.odoo.fake.orders.get(live.ref) : mine.length ? r.pick(mine) : undefined;
            const tx = fo?.txs.at(-1);
            if (!fo || !tx) break;
            const what = r.pick(['complete', 'complete', 'decline', 'expire', 'late', 'unbooked', 'after_void'] as const);
            bump(`fawry:${what}`);
            try {
              if (what === 'complete') {
                if (tx.state === 'pending' && tx.threeDs) h.odoo.fake.threeDs(tx.id, true);
                else if (tx.state === 'pending' && tx.method === 'pay_at_fawry') h.odoo.fake.kioskPay(tx.reference!);
                else if (tx.state === 'pending' && tx.method === 'wallet') h.odoo.fake.walletPay(fo.ref);
                else if (tx.state === 'pending' && tx.method === 'myfawry') h.odoo.fake.myfawryPay(fo.ref);
              } else if (what === 'decline') {
                if (tx.state === 'pending' && tx.threeDs) h.odoo.fake.threeDs(tx.id, false);
                else if (tx.state === 'pending' && tx.method === 'wallet') h.odoo.fake.walletPay(fo.ref, false);
              } else if (what === 'expire') h.odoo.fake.expireReference(fo.ref);
              else if (what === 'late' && tx.state === 'pending') h.odoo.fake.orderPay(fo.ref, { late: true });
              else if (what === 'unbooked' && tx.state === 'pending') h.odoo.fake.orderPay(fo.ref, { unbooked: true });
              else if (what === 'after_void' && (fo.state === 'cancelled' || fo.state === 'expired')) h.odoo.fake.orderPay(fo.ref);
            } catch {
              bump('fawry:refused');
            }
            break;
          }
          case 'callbacks': {
            const s = h.odoo.fake.callbackSettings;
            const mode = r.pick(['dup', 'hold', 'flush', 'lose', 'normal'] as const);
            bump(`callbacks:${mode}`);
            if (mode === 'dup') s.duplicate = !s.duplicate;
            else if (mode === 'hold') s.hold = true;
            else if (mode === 'flush') {
              s.hold = false;
              s.reorder = r.bool();
              await h.odoo.fake.flushCallbacks();
            } else if (mode === 'lose') h.odoo.fake.env.callbackUrl = h.odoo.fake.env.callbackUrl ? null : h.doorbellUrl();
            else {
              s.duplicate = false;
              s.reorder = false;
              h.odoo.fake.env.callbackUrl = h.doorbellUrl();
            }
            break;
          }
          case 'poll':
            if (live) await tryIt('poll', () => t.pay.poll(c.tenantId, live.ref, r.bool(0.3), new Date(Date.now() + (clock += 11) * 1000)));
            break;
          case 'reset':
            if (live) await tryIt('reset', () => t.pay.reset(c.tenantId, 1, live.ref));
            break;
          case 'void':
            if (live) await tryIt('void', async () => bump(`void:${await runInPlatformTx((tx) => t.issuer.void(live.id, r.pick(['lock', 'admin', 'owner'] as const), 'system', tx), platformDb())}`));
            break;
          case 'drain':
            await t.settle();
            break;
          case 'watch':
            await h.app.get(BillingPoller).pullWatched();
            break;
          case 'reconcile':
            await h.app.get(BillingReconciler).run();
            break;
          case 'cron':
            h.odoo.fake.cron();
            break;
          case 'fault':
            h.odoo.fake.faults.push(r.pick([
              { callname: 'init_payment', kind: 'timeout' as const, applied: true, delayMs: 3_500 },
              { callname: 'init_payment', kind: 'drop_response' as const },
              { callname: 'init_payment', kind: 'in_progress' as const },
              { callname: 'get_order', kind: 'http500' as const },
              { callname: 'create_order', kind: 'drop_response' as const },
              { callname: 'poll_payment', kind: 'rpc_error' as const },
            ]));
            break;
          case 'advance':
            clock += r.pick([30, 130, 3600]);
            break;
        }
        await check(step, action);
      }
      // drain everything, deliver every doorbell, settle every booking — the invariants still hold, and the end state is clean
      h.odoo.fake.faults = [];
      h.odoo.fake.callbackSettings.hold = false;
      h.odoo.fake.env.callbackUrl = h.doorbellUrl();
      h.odoo.fake.cron();
      await h.odoo.fake.flushCallbacks();
      for (const o of await orders()) if (LIVE.includes(o.state)) await t.pay.poll(centers.find((c) => c.subscriptionId === o.subscription_id)!.tenantId, o.ref, false, new Date(Date.now() + (clock += 11) * 1000)).catch(() => undefined);
      await t.settle();
      await check(STEPS, 'end');
      console.log(`[orders model] seed ${seed} × ${STEPS} steps; stats ${JSON.stringify(stats)}`);
      expect(true).toBe(true);
    }, 600_000);
  }
});
