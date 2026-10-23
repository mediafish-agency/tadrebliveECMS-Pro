import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  cairoToday, centerEntitlements, readPlanEntitlements, type Domain, type LearningEntitlementFlags, type PlanEntitlementKey, type PlanEntitlements,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';

/**
 * Phase 10 — what the console's «التعلّم» section knows of the centers' plans (the engine models `saas-plan` with its
 * `entitlements` and `saas-subscription` with `learningGraceUntil`): a listed center's entitlements (its plan, or
 * «يستمر التعلّم حتى» — the API's resolver also reads a paid plan whose day came, which the tick makes the plan within 15
 * minutes), and how many centers a «حسب الباقة» switch would take «التعلّم» or protected video from. Best effort: null
 * when the engine answers nothing (the section then asks in the worst case's words). Page-scoped (the section provides it).
 */
@Injectable()
export class CenterEntitlementsLookup {
  private models = inject(ModelApi);
  private plansCache: Promise<Map<number, PlanEntitlements>> | null = null;

  /** every plan's entitlements by id (archived plans too: a subscription may still be on one) */
  plans(): Promise<Map<number, PlanEntitlements>> {
    this.plansCache ??= firstValueFrom(this.models.search<{ entitlements: unknown }>('saas-plan', { fields: ['entitlements'], active: 'all', limit: 200 }))
      .then((r) => new Map(r.records.map((p) => [p.id, readPlanEntitlements(p.entitlements)])))
      .catch((e) => {
        this.plansCache = null;
        throw e;
      });
    return this.plansCache;
  }

  /** the entitlements of these centers today (a center without a subscription: none) */
  async forTenants(ids: readonly number[]): Promise<Map<number, LearningEntitlementFlags>> {
    if (!ids.length) return new Map();
    const [plans, subs] = await Promise.all([
      this.plans(),
      firstValueFrom(this.models.search<{ tenantId: { id: number } | number; planId: { id: number } | number | null; learningGraceUntil: string | null }>('saas-subscription', {
        domain: ['tenantId', 'in', [...ids]], fields: ['tenantId', 'planId', 'learningGraceUntil'], limit: Math.min(200, ids.length),
      })),
    ]);
    const today = cairoToday();
    const out = new Map<number, LearningEntitlementFlags>(ids.map((id) => [id, { learning: false, video: false }]));
    for (const s of subs.records) {
      const tenant = idOf(s.tenantId);
      const plan = idOf(s.planId);
      if (tenant === null) continue;
      const e = centerEntitlements({ plan: plan !== null ? plans.get(plan) ?? null : null, learningGraceUntil: s.learningGraceUntil, today });
      out.set(tenant, { learning: e.learning, video: e.video });
    }
    return out;
  }

  /**
   * How many centers outside `exceptIds` have a plan without `key` and no running «يستمر التعلّم حتى» — those «حسب
   * الباقة» takes it from (for `video`: among the plans that include «التعلّم»). Null when it cannot be counted.
   */
  async countWithout(key: PlanEntitlementKey, exceptIds: readonly number[]): Promise<number | null> {
    try {
      const plans = await this.plans();
      const ids = [...plans].filter(([, e]) => (key === 'video' ? e.learning && !e.video : !e.learning)).map(([id]) => id);
      if (!ids.length) return 0;
      const domain: Domain = {
        and: [
          ['planId', 'in', ids],
          // an ended center has no access left to lose
          ['state', '!=', 'ended'],
          { or: [['learningGraceUntil', 'not set'], ['learningGraceUntil', '<', '$today']] },
          ...(exceptIds.length ? [['tenantId', 'not in', [...exceptIds]] as Domain] : []),
        ],
      };
      return (await firstValueFrom(this.models.search('saas-subscription', { domain, fields: ['id'], limit: 1 }))).total;
    } catch {
      return null;
    }
  }
}

const idOf = (v: { id: number } | number | null | undefined): number | null => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.id);
