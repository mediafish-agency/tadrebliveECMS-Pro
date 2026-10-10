/**
 * The `billing` key's write rule (docs/CONTRACTS.md «Phase 2 step 0», B1; docs/SAAS-DESIGN.md §4.6, §9 rollout):
 *  - `testTenantIds` may be changed by the platform OWNER only (§4.6 "edit billing.testTenantIds (owner only)");
 *  - in a production deployment, `enabled: true` (from false) is refused unless the billing readiness checklist
 *    «جاهزية الفوترة» passes (422 readiness_failed with the failing items). The checklist lives in commerce/billing
 *    (it pings Odoo): SaasBillingModule registers it here at boot; without it (a test app without the billing
 *    module) enabling billing in production is refused — fail closed.
 * The readiness check calls Odoo, so it runs BEFORE the settings transaction opens (no transaction across HTTP).
 */
import type { PlatformSettings } from '@ecms/shared';
import { isProd } from '../../config/env.js';
import { apiError } from '../../core/http/errors.js';

export type BillingEnableCheck = () => Promise<{ ready: boolean; failed: string[] }>;

let check: BillingEnableCheck | null = null;

/** SaasBillingModule registers the readiness checklist (commerce/billing/readiness.ts). */
export function registerBillingEnableCheck(fn: BillingEnableCheck | null): void {
  check = fn;
}

let prodOverride: boolean | null = null;
/** Tests only: apply the production rule without NODE_ENV=production. */
export function setBillingRuleProductionForTests(v: boolean | null): void {
  prodOverride = v;
}

const production = (): boolean => prodOverride ?? isProd();
const sorted = (ids: readonly number[]): string => JSON.stringify([...ids].sort((a, b) => a - b));

export const billingRuleErrors = {
  ownerOnly: () => apiError(403, 'owner_only', { ar: 'تعديل مراكز الاختبار متاح لمالك المنصة فقط', en: 'Only the platform owner may change the test centers' }),
  readiness: (failed: string[]) =>
    apiError(422, 'readiness_failed', { ar: 'لا يمكن تفعيل الفوترة قبل اكتمال قائمة «جاهزية الفوترة»', en: 'Billing cannot be enabled before the readiness checklist passes' }, { failed }),
};

/**
 * Checks a new `billing` value against the stored one (`before`) for a user; resolves when allowed. Returns whether
 * the readiness checklist was consulted (the caller re-checks inside its transaction that `enabled` did not flip
 * meanwhile).
 */
export async function assertBillingWrite(before: PlatformSettings['billing'], next: PlatformSettings['billing'], user: { isOwner: boolean; roles: readonly string[] }): Promise<boolean> {
  if (sorted(before.testTenantIds) !== sorted(next.testTenantIds) && !(user.isOwner || user.roles.includes('owner'))) throw billingRuleErrors.ownerOnly();
  if (!production() || !next.enabled || before.enabled) return false;
  const r = check ? await check() : { ready: false, failed: ['billing_module'] };
  if (!r.ready) throw billingRuleErrors.readiness(r.failed);
  return true;
}

/** Inside the transaction: enabling in production must have been checked by assertBillingWrite. */
export function billingEnableChecked(before: PlatformSettings['billing'], next: PlatformSettings['billing'], checked: boolean): boolean {
  return !production() || !next.enabled || before.enabled || checked;
}
