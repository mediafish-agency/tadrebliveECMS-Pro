/**
 * The renderer's cache epoch and purge (docs/SAAS-DESIGN.md §1.4 items 3–4). A write that changes what a public site
 * shows bumps `site_state.epoch` of its scope INSIDE its runInPlatformTx(); once that transaction (and every enclosing
 * one) committed, the API sends `POST http://127.0.0.1:SITE_PORT/__site/purge {scope, epoch}` with `X-ECMS-Site-Key`.
 * ecms-site re-reads site_state until `epoch >= sent`, then evicts. Several bumps of one transaction send one purge per
 * scope (the highest epoch). A rollback sends nothing.
 *
 * A purge never blocks or fails the write: it runs after the commit, without being awaited, and a failure (ecms-site
 * down, a wrong key) is logged and raised as the ops alert `purge_failed` (one open alert per scope); ecms-site notices
 * the new epoch on its own within 15 s anyway. Nothing is sent while the site process is off (SITE_DATABASE_URL unset)
 * or without ECMS_SECRET_KEY.
 */
import { sql } from 'drizzle-orm';
import { SITE_INTERNAL_PATHS, SITE_KEY_HEADER, SITE_SCOPE_PLATFORM, type SitePurgeRequest } from '@ecms/shared';
import { env } from '../config/env.js';
import { maybeCtx, queueAfterCommit } from '../core/tenancy/tenant-context.js';
import type { PlatformConn } from '../db/types.js';
import { raiseOpsAlert } from '../platform/ops-alerts.js';
import { siteKey } from './site-key.js';

export interface PurgeTarget {
  url: string;
  key: string;
}

export type PurgeOutcome = 'sent' | 'skipped' | 'failed';

const PURGE_TIMEOUT_MS = 2_000;

let targetOverride: PurgeTarget | null | undefined;

/** Where purges go: ecms-site on loopback, when the site process is on and a key exists; else null (nothing sent). */
export function purgeTarget(): PurgeTarget | null {
  if (targetOverride !== undefined) return targetOverride;
  const e = env();
  const key = siteKey();
  if (!e.SITE_DATABASE_URL || !key) return null;
  return { url: `http://127.0.0.1:${e.SITE_PORT}${SITE_INTERNAL_PATHS.purge}`, key };
}

/** Tests only: send purges to `target` (null = never send; undefined = from env again). */
export function setPurgeTargetForTests(target: PurgeTarget | null | undefined): void {
  targetOverride = target;
}

/** One purge call. Never throws: a failure is logged and raised as an ops alert. */
export async function sendSitePurge(scope: string, epoch: number): Promise<PurgeOutcome> {
  const target = purgeTarget();
  if (!target) return 'skipped';
  const body: SitePurgeRequest = { scope, epoch };
  try {
    const res = await fetch(target.url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [SITE_KEY_HEADER]: target.key },
      body: JSON.stringify(body),
      redirect: 'manual',
      signal: AbortSignal.timeout(PURGE_TIMEOUT_MS),
    });
    await res.arrayBuffer().catch(() => undefined);
    if (!res.ok) throw new Error(`status ${res.status}`);
    return 'sent';
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e);
    console.warn(JSON.stringify({ level: 'warn', msg: 'site purge failed', scope, epoch, err: error }));
    await raiseOpsAlert({ kind: 'purge_failed', severity: 'warning', subject: scope, details: { epoch, error } });
    return 'failed';
  }
}

/** Run `fn` after the open transaction's commit (dropped on rollback), or now outside one (bus.ts afterCommit). */
function afterCommit(fn: () => void): void {
  if (!queueAfterCommit(fn)) fn();
}

/** Purges queued by the open platform transaction: scope → highest epoch (one after-commit callback per transaction). */
const queued = new WeakMap<object, Map<string, number>>();

function queuePurge(scope: string, epoch: number): void {
  const tx = maybeCtx()?.ptx;
  if (!tx) {
    afterCommit(() => void sendSitePurge(scope, epoch));
    return;
  }
  let scopes = queued.get(tx);
  if (!scopes) {
    const fresh = new Map<string, number>();
    queued.set(tx, fresh);
    scopes = fresh;
    afterCommit(() => {
      queued.delete(tx);
      for (const [s, e] of fresh) void sendSitePurge(s, e);
    });
  }
  scopes.set(scope, Math.max(scopes.get(scope) ?? 0, epoch));
}

/**
 * Bump the epoch of `scope` in `conn` (the caller's runInPlatformTx transaction) and queue the purge for after its
 * commit. Returns the new epoch.
 */
export async function bumpSiteEpoch(conn: PlatformConn, scope: string = SITE_SCOPE_PLATFORM): Promise<number> {
  const r = await conn.execute(sql`
    insert into site_state (scope_key, epoch, published_at) values (${scope}, 1, now())
    on conflict (scope_key) do update set epoch = site_state.epoch + 1, published_at = now()
    returning epoch`);
  const epoch = Number((r.rows[0] as { epoch: number | string }).epoch);
  queuePurge(scope, epoch);
  return epoch;
}
