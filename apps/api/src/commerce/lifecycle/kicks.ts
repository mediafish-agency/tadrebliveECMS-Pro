/**
 * Work the lifecycle does right after a commit instead of waiting for the next 15-minute tick (best effort: the tick
 * does the same work from the database, so a crash in between loses nothing):
 *  - remind(id)   the reminders of one subscription (a payment just applied: «تم استلام الدفع»);
 *  - renew(id)    the renewal of one subscription (a renewal voided for a plan change; a cancellation withdrawn).
 * Never awaited by the caller (it runs after the caller's transaction committed); errors are logged. Off under tests
 * unless a spec turns `enabled` on (deterministic specs call the services directly); `idle()` waits for the running ones.
 */
import { Injectable, Logger } from '@nestjs/common';
import { loggableError } from '../../core/http/all-exceptions.filter.js';
import { SubscriptionReminders } from './reminders.js';
import { SubscriptionBilling } from './subscription-billing.js';

const jobsOn = (): boolean => !process.env['VITEST'] && process.env['NODE_ENV'] !== 'test';

@Injectable()
export class LifecycleKicks {
  private readonly log = new Logger('Lifecycle');
  private readonly running = new Set<Promise<unknown>>();
  enabled = jobsOn();

  constructor(private readonly billing: SubscriptionBilling, private readonly reminders: SubscriptionReminders) {}

  remind(subscriptionId: number): void {
    this.run('remind', subscriptionId, () => this.reminders.forSubscription(subscriptionId));
  }

  renew(subscriptionId: number): void {
    this.run('renew', subscriptionId, async () => {
      await this.billing.renew(subscriptionId);
      await this.reminders.forSubscription(subscriptionId);
    });
  }

  /** Wait until no kick runs (tests, shutdown). */
  async idle(): Promise<void> {
    while (this.running.size) await Promise.allSettled([...this.running]);
  }

  private run(what: string, subscriptionId: number, fn: () => Promise<unknown>): void {
    if (!this.enabled) return;
    const p: Promise<unknown> = fn()
      .catch((e: unknown) => this.log.warn({ msg: `lifecycle ${what} failed`, subscriptionId, err: e instanceof Error ? loggableError(e).msg : String(e) }))
      .finally(() => this.running.delete(p));
    this.running.add(p);
  }
}
