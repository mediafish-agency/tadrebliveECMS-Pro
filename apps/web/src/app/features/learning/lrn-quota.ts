import type { LearnQuotaExceededDetails } from '@ecms/shared';
import { upsellQuery, type StorageUpsell } from '../subscription/plans.view';

/**
 * Phase 10's upsell on the «التعلّم» pages, the pure part (lrn-storage-upsell.ts renders it; lrn-quota.spec.ts). OWNER:
 * W1 (the upsell hunks of features/learning).
 */

export interface QuotaRefusal {
  upsell: LearnQuotaExceededDetails['upsell'] | null;
  /** the API says the requester is the owner (else the signed-in user's own flag decides) */
  owner: boolean | null;
}

/** A 409 learn_quota_exceeded (any other error: null). */
export function quotaRefusal(err: unknown): QuotaRefusal | null {
  const e = err as { status?: number; error?: { code?: unknown; details?: Partial<LearnQuotaExceededDetails> | null } | null } | null;
  if (e?.error?.code !== 'learn_quota_exceeded') return null;
  const d = e.error.details ?? {};
  return { upsell: d.upsell ?? null, owner: typeof d.owner === 'boolean' ? d.owner : null };
}

/** The action of the upsell: a link to the subscription page (with its `?change=`), a text for the others. */
export interface UpsellAction {
  kind: 'link' | 'askOwner' | 'contact';
  /** i18n key of the link's label (learning scope) */
  label: string;
  query: Record<string, string> | null;
}

export function upsellAction(target: StorageUpsell, owner: boolean): UpsellAction {
  if (!owner) return { kind: 'askOwner', label: 'learning.storage.askOwner', query: null };
  if (target === 'contact') return { kind: 'contact', label: 'learning.storage.contact', query: null };
  const label = target === 'upgrade' ? 'learning.storage.upgrade' : target === 'checkout' ? 'learning.storage.choose' : 'learning.storage.more';
  return { kind: 'link', label, query: upsellQuery(target) };
}
