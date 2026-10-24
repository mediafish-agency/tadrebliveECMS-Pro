import { Injectable, inject } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  cairoToday, centerEntitlements, readPlanEntitlements, type LearningEntitlementFlags, type PlanEntitlementKey, type PlanEntitlements,
} from '@ecms/shared';
import { ModelApi } from '../../../core/api/model-api.service';
import { lossDomain } from './learning-availability';

/**
 * Phase 10 — what the console's «التعلّم» section knows of the centers' plans (the engine models `saas-plan` with its
 * `entitlements` and `saas-subscription` with `learningGraceUntil`, its state and its paid period): a listed center's
 * entitlements (its plan while the subscription is in standing — saasPlanInStanding: a lapsed never-paid trial has none —,
 * or «يستمر التعلّم حتى»; the API's resolver also reads a paid plan whose day came, which the tick makes the plan within 15
 * minutes), and how many centers a «حسب الباقة» switch would take «التعلّم» or protected video from (the API gives those
 * that lose «التعلّم» a notice period at the switch — platform-settings.service.ts). Best effort: null when the engine
 * answers nothing (the section then asks in the worst case's words). Page-scoped (the section provides it).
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
      firstValueFrom(this.models.search<{
        tenantId: { id: number } | number; planId: { id: number } | number | null; learningGraceUntil: string | null; state: string; billingMode: string;
        currentPeriodEnd: string | null;
      }>('saas-subscription', {
        domain: ['tenantId', 'in', [...ids]], fields: ['tenantId', 'planId', 'learningGraceUntil', 'state', 'billingMode', 'currentPeriodEnd'], limit: Math.min(200, ids.length),
      })),
    ]);
    const today = cairoToday();
    const out = new Map<number, LearningEntitlementFlags>(ids.map((id) => [id, { learning: false, video: false }]));
    for (const s of subs.records) {
      const tenant = idOf(s.tenantId);
      const plan = idOf(s.planId);
      if (tenant === null) continue;
      const e = centerEntitlements({
        plan: plan !== null ? plans.get(plan) ?? null : null, standing: { state: s.state, billingMode: s.billingMode, paidPeriod: !!s.currentPeriodEnd },
        learningGraceUntil: s.learningGraceUntil, today,
      });
      out.set(tenant, { learning: e.learning, video: e.video });
    }
    return out;
  }

  /**
   * How many centers outside `exceptIds` have a plan without `key` (or a plan with it but out of standing: a lapsed
   * never-paid trial, a locked center, a cancelled one without a paid period — `learning` only) and no running «يستمر
   * التعلّم حتى» — those «حسب الباقة» takes it from (for `video`: among the plans that include «التعلّم»). Null when it
   * cannot be counted.
   */
  async countWithout(key: PlanEntitlementKey, exceptIds: readonly number[]): Promise<number | null> {
    try {
      const domain = lossDomain(key, await this.plans(), exceptIds);
      if (!domain) return 0;
      return (await firstValueFrom(this.models.search('saas-subscription', { domain, fields: ['id'], limit: 1 }))).total;
    } catch {
      return null;
    }
  }
}

const idOf = (v: { id: number } | number | null | undefined): number | null => (v === null || v === undefined ? null : typeof v === 'number' ? v : v.id);
