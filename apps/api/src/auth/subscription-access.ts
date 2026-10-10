/**
 * «اشتراك المركز»: what a center may do in each access mode (docs/SAAS-DESIGN.md §4.3; the matrix is in
 * auth/decorators.ts). Pure rules, shared by the global SubscriptionAccessGuard (guards/subscription-access.guard.ts)
 * and by the scheduled work and public pages that skip a `billing_only` center. OWNER: B2.
 *
 *   full          everything (the guard is a no-op: every production center is `full` until billing goes live);
 *   read_only     reads, exports and the @ReadOnlySafe / @AllowReadOnly / @BillingAccess writes; any other write → 402
 *                 `subscription_read_only` (POS collection and kiosk check-in included: they are untagged writes);
 *   billing_only  @BillingAccess routes only, and only for the center owner (`users.is_owner`); everything else → 402
 *                 `subscription_billing_only`. Jobs (monthly student billing, digests, LMS except revocations) skip
 *                 the center and `/s/:token` answers as an unknown link; `/r/:token` keeps working (proof of payment).
 * An admin suspension is not an access mode: gateTenant answers 423 before any of this runs.
 */
import { Logger } from '@nestjs/common';
import { isAccessMode, type AccessMode, type L } from '@ecms/shared';
import { SAAS_MESSAGES } from '../commerce/common/messages.js';
import type { TenantRecord } from '../db/types.js';
import type { AccessTag } from './decorators.js';

export type AccessRefusal = 'subscription_read_only' | 'subscription_billing_only';

/** Methods that never change anything (Express serves HEAD with the GET handler). */
const READ_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS']);

export const isReadMethod = (method: string): boolean => READ_METHODS.has(method.toUpperCase());

const log = new Logger('SubscriptionAccess');
/** unknown values already logged (once each: the gate runs on every request) */
const loggedUnknown = new Set<string>();

/**
 * The center's access mode as the gate reads it: an unknown or missing value (a hand-built record in a test, an older
 * cached row) counts as `full` — the gate never restricts a center by accident. A value that is SET but unknown (a newer
 * mode, a bad write) is logged once per value: failing open must not go unnoticed.
 */
export function accessModeOf(t: Pick<TenantRecord, 'access'> | null | undefined): AccessMode {
  const mode: unknown = t?.access;
  if (isAccessMode(mode)) return mode;
  if (mode !== undefined && mode !== null) {
    const v = String(mode).slice(0, 40);
    if (!loggedUnknown.has(v) && loggedUnknown.size < 20) {
      loggedUnknown.add(v);
      log.warn({ msg: 'unknown access mode: served as full', access: v });
    }
  }
  return 'full';
}

/**
 * null = serve the request; otherwise the 402 code. `tag` is the route's access tag (handler, else controller), `method`
 * the HTTP method, `isOwner` = `users.is_owner` of the signed-in user.
 */
export function accessRefusal(mode: AccessMode, tag: AccessTag | undefined, method: string, isOwner: boolean): AccessRefusal | null {
  switch (mode) {
    case 'read_only':
      return tag || isReadMethod(method) ? null : 'subscription_read_only';
    case 'billing_only':
      return tag === 'billing' && isOwner ? null : 'subscription_billing_only';
    default:
      return null;
  }
}

/**
 * The 402 message of a refusal (Egyptian MSA, docs/ARABIC-STYLE.md): the commerce table's (SAAS_MESSAGES), except for
 * the owner of a locked center, who is told what to do rather than whom to ask.
 */
export function accessMessage(code: AccessRefusal, isOwner: boolean): L {
  return code === 'subscription_billing_only' && isOwner ? OWNER_BILLING_ONLY : SAAS_MESSAGES[code].message;
}

const OWNER_BILLING_ONLY: L = {
  ar: 'انتهى اشتراك المركز. جدّد الاشتراك من صفحة «اشتراك المركز» لمتابعة استخدام النظام.',
  en: 'The center subscription ended. Renew it on the «Center subscription» page to keep using the system.',
};

/**
 * Scheduled per-center work that stops while the center is locked or ended (§4.3 «Jobs»): monthly student billing, the
 * daily notifications and session digests, and the LMS sync except its revocations (the LMS worker then runs as if the
 * integration were disabled: only the money-relevant rows, REVOCATION_SQL).
 */
export const skipsCenterJobs = (t: Pick<TenantRecord, 'access'> | null | undefined): boolean => accessModeOf(t) === 'billing_only';

/** The public results page `/s/:token` is closed while the center is locked or ended; the receipt `/r/:token` is not. */
export const publicResultsClosed = skipsCenterJobs;
