/**
 * `platform-admin.js revoke-sessions [--before <ISO>] [--dry-run]` (docs/PHASE7-PLAN.md §A.2, R2 step 4): ends the
 * console's refresh sessions that began before a moment — the move's switch time — so a refresh cookie left on the
 * marketing host (`__Host-ecms_rt` of ecms.tadreb.live, host-only: Caddy's 308s clear it, but a browser that never
 * follows one keeps it) can never refresh again, wherever it is presented.
 *
 * A refresh rotates: every use writes a successor row in the same family (auth/refresh-tokens.ts), so "began" is the
 * family's FIRST row — a family started before the moment is revoked whole, its newest successor included; a family
 * started after it (a sign-in on the console's own host) is left alone. Access tokens are not touched (short-lived, in
 * memory only). Audited in platform_audit (`staff.sessions_revoked`, `by: 'cli'`).
 */
import { sql } from 'drizzle-orm';
import type { PlatformConn } from '../db/types.js';
import { platformAuditLog } from './audit.js';

export interface RevokeSessionsResult {
  /** the moment (ISO) */
  before: string;
  /** families that began before it and still had a live row */
  families: number;
  /** rows revoked now (or, in a dry run, that would be) */
  sessions: number;
  dryRun: boolean;
}

/** An ISO 8601 instant WITH its zone (`2026-10-20T09:30:00Z`, `…+03:00`), not more than 5 minutes ahead; else null. */
export function parseRevokeBefore(raw: string, now: Date = new Date()): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(raw.trim())) return null;
  const d = new Date(raw.trim());
  if (Number.isNaN(d.getTime()) || d.getTime() > now.getTime() + 5 * 60_000) return null;
  return d;
}

const rowsOf = <T>(r: unknown): T[] => (r as { rows: T[] }).rows;

/** Revokes (or counts, `dryRun`) every live platform session whose family began before `before`. */
export async function revokePlatformSessions(db: PlatformConn, before: Date, opts: { dryRun?: boolean; at?: Date } = {}): Promise<RevokeSessionsResult> {
  const old = sql`select family_id from platform_sessions group by family_id having min(created_at) < ${before.toISOString()}::timestamptz`;
  const rows = opts.dryRun
    ? rowsOf<{ family_id: string }>(await db.execute(sql`select family_id from platform_sessions where revoked_at is null and family_id in (${old})`))
    : rowsOf<{ family_id: string }>(await db.execute(sql`update platform_sessions set revoked_at = ${(opts.at ?? new Date()).toISOString()}::timestamptz
        where revoked_at is null and family_id in (${old}) returning family_id`));
  const result: RevokeSessionsResult = { before: before.toISOString(), families: new Set(rows.map((r) => r.family_id)).size, sessions: rows.length, dryRun: !!opts.dryRun };
  if (!opts.dryRun) await platformAuditLog('staff.sessions_revoked', null, { before: result.before, families: result.families, sessions: result.sessions, by: 'cli' });
  return result;
}
