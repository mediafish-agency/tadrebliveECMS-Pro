/**
 * The portal's retention (P1; docs/PORTAL.md §9 «Retention», docs/PRIVACY.md R18, R20–R24): run once a day per center
 * by the daily center pass (PortalModule registers it with registerDailyCenterHook), on the pass's short-lived pool,
 * whether the portal is open or not (data left from a portal switched off still ages out). What goes:
 *   R18 portal_access_log      rows older than PORTAL_LIMITS.accessLogRetentionDays (180);
 *   R20 portal_auth_attempts   rows older than PORTAL_LIMITS.authAttemptRetentionDays (2). The longest window A6 reads
 *                              is the phone lock's (lockMinutes + 1 hour = 2 h; the ip windows are 1 h), so 2 days
 *                              never shortens a limit;
 *   R21 portal_login_links     links used or expired more than PORTAL_LIMITS.loginLinkRetentionDays (7) ago (a link
 *                              superseded by a newer one had its expires_at set to that moment, so it ages out too);
 *   R22 portal_sessions        the rows of DEAD refresh families, PORTAL_RETENTION.deadSessionDays (7) after the
 *                              family died. A family is one device's sign-in; it dies when its last row is revoked
 *                              (logout, reuse detection, «تسجيل الخروج من الأجهزة الأخرى», a staff revocation, the
 *                              5-device cap, the center switching the portal off) or expires (60 days without a
 *                              refresh) — a dead family never comes back (a new sign-in is a new family). And the
 *                              superseded (rotated) or expired rows of a LIVE family PORTAL_RETENTION.
 *                              supersededSessionDays (30) after they were superseded (Phase 4 final follow-up Q4: a
 *                              guardian who keeps coming leaves ~2 rows a day, which were never purged). Presenting a
 *                              younger superseded row is how reuse detection (auth/refresh-tokens.ts) spots a stolen
 *                              token and ends the family; a purged one is an unknown token — refused as invalid, the
 *                              family untouched (a token stolen more than 30 days before its use). The live row (and
 *                              with it the family's sign-in time and device label, carried by every row) always stays;
 *   R23 portal_identities      an ACTIVE identity whose last sign-in is older than PORTAL_RETENTION.idleIdentityMonths
 *                              (12) AND that nothing refers to any more: no portal_sessions row at all (so never one
 *                              with a live session, nor one inside its dead family's grace), no portal_access_log row
 *                              (the access log keeps its full 180 days: the identity's FK cascade never shortens it),
 *                              no portal_login_links row for its phone. A `disabled` identity is a center decision and
 *                              is kept. A deleted identity that signs in again is a new identity (the privacy notice
 *                              is shown again);
 *   —   portal_contacts, portal_blocks, portal_settings: the center's own records, never purged by time (a block that
 *       expired by itself would reopen a student's data to a number the center stopped).
 * Bounded: every table is emptied in batches of PORTAL_RETENTION.batchSize rows, one short transaction a batch (local
 * lock_timeout / statement_timeout: a batch that meets a lock gives up instead of queueing), at most
 * PORTAL_RETENTION.maxBatches batches a table, and the whole run stops at PORTAL_RETENTION.budgetMs; what is left is
 * taken the next day (`done: false`). The order (attempts, links, sessions, identities, access log) lets an identity go
 * on the day its last family is purged. Idempotent: a second run the same day deletes nothing more.
 * A table that fails does not stop the others; the run then throws one error naming them (the daily pass logs it).
 * Every row-level guard of the identity rule is repeated on the DELETE itself, so a sign-in racing the purge (it updates
 * last_login_at) keeps its identity.
 */
import { performance } from 'node:perf_hooks';
import { PORTAL_LIMITS } from '@ecms/shared';
import { sql, type SQL } from 'drizzle-orm';
import type { TenantConn } from '../db/types.js';

const DAY_MS = 86_400_000;

/** The portal's retention periods and the purge's bounds (the three day counts are PORTAL_LIMITS', the rest P1's). */
export const PORTAL_RETENTION = {
  /** R18 */
  accessLogDays: PORTAL_LIMITS.accessLogRetentionDays,
  /** R20 */
  authAttemptDays: PORTAL_LIMITS.authAttemptRetentionDays,
  /** R21: after the link was used or expired */
  loginLinkDays: PORTAL_LIMITS.loginLinkRetentionDays,
  /** R22: after the refresh family died (its last row revoked or expired) */
  deadSessionDays: 7,
  /** R22 (Q4): a live family's superseded / expired row, after it was superseded */
  supersededSessionDays: 30,
  /** R23: since the identity's last sign-in, once nothing refers to it */
  idleIdentityMonths: 12,
  /** rows deleted by one statement */
  batchSize: 2000,
  /** batches per table and run */
  maxBatches: 50,
  /** the whole run, per center */
  budgetMs: 20_000,
  /** per batch (SET LOCAL): never queue behind a live request's lock, never run long */
  lockTimeout: '2s',
  statementTimeout: '15s',
} as const;

export interface PortalPurgeResult {
  accessLog: number;
  authAttempts: number;
  loginLinks: number;
  sessions: number;
  identities: number;
  /** false when a bound (maxBatches, the time budget) stopped a table with rows possibly left: the next run goes on */
  done: boolean;
}

export interface PortalPurgeOptions {
  batchSize?: number;
  maxBatches?: number;
  budgetMs?: number;
  /** milliseconds, monotonic (tests) */
  clock?: () => number;
}

type Table = Exclude<keyof PortalPurgeResult, 'done'>;

const at = (d: Date): SQL => sql`${d.toISOString()}::timestamptz`;
const daysBefore = (now: Date, days: number): Date => new Date(now.getTime() - days * DAY_MS);
const monthsBefore = (now: Date, months: number): Date => {
  const d = new Date(now.getTime());
  d.setUTCMonth(d.getUTCMonth() - months);
  return d;
};

/** One batch statement per table: deletes at most `n` rows and reports how many it deleted. */
function batches(now: Date): { table: Table; batch: (n: number) => SQL }[] {
  const attemptsBefore = at(daysBefore(now, PORTAL_RETENTION.authAttemptDays));
  const linksBefore = at(daysBefore(now, PORTAL_RETENTION.loginLinkDays));
  const familiesBefore = at(daysBefore(now, PORTAL_RETENTION.deadSessionDays));
  const supersededBefore = at(daysBefore(now, PORTAL_RETENTION.supersededSessionDays));
  const idleBefore = at(monthsBefore(now, PORTAL_RETENTION.idleIdentityMonths));
  const logBefore = at(daysBefore(now, PORTAL_RETENTION.accessLogDays));
  return [
    {
      table: 'authAttempts',
      batch: (n) => sql`
        delete from portal_auth_attempts where id in (
          select id from portal_auth_attempts where at < ${attemptsBefore} limit ${n})`,
    },
    {
      // a link is dead from its use, or from its expiry when never used (least() skips the null used_at)
      table: 'loginLinks',
      batch: (n) => sql`
        delete from portal_login_links where id in (
          select id from portal_login_links where least(used_at, expires_at) < ${linksBefore} limit ${n})`,
    },
    {
      // a row is dead from its revocation or its expiry, whichever came first (least() skips a null revoked_at); a
      // family from its last row's death. A dead family goes whole after deadSessionDays; any family's row once it has
      // been dead for supersededSessionDays — a live row (not revoked, expiring after now) never: its least() is then
      // in the future, and so is its family's max().
      table: 'sessions',
      batch: (n) => sql`
        delete from portal_sessions where id in (
          select s.id from portal_sessions s
          where least(s.revoked_at, s.expires_at) < ${supersededBefore}
             or s.family_id in (
               select family_id from portal_sessions group by family_id
               having max(least(revoked_at, expires_at)) < ${familiesBefore})
          order by s.id limit ${n})`,
    },
    {
      table: 'identities',
      batch: (n) => sql`
        delete from portal_identities i
        where i.id in (
            select c.id from portal_identities c
            where c.status = 'active' and coalesce(c.last_login_at, c.created_at) < ${idleBefore}
              and not exists (select 1 from portal_sessions s where s.identity_id = c.id)
              and not exists (select 1 from portal_access_log a where a.identity_id = c.id)
              and not exists (select 1 from portal_login_links l where l.phone_e164 = c.phone_e164)
            order by c.id limit ${n})
          and i.status = 'active' and coalesce(i.last_login_at, i.created_at) < ${idleBefore}`,
    },
    {
      table: 'accessLog',
      batch: (n) => sql`
        delete from portal_access_log where id in (
          select id from portal_access_log where at < ${logBefore} order by at limit ${n})`,
    },
  ];
}

/** A failure's own words (the driver's message, not drizzle's «Failed query: <the whole statement>»). */
const reason = (e: unknown): string => {
  const cause = (e as { cause?: unknown } | null)?.cause;
  return cause instanceof Error ? cause.message : e instanceof Error ? e.message : String(e);
};

/** One batch in its own short transaction, with local lock / statement timeouts. */
async function runBatch(conn: TenantConn, statement: SQL): Promise<number> {
  return conn.transaction(async (tx) => {
    await tx.execute(sql`select set_config('lock_timeout', ${PORTAL_RETENTION.lockTimeout}, true), set_config('statement_timeout', ${PORTAL_RETENTION.statementTimeout}, true)`);
    return (await tx.execute(statement)).rowCount ?? 0;
  });
}

/**
 * Purge one center's portal data (the rules above), as of `now`. Throws after trying every table when one of them
 * failed (the message names them); the rows already deleted stay deleted.
 */
export async function purgePortalData(conn: TenantConn, now: Date = new Date(), opts: PortalPurgeOptions = {}): Promise<PortalPurgeResult> {
  const batchSize = Math.max(1, opts.batchSize ?? PORTAL_RETENTION.batchSize);
  const maxBatches = Math.max(1, opts.maxBatches ?? PORTAL_RETENTION.maxBatches);
  const clock = opts.clock ?? (() => performance.now());
  const deadline = clock() + (opts.budgetMs ?? PORTAL_RETENTION.budgetMs);
  const result: PortalPurgeResult = { accessLog: 0, authAttempts: 0, loginLinks: 0, sessions: 0, identities: 0, done: true };
  const failed: string[] = [];
  for (const { table, batch } of batches(now)) {
    try {
      for (let i = 0; ; i++) {
        if (i >= maxBatches || clock() >= deadline) {
          result.done = false;
          break;
        }
        const n = await runBatch(conn, batch(batchSize));
        result[table] += n;
        if (n < batchSize) break;
      }
    } catch (e) {
      result.done = false;
      failed.push(`${table}: ${reason(e)}`);
    }
  }
  if (failed.length) throw new Error(`portal retention: ${failed.join('; ')}`);
  return result;
}
