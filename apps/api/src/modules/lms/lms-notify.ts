/**
 * LMS notifications (kinds lms.* in shared notifications.ts, params LmsNotifParams in lms.ts), delivered like
 * digests.ts: deliver() + publish() outside any transaction, idempotent through dedupe keys, best-effort (a failure
 * is logged and never stops the worker). Category `system`; audience: holders of `lms:sync` (owners included), never
 * a teacher-limited user. Student names are read inside the delivery statement (paramsSql).
 *
 * - lms.no_account: once per row (dedupe lms-no-account:{rowId}, rows.notified_at); more than 3 in one drain → one
 *   summary { count } linking «اشتراكات المنصة».
 * - lms.sync_failed: a row ended failed (dedupe lms-sync-failed:{rowId}:{day}; summary above 3); a remove / suspend /
 *   unsuspend failing for a day (once per key: lms-stuck:{rowId}:{key}); the center was paused (dedupe
 *   lms-paused:{day}, or once per saved secret when it cannot be read; link the settings).
 * - lms.access_revoked: after a void, removed (not billable) or suspended (billable); dedupe lms-revoked:{rowId}:{key}.
 * - lms.mapping_missing: from the daily pass (lms-daily.ts).
 */
import { Logger } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { LMS_ERRORS, LMS_LINKS, LMS_REVOKE_OUTCOMES, LMS_STATUS_REASONS, cairoToday, type L, type LmsErrorCode, type NotifParams } from '@ecms/shared';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgArray } from '../billing/sql.js';
import { publish } from '../notifications/bus.js';
import { deliver, type NotifEvent } from '../notifications/deliver.js';
import { personSql } from '../notifications/events.js';

const log = new Logger('LmsNotify');

export const LMS_AUDIENCE: NotifEvent['audience'] = { perms: ['lms:sync'], excludeTeacherLimited: true };
/** at most this many single notifications of one kind per drain; more → one summary */
const SINGLE_MAX = 3;

export interface RowRef {
  rowId: number;
  studentId: number;
  /** 'YYYY-MM-01' */
  periodMonth: string;
  courseName: string | null;
}

export interface NotifyBatch {
  noAccount: RowRef[];
  /** a row needs staff (`reason`: an LMS_ERRORS message or a LMS_STATUS_REASONS label) */
  failed: (RowRef & { reason: L })[];
  /** a remove / suspend / unsuspend failing for a day: told once per key */
  stuck: (RowRef & { opKey: string | null })[];
  revoked: (RowRef & { action: 'removed' | 'suspended'; billable: 0 | 1; opKey: string | null })[];
  paused: LmsErrorCode | null;
  /** dedupe of the pause notice (default: one per Cairo day) */
  pausedKey?: string;
}

export const emptyBatch = (): NotifyBatch => ({ noAccount: [], failed: [], stuck: [], revoked: [], paused: null });

/** The notice text of a failed row: a LMS_STATUS_REASONS key, else an LMS error code. */
export function failedReason(o: { code?: LmsErrorCode | null; reason?: string | null }): L {
  const r = o.reason ? (LMS_STATUS_REASONS as Record<string, L>)[o.reason] : undefined;
  return r ?? LMS_ERRORS[o.code ?? 'lms_unreachable'].message;
}

const studentNameSql = (studentId: number): SQL => sql`(select jsonb_build_object('studentName', ${personSql('st')}) from students st where st.id = ${studentId})`;

const rowParams = (r: RowRef): NotifParams => ({
  rowId: r.rowId, studentId: r.studentId, month: r.periodMonth.slice(0, 7), ...(r.courseName ? { courseName: r.courseName } : {}),
});

let onlyUsers: readonly number[] | null = null;
/** Tests on a shared database: deliver LMS notifications to these users only (null = everyone they concern). */
export function restrictLmsNotificationsForTests(userIds: readonly number[] | null): void {
  onlyUsers = userIds;
}

async function send(conn: TenantConn, tenant: TenantRecord, event: NotifEvent): Promise<number> {
  const ev = onlyUsers ? { ...event, audience: { ...event.audience, onlyUserIds: onlyUsers } } : event;
  try {
    const d = await deliver(conn, ev, null);
    publish(tenant.id, d);
    return d.length;
  } catch (e) {
    log.warn(`lms notification ${ev.kind} (${tenant.slug}): ${e instanceof Error ? e.message : String(e)}`);
    return 0;
  }
}

/** Deliver what one drain produced. */
export async function flushNotifications(conn: TenantConn, tenant: TenantRecord, b: NotifyBatch): Promise<void> {
  const day = cairoToday();
  if (b.paused) {
    await send(conn, tenant, {
      kind: 'lms.sync_failed', params: { reason: LMS_ERRORS[b.paused].message }, link: LMS_LINKS.settings, ref: { paused: b.paused },
      audience: LMS_AUDIENCE, dedupeKey: b.pausedKey ?? `lms-paused:${day}`,
    });
  }

  // no account: once per row
  const fresh = b.noAccount.length
    ? (await conn.execute(sql`update lms_subscriptions set notified_at = now()
        where id = any(${pgArray(b.noAccount.map((r) => r.rowId))}::int[]) and notified_at is null returning id`)).rows.map((x) => (x as { id: number }).id)
    : [];
  const noAccount = b.noAccount.filter((r) => fresh.includes(r.rowId));
  if (noAccount.length > SINGLE_MAX) {
    await send(conn, tenant, { kind: 'lms.no_account', params: { count: noAccount.length }, link: LMS_LINKS.subscriptions, ref: { summary: true }, audience: LMS_AUDIENCE });
  } else {
    for (const r of noAccount) {
      await send(conn, tenant, {
        kind: 'lms.no_account', params: rowParams(r), paramsSql: studentNameSql(r.studentId), link: LMS_LINKS.subscription(r.rowId),
        ref: { rowId: r.rowId, studentId: r.studentId }, audience: LMS_AUDIENCE, dedupeKey: `lms-no-account:${r.rowId}`,
      });
    }
  }

  if (b.failed.length > SINGLE_MAX) {
    await send(conn, tenant, { kind: 'lms.sync_failed', params: { count: b.failed.length }, link: LMS_LINKS.subscriptions, ref: { summary: true }, audience: LMS_AUDIENCE });
  } else {
    for (const r of b.failed) {
      await send(conn, tenant, {
        kind: 'lms.sync_failed', params: { ...rowParams(r), reason: r.reason }, paramsSql: studentNameSql(r.studentId),
        link: LMS_LINKS.subscription(r.rowId), ref: { rowId: r.rowId, studentId: r.studentId }, audience: LMS_AUDIENCE,
        dedupeKey: `lms-sync-failed:${r.rowId}:${day}`,
      });
    }
  }

  for (const r of b.stuck) {
    await send(conn, tenant, {
      kind: 'lms.sync_failed', params: { ...rowParams(r), reason: LMS_ERRORS.lms_unreachable.message }, paramsSql: studentNameSql(r.studentId),
      link: LMS_LINKS.subscription(r.rowId), ref: { rowId: r.rowId, studentId: r.studentId, stuck: true }, audience: LMS_AUDIENCE,
      dedupeKey: `lms-stuck:${r.rowId}:${r.opKey ?? ''}`,
    });
  }

  for (const r of b.revoked) {
    await send(conn, tenant, {
      kind: 'lms.access_revoked', params: { ...rowParams(r), action: r.action, billable: r.billable, outcome: LMS_REVOKE_OUTCOMES[r.action] },
      paramsSql: studentNameSql(r.studentId), link: LMS_LINKS.subscription(r.rowId), ref: { rowId: r.rowId, studentId: r.studentId },
      audience: LMS_AUDIENCE, dedupeKey: `lms-revoked:${r.rowId}:${r.opKey ?? r.action}`,
    });
  }
}

/** lms.mapping_missing for one month (daily pass). */
export async function notifyMappingMissing(conn: TenantConn, tenant: TenantRecord, o: { environment: string; instanceId: number; month: string; count: number; grades: L }): Promise<number> {
  return send(conn, tenant, {
    kind: 'lms.mapping_missing', params: { month: o.month.slice(0, 7), count: o.count, grades: o.grades }, link: LMS_LINKS.courses,
    ref: { month: o.month }, audience: { perms: ['lms:sync', 'lms:manage'], excludeTeacherLimited: true },
    dedupeKey: `lms-mapping-missing:${o.environment}:${o.instanceId}:${o.month.slice(0, 7)}`,
  });
}
