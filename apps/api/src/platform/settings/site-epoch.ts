/**
 * The platform site's cache epoch (`site_state` row `platform`, docs/SAAS-DESIGN.md §1.4): bumped inside the
 * transaction that changes something the marketing site renders, so the change and the new epoch commit together.
 * ecms-site re-reads site_state and notices a new epoch within 15 s on its own; the after-commit purge call
 * (`POST 127.0.0.1:SITE_PORT/__site/purge`) only shortens that and belongs to the CMS's purge client (A2).
 */
import { sql } from 'drizzle-orm';
import { siteState } from '../../db/platform.schema.js';
import type { PlatformConn } from '../../db/types.js';

export const PLATFORM_SITE_SCOPE = 'platform';

/** +1 on the platform epoch (the row is created at 1 when missing); returns the new epoch. */
export async function bumpPlatformSiteEpoch(tx: PlatformConn): Promise<number> {
  const [r] = await tx.insert(siteState).values({ scopeKey: PLATFORM_SITE_SCOPE, epoch: 1, publishedAt: sql`now()` })
    .onConflictDoUpdate({ target: siteState.scopeKey, set: { epoch: sql`${siteState.epoch} + 1`, publishedAt: sql`now()` } })
    .returning({ epoch: siteState.epoch });
  return r!.epoch;
}
