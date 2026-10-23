import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ModelApi } from '../../../core/api/model-api.service';
import { cardPrices, priceHistory, type PriceRow } from './plan-pricing';

/** Price fields read from the engine model `saas-plan-price` (registry/platform.ts). */
export const PRICE_FIELDS = ['planId', 'period', 'amountGross', 'validFrom', 'active', 'odooProductCode'];

/**
 * Whose prices the store holds: a plan's (`saas-plan-price` by `planId`) or — Phase 10 «الإضافات» — an add-on's
 * (`saas-addon-price` by `addonId`, per pack, its mediafish product code required). Same rules: one active price per
 * period, a change is a new row, archived rows are the history.
 */
export interface PriceSource {
  kind: 'plan' | 'addon';
  model: 'saas-plan-price' | 'saas-addon-price';
  fk: 'planId' | 'addonId';
}
export const PLAN_PRICE_SOURCE: PriceSource = { kind: 'plan', model: 'saas-plan-price', fk: 'planId' };
export const ADDON_PRICE_SOURCE: PriceSource = { kind: 'addon', model: 'saas-addon-price', fk: 'addonId' };

/**
 * The prices of the plan (or add-on) being edited (page-scoped: provided by PlanEditPage / AddonEditPage), shared by
 * the price history and the live preview. Archived rows are kept (`active: 'all'`): they are the history. `planId` is
 * the owner's id (a plan's or an add-on's, by `source`).
 */
@Injectable()
export class PlanPricesStore {
  private models = inject(ModelApi);
  readonly source = signal<PriceSource>(PLAN_PRICE_SOURCE);
  readonly planId = signal<number | null>(null);
  readonly prices = signal<PriceRow[]>([]);
  readonly loading = signal(false);
  readonly history = computed(() => priceHistory(this.prices()));
  readonly card = computed(() => cardPrices(this.prices()));

  async load(planId: number | null = this.planId()): Promise<void> {
    this.planId.set(planId);
    if (!planId) {
      this.prices.set([]);
      return;
    }
    const src = this.source();
    this.loading.set(true);
    try {
      const r = await firstValueFrom(this.models.search<Omit<PriceRow, 'id'>>(src.model, {
        domain: [src.fk, '=', planId], active: 'all', fields: [src.fk, ...PRICE_FIELDS.slice(1)], order: 'id desc', limit: 200,
      }));
      this.prices.set(r.records.map((p) => ({ ...p, amountGross: Number(p.amountGross), active: p.active !== false })));
    } finally {
      this.loading.set(false);
    }
  }
}
