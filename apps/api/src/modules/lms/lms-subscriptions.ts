/**
 * lms_subscriptions rows as the REST layer shows them (LmsSubscriptionRow) and the staff actions on them: retry
 * (single, bulk) and skip. Staff actions only re-time a row and let the worker run it; a row the worker holds (lease)
 * keeps its status. Rows of another (environment, instance) are frozen: no action applies to them.
 *
 * Retry of an in-doubt write older than LMS_TIMING.inDoubtConfirmHours needs confirmInDoubt: the LMS has forgotten
 * the key (24 h), so the retry uses a new one (op_seq + 1) and might create a second subscription.
 * `no_mapping` / skipped rows go back through reconcile (their (student, month) is queued after the update commits).
 */
import { NotFoundException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import {
  LMS_ATTENTION_STATUSES, LMS_RETRYABLE_STATUSES, LMS_SKIPPABLE_STATUSES, LMS_TIMING, lmsCanRetry,
  type LmsBulkRetryResult, type LmsSubscriptionRow, type LmsSyncStatus,
} from '@ecms/shared';
import { runInTx, tdb } from '../../core/tenancy/tenant-context.js';
import { lmsSubscriptions } from '../../db/tenant.schema.js';
import type { TenantConn, TenantRecord } from '../../db/types.js';
import { pgArray, rows, toIso } from '../billing/sql.js';
import { afterCommit } from '../notifications/bus.js';
import { lmsError } from './lms-errors.js';
import { lmsKeyFingerprint } from './lms-runtime.js';
import { loadSettings } from './lms-settings.js';
import type { LmsBulkRetryBody } from './lms.schemas.js';
import { lmsWake } from './lms-wake.js';

export type SubscriptionRowDb = typeof lmsSubscriptions.$inferSelect;

const HOUR_MS = 3_600_000;
const IN_DOUBT_CONFIRM_MS = LMS_TIMING.inDoubtConfirmHours * HOUR_MS;

const retryable = (r: Pick<SubscriptionRowDb, 'status' | 'statusReason' | 'desired'>): boolean => lmsCanRetry(r);
const skippable = (r: Pick<SubscriptionRowDb, 'status' | 'subscriptionId' | 'inDoubt'>): boolean =>
  (LMS_SKIPPABLE_STATUSES as readonly string[]).includes(r.status) && r.subscriptionId == null && !r.inDoubt;
/**
 * A create in doubt for longer than inDoubtConfirmHours: the LMS may forget its key soon (24 h), so a retry needs an
 * explicit confirmation. (A remove / suspend / unsuspend in doubt is simply resent: the LMS checks the state.)
 */
const needsConfirm = (r: Pick<SubscriptionRowDb, 'inDoubt' | 'doubtSince' | 'op'>, ageMs?: number | null): boolean => {
  if (!r.inDoubt || r.op !== 'create' || !r.doubtSince) return false;
  return (ageMs ?? Date.now() - new Date(r.doubtSince).getTime()) > IN_DOUBT_CONFIRM_MS;
};

/** The key fingerprint a row's subscription / write belongs to (null: unknown). */
const rowKeyFp = (r: Pick<SubscriptionRowDb, 'keyFp' | 'opParams'>): string | null =>
  r.keyFp ?? (typeof r.opParams?.['keyFp'] === 'string' ? (r.opParams['keyFp'] as string) : null);

/** A key_changed row while the saved keys are still another account's: a retry cannot succeed (409 lms_key_changed). */
const keyStillOther = (r: Pick<SubscriptionRowDb, 'statusReason' | 'keyFp' | 'opParams'>, currentKeyFp: string | null | undefined): boolean => {
  if (r.statusReason !== 'key_changed' || currentKeyFp === undefined) return false;
  const fp = rowKeyFp(r);
  return !!fp && fp !== currentKeyFp;
};

/** The current key fingerprint of the saved settings (null without a public key). */
export const settingsKeyFp = (s: { publicKey: string | null }): string | null => (s.publicKey ? lmsKeyFingerprint(s.publicKey) : null);

export function rowDto(r: SubscriptionRowDb, currentKeyFp?: string | null): LmsSubscriptionRow {
  return {
    id: r.id, studentId: r.studentId, periodMonth: r.periodMonth, environment: r.environment, instanceId: r.instanceId,
    slotKey: r.slotKey, gradeId: r.gradeId ?? null, subjectId: r.subjectId ?? null, lmsCourseId: r.lmsCourseId ?? null,
    lmsGroupId: r.lmsGroupId ?? null, courseName: r.courseName ?? null, lmsGroupName: r.lmsGroupName ?? null, desired: r.desired,
    status: r.status, statusReason: r.statusReason ?? null, accountNumber: r.accountNumber ?? null, accountSource: r.accountSource ?? null,
    subscriptionId: r.subscriptionId ?? null, subscriptionType: r.subscriptionType ?? null, startDate: r.startDate ?? null,
    endDate: r.endDate ?? null, subscribedAt: toIso(r.subscribedAt), adopted: r.adopted, inDoubt: r.inDoubt, attempts: r.attempts,
    nextAttemptAt: toIso(r.nextAttemptAt), lastAttemptAt: toIso(r.lastAttemptAt), lastCode: r.lastCode ?? null,
    lastError: r.lastError ?? null, updatedAt: toIso(r.updatedAt)!,
    canRetry: retryable(r) && !keyStillOther(r, currentKeyFp), canSkip: skippable(r), retryNeedsConfirm: needsConfirm(r),
  };
}

/** A student's rows of one scope, newest month first. */
export async function loadRowsOf(conn: TenantConn, o: { studentId: number; environment: string; instanceId: number }): Promise<SubscriptionRowDb[]> {
  return conn.select().from(lmsSubscriptions).where(sql`${lmsSubscriptions.studentId} = ${o.studentId}
    and ${lmsSubscriptions.environment} = ${o.environment} and ${lmsSubscriptions.instanceId} = ${o.instanceId}`)
    .orderBy(sql`${lmsSubscriptions.periodMonth} desc, ${lmsSubscriptions.id} desc`);
}

async function loadRow(conn: TenantConn, id: number): Promise<SubscriptionRowDb | undefined> {
  const [r] = await conn.select().from(lmsSubscriptions).where(sql`${lmsSubscriptions.id} = ${id}`).limit(1);
  return r;
}

/** The row locked, with its lease and doubt age judged on the database clock. */
async function lockRow(conn: TenantConn, id: number): Promise<{ row: SubscriptionRowDb; leased: boolean; doubtAgeMs: number | null } | undefined> {
  const [r] = await conn.select({
    row: lmsSubscriptions,
    leased: sql<boolean>`coalesce(${lmsSubscriptions.lockedUntil} > now(), false)`,
    doubtAgeMs: sql<number | null>`(extract(epoch from (now() - ${lmsSubscriptions.doubtSince})) * 1000)::float8`,
  }).from(lmsSubscriptions).where(sql`${lmsSubscriptions.id} = ${id}`).limit(1).for('update');
  return r;
}

const notFound = () => new NotFoundException({ code: 'not_found', message: { ar: 'هذا الاشتراك غير موجود', en: 'Subscription not found' } });

/** Queue (student, month) pairs for reconcile (its own statement: never inside a transaction that holds row locks). */
async function queuePairs(conn: TenantConn, pairs: readonly { studentId: number; periodMonth: string }[]): Promise<void> {
  if (!pairs.length) return;
  await conn.execute(sql`
    insert into lms_queue (student_id, period_month, due_at)
    select distinct s, m, now() from unnest(${pgArray(pairs.map((p) => p.studentId))}::int[], ${pgArray(pairs.map((p) => p.periodMonth))}::date[]) as x(s, m)
    order by s, m
    on conflict (student_id, period_month) do update set due_at = excluded.due_at`);
}

/**
 * The SET part of a retry: waiting / failed rows become pending; a failed row that still holds its subscription goes
 * back to the live status it had when it failed (op_params.liveStatus, recorded by the worker), so the worker decides it
 * again;
 * attempts restart; the row is due now. A row in doubt keeps its key (the worker resends it).
 */
const RETRY_SET = sql`
  status = case
    when status = 'failed' and subscription_id is not null
      then coalesce(op_params ->> 'liveStatus', case when op = 'unsuspend' then 'suspended' else 'removing' end)
    when status in ('no_account', 'ambiguous', 'failed') or (status = 'disabled' and status_reason = 'skipped') then 'pending'
    else status end,
  status_reason = case when status in ('no_account', 'ambiguous', 'failed', 'disabled') then null else status_reason end,
  attempts = 0, next_attempt_at = now(), updated_at = now()`;

/** SQL (alias r) of lmsCanRetry: the retryable statuses, and rows whose LMS side still differs from the month. */
const RETRYABLE_SQL = sql`((r.status = any(${pgArray([...LMS_RETRYABLE_STATUSES])}::text[]) and (r.status <> 'disabled' or r.status_reason = 'skipped'))
  or (r.desired and r.status in ('suspended', 'removing', 'removed')) or (not r.desired and r.status in ('active', 'removing')))`;

/** POST API.lms.subscriptionRetry(id). */
export async function retryRow(tenant: TenantRecord, id: number, confirmInDoubt: boolean): Promise<LmsSubscriptionRow> {
  const out = await runInTx(async (tx) => {
    const got = await lockRow(tx, id);
    if (!got) throw notFound();
    const { row: r, leased, doubtAgeMs } = got;
    const s = await loadSettings(tx);
    if (r.environment !== s.environment || r.instanceId !== s.instanceId || !retryable(r)) throw lmsError('lms_not_retryable', { status: r.status });
    if (keyStillOther(r, settingsKeyFp(s))) throw lmsError('lms_key_changed');
    const confirm = needsConfirm(r, doubtAgeMs);
    if (confirm && !confirmInDoubt) throw lmsError('lms_confirm_in_doubt');
    await tx.execute(leased
      ? sql`update lms_subscriptions set attempts = 0, next_attempt_at = now(), updated_at = now() where id = ${id}`
      : sql`update lms_subscriptions set ${RETRY_SET} where id = ${id}`);
    if (confirm && !leased) {
      if ((doubtAgeMs ?? 0) > LMS_TIMING.inDoubtForgetHours * HOUR_MS) {
        // the LMS has forgotten the key: the next attempt is a new operation (new key), as the staff confirmed
        await tx.execute(sql`update lms_subscriptions set op_seq = op_seq + 1, op = null, op_key = null, op_params = null,
          in_doubt = false, doubt_since = null where id = ${id}`);
      } else {
        // the LMS still remembers the key (< 24 h): the same key again, now confirmed
        await tx.execute(sql`update lms_subscriptions set status_reason = 'in_doubt_confirmed' where id = ${id}`);
      }
    }
    return (await loadRow(tx, id))!;
  });
  const fp = settingsKeyFp(await loadSettings(tdb()));
  // a waiting-for-mapping or skipped row is re-derived by reconcile
  await queuePairs(tdb(), [{ studentId: out.studentId, periodMonth: out.periodMonth }]);
  afterCommit(() => lmsWake(tenant));
  return rowDto(out, fp);
}

/** POST API.lms.subscriptionsRetry: ids, a status, or 'attention'. In-doubt rows past the confirm limit are skipped. */
export async function retryRows(tenant: TenantRecord, body: LmsBulkRetryBody): Promise<LmsBulkRetryResult> {
  const conn = tdb();
  const s = await loadSettings(conn);
  if (s.instanceId == null) return { queued: 0, skipped: body.ids?.length ?? 0 };
  const statuses: readonly LmsSyncStatus[] = body.status === 'attention' ? LMS_ATTENTION_STATUSES : body.status ? [body.status] : LMS_RETRYABLE_STATUSES;
  const which = body.ids ? sql`and r.id = any(${pgArray(body.ids)}::int[])` : sql``;
  const candidates = await rows<{ n: number }>(conn, sql`
    select count(*)::int as n from lms_subscriptions r
    where r.environment = ${s.environment} and r.instance_id = ${s.instanceId} and r.status = any(${pgArray([...statuses])}::text[]) ${which}`);
  const updated = await rows<{ studentId: number; periodMonth: string }>(conn, sql`
    update lms_subscriptions r set ${RETRY_SET}
    where r.environment = ${s.environment} and r.instance_id = ${s.instanceId} and r.status = any(${pgArray([...statuses])}::text[]) ${which}
      and ${RETRYABLE_SQL}
      and not coalesce(r.status_reason = 'key_changed' and coalesce(r.key_fp, r.op_params ->> 'keyFp') is distinct from ${settingsKeyFp(s)}, false)
      and not (r.in_doubt and r.op = 'create' and r.doubt_since < now() - make_interval(hours => ${LMS_TIMING.inDoubtConfirmHours}))
      and (r.locked_until is null or r.locked_until < now())
    returning r.student_id as "studentId", r.period_month as "periodMonth"`);
  await queuePairs(conn, updated);
  if (updated.length) lmsWake(tenant);
  const asked = body.ids ? body.ids.length : (candidates[0]?.n ?? 0);
  return { queued: updated.length, skipped: Math.max(0, asked - updated.length) };
}

/** POST API.lms.subscriptionSkip(id): a row that never reached the LMS → disabled (reason 'skipped'). */
export async function skipRow(id: number): Promise<LmsSubscriptionRow> {
  return runInTx(async (tx) => {
    const got = await lockRow(tx, id);
    if (!got) throw notFound();
    const { row: r, leased } = got;
    const s = await loadSettings(tx);
    if (r.environment !== s.environment || r.instanceId !== s.instanceId || !skippable(r) || leased) throw lmsError('lms_not_retryable', { status: r.status });
    await tx.execute(sql`update lms_subscriptions set status = 'disabled', status_reason = 'skipped', next_attempt_at = null, updated_at = now()
      where id = ${id}`);
    return rowDto((await loadRow(tx, id))!);
  });
}
