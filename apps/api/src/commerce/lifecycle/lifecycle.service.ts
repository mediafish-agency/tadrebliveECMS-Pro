/**
 * The lifecycle tick (every 15 minutes, commerce/jobs.ts; docs/SAAS-DESIGN.md §4): every billable subscription with a
 * due timer goes through SubscriptionsService.applyDueEvent() with the platform's current rules:
 *  - `enforcement` (off | shadow | on) from platform_settings;
 *  - `billingReady` = billing enabled, no kill switch, and a fresh successful Odoo ping (OdooService.billingReady);
 *  - the lifecycle timers.
 * With billing off (Phase 1 in production) this means: a trial that ends moves to `past_due` (full access, the banner),
 * and nothing is ever restricted — the grace end would be `blocked` (enforcement off), so the tick does not even pick
 * those timers up until enforcement is shadow / on. A subscription that was down for several windows catches up one
 * step at a time (at most 4 per tick).
 */
import { Injectable, Logger } from '@nestjs/common';
import { cairoToday } from '@ecms/shared';
import { platformDb } from '../../db/platform-db.js';
import { OdooService } from '../odoo/odoo.service.js';
import { getSettings } from '../settings/platform-settings.js';
import { SubscriptionsService, dueSubscriptionIds, type TickContext } from '../subscriptions/subscriptions.service.js';

export interface LifecycleTickResult {
  checked: number;
  moved: number;
  shadow: number;
  blocked: number;
  failed: number;
}

const MAX_STEPS = 4;

@Injectable()
export class LifecycleService {
  private readonly log = new Logger('Lifecycle');
  private running: Promise<LifecycleTickResult> | null = null;

  constructor(private readonly subscriptions: SubscriptionsService, private readonly odoo: OdooService) {}

  /** One tick (never overlapping itself). */
  tick(now: Date = new Date()): Promise<LifecycleTickResult> {
    this.running ??= this.run(now).finally(() => {
      this.running = null;
    });
    return this.running;
  }

  /** The rules the tick applies right now. */
  async context(now: Date = new Date()): Promise<TickContext> {
    const { lifecycle, enforcement } = await getSettings(['lifecycle', 'enforcement'], platformDb());
    return { lifecycle, enforcement, billingReady: await this.odoo.billingReady(platformDb(), now) };
  }

  private async run(now: Date): Promise<LifecycleTickResult> {
    const out: LifecycleTickResult = { checked: 0, moved: 0, shadow: 0, blocked: 0, failed: 0 };
    const ctx = await this.context(now);
    const ids = await dueSubscriptionIds(platformDb(), cairoToday(now), { restrictions: ctx.enforcement !== 'off' });
    if (!ids.length) return out;
    for (const id of ids) {
      out.checked++;
      try {
        for (let step = 0; step < MAX_STEPS; step++) {
          const r = await this.subscriptions.applyDueEvent(id, ctx, now);
          if (!r) break;
          if (r.kind === 'move') out.moved++;
          else if (r.kind === 'shadow') out.shadow++;
          else if (r.kind === 'blocked') out.blocked++;
          if (r.kind !== 'move') break;
        }
      } catch (e) {
        out.failed++;
        this.log.warn({ msg: 'lifecycle step failed', subscriptionId: id, err: e instanceof Error ? e.message : String(e) });
      }
    }
    if (out.moved || out.shadow || out.failed) this.log.log({ msg: 'lifecycle tick', ...out });
    return out;
  }
}
