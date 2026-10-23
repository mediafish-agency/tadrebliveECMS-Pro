/**
 * Plans and prices «الباقات» (docs/SAAS-DESIGN.md §2.1, decision 3): reads for the subscription service and the public
 * plans of /pricing and the JSON-LD (GET API.saas.plans). Admins edit plans and prices through the generic engine
 * (`saas-plan`, `saas-plan-price`); plans.hooks.ts guards those writes.
 */
import { Injectable } from '@nestjs/common';
import {
  SAAS_CURRENCY, SAAS_VAT_RATE, readPlanEntitlements, resolveLimitValue, type PlanEntitlementKey, type SaasPeriod, type SaasPlansResponse, type SaasPublicAddon,
  type SaasPublicPlan,
} from '@ecms/shared';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { saasAddonPrices, saasAddons, saasPlanPrices, saasPlans } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';
import { platformConn } from '../settings/platform-settings.js';

export type PlanRow = typeof saasPlans.$inferSelect;
export type PriceRow = typeof saasPlanPrices.$inferSelect;

/** A plan by code (active or not). */
export async function planByCode(code: string, conn: PlatformConn = platformConn()): Promise<PlanRow | null> {
  const [p] = await conn.select().from(saasPlans).where(eq(saasPlans.code, code)).limit(1);
  return p ?? null;
}

export async function planById(id: number, conn: PlatformConn = platformConn()): Promise<PlanRow | null> {
  const [p] = await conn.select().from(saasPlans).where(eq(saasPlans.id, id)).limit(1);
  return p ?? null;
}

/** The active price of a plan for a period, or null («تواصل معنا»). */
export async function activePrice(planId: number, period: SaasPeriod, conn: PlatformConn = platformConn()): Promise<PriceRow | null> {
  const [p] = await conn.select().from(saasPlanPrices)
    .where(and(eq(saasPlanPrices.planId, planId), eq(saasPlanPrices.period, period), eq(saasPlanPrices.active, true))).limit(1);
  return p ?? null;
}

/**
 * Public, active plans (sort order) with their active prices (month first) — Phase 10: each with its entitlements and
 * included learning storage (plans.limits.learningStorageBytes or the default, for a plan with «التعلّم»), and the public
 * active add-ons with their active prices (the storage pack under the Learning plan's card).
 */
export async function publicPlans(conn: PlatformConn = platformConn()): Promise<SaasPlansResponse> {
  const plans = await conn.select().from(saasPlans).where(and(eq(saasPlans.isPublic, true), eq(saasPlans.active, true))).orderBy(asc(saasPlans.sort), asc(saasPlans.id));
  const prices = plans.length
    ? await conn.select().from(saasPlanPrices).where(and(inArray(saasPlanPrices.planId, plans.map((p) => p.id)), eq(saasPlanPrices.active, true)))
    : [];
  const order: Record<SaasPeriod, number> = { month: 0, year: 1 };
  const out: SaasPublicPlan[] = plans.map((p) => {
    const entitlements = readPlanEntitlements(p.entitlements);
    return {
      code: p.code, name: p.name, tagline: p.tagline, features: p.features, highlight: p.highlight, trialDays: p.trialDays,
      prices: prices.filter((x) => x.planId === p.id).sort((a, b) => order[a.period] - order[b.period])
        .map((x) => ({ period: x.period, amountGross: x.amountGross, currency: SAAS_CURRENCY })),
      entitlements,
      includedStorageBytes: entitlements.learning ? resolveLimitValue('learningStorageBytes', null, p.limits).value : null,
    };
  });
  const addons = await conn.select().from(saasAddons).where(and(eq(saasAddons.isPublic, true), eq(saasAddons.active, true))).orderBy(asc(saasAddons.sort), asc(saasAddons.id));
  const addonPrices = addons.length
    ? await conn.select().from(saasAddonPrices).where(and(inArray(saasAddonPrices.addonId, addons.map((a) => a.id)), eq(saasAddonPrices.active, true)))
    : [];
  const publicAddons: SaasPublicAddon[] = addons.map((a) => ({
    code: a.code, name: a.name, description: a.description, limitKey: a.limitKey, unitValue: Number(a.unitValue),
    requires: (a.requiresEntitlement as PlanEntitlementKey | null) ?? null, maxQuantity: a.maxQuantity,
    prices: addonPrices.filter((x) => x.addonId === a.id).sort((x, y) => order[x.period] - order[y.period])
      .map((x) => ({ period: x.period, amountGross: x.amountGross, currency: 'EGP' as const })),
  })).filter((a) => a.prices.length > 0);
  return { plans: out, vatRate: SAAS_VAT_RATE, currency: SAAS_CURRENCY, addons: publicAddons };
}

@Injectable()
export class PlansService {
  publicPlans(): Promise<SaasPlansResponse> {
    return publicPlans();
  }
}
