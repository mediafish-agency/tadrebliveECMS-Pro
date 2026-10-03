/**
 * Billing's own registry hooks (merged with the domain hooks by registerHooks; registered from BillingModule).
 * - enrollment beforeDelete: a hard-deleted enrollment must not leave an active plan that keeps billing
 *   (409 in_use when money was applied to its charges, otherwise its plan is closed and its charges cancelled).
 */
import { registerHooks } from '../../registry/hooks.js';
import { releaseEnrollmentBilling } from './plans.js';

let registered = false;

/** Register billing's hooks (idempotent). */
export function registerBillingHooks(): void {
  if (registered) return;
  registered = true;
  registerHooks('enrollment', { beforeDelete: (ids, tx) => releaseEnrollmentBilling(tx, ids) });
}
