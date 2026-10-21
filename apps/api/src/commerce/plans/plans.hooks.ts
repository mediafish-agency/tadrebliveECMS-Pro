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
 */
import { HttpException, Injectable, type OnModuleInit } from '@nestjs/common';
import {
  LimitsWriteSchema, SAAS_CURRENCY, SAAS_FOUNDING_PLAN, SAAS_PLAN_CODE_RE, SAAS_STANDARD_PLAN, cairoToday, checkBilingual, checkPlanFeatures, type SaasPeriod,
} from '@ecms/shared';
import { and, eq, ne, or, sql } from 'drizzle-orm';
import { saasPlanPrices, saasPlans, saasSubscriptions } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { bumpAllTenantLimits } from '../../core/limits/limits.js';
import { queueAfterCommit } from '../../core/tenancy/tenant-context.js';
import { registerHooks, type Values } from '../../registry/hooks.js';
import { saasError } from '../common/messages.js';
import { bumpSiteEpoch } from './site-epoch.js';

const PROTECTED_CODES: readonly string[] = [SAAS_FOUNDING_PLAN, SAAS_STANDARD_PLAN];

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
  return out;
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

/** A price a subscription points at (price_id or next_price_id; Phase 2 adds invoices). */
export async function priceReferenced(tx: PlatformConn, priceId: number): Promise<boolean> {
  const r = await tx.select({ id: saasSubscriptions.id }).from(saasSubscriptions)
    .where(or(eq(saasSubscriptions.priceId, priceId), eq(saasSubscriptions.nextPriceId, priceId))).limit(1);
  return r.length > 0;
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

const ECONOMIC_KEYS = ['planId', 'period', 'amountGross'] as const;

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
    async afterUpdate(_row, changed, tx) {
      await bumpSiteEpoch(tx);
      if ('limits' in changed) bumpLimitsAfterCommit();
    },
  });

  registerHooks<PlatformConn>('saas-plan-price', {
    async beforeCreate(values, tx) {
      const planId = await assertPlanExists(tx, values['planId']);
      const out: Values = { ...values, currency: SAAS_CURRENCY };
      if (typeof out['amountGross'] !== 'number' || !(out['amountGross'] > 0)) throw fieldError('amountGross', 'min');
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
      };
      if (next.planId !== cur.planId) await assertPlanExists(tx, next.planId);
      const economic = ECONOMIC_KEYS.some((k) => next[k] !== cur[k]);
      if (economic && (await priceReferenced(tx, id))) {
        // immutable once referenced: the edited copy becomes a NEW row and this one is only archived (the engine
        // writes and audits that `active: false`; its amount, plan and period never change)
        await tx.update(saasPlanPrices).set({ active: false }).where(eq(saasPlanPrices.id, id)); // frees the (plan, period) slot
        if (next.active) await retireActive(tx, next.planId, next.period, null);
        await tx.insert(saasPlanPrices).values({
          planId: next.planId, period: next.period, amountGross: next.amountGross, currency: SAAS_CURRENCY, active: next.active,
          validFrom: ('validFrom' in out ? (out['validFrom'] as string | null) : null) ?? cairoToday(),
          odooProductCode: ('odooProductCode' in out ? (out['odooProductCode'] as string | null) : cur.odooProductCode) ?? null,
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

/** Registers the hooks at boot (CommerceModule). */
@Injectable()
export class PlanHooks implements OnModuleInit {
  onModuleInit(): void {
    registerPlanHooks();
  }
}

/** Number of active prices of a plan (tests). */
export async function activePriceCount(tx: PlatformConn, planId: number): Promise<number> {
  const r = await tx.execute(sql`select count(*)::int as n from plan_prices where plan_id = ${planId} and active`);
  return Number((r.rows[0] as { n: number }).n);
}
