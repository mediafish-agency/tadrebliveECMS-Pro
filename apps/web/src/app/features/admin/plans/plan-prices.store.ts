import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import { ModelApi } from '../../../core/api/model-api.service';
import { cardPrices, priceHistory, type PriceRow } from './plan-pricing';

/** Price fields read from the engine model `saas-plan-price` (registry/platform.ts). */
export const PRICE_FIELDS = ['planId', 'period', 'amountGross', 'validFrom', 'active', 'odooProductCode'];

/**
 * The prices of the plan being edited (page-scoped: provided by PlanEditPage), shared by the price history and the
 * live pricing-card preview. Archived rows are kept (`active: 'all'`): they are the history.
 */
@Injectable()
export class PlanPricesStore {
  private models = inject(ModelApi);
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
    this.loading.set(true);
    try {
      const r = await firstValueFrom(this.models.search<Omit<PriceRow, 'id'>>('saas-plan-price', {
        domain: ['planId', '=', planId], active: 'all', fields: PRICE_FIELDS, order: 'id desc', limit: 200,
      }));
      this.prices.set(r.records.map((p) => ({ ...p, amountGross: Number(p.amountGross), active: p.active !== false })));
    } finally {
      this.loading.set(false);
    }
  }
}
