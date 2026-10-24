/**
 * Engine hooks of `saas-plan` and `saas-plan-price` (registry/platform.ts; run inside the engine's runInPlatformTx):
 *  - plan:  `name` / `tagline` / `features` re-checked with registry/json-widgets.ts (the sites render them straight
 *           from the DB); the codes `founding` and `standard` (the code paths depend on them) and any plan a
 *           subscription uses keep their `code` and `billable`; founding is never billable; founding and standard are
 *           never archived;
 *  - price: one active price per plan and period — a new active price replaces the old one (archived); a price a
 *           subscription references is IMMUTABLE: editing its plan, period or amount archives it (the engine writes
 *           and audits `active: false`, nothing else) and inserts the edited copy as a new row, so the record the
 *           engine answers is the archived one and the list shows the new price;
 *  - both:  bump the platform site epoch in the same transaction (the purge goes out after the commit).
 *  - plan `limits` (Phase 9, L-C1; @ecms/shared limits.ts): only whitelisted keys with positive integer values (422
 *           `limits`: limit_invalid otherwise; a null drops the key: the plan then gives no value and its centers fall
 *           back to LIMIT_DEFAULTS). Enforced since Phase 9 (core/limits: the center's override ?? the plan's ?? the
 *           default): after the commit of a change every center's cached values are dropped (bumpAllTenantLimits).
 *
 * Phase 10 (docs/CONTRACTS.md «Phase 10 — step 0» rule 7; saas-plans.ts):
 *  - plan: `learning` is protected too (SAAS_PROTECTED_PLAN_CODES: code and billable fixed, never archived);
 *           `entitlements` checked (checkPlanEntitlements: the whitelisted boolean keys, `video` only with `learning`);
 *           a change of it is an entitlement edge for the plan's centers (limits bumped, their sites marked dirty);
 *  - price: its OWN mediafish product code — required for every plan but `standard` (whose empty code falls back to
 *           ECMS-STD-*), `^[A-Z0-9-]{1,32}$`, and not used by an active price of another plan / period or by an add-on
 *           price (409 price_immutable {field: 'odooProductCode', why}); the code is part of a referenced price's
 *           economic keys (an edit makes a new row);
 *  - add-on `saas-addon` / `saas-addon-price` (the engine models W2 registers): the code / names / limit key / unit /
 *           entitlement / max checked, a used add-on keeps its code; its prices follow the plan-price rules (one active
 *           per add-on and period, immutable once a line references them, their own unique product code — required).
 *           Review 2: while a center holds packs of it (in force, pending or chosen for the renewal) the add-on is never
 *           archived, nor the last active price of a period (409 price_immutable {field: 'active', why: 'addon_held'}).
 */
import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  LIMIT_KEYS, LimitsWriteSchema, PLAN_ENTITLEMENT_KEYS, SAAS_ADDON_CODE_RE, SAAS_CURRENCY, SAAS_FOUNDING_PLAN, SAAS_ODOO_PRODUCT_CODE_RE, SAAS_PLAN_CODE_RE,
  SAAS_PROTECTED_PLAN_CODES, SAAS_STANDARD_PLAN, cairoToday, checkBilingual, checkPlanEntitlements, checkPlanFeatures, saasDefaultOdooProductCode, type SaasPeriod,
} from '@ecms/shared';
import { markSiteDirtyAfterCommit } from '../../cms/center/dirty.js';
import { saasAddonPrices, saasAddons } from '../../db/platform.schema.js';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { saasPlanPrices, saasPlans, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { bumpAllTenantLimits } from '../../core/limits/limits.js';
import { queueAfterCommit } from '../../core/tenancy/tenant-context.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { saasError } from '../common/messages.js';
import { bumpSiteEpoch } from './site-epoch.js';

const PROTECTED_CODES: readonly string[] = SAAS_PROTECTED_PLAN_CODES;

/** 422 like the engine's own field errors. */
const fieldError = (path: string, code: string) => new HttpException({ statusCode: 422, code: 'validation', issues: [{ path, code }] }, 422);

/** Re-check the bilingual / features JSON of a plan write (only the keys present). */
export function checkPlanJson(values: Values, creating: boolean): Values {
  const out = { ...values };
  if (creating || 'name' in values) {
    const r = checkBilingual(values['name'], { required: true, maxLen: 60 });
    if (!r.ok) throw fieldError('name', r.code);
    out['name'] = r.value;
  }
  if ('tagline' in values) {
    const r = checkBilingual(values['tagline'], { maxLen: 160 });
    if (!r.ok) throw fieldError('tagline', r.code);
    out['tagline'] = r.value;
  }
  if ('features' in values) {
    const r = checkPlanFeatures(values['features']);
    if (!r.ok) throw fieldError('features', r.code);
    out['features'] = r.value;
  }
  if ('code' in values && (typeof values['code'] !== 'string' || !SAAS_PLAN_CODE_RE.test(values['code']))) throw fieldError('code', 'plan_code');
  if ('limits' in values) out['limits'] = checkPlanLimits(values['limits']);
  if ('entitlements' in values) {
    const r = checkPlanEntitlements(values['entitlements'] ?? {});
    if (!r.ok) throw fieldError('entitlements', r.code);
    out['entitlements'] = r.value;
  }
  return out;
}

/** The centers on a plan (in force or pending): an entitlement edit is an edge for each (their sites refresh). */
async function markPlanCentersDirty(tx: PlatformConn, planId: number): Promise<void> {
  const r = await tx.execute(sql`select tenant_id from subscriptions where plan_id = ${planId} or pending_plan_id = ${planId}`);
  for (const row of r.rows as { tenant_id: number }[]) markSiteDirtyAfterCommit(Number(row.tenant_id), 'learning');
}

/**
 * SQL: the product code a plan price is billed under (products.ts productCodeOf: its own code, else — the Basic plan's
 * prices may carry none — ECMS-STD-M / ECMS-STD-Y of its period, saasDefaultOdooProductCode).
 */
const PLAN_PRICE_CODE_SQL = sql.raw(`coalesce(nullif(btrim(odoo_product_code), ''), case when period = 'year' then 'ECMS-STD-Y' else 'ECMS-STD-M' end)`);

/**
 * A price's mediafish product code (Phase 10, rule 7): trimmed; required for every plan but `standard`; the pattern; the
 * code it is BILLED under (its own, else a plan price's fallback ECMS-STD-M / -Y — review #9: the Basic prices without a
 * code hold their fallback) not used by an active plan price of ANOTHER (plan, period) — the same slot's old price is
 * retired by the new one — nor by an active add-on price (`exceptAddonPriceId` / `exceptPriceId`: the row being edited).
 */
export async function checkProductCode(
  tx: PlatformConn, raw: unknown, o: { planId?: number; addonId?: number; period: SaasPeriod; exceptPriceId?: number; exceptAddonPriceId?: number; required: boolean },
): Promise<string | null> {
  const code = typeof raw === 'string' ? raw.trim() : raw === null || raw === undefined ? '' : null;
  if (code === null) throw fieldError('odooProductCode', 'pattern');
  if (!code && o.required) throw saasError('price_immutable', { field: 'odooProductCode', why: 'required' });
  if (code && !SAAS_ODOO_PRODUCT_CODE_RE.test(code)) throw fieldError('odooProductCode', 'pattern');
  // a plan price without a code is billed under its period's fallback: that one must be free too
  const billed = code || (o.planId !== undefined ? saasDefaultOdooProductCode(o.period) : null);
  if (!billed) return null;
  const plan = await tx.execute(sql`select 1 from plan_prices where active and ${PLAN_PRICE_CODE_SQL} = ${billed}
    and not (plan_id = ${o.planId ?? -1} and period = ${o.period}) and id <> ${o.exceptPriceId ?? -1} limit 1`);
  const addon = await tx.execute(sql`select 1 from addon_prices where active and odoo_product_code = ${billed}
    and not (addon_id = ${o.addonId ?? -1} and period = ${o.period}) and id <> ${o.exceptAddonPriceId ?? -1} limit 1`);
  if (plan.rows.length || addon.rows.length) throw saasError('price_immutable', { field: 'odooProductCode', why: 'duplicate' });
  return code || null;
}

async function planCodeOf(tx: PlatformConn, planId: number): Promise<string | null> {
  const [p] = await tx.select({ code: saasPlans.code }).from(saasPlans).where(eq(saasPlans.id, planId)).limit(1);
  return p?.code ?? null;
}

/** A plan's `limits` (Phase 9): the whitelist, positive integers; nulls dropped (the plan gives no value for the key). */
export function checkPlanLimits(value: unknown): Record<string, number> {
  const r = LimitsWriteSchema.safeParse(value ?? {});
  if (!r.success) throw fieldError('limits', 'limit_invalid');
  return Object.fromEntries(Object.entries(r.data).filter((e): e is [string, number] => e[1] !== null && e[1] !== undefined));
}

/** After a plan's limits change commits: every center's cached values go (core/limits). */
function bumpLimitsAfterCommit(): void {
  if (!queueAfterCommit(bumpAllTenantLimits)) bumpAllTenantLimits();
}

async function planUsed(tx: PlatformConn, planId: number): Promise<boolean> {
  const r = await tx.select({ id: saasSubscriptions.id }).from(saasSubscriptions).where(eq(saasSubscriptions.planId, planId)).limit(1);
  return r.length > 0;
}

/** A price a subscription points at (price_id or next_price_id), or a billing document / line bills (Phase 10). */
export async function priceReferenced(tx: PlatformConn, priceId: number): Promise<boolean> {
  const r = await tx.select({ id: saasSubscriptions.id }).from(saasSubscriptions)
    .where(or(eq(saasSubscriptions.priceId, priceId), eq(saasSubscriptions.nextPriceId, priceId))).limit(1);
  if (r.length) return true;
  const d = await tx.execute(sql`select 1 where exists (select 1 from billing_lines where price_id = ${priceId})
    or exists (select 1 from billing_orders where price_id = ${priceId}) or exists (select 1 from billing_invoices where price_id = ${priceId})`);
  return d.rows.length > 0;
}

/** Archive the active price of (plan, period) other than `exceptId` (a new active price replaces it). */
async function retireActive(tx: PlatformConn, planId: number, period: SaasPeriod, exceptId: number | null): Promise<void> {
  const where = and(eq(saasPlanPrices.planId, planId), eq(saasPlanPrices.period, period), eq(saasPlanPrices.active, true));
  await tx.update(saasPlanPrices).set({ active: false }).where(exceptId === null ? where : and(where, ne(saasPlanPrices.id, exceptId)));
}

async function assertPlanExists(tx: PlatformConn, planId: unknown): Promise<number> {
  if (typeof planId !== 'number' || !Number.isInteger(planId)) throw fieldError('planId', 'required');
  const r = await tx.select({ id: saasPlans.id }).from(saasPlans).where(eq(saasPlans.id, planId)).limit(1);
  if (!r.length) throw saasError('plan_not_found');
  return planId;
}

const ECONOMIC_KEYS = ['planId', 'period', 'amountGross', 'odooProductCode'] as const;

export function registerPlanHooks(): void {
  registerHooks<PlatformConn>('saas-plan', {
    beforeCreate(values) {
      return checkPlanJson(values, true);
    },
    async beforeUpdate(id, values, tx) {
      const out = checkPlanJson(values, false);
      const [cur] = await tx.select().from(saasPlans).where(eq(saasPlans.id, id)).limit(1);
      if (!cur) return out;
      const changes = (k: 'code' | 'billable' | 'active') => k in out && out[k] !== cur[k];
      if (changes('code') && (PROTECTED_CODES.includes(cur.code) || (await planUsed(tx, id)))) throw saasError('price_immutable', { field: 'code' });
      if (changes('billable')) {
        if (cur.code === SAAS_FOUNDING_PLAN) throw saasError('plan_not_billable', { field: 'billable' });
        if (await planUsed(tx, id)) throw saasError('price_immutable', { field: 'billable' });
      }
      if (changes('active') && out['active'] === false && PROTECTED_CODES.includes(cur.code)) throw saasError('price_immutable', { field: 'active' });
      return out;
    },
    async afterCreate(_row, tx) {
      await bumpSiteEpoch(tx);
    },
    async afterUpdate(row, changed, tx) {
      await bumpSiteEpoch(tx);
      if ('limits' in changed || 'entitlements' in changed) bumpLimitsAfterCommit();
      if ('entitlements' in changed && typeof (row as { id?: unknown }).id === 'number') await markPlanCentersDirty(tx, (row as { id: number }).id);
    },
  });

  registerHooks<PlatformConn>('saas-plan-price', {
    async beforeCreate(values, tx) {
      const planId = await assertPlanExists(tx, values['planId']);
      const out: Values = { ...values, currency: SAAS_CURRENCY };
      if (typeof out['amountGross'] !== 'number' || !(out['amountGross'] > 0)) throw fieldError('amountGross', 'min');
      out['odooProductCode'] = await checkProductCode(tx, values['odooProductCode'], {
        planId, period: out['period'] as SaasPeriod, required: (await planCodeOf(tx, planId)) !== SAAS_STANDARD_PLAN,
      });
      if (out['active'] !== false) await retireActive(tx, planId, out['period'] as SaasPeriod, null);
      return out;
    },
    async beforeUpdate(id, values, tx) {
      const [cur] = await tx.select().from(saasPlanPrices).where(eq(saasPlanPrices.id, id)).limit(1);
      if (!cur) return values;
      const out: Values = { ...values };
      delete out['currency'];
      if ('amountGross' in out && (typeof out['amountGross'] !== 'number' || !(out['amountGross'] > 0))) throw fieldError('amountGross', 'min');
      const next = {
        planId: ('planId' in out ? out['planId'] : cur.planId) as number,
        period: ('period' in out ? out['period'] : cur.period) as SaasPeriod,
        amountGross: ('amountGross' in out ? out['amountGross'] : cur.amountGross) as number,
        active: ('active' in out ? out['active'] : cur.active) as boolean,
        odooProductCode: ('odooProductCode' in out ? out['odooProductCode'] : cur.odooProductCode) as string | null,
      };
      if (next.planId !== cur.planId) await assertPlanExists(tx, next.planId);
      // Phase 10: every price carries its own unique product code (only an active price is checked: an archived one sells nothing)
      if (next.active && ('odooProductCode' in out || 'planId' in out || 'period' in out || ('active' in out && !cur.active))) {
        next.odooProductCode = await checkProductCode(tx, next.odooProductCode, {
          planId: next.planId, period: next.period, exceptPriceId: id, required: (await planCodeOf(tx, next.planId)) !== SAAS_STANDARD_PLAN,
        });
        if ('odooProductCode' in out) out['odooProductCode'] = next.odooProductCode;
      }
      const economic = ECONOMIC_KEYS.some((k) => next[k] !== cur[k]);
      if (economic && (await priceReferenced(tx, id))) {
        // immutable once referenced: the edited copy becomes a NEW row and this one is only archived (the engine
        // writes and audits that `active: false`; its amount, plan and period never change)
        await tx.update(saasPlanPrices).set({ active: false }).where(eq(saasPlanPrices.id, id)); // frees the (plan, period) slot
        if (next.active) await retireActive(tx, next.planId, next.period, null);
        await tx.insert(saasPlanPrices).values({
          planId: next.planId, period: next.period, amountGross: next.amountGross, currency: SAAS_CURRENCY, active: next.active,
          validFrom: ('validFrom' in out ? (out['validFrom'] as string | null) : null) ?? cairoToday(),
          odooProductCode: next.odooProductCode ?? null,
        });
        await bumpSiteEpoch(tx);
        return { active: false };
      }
      if (next.active && (!cur.active || next.planId !== cur.planId || next.period !== cur.period)) await retireActive(tx, next.planId, next.period, id);
      return out;
    },
    async afterCreate(_row, tx) {
      await bumpSiteEpoch(tx);
    },
    async afterUpdate(_row, _changed, tx) {
      await bumpSiteEpoch(tx);
    },
  });
}

/* ------------------------------------------------------------------ Phase 10: the add-on catalog */

/** A price an order / invoice line references (immutable then). */
async function addonPriceReferenced(tx: PlatformConn, id: number): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from billing_lines where addon_price_id = ${id} limit 1`);
  return r.rows.length > 0;
}

/** An add-on some subscription holds (its code is fixed then). */
/** A center holds the add-on (any row of it) or a document billed it (review #5: a paid line freezes it too). */
async function addonUsed(tx: PlatformConn, id: number): Promise<boolean> {
  const r = await tx.execute(sql`select 1 where exists (select 1 from subscription_addons where addon_id = ${id})
    or exists (select 1 from billing_lines where addon_id = ${id})`);
  return r.rows.length > 0;
}

/**
 * Review 2: some center holds packs of the add-on — in force, paid for a later period (pending) or chosen for its
 * renewal. Then the add-on stays active and keeps an active price for each period (its renewals bill them: without one
 * the renewal is refused and the center lapses; an inactive add-on would drop the packs silently).
 */
async function addonHeld(tx: PlatformConn, addonId: number): Promise<boolean> {
  const r = await tx.execute(sql`select 1 from subscription_addons where addon_id = ${addonId}
    and (quantity > 0 or pending_quantity > 0 or next_quantity > 0) limit 1`);
  return r.rows.length > 0;
}

/** 409 price_immutable {field: 'active', why: 'addon_held'}: «… مستخدمة في اشتراكات المراكز» in the console. */
const addonHeldError = () => saasError('price_immutable', { field: 'active', why: 'addon_held' });

/** What an add-on IS for the centers that hold or paid for it: frozen once used (review #5), like its code. */
const ADDON_FROZEN = ['code', 'limitKey', 'unitValue', 'requiresEntitlement'] as const;

/** Re-check an add-on write (only the keys present). */
export function checkAddonValues(values: Values, creating: boolean): Values {
  const out = { ...values };
  if (creating || 'code' in values) {
    if (typeof values['code'] !== 'string' || !SAAS_ADDON_CODE_RE.test(values['code'])) throw fieldError('code', 'addon_code');
  }
  if (creating || 'name' in values) {
    const r = checkBilingual(values['name'], { required: true, maxLen: 60 });
    if (!r.ok) throw fieldError('name', r.code);
    out['name'] = r.value;
  }
  if ('description' in values) {
    const r = checkBilingual(values['description'], { maxLen: 160 });
    if (!r.ok) throw fieldError('description', r.code);
    out['description'] = r.value;
  }
  if ((creating || 'limitKey' in values) && !(LIMIT_KEYS as readonly unknown[]).includes(values['limitKey'])) throw fieldError('limitKey', 'limit_key');
  if ((creating || 'unitValue' in values) && (typeof values['unitValue'] !== 'number' || !Number.isSafeInteger(values['unitValue']) || values['unitValue'] < 1)) throw fieldError('unitValue', 'min');
  if ('requiresEntitlement' in values && values['requiresEntitlement'] !== null && !(PLAN_ENTITLEMENT_KEYS as readonly unknown[]).includes(values['requiresEntitlement'])) {
    throw fieldError('requiresEntitlement', 'entitlement');
  }
  if ('maxQuantity' in values && (typeof values['maxQuantity'] !== 'number' || !Number.isInteger(values['maxQuantity']) || values['maxQuantity'] < 1 || values['maxQuantity'] > 100)) {
    throw fieldError('maxQuantity', 'range');
  }
  return out;
}

async function retireActiveAddon(tx: PlatformConn, addonId: number, period: SaasPeriod, exceptId: number | null): Promise<void> {
  const where = and(eq(saasAddonPrices.addonId, addonId), eq(saasAddonPrices.period, period), eq(saasAddonPrices.active, true));
  await tx.update(saasAddonPrices).set({ active: false }).where(exceptId === null ? where : and(where, ne(saasAddonPrices.id, exceptId)));
}

async function assertAddonExists(tx: PlatformConn, addonId: unknown): Promise<number> {
  if (typeof addonId !== 'number' || !Number.isInteger(addonId)) throw fieldError('addonId', 'required');
  const r = await tx.select({ id: saasAddons.id }).from(saasAddons).where(eq(saasAddons.id, addonId)).limit(1);
  if (!r.length) throw fieldError('addonId', 'not_found');
  return addonId;
}

const ADDON_PRICE_ECONOMIC = ['addonId', 'period', 'amountGross', 'odooProductCode'] as const;

export function registerAddonHooks(): void {
  registerHooks<PlatformConn>('saas-addon', {
    beforeCreate(values) {
      return checkAddonValues(values, true);
    },
    async beforeUpdate(id, values, tx) {
      const out = checkAddonValues(values, false);
      const [cur] = await tx.select().from(saasAddons).where(eq(saasAddons.id, id)).limit(1);
      if (!cur) return out;
      const changed = ADDON_FROZEN.find((k) => k in out && (out[k] ?? null) !== (cur[k] ?? null));
      if (changed && (await addonUsed(tx, id))) throw saasError('price_immutable', { field: changed });
      // review 2: never archived while a center holds its packs (the engine's archive and bulk archive come here too)
      if ('active' in out && out['active'] === false && cur.active && (await addonHeld(tx, id))) throw addonHeldError();
      return out;
    },
    async afterCreate(_row, tx) {
      await bumpSiteEpoch(tx);
    },
    async afterUpdate(_row, changed, tx) {
      await bumpSiteEpoch(tx);
      if ('unitValue' in changed || 'limitKey' in changed || 'active' in changed) bumpLimitsAfterCommit();
    },
  });

  registerHooks<PlatformConn>('saas-addon-price', {
    async beforeCreate(values, tx) {
      const addonId = await assertAddonExists(tx, values['addonId']);
      const out: Values = { ...values, currency: SAAS_CURRENCY };
      if (typeof out['amountGross'] !== 'number' || !(out['amountGross'] > 0)) throw fieldError('amountGross', 'min');
      out['odooProductCode'] = await checkProductCode(tx, values['odooProductCode'], { addonId, period: out['period'] as SaasPeriod, required: true });
      if (out['active'] !== false) await retireActiveAddon(tx, addonId, out['period'] as SaasPeriod, null);
      return out;
    },
    async beforeUpdate(id, values, tx) {
      const [cur] = await tx.select().from(saasAddonPrices).where(eq(saasAddonPrices.id, id)).limit(1);
      if (!cur) return values;
      const out: Values = { ...values };
      delete out['currency'];
      if ('amountGross' in out && (typeof out['amountGross'] !== 'number' || !(out['amountGross'] > 0))) throw fieldError('amountGross', 'min');
      const next = {
        addonId: ('addonId' in out ? out['addonId'] : cur.addonId) as number,
        period: ('period' in out ? out['period'] : cur.period) as SaasPeriod,
        amountGross: ('amountGross' in out ? out['amountGross'] : cur.amountGross) as number,
        active: ('active' in out ? out['active'] : cur.active) as boolean,
        odooProductCode: ('odooProductCode' in out ? out['odooProductCode'] : cur.odooProductCode) as string,
      };
      if (next.addonId !== cur.addonId) await assertAddonExists(tx, next.addonId);
      // review 2: the last active price of an add-on for a period is never archived (or moved away) while a center holds
      // its packs — a new price for the same slot replaces it instead
      if (cur.active && !(next.active && next.addonId === cur.addonId && next.period === cur.period) && (await addonHeld(tx, cur.addonId))) {
        const other = await tx.execute(sql`select 1 from addon_prices where addon_id = ${cur.addonId} and period = ${cur.period} and active and id <> ${id} limit 1`);
        if (!other.rows.length) throw addonHeldError();
      }
      if (next.active && ('odooProductCode' in out || 'addonId' in out || 'period' in out || ('active' in out && !cur.active))) {
        next.odooProductCode = (await checkProductCode(tx, next.odooProductCode, { addonId: next.addonId, period: next.period, exceptAddonPriceId: id, required: true }))!;
        if ('odooProductCode' in out) out['odooProductCode'] = next.odooProductCode;
      }
      const economic = ADDON_PRICE_ECONOMIC.some((k) => next[k] !== cur[k]);
      if (economic && (await addonPriceReferenced(tx, id))) {
        await tx.update(saasAddonPrices).set({ active: false }).where(eq(saasAddonPrices.id, id));
        if (next.active) await retireActiveAddon(tx, next.addonId, next.period, null);
        await tx.insert(saasAddonPrices).values({
          addonId: next.addonId, period: next.period, amountGross: next.amountGross, currency: SAAS_CURRENCY, active: next.active,
          validFrom: ('validFrom' in out ? (out['validFrom'] as string | null) : null) ?? cairoToday(), odooProductCode: next.odooProductCode,
        });
        await bumpSiteEpoch(tx);
        return { active: false };
      }
      if (next.active && (!cur.active || next.addonId !== cur.addonId || next.period !== cur.period)) await retireActiveAddon(tx, next.addonId, next.period, id);
      return out;
    },
    async afterCreate(_row, tx) {
      await bumpSiteEpoch(tx);
    },
    async afterUpdate(_row, _changed, tx) {
      await bumpSiteEpoch(tx);
    },
  });
}

/** Registers the hooks at boot (CommerceModule). */
@Injectable()
export class PlanHooks implements OnModuleInit {
  onModuleInit(): void {
    registerPlanHooks();
    registerAddonHooks();
  }
}

/** Number of active prices of a plan (tests). */
export async function activePriceCount(tx: PlatformConn, planId: number): Promise<number> {
  const r = await tx.execute(sql`select count(*)::int as n from plan_prices where plan_id = ${planId} and active`);
  return Number((r.rows[0] as { n: number }).n);
}
