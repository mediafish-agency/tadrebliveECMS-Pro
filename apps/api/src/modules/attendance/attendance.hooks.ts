/**
 * Generic-engine hooks of `attendance` (the attendance log form / bulk edit). A status change there
 * goes through the same per-session charge settlement as the sheet (PUT /api/sessions/:id/attendance),
 * inside the same write transaction, so attendance and the ledger always agree.
 * Session marks («الدرجات») live only on present / late rows (attendance_marks_status_chk): a status change to absent
 * or excused clears them first, like the sheet's save does, so the database check never blocks the edit.
 */
import { sql } from 'drizzle-orm';
import type { TenantConn } from '../../db/types.js';
import { maybeUser } from '../../core/tenancy/tenant-context.js';
import type { ModelHooks, Row, Values } from '../../registry/hooks.js';
import { one } from '../billing/sql.js';
import { settleAttendanceRow } from './settlement.js';

const MARKED = new Set(['present', 'late']);

/** Status leaving present / late on a row with marks → the marks are cleared in the same UPDATE (and audited). */
export async function attendanceBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  if (!('status' in values) || MARKED.has(String(values['status']))) return values;
  const row = await one<{ marked: boolean }>(tx, sql`
    select (recitation_score is not null or homework_score is not null) as marked from attendance where id = ${id}`);
  if (!row?.marked) return values;
  return { ...values, recitationScore: null, recitationMax: null, homeworkScore: null, homeworkMax: null };
}

async function attendanceAfterUpdate(row: Row, changed: Values, tx: TenantConn): Promise<void> {
  if (!('status' in changed)) return;
  await settleAttendanceRow(tx, row.id);
  // same bookkeeping as the sheet: who marked it, and a check-in time only for present/late
  await tx.execute(sql`
    update attendance set marked_by = coalesce(${maybeUser()?.id ?? null}::int, marked_by),
      check_in_at = case when status in ('present', 'late') then coalesce(check_in_at, now()) end
    where id = ${row.id}`);
}

export const attendanceHooks: ModelHooks = { beforeUpdate: attendanceBeforeUpdate, afterUpdate: attendanceAfterUpdate };
