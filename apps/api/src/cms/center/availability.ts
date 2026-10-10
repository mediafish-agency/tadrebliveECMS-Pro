/**
 * Whether a center's public website is AVAILABLE (pure: no Nest, no DB — ecms-site's center handler may import it, and
 * so does the API's status endpoint). docs/SAAS-DESIGN.md §1.2 / §6: «the only deliberate non-200 for a center is the
 * 503 page for locked / suspended centers».
 *
 *   tenants.status ≠ 'active'          → unavailable, `suspended` (an admin suspension, an archived / failed center)
 *   tenants.access = 'billing_only'    → unavailable, `locked`    («اشتراك المركز»: the trial / subscription ended)
 *   otherwise (full, read_only)        → available (a read-only center keeps its site and still receives inquiries)
 *
 * The 503 page shows the snapshot's `settings.unavailableText` with the center's name, logo and theme
 * (CenterSitePayload has all of it), `Retry-After: 3600`, noindex. Receipts (/r) and results (/s) are SPA routes and are
 * not affected. A change of `tenants.status` / `access` is noticed by the data refresher, which bumps the center's
 * `t:<id>` epoch (purge) so a cached page does not outlive it (refresher.ts watchAvailability).
 */
export type CenterSiteUnavailableReason = 'suspended' | 'locked';

export interface CenterSiteAvailability {
  available: boolean;
  reason: CenterSiteUnavailableReason | null;
}

export function centerSiteAvailability(t: { status: string; access: string | null | undefined }): CenterSiteAvailability {
  if (t.status !== 'active') return { available: false, reason: 'suspended' };
  if (t.access === 'billing_only') return { available: false, reason: 'locked' };
  return { available: true, reason: null };
}
