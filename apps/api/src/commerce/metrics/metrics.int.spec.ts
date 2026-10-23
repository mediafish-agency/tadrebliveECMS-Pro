/**
 * Phase 10 — the metrics rollup reads the packs in force (MetricsService.computeDay) on a throw-away platform DB migrated
 * with the real migrations (0018: the Learning plan's prices 1,640 / 16,400, the storage pack's 150 / 1,500): each
 * paying subscription's packs at the pack's active price for ITS period; a trial's packs and a pack without a price for
 * the period count nothing. Skipped without the local Postgres.
 */
import { createTestPlatformDb, dropTestPlatformDb } from '../../../test/platform/platform-test-db.js';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SAAS_LEARNING_PLAN, SAAS_STORAGE_ADDON, cairoToday } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import { saasAddonPrices, saasAddons, saasPlanPrices, saasPlans, saasSubscriptionAddons, saasSubscriptions, tenants } from '../../db/platform.schema.js';
import { MetricsService } from './metrics.service.js';

const ok = await createTestPlatformDb();
const tag = Date.now().toString(36);

describe.skipIf(!ok)('metrics rollup with packs (integration)', () => {
  let n = 0;
  const center = async (): Promise<number> => {
    const i = ++n;
    const [t] = await platformDb().insert(tenants).values({ slug: `p10m${i}${tag}`, nameAr: `مركز ${i}`, dbName: `ecms_t_p10m${i}_${tag}`, status: 'active' }).returning();
    return t!.id;
  };

  beforeAll(async () => {
    const db = platformDb();
    const [plan] = await db.select().from(saasPlans).where(eq(saasPlans.code, SAAS_LEARNING_PLAN));
    const price = async (period: 'month' | 'year') =>
      (await db.select().from(saasPlanPrices).where(and(eq(saasPlanPrices.planId, plan!.id), eq(saasPlanPrices.period, period), eq(saasPlanPrices.active, true))))[0]!;
    const [addon] = await db.select().from(saasAddons).where(eq(saasAddons.code, SAAS_STORAGE_ADDON));
    const month = await price('month');
    const year = await price('year');
    const sub = async (o: { state: 'active' | 'trialing'; priceId: number | null; period: 'month' | 'year' | null; packs: number }) => {
      const tenantId = await center();
      const [s] = await db.insert(saasSubscriptions).values({ tenantId, planId: plan!.id, billingMode: 'invoice', priceId: o.priceId, state: o.state, period: o.period }).returning();
      if (o.packs) await db.insert(saasSubscriptionAddons).values({ subscriptionId: s!.id, tenantId, addonId: addon!.id, quantity: o.packs });
    };
    await sub({ state: 'active', priceId: month.id, period: 'month', packs: 2 }); // 1,640 + 300
    await sub({ state: 'active', priceId: year.id, period: 'year', packs: 1 }); // (16,400 + 1,500) ÷ 12 = 1,366.67 + 125
    await sub({ state: 'trialing', priceId: null, period: null, packs: 3 }); // a trial pays nothing
    expect(Number(month.amountGross)).toBe(1640);
    expect((await db.select().from(saasAddonPrices).where(eq(saasAddonPrices.addonId, addon!.id))).map((p) => Number(p.amountGross)).sort((a, b) => a - b)).toEqual([150, 1500]);
  });

  afterAll(async () => {
    await dropTestPlatformDb();
  });

  it('mrr_gross counts the packs of the paying centers at their period\'s price; mrr_addons and packs beside it', async () => {
    const m = await new MetricsService().computeDay(cairoToday());
    expect(m).toMatchObject({ mrr_gross: 3431.67, mrr_net: 3010.24, mrr_addons: 425, packs: 3, paying: 2, trialing: 1 });
  });

  it('a pack whose price for the period is archived counts nothing (the plan still does)', async () => {
    const [addon] = await platformDb().select().from(saasAddons).where(eq(saasAddons.code, SAAS_STORAGE_ADDON));
    await platformDb().update(saasAddonPrices).set({ active: false }).where(and(eq(saasAddonPrices.addonId, addon!.id), eq(saasAddonPrices.period, 'year')));
    const m = await new MetricsService().computeDay(cairoToday());
    expect(m).toMatchObject({ mrr_gross: 3306.67, mrr_addons: 300, packs: 2 });
  });
});
