/**
 * Phase 10 — B1's console and catalog side (HTTP, a throw-away platform DB): the plan / price / add-on hooks (the
 * Learning plan protected, entitlements checked, every price's own unique mediafish product code), the public plans
 * with their entitlements, included storage and the packs, the readiness items, the overrides (`learning-grace`,
 * set-founding back → a Learning trial, set-plan at the renewal for another plan), planState in the console's detail,
 * and an invoice-mode invoice stored with its ONE plan line.
 */
import { startBillingHarness } from '../harness.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sql } from 'drizzle-orm';
import {
  API, addDays, cairoToday, type CenterSubscriptionView, type SaasBillingReadiness, type SaasInvoiceAdminDetail, type SaasPlansResponse, type SaasSubscriptionDetail,
} from '@ecms/shared';
import { storedLines } from '../../../src/commerce/billing/lines.js';
import { currentBillingEnv } from '../../../src/commerce/billing/deployment.js';
import { productOpKey } from '../../../src/commerce/billing/keys.js';
import { addonProductName, ensureAddonProductOp } from '../../../src/commerce/billing/products.js';
import { SaasInvoiceIssuerService } from '../../../src/commerce/billing/issuer.js';
import { getHooks } from '../../../src/registry/hooks.js';
import { runInPlatformTx } from '../../../src/core/tenancy/tenant-context.js';
import { platformDb, withClient } from '../../../src/db/platform-db.js';
import type { PlatformConn } from '../../../src/db/types.js';

const h = await startBillingHarness();
const today = cairoToday();

describe.skipIf(!h.up)('Phase 10: plans, packs and the console (integration)', () => {
  let admin: { id: number; token: string };
  let learningId: number;

  beforeAll(async () => {
    admin = await h.adminToken();
    await h.prices();
    learningId = Number(((await platformDb().execute(sql`select id from plans where code = 'learning'`)).rows[0] as { id: number }).id);
  }, 60_000);

  afterAll(async () => {
    await h.dropAll();
  }, 120_000);

  const call = <T>(method: string, path: string, body?: unknown) => h.call<T>(method, path, { token: admin.token, body });

  it('the public plans: Basic and Learning with their entitlements and included storage; the pack with its prices', async () => {
    const r = await h.call<SaasPlansResponse>('GET', API.saas.plans);
    expect(r.status).toBe(200);
    const byCode = Object.fromEntries(r.body.plans.map((p) => [p.code, p]));
    expect(byCode['learning']).toMatchObject({ entitlements: { learning: true, video: true }, includedStorageBytes: 5 * 1024 ** 3, highlight: true });
    expect(byCode['standard']).toMatchObject({ entitlements: { learning: false, video: false }, includedStorageBytes: null });
    expect(r.body.addons).toEqual([expect.objectContaining({
      code: 'learning_storage_5gb', limitKey: 'learningStorageBytes', unitValue: 5 * 1024 ** 3, requires: 'learning', maxQuantity: 20,
      prices: [{ period: 'month', amountGross: 150, currency: 'EGP' }, { period: 'year', amountGross: 1500, currency: 'EGP' }],
    })]);
  });

  it('plan hooks: `learning` is protected; entitlements are whitelisted booleans, video only with learning', async () => {
    const rename = await call<{ code: string }>('PATCH', API.record('saas-plan', learningId), { code: 'learn2' });
    expect(rename.body.code, JSON.stringify(rename)).toBe('price_immutable');
    expect((await call<{ code: string }>('POST', API.bulk('saas-plan'), { ids: [learningId], action: 'archive' })).body.code).toBe('price_immutable');
    // the plan model's `entitlements` field is W2's (registry/platform.ts): the hook is checked directly
    const plan = getHooks('saas-plan');
    await runInPlatformTx(async (tx) => {
      const conn = tx as unknown as PlatformConn;
      await expect(Promise.resolve().then(() => plan.beforeUpdate!(learningId, { entitlements: { video: true } }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'entitlements', code: 'video_needs_learning' }] } });
      await expect(Promise.resolve().then(() => plan.beforeUpdate!(learningId, { entitlements: { lms: true } }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'entitlements', code: 'unknown_key' }] } });
      await expect(Promise.resolve().then(() => plan.beforeUpdate!(learningId, { entitlements: { learning: 'yes' } }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'entitlements', code: 'invalid_type' }] } });
      expect(await plan.beforeUpdate!(learningId, { entitlements: { learning: true } }, conn)).toEqual({ entitlements: { learning: true, video: false } });
    });
  });

  it('price hooks: every plan but Basic needs its own product code; a code of another plan / period or of a pack is refused; the same slot may keep its code', async () => {
    const none = await call<{ code: string; details: { field: string; why: string } }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700 });
    expect(none.status).toBe(409);
    expect(none.body).toMatchObject({ code: 'price_immutable', details: { field: 'odooProductCode', why: 'required' } });
    const dupPack = await call<{ code: string; details: { why: string } }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700, odooProductCode: 'ECMS-STG5-M' });
    expect(dupPack.body).toMatchObject({ code: 'price_immutable', details: { why: 'duplicate' } });
    const dupOther = await call<{ code: string }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700, odooProductCode: 'ECMS-LRN-Y' });
    expect(dupOther.body.code).toBe('price_immutable');
    expect((await call<{ issues: unknown[] }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700, odooProductCode: 'ecms lrn' })).status).toBe(422);
    // the same slot: the new price takes the code, the old one is archived
    const same = await call<{ id: number }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700, odooProductCode: 'ECMS-LRN-M' });
    expect(same.status, JSON.stringify(same.body)).toBe(201);
    const active = (await platformDb().execute(sql`select amount_gross::float8 as amount, odoo_product_code as code from plan_prices where plan_id = ${learningId} and period = 'month' and active`)).rows;
    expect(active).toEqual([{ amount: 1700, code: 'ECMS-LRN-M' }]);
    // back to 1640 (the money flows of the other specs assume it)
    await call('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1640, odooProductCode: 'ECMS-LRN-M' });
    // Basic may stay without a code (ECMS-STD-* by default)
    const std = Number(((await platformDb().execute(sql`select id from plans where code = 'standard'`)).rows[0] as { id: number }).id);
    expect((await call('PATCH', API.record('saas-plan-price', (await h.prices()).month), { validFrom: today })).status).toBe(200);
    expect(std).toBeGreaterThan(0);
  });

  it('review #9: the Basic plan\'s fallback code (its active prices carry none: ECMS-STD-M / -Y) is taken — no other price may use it', async () => {
    await h.prices(); // the Basic prices, without product codes
    const std = Number(((await platformDb().execute(sql`select id from plans where code = 'standard'`)).rows[0] as { id: number }).id);
    const empty = (await platformDb().execute(sql`select count(*)::int as n from plan_prices where plan_id = ${std} and active and coalesce(odoo_product_code, '') = ''`)).rows[0] as { n: number };
    expect(Number(empty.n)).toBe(2);
    const plan = await call<{ code: string; details: { why: string } }>('POST', API.m('saas-plan-price'), { planId: learningId, period: 'month', amountGross: 1700, odooProductCode: 'ECMS-STD-M' });
    expect(plan.status).toBe(409);
    expect(plan.body).toMatchObject({ code: 'price_immutable', details: { why: 'duplicate' } });
    const pack = Number(((await platformDb().execute(sql`select id from addons where code = 'learning_storage_5gb'`)).rows[0] as { id: number }).id);
    const addon = getHooks('saas-addon-price');
    await runInPlatformTx(async (tx) => {
      await expect(Promise.resolve().then(() => addon.beforeCreate!({ addonId: pack, period: 'year', amountGross: 1600, odooProductCode: 'ECMS-STD-Y' }, tx as unknown as PlatformConn)))
        .rejects.toMatchObject({ response: { code: 'price_immutable', details: { why: 'duplicate' } } });
    });
    // and the other way: a Basic price without a code while another active price holds ECMS-STD-M is refused too
    await platformDb().execute(sql`update addon_prices set odoo_product_code = 'ECMS-STD-M' where period = 'month' and active`);
    try {
      const basic = await call<{ code: string; details: { why: string } }>('POST', API.m('saas-plan-price'), { planId: std, period: 'month', amountGross: 1200 });
      expect(basic.body).toMatchObject({ code: 'price_immutable', details: { why: 'duplicate' } });
    } finally {
      await platformDb().execute(sql`update addon_prices set odoo_product_code = 'ECMS-STG5-M' where period = 'month' and active`);
    }
  });

  it('add-on hooks (the engine models W2 registers): the catalog checks, one active price per period, the own required code', async () => {
    const addon = getHooks('saas-addon');
    const price = getHooks('saas-addon-price');
    await runInPlatformTx(async (tx) => {
      const conn = tx as unknown as PlatformConn;
      await expect(Promise.resolve().then(() => addon.beforeCreate!({ code: 'Bad', name: { ar: 'س', en: 'x' }, limitKey: 'learningStorageBytes', unitValue: 1 }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'code' }] } });
      await expect(Promise.resolve().then(() => addon.beforeCreate!({ code: 'extra_minutes', name: { ar: 'دقائق', en: 'Minutes' }, limitKey: 'nope', unitValue: 1 }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'limitKey' }] } });
      await expect(Promise.resolve().then(() => addon.beforeCreate!({ code: 'extra_minutes', name: { ar: 'دقائق', en: 'Minutes' }, limitKey: 'learningTranscodeMinutes', unitValue: 0 }, conn))).rejects.toMatchObject({ response: { issues: [{ path: 'unitValue' }] } });
      await expect(Promise.resolve().then(() => addon.beforeCreate!({ code: 'extra_minutes', name: { ar: 'دقائق', en: 'Minutes' }, limitKey: 'learningTranscodeMinutes', unitValue: 60, requiresEntitlement: 'lms' }, conn)))
        .rejects.toMatchObject({ response: { issues: [{ path: 'requiresEntitlement' }] } });
      const ok = await addon.beforeCreate!({ code: 'extra_minutes', name: { ar: 'دقائق', en: 'Minutes' }, limitKey: 'learningTranscodeMinutes', unitValue: 60, requiresEntitlement: 'learning' }, conn);
      expect(ok).toMatchObject({ code: 'extra_minutes', unitValue: 60 });
      const packId = Number(((await platformDb().execute(sql`select id from addons where code = 'learning_storage_5gb'`)).rows[0] as { id: number }).id);
      await expect(Promise.resolve().then(() => price.beforeCreate!({ addonId: packId, period: 'month', amountGross: 160 }, conn))).rejects.toMatchObject({ response: { code: 'price_immutable', details: { why: 'required' } } });
      await expect(Promise.resolve().then(() => price.beforeCreate!({ addonId: packId, period: 'month', amountGross: 160, odooProductCode: 'ECMS-LRN-M' }, conn))).rejects.toMatchObject({ response: { details: { why: 'duplicate' } } });
      // the same slot keeps its code and retires the old price
      const v = await price.beforeCreate!({ addonId: packId, period: 'month', amountGross: 160, odooProductCode: 'ECMS-STG5-M' }, conn);
      expect(v).toMatchObject({ currency: 'EGP', odooProductCode: 'ECMS-STG5-M' });
      const active = (await conn.execute(sql`select count(*)::int as n from addon_prices where addon_id = ${packId} and period = 'month' and active`)).rows[0] as { n: number };
      expect(Number(active.n)).toBe(0);
      throw new Error('rollback');
    }).catch((e: unknown) => {
      if ((e as Error).message !== 'rollback') throw e;
    });
    expect(Number(((await platformDb().execute(sql`select count(*)::int as n from addon_prices where active`)).rows[0] as { n: number }).n)).toBe(2);
  });

  it('review #5: once a center holds or paid for an add-on, what a unit raises (limitKey, unitValue) and the entitlement it needs stay fixed, like its code', async () => {
    const c = await h.center({ state: 'active', currentPeriodEnd: addDays(today, 20) });
    const pack = Number(((await platformDb().execute(sql`select id from addons where code = 'learning_storage_5gb'`)).rows[0] as { id: number }).id);
    const addon = getHooks('saas-addon');
    const tryUpdate = (values: Record<string, unknown>) => runInPlatformTx((tx) => Promise.resolve().then(() => addon.beforeUpdate!(pack, values, tx as unknown as PlatformConn)));
    // not used yet: editable (rolled back)
    const rollback = (values: Record<string, unknown>) => runInPlatformTx(async (tx) => {
      await addon.beforeUpdate!(pack, values, tx as unknown as PlatformConn);
      throw new Error('rollback');
    }).catch((e: unknown) => { if ((e as Error).message !== 'rollback') throw e; });
    await platformDb().execute(sql`delete from subscription_addons where addon_id = ${pack}`);
    await platformDb().execute(sql`delete from billing_lines where addon_id = ${pack}`);
    await rollback({ unitValue: 10 * 1024 ** 3 });
    // a center holds packs: frozen
    await platformDb().execute(sql`insert into subscription_addons (subscription_id, tenant_id, addon_id, quantity) values (${c.subscriptionId}, ${c.tenantId}, ${pack}, 1)`);
    try {
      for (const [field, value] of [['unitValue', 10 * 1024 ** 3], ['limitKey', 'siteMediaBytes'], ['requiresEntitlement', 'video']] as const) {
        await expect(tryUpdate({ [field]: value }), field).rejects.toMatchObject({ response: { code: 'price_immutable', details: { field } } });
      }
      // the same values (an unchanged form saved) and the other fields stay editable
      await rollback({ unitValue: 5 * 1024 ** 3, limitKey: 'learningStorageBytes', requiresEntitlement: 'learning', maxQuantity: 20 });
    } finally {
      await platformDb().execute(sql`delete from subscription_addons where subscription_id = ${c.subscriptionId}`);
    }
  });

  it('readiness: product_codes and addon_prices_set (required), cart_lines (informative)', async () => {
    const r = await call<SaasBillingReadiness>('GET', API.platform.billing.readiness);
    const item = (k: string) => r.body.items.find((i) => i.key === k);
    expect(item('product_codes')).toMatchObject({ ok: true, required: true });
    expect(item('addon_prices_set')).toMatchObject({ ok: true, required: true });
    expect(item('cart_lines')).toMatchObject({ ok: true, required: false, detail: '10' });
    // a Learning price without its own code (written around the hooks): named
    await platformDb().execute(sql`update plan_prices set odoo_product_code = null where plan_id = ${learningId} and period = 'year' and active`);
    const bad = await call<SaasBillingReadiness>('GET', API.platform.billing.readiness);
    expect(bad.body.items.find((i) => i.key === 'product_codes')).toMatchObject({ ok: false, detail: 'missing:learning' });
    await platformDb().execute(sql`update plan_prices set odoo_product_code = 'ECMS-LRN-Y' where plan_id = ${learningId} and period = 'year' and active`);
    // a pack without a yearly price while the plans sell yearly
    await platformDb().execute(sql`update addon_prices set active = false where period = 'year'`);
    const miss = await call<SaasBillingReadiness>('GET', API.platform.billing.readiness);
    expect(miss.body.items.find((i) => i.key === 'addon_prices_set')).toMatchObject({ ok: false, detail: 'learning_storage_5gb/year' });
    await platformDb().execute(sql`update addon_prices set active = true where period = 'year'`);
    // products_synced counts the add-on prices' products too (ECMS-STG5-M / -Y): both upserted → two fewer unsynced
    const env = currentBillingEnv();
    const packKeys = [['month', 'ECMS-STG5-M'], ['year', 'ECMS-STG5-Y']].map(([period, code]) => productOpKey(env, code!, addonProductName(
      { code: 'learning_storage_5gb', name: { ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' } }, period as 'month' | 'year'), period as 'month' | 'year'));
    const packName = (await platformDb().execute(sql`select name from addons where code = 'learning_storage_5gb'`)).rows[0] as { name: { ar: string; en: string } };
    expect(packName.name).toEqual({ ar: 'مساحة تعلّم إضافية 5 جيجابايت', en: 'Extra learning storage 5 GB' });
    await platformDb().execute(sql`delete from billing_ops where op_key = any(${sql.param(packKeys)}::text[])`);
    const unsynced = async () => Number((await call<SaasBillingReadiness>('GET', API.platform.billing.readiness)).body.items.find((i) => i.key === 'products_synced')!.detail ?? 0);
    const before = await unsynced();
    expect(before).toBeGreaterThanOrEqual(2);
    await runInPlatformTx(async (tx) => {
      for (const [period, code] of [['month', 'ECMS-STG5-M'], ['year', 'ECMS-STG5-Y']] as const) {
        await ensureAddonProductOp(tx as unknown as PlatformConn, env, { code: 'learning_storage_5gb', name: packName.name }, { odooProductCode: code, period });
      }
    });
    await platformDb().execute(sql`update billing_ops set state = 'done' where op_key = any(${sql.param(packKeys)}::text[])`);
    expect(await unsynced()).toBe(before - 2);
    h.odoo.fake.env.lines = false;
    const v13 = await call<SaasBillingReadiness>('GET', API.platform.billing.readiness);
    expect(v13.body.items.find((i) => i.key === 'cart_lines')).toMatchObject({ ok: false, required: false });
    h.odoo.fake.env.lines = true;
  });

  it('overrides: learning-grace (today or later; null ends it), set-founding back → a Learning trial, set-plan at the renewal for another plan; planState in the detail', async () => {
    const c = await h.center({ state: 'active', currentPeriodEnd: addDays(today, 20) });
    const grace = await call<SaasSubscriptionDetail>('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { reason: 'مركز قديم', learningGraceUntil: addDays(today, 10) });
    expect(grace.status, JSON.stringify(grace.body)).toBe(200);
    expect(grace.body.subscription.planState).toMatchObject({
      learningGraceUntil: addDays(today, 10), entitlements: { learning: true, video: true, source: { learning: 'grace' }, graceUntil: addDays(today, 10) },
    });
    expect(grace.body.events[0]).toMatchObject({ kind: 'admin_override', details: { action: 'learning-grace', learningGraceUntil: addDays(today, 10), before: null } });
    const past = await call<{ code: string }>('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { reason: 'خطأ', learningGraceUntil: addDays(today, -1) });
    expect(past.status).toBe(422);
    expect(past.body.code).toBe('learning_grace_invalid');
    // the second review (security LOW 5, F2): at most 92 days from today — beyond is refused with its own error
    const far = await call<{ code: string; details: { max: string } }>('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { reason: 'طويلة', learningGraceUntil: addDays(today, 93) });
    expect(far.status).toBe(422);
    expect(far.body).toMatchObject({ code: 'learning_grace_too_far', details: { max: addDays(today, 92) } });
    expect((await call('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { reason: 'حد أقصى', learningGraceUntil: addDays(today, 92) })).status).toBe(200);
    expect((await call('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { learningGraceUntil: null })).status).toBe(422); // a reason is required
    const ended = await call<SaasSubscriptionDetail>('POST', API.platform.subscriptions.action(c.tenantId, 'learning-grace'), { reason: 'انتهت', learningGraceUntil: null });
    expect(ended.body.subscription.planState).toMatchObject({ learningGraceUntil: null, entitlements: { learning: false } });

    // set-plan at the renewal: the Learning plan (another plan) — the renewal bills it
    const lrnMonth = Number(((await platformDb().execute(sql`select id from plan_prices where plan_id = ${learningId} and period = 'month' and active`)).rows[0] as { id: number }).id);
    await platformDb().execute(sql`update subscriptions set price_id = ${(await h.prices()).month}, period = 'month' where id = ${c.subscriptionId}`);
    const sp = await call<SaasSubscriptionDetail>('POST', API.platform.subscriptions.action(c.tenantId, 'set-plan'), { reason: 'ترقية عند التجديد', planCode: 'learning', period: 'month', when: 'renewal' });
    expect(sp.status, JSON.stringify(sp.body)).toBe(200);
    expect(await h.subscriptionOf(c.subscriptionId)).toMatchObject({ nextPriceId: lrnMonth });
    expect(sp.body.subscription.planState).toMatchObject({ nextPlan: { code: 'learning' } });

    // founding and back: the new trial is on the Learning plan
    await call('POST', API.platform.subscriptions.action(c.tenantId, 'set-founding'), { reason: 'شريك', founding: true });
    const back = await call<SaasSubscriptionDetail>('POST', API.platform.subscriptions.action(c.tenantId, 'set-founding'), { reason: 'انتهت الشراكة', founding: false });
    expect(back.body.subscription).toMatchObject({ plan: { code: 'learning' }, state: 'trialing', billingMode: 'invoice' });
  });

  it('a center without «التعلّم» that holds learning files still sees their storage (the owner\'s page; the console once a daily snapshot counted some)', async () => {
    const c = await h.provisionCenter('01022233301'); // the Basic plan: no «التعلّم» entitlement, no pack
    const view = async () => (await h.call<CenterSubscriptionView>('GET', API.saas.subscription, { host: c.host, token: c.ownerToken })).body.planState!;
    const consoleView = async () => (await call<SaasSubscriptionDetail>('GET', API.platform.subscriptions.get(c.tenantId))).body.subscription.planState!;
    expect(await view()).toMatchObject({ entitlements: { learning: false }, learningStorage: null });
    expect((await consoleView()).learningStorage).toBeNull();
    // files kept from before a downgrade (nothing is ever deleted)
    const [t] = (await platformDb().execute(sql`select db_name from tenants where id = ${c.tenantId}`)).rows as { db_name: string }[];
    await withClient(t!.db_name, 'b1-test', (cl) => cl.query(`insert into lrn_media (kind, status, title, mime, sha256, stored_bytes) values ('image', 'ready', 'صورة', 'image/webp', $1, 123456)`, ['d'.repeat(64)]));
    expect((await view()).learningStorage).toMatchObject({ usedBytes: 123456, limitBytes: 5 * 1024 ** 3, addonBytes: 0 });
    // the console does not open a Basic center's database until its daily learning snapshot counted files
    expect((await consoleView()).learningStorage).toBeNull();
    await platformDb().execute(sql`insert into learning_usage_daily (tenant_id, day, storage_bytes) values (${c.tenantId}, ${addDays(today, -1)}, 123456)`);
    expect((await consoleView()).learningStorage).toMatchObject({ usedBytes: 123456 });
  }, 120_000);

  it('invoice mode: an invoice is ONE plan line (stored with it), create_invoice stays v1.1; the console detail shows the line', async () => {
    await h.enableBilling();
    const c = await h.center({ state: 'trialing', trialEndsAt: addDays(today, 5) });
    await h.app.get((await import('../../../src/commerce/billing/center-billing.service.js')).CenterBillingService).saveDetails(c.tenantId, 1, {
      legalName: 'مركز', legalNameEn: null, phoneE164: '+201012345678', email: null, taxId: null, nationalId: null, address: null, lang: 'ar',
    });
    const monthPrice = (await h.prices()).month;
    const r = await runInPlatformTx((tx) => h.app.get(SaasInvoiceIssuerService).issue({
      subscriptionId: c.subscriptionId, kind: 'initial', priceId: monthPrice, periodStart: addDays(today, 5),
      periodEnd: addDays(today, 34), invoiceDate: today, dueDate: today, actor: `admin:${admin.id}`,
    }, tx), platformDb());
    if (!r.ok) throw new Error(JSON.stringify(r));
    const lines = await storedLines(platformDb(), { invoiceId: r.invoiceId });
    expect(lines.map((l) => [l.kind, l.code, l.productCode, l.amountGross])).toEqual([['plan', 'standard', 'ECMS-STD-M', 1140]]);
    const op = (await platformDb().execute(sql`select params from billing_ops where invoice_id = ${r.invoiceId} and kind = 'create_invoice'`)).rows[0] as { params: Record<string, unknown> };
    expect(op.params).toMatchObject({ product_code: 'ECMS-STD-M', price_gross: 1140 });
    expect(op.params['lines']).toBeUndefined();
    const d = await call<SaasInvoiceAdminDetail>('GET', API.platform.billing.invoice(r.invoiceId));
    expect(d.body.invoice.lines).toEqual([expect.objectContaining({ kind: 'plan', code: 'standard', amountGross: 1140, quantity: 1 })]);
  });
});
