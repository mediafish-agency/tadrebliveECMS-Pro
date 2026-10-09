/**
 * The platform site's cache epoch (`site_state` row `platform`, docs/SAAS-DESIGN.md §1.4): bumped inside the
 * transaction that changes something the marketing site renders, so the change and the new epoch commit together; the
 * purge call (`POST 127.0.0.1:SITE_PORT/__site/purge`) is queued for after the commit (never after a rollback) — the
 * CMS's `bumpSiteEpoch()` (cms/site-purge.ts), the one implementation every writer uses.
 */
import { SITE_SCOPE_PLATFORM } from '@ecms/shared';
import { bumpSiteEpoch } from '../../cms/site-purge.js';
import type { PlatformConn } from '../../db/types.js';

/** +1 on the platform epoch (the row is created at 1 when missing) and the purge after the commit; returns the new epoch. */
export const bumpPlatformSiteEpoch = (tx: PlatformConn): Promise<number> => bumpSiteEpoch(tx, SITE_SCOPE_PLATFORM);
