/**
 * Generic-engine hooks of `attendance` (the attendance log form / bulk edit). A status change there
 * goes through the same per-session charge settlement as the sheet (PUT /api/sessions/:id/attendance),
 * inside the same write transaction, so attendance and the ledger always agree.
 */
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { maybeUser } from '../../core/tenancy/tenant-context.js';
import type { ModelHooks, Row, Values } from '../../registry/hooks.js';
import { settleAttendanceRow } from './settlement.js';

async function attendanceAfterUpdate(row: Row, changed: Values, tx: TenantConn): Promise<void> {
  if (!('status' in changed)) return;
  await settleAttendanceRow(tx, row.id);
  // same bookkeeping as the sheet: who marked it, and a check-in time only for present/late
  await tx.execute(sql`
    update attendance set marked_by = coalesce(${maybeUser()?.id ?? null}::int, marked_by),
      check_in_at = case when status in ('present', 'late') then coalesce(check_in_at, now()) end
    where id = ${row.id}`);
}

export const attendanceHooks: ModelHooks = { afterUpdate: attendanceAfterUpdate };
