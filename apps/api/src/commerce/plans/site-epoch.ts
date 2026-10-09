/**
 * The renderer's cache epoch (`site_state`, docs/SAAS-DESIGN.md §1.4): plan and price changes bump the platform scope
 * IN the writing transaction, so ecms-site — which polls the epoch every 15 s — sees the new number only together with
 * the new data. After the commit, a purge is sent (POST 127.0.0.1:SITE_PORT/__site/purge {scope, epoch} with the
 * X-ECMS-Site-Key): the purge client is the CMS's (A2, cms/**), registered here with setSitePurge(); until one is
 * registered the epoch poll alone picks the change up within 15 s.
 */
import { Logger } from '@nestjs/common';
import { SITE_SCOPE_PLATFORM } from '@ecms/shared';
import { sql } from 'drizzle-orm';
import type { PlatformConn } from '../../db/types.js';
import { afterCommit } from '../../modules/notifications/bus.js';

export type SitePurge = (scope: string, epoch: number) => void | Promise<void>;

let purge: SitePurge | null = null;
const log = new Logger('SiteEpoch');

/** The CMS registers its renderer purge client here at boot (null = none: the epoch poll suffices). */
export function setSitePurge(fn: SitePurge | null): void {
  purge = fn;
}

/** Bump `site_state.epoch` of a scope inside `tx` and queue the purge for after the commit; returns the new epoch. */
export async function bumpSiteEpoch(tx: PlatformConn, scope: string = SITE_SCOPE_PLATFORM): Promise<number> {
  const r = await tx.execute(sql`
    insert into site_state (scope_key, epoch, published_at) values (${scope}, 1, now())
    on conflict (scope_key) do update set epoch = site_state.epoch + 1, published_at = now()
    returning epoch`);
  const epoch = Number((r.rows[0] as { epoch: number | string }).epoch);
  afterCommit(() => {
    if (!purge) return;
    void Promise.resolve(purge(scope, epoch)).catch((e: unknown) => log.warn({ msg: 'site purge failed (the epoch poll catches up)', scope, epoch, err: e instanceof Error ? e.message : String(e) }));
  });
  return epoch;
}
