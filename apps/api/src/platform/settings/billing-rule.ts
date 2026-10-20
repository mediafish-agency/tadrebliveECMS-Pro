/**
 * The `billing` key's write rule (docs/CONTRACTS.md «Phase 2 step 0», B1; docs/SAAS-DESIGN.md §4.6, §9 rollout):
 *  - `testTenantIds` may be changed by the platform OWNER only (§4.6 "edit billing.testTenantIds (owner only)");
 *  - in a production deployment, `enabled: true` (from false) is refused unless the billing readiness checklist
 *    «جاهزية الفوترة» passes (422 readiness_failed with the failing items). The checklist lives in commerce/billing
 *    (it pings Odoo): SaasBillingModule registers it here at boot; without it (a test app without the billing
 *    module) enabling billing in production is refused — fail closed.
 * The readiness check calls Odoo, so it runs BEFORE the settings transaction opens (no transaction across HTTP).
 *
 * Cart payments (B4; docs/CART-PAYMENTS-PLAN.md §B.5): a change of `mode` runs the billing module's mode switch
 * (commerce/billing/mode-switch.ts, registered at boot like the readiness check): its precheck before the transaction
 * (invoice → cart: readiness `cart_api` + `cart_methods`, no live reference; cart → invoice: no live attempt unless
 * `force`), its voids inside it. Without the module a mode change is refused — fail closed.
 */
import type { PlatformSettings, SaasBillingMode, SaasModeSwitchSummary } from '@ecms/shared';
import { isProd } from '../../config/env.js';
import { apiError } from '../../core/http/errors.js';
import type { PlatformConn } from '../../db/types.js';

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

/* ------------------------------------------------------------------ the billing.mode switch (cart payments, B4) */

export interface BillingModeSwitch {
  /** before the settings transaction (it may call Odoo): throws 422 mode_switch_refused */
  precheck(from: SaasBillingMode, to: SaasBillingMode, o: { force: boolean }): Promise<void>;
  /** inside the settings transaction: the voids (re-checked under their locks), audited */
  apply(tx: PlatformConn, from: SaasBillingMode, to: SaasBillingMode, o: { force: boolean; actor: string }): Promise<SaasModeSwitchSummary>;
}

let modeSwitch: BillingModeSwitch | null = null;

/** SaasBillingModule registers the mode switch (commerce/billing/mode-switch.ts). */
export function registerBillingModeSwitch(m: BillingModeSwitch | null): void {
  modeSwitch = m;
}

const modeSwitchMissing = () =>
  apiError(503, 'billing_unavailable', { ar: 'لا يمكن تغيير طريقة الدفع الآن. حاول مرة أخرى بعد دقائق.', en: 'The payment mode cannot be changed right now. Please try again in a few minutes.' }, { why: 'mode_switch_missing' });

/**
 * Whether a `billing` PUT body names `mode` at all. The key's zod schema defaults a missing `mode` to `invoice`, so a
 * writer that leaves it out (an older console build, a script) would switch a cart deployment back to invoice mode:
 * a missing `mode` means «keep the stored one» (the caller copies it over before anything is compared or written).
 */
export function billingModeGiven(body: unknown): boolean {
  const v = body && typeof body === 'object' ? (body as { value?: unknown }).value : undefined;
  return !!v && typeof v === 'object' && !Array.isArray(v) && Object.prototype.hasOwnProperty.call(v, 'mode');
}

/** Before the transaction: whether `mode` changes (then the precheck passed). */
export async function assertBillingModeSwitch(before: PlatformSettings['billing'], next: PlatformSettings['billing'], o: { force: boolean }): Promise<boolean> {
  if (before.mode === next.mode) return false;
  if (!modeSwitch) throw modeSwitchMissing();
  await modeSwitch.precheck(before.mode, next.mode, o);
  return true;
}

/** Inside the transaction (`before` = the row as locked): the switch's voids, or null when `mode` does not change. */
export async function applyBillingModeSwitch(
  tx: PlatformConn, before: PlatformSettings['billing'], next: PlatformSettings['billing'], o: { force: boolean; actor: string },
): Promise<SaasModeSwitchSummary | null> {
  if (before.mode === next.mode) return null;
  if (!modeSwitch) throw modeSwitchMissing();
  return modeSwitch.apply(tx, before.mode, next.mode, o);
}
