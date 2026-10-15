/**
 * OWNER: M1. Pausing a center's connection (docs/PHASE5-PLAN.md §A «Pausing»): Meta refused the token (Graph 401 / OAuth
 * 190 → `token_invalid`) or the account (131031 → `account_locked`). While paused WaBootFlags.active is false: every
 * kind falls back to wa.me / the central OTP, the outbox waits, the inbox stays readable. ONE `whatsapp.paused`
 * notification per pause. It ends on a save with credentials, a passing test of the saved credentials, or the worker's
 * probe (every WA_PAUSE_PROBE_MIN minutes).
 */
import { sql } from 'drizzle-orm';
import type { WaPauseReason } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { waConfigChanged } from './wa-listeners.js';
import { waNotify } from './wa-notify.js';

/** The worker probes a paused connection this often. */
export const WA_PAUSE_PROBE_MIN = 30;

/**
 * Pause the center (outside any transaction: the notification follows). Only the first pause of an episode writes and
 * notifies; resolves true when this call paused it.
 */
export async function pauseWa(conn: TenantConn, tenantId: number, reason: WaPauseReason): Promise<boolean> {
  const r = await conn.execute(sql`update wa_settings set paused_reason = ${reason}, paused_at = now()
    where id = 1 and paused_reason is null returning (extract(epoch from paused_at) * 1000)::float8 as at`);
  const at = (r.rows[0] as { at?: number } | undefined)?.at;
  if (at === undefined) return false;
  await waNotify(conn, tenantId, 'whatsapp.paused', { reason }, `wa-paused:${reason}:${Math.round(at)}`);
  waConfigChanged(tenantId);
  return true;
}

/** Un-pause (a probe passed). Resolves true when it was paused. */
export async function unpauseWa(conn: TenantConn, tenantId: number): Promise<boolean> {
  const r = await conn.execute(sql`update wa_settings set paused_reason = null, paused_at = null where id = 1 and paused_reason is not null`);
  if (!r.rowCount) return false;
  waConfigChanged(tenantId);
  return true;
}
