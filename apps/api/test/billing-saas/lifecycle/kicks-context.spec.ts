/**
 * LifecycleKicks run DETACHED from the caller's request context (integration fix, p10-int): a kick and its caller go on
 * concurrently after the commit, and a shared context let one join the other's open platform transaction
 * (runInPlatformTx reuses the context's `ptx`) — the joiner's later statements then ran on a connection the commit had
 * released («SAVEPOINT can only be used in transaction blocks»: the paid reminder's WhatsApp copy was lost).
 */
import { describe, expect, it } from 'vitest';
import { LifecycleKicks } from '../../../src/commerce/lifecycle/kicks.js';
import type { SubscriptionReminders } from '../../../src/commerce/lifecycle/reminders.js';
import type { SubscriptionBilling } from '../../../src/commerce/lifecycle/subscription-billing.js';
import { maybeCtx, runWithContext, type ReqCtx } from '../../../src/core/tenancy/tenant-context.js';

describe('LifecycleKicks', () => {
  it('a kick never sees the caller\'s context (nor its open platform transaction); the caller keeps its own', async () => {
    const seen: (ReqCtx | undefined)[] = [];
    const reminders = { forSubscription: async () => { seen.push(maybeCtx()); return 0; } } as unknown as SubscriptionReminders;
    const billing = { renew: async () => { seen.push(maybeCtx()); return null; } } as unknown as SubscriptionBilling;
    const kicks = new LifecycleKicks(billing, reminders);
    kicks.enabled = true;
    const caller = { kind: 'public', tenant: null, db: null, platformDb: null, lang: 'ar', host: '', ptx: { open: true } } as unknown as ReqCtx;
    await runWithContext(caller, async () => {
      kicks.remind(7);
      kicks.renew(7);
      expect(maybeCtx()).toBe(caller);
    });
    await kicks.idle();
    expect(seen).toHaveLength(3);
    for (const c of seen) expect(c).toBeUndefined();
  });
});
