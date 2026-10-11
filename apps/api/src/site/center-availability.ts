/**
 * Is a center's published site served, or the neutral 503 page? (S2; the rule of A5's
 * apps/api/src/cms/center/availability.ts `centerSiteAvailability()`, which is not on this branch.)
 * TODO(integration): replace this copy with `import { centerSiteAvailability } from '../cms/center/availability.js'`
 * once saas-a5 and saas-s2 are merged — the two must stay the same rule:
 *  - status ≠ 'active' → unavailable, reason 'suspended' (suspended; also provisioning / failed / archived);
 *  - access = 'billing_only' («اشتراك المركز» locked / ended) → unavailable, reason 'locked';
 *  - read_only stays live (a center that may not write still shows its site and receives inquiries).
 */
export interface CenterSiteAvailability {
  available: boolean;
  reason: 'suspended' | 'locked' | null;
}

export function centerSiteAvailability(t: { status: string; access: string | null | undefined }): CenterSiteAvailability {
  if (t.status !== 'active') return { available: false, reason: 'suspended' };
  if (t.access === 'billing_only') return { available: false, reason: 'locked' };
  return { available: true, reason: null };
}
