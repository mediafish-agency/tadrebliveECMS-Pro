/**
 * Level-based reconcile (docs/LMS.md, design §2): for each queued (student, month), recompute what SHOULD exist from
 * the month's settled monthly installments and bring lms_subscriptions to it. Running it twice, or for a pair that did
 * not change, changes nothing.
 *
 * One transaction per pair; lock order is always the student (lockStudents, like every money movement), then the
 * queue row (DELETE … under lock_timeout 5 s), then the pair's rows (FOR UPDATE: the worker's SKIP LOCKED claim
 * passes them by meanwhile).
 *
 * - Settled = kind 'monthly', state open|paid, residual <= 0 (a 100%-discounted month counts; waived does not).
 * - Each settled installment goes to a STICKY row first (one that reached the LMS: subscription_id, in doubt, or
 *   active / suspended / conflict / removing) when its group is among the row's source groups or it resolves to the
 *   row's slot; so a plan change, a group move, a credit re-application or a void-and-re-pay never makes a second
 *   subscription, and a mapping edit never moves one. The rest resolve their slot: the subject mapping, else the
 *   grade-wide mapping (`g{grade}[s{subject}]`, `none:` for «بدون دورة»), else `nomap:`.
 * - New rows only from syncFromMonth on; a group-less plan uses the student's grade.
 * - `desired` = the row has settled installments. Untouched rows no longer desired are deleted (a leased one is only
 *   marked). A sticky row that stops being desired: active → removing, worked after the grace (LMS_OFF_GRACE_SEC,
 *   default 5 min); paid again before that → active with no call. Status changes of sticky rows happen only when the
 *   worker does not hold them (no lease, not in doubt); otherwise only `desired` / next_attempt_at change and the
 *   worker decides.
 */
import { sql } from 'drizzle-orm';
import { LRUCache } from 'lru-cache';
import { LMS_TIMING, lmsSlotKey, type LmsSyncStatus } from '@ecms/shared';
import { lmsSubscriptions } from '../../db/tenant.schema.js';
import type { TenantConn, TenantDb } from '../../db/types.js';
import { lockStudents } from '../billing/ledger.js';
import { pgArray, rows } from '../billing/sql.js';
import type { LmsSettingsRow } from './lms-settings.js';
import type { SubscriptionRowDb } from './lms-subscriptions.js';

export interface ReconcileOptions {
  /** only these students' pairs (tests on a shared database) */
  studentIds?: readonly number[];
  /** pairs per call */
  limit?: number;
  offGraceSec: number;
  /** names the center in the in-process failure counts of queue pairs (the backoff of a pair that keeps failing) */
  failKey?: string;
}

/** consecutive reconcile failures of a queue pair (in process): its due_at is pushed back with the backoff schedule */
const pairFailures = new LRUCache<string, number>({ max: 10_000 });

interface Settled {
  id: number;
  groupId: number | null;
  gradeId: number | null;
  subjectId: number | null;
}

interface MapRow {
  id: number;
  gradeId: number;
  subjectId: number | null;
  courseId: number | null;
  groupId: number | null;
  courseName: string | null;
  groupName: string | null;
}

export interface SlotResolution {
  slot: string;
  kind: 'mapped' | 'none' | 'nomap';
  gradeId: number | null;
  subjectId: number | null;
  mapping: MapRow | null;
}

/** The slot of (grade, subject) under these mappings: subject mapping, else grade-wide, else nomap. */
export function resolveSlot(maps: readonly MapRow[], gradeId: number | null, subjectId: number | null): SlotResolution {
  if (gradeId == null) return { slot: lmsSlotKey(null, subjectId, 'nomap'), kind: 'nomap', gradeId, subjectId, mapping: null };
  const m = (subjectId != null ? maps.find((x) => x.gradeId === gradeId && x.subjectId === subjectId) : undefined)
    ?? maps.find((x) => x.gradeId === gradeId && x.subjectId == null);
  if (!m) return { slot: lmsSlotKey(gradeId, subjectId, 'nomap'), kind: 'nomap', gradeId, subjectId, mapping: null };
  const kind = m.courseId == null ? 'none' : 'mapped';
  return { slot: lmsSlotKey(gradeId, m.subjectId, kind), kind, gradeId, subjectId, mapping: m };
}

/** The scope's mappings of a month (optionally for some grades). */
export async function monthMappings(conn: TenantConn, scope: { environment: string; instanceId: number }, month: string, gradeIds?: readonly number[]): Promise<MapRow[]> {
  return rows<MapRow>(conn, sql`
    select id, grade_id as "gradeId", subject_id as "subjectId", lms_course_id as "courseId", lms_group_id as "groupId",
      course_name as "courseName", group_name as "groupName"
    from lms_course_map
    where environment = ${scope.environment} and instance_id = ${scope.instanceId} and period_month = ${month}::date
      ${gradeIds ? sql`and grade_id = any(${pgArray(gradeIds)}::int[])` : sql``}`);
}

const STICKY_STATUSES: ReadonlySet<LmsSyncStatus> = new Set(['active', 'suspended', 'conflict', 'removing']);
export const isSticky = (r: Pick<SubscriptionRowDb, 'subscriptionId' | 'inDoubt' | 'status'>): boolean =>
  r.subscriptionId != null || r.inDoubt || STICKY_STATUSES.has(r.status);

/** Reconcile the due queued pairs. Returns the number of pairs reconciled. A pair that fails stays queued. */
export async function reconcileQueued(db: TenantConn, s: LmsSettingsRow, o: ReconcileOptions): Promise<number> {
  const due = await rows<{ studentId: number; periodMonth: string }>(db, sql`
    select student_id as "studentId", period_month as "periodMonth" from lms_queue
    where due_at <= now() ${o.studentIds ? sql`and student_id = any(${pgArray(o.studentIds)}::int[])` : sql``}
    order by due_at, student_id, period_month limit ${o.limit ?? 200}`);
  let n = 0;
  for (const p of due) {
    const key = `${o.failKey ?? ''}:${p.studentId}:${p.periodMonth}`;
    try {
      await (db as unknown as TenantDb).transaction((tx) => reconcilePair(tx as unknown as TenantConn, s, p.studentId, p.periodMonth, o));
      pairFailures.delete(key);
      n++;
    } catch (e) {
      // a lock timeout or a deadlock with a money movement: the pair stays queued, later (backoff), so a pair that keeps
      // failing never makes the worker spin; a money change of the student re-arms it at once (the trigger bumps due_at)
      const fails = (pairFailures.get(key) ?? 0) + 1;
      pairFailures.set(key, fails);
      const delay = LMS_TIMING.backoffSec[Math.min(fails, LMS_TIMING.backoffSec.length) - 1]!;
      await db.execute(sql`
        with q as (select student_id, period_month from lms_queue
          where student_id = ${p.studentId} and period_month = ${p.periodMonth}::date for update skip locked)
        update lms_queue t set due_at = now() + make_interval(secs => ${delay})
        from q where t.student_id = q.student_id and t.period_month = q.period_month`).catch(() => undefined);
      console.warn(JSON.stringify({ level: 'warn', msg: 'lms reconcile', studentId: p.studentId, month: p.periodMonth, retryInSec: delay, err: (e as Error).message.split('\n')[0] }));
    }
  }
  return n;
}

/** One (student, month), inside a transaction (see the file comment). */
export async function reconcilePair(tx: TenantConn, s: LmsSettingsRow, studentId: number, month: string, o: Pick<ReconcileOptions, 'offGraceSec'>): Promise<void> {
  // a busy student (a long money transaction) must not hold the worker: give up after 5 s, the pair stays queued
  await tx.execute(sql`set local lock_timeout = '5s'`);
  const locked = await lockStudents(tx, [studentId]);
  await tx.execute(sql`delete from lms_queue where student_id = ${studentId} and period_month = ${month}::date`);
  if (!locked.length || !s.enabled || s.instanceId == null) return;
  const scope = { environment: s.environment, instanceId: s.instanceId };

  const settled = await rows<Settled>(tx, sql`
    select i.id, i.group_id as "groupId", coalesce(g.grade_id, st.grade_id) as "gradeId", g.subject_id as "subjectId"
    from installments i join students st on st.id = i.student_id left join groups g on g.id = i.group_id
    where i.student_id = ${studentId} and i.period_month = ${month}::date and i.kind = 'monthly'
      and i.state in ('open', 'paid') and i.residual <= 0
    order by i.id`);
  // leases are judged on the database clock (the worker sets them with now())
  const locks = await tx.select({ row: lmsSubscriptions, leased: sql<boolean>`coalesce(${lmsSubscriptions.lockedUntil} > now(), false)` })
    .from(lmsSubscriptions)
    .where(sql`student_id = ${studentId} and period_month = ${month}::date and environment = ${scope.environment} and instance_id = ${scope.instanceId}`)
    .for('update');
  const existing = locks.map((x) => x.row);
  const leasedIds = new Set(locks.filter((x) => x.leased).map((x) => x.row.id));
  const leased = (r: Pick<SubscriptionRowDb, 'id'>): boolean => leasedIds.has(r.id);
  const grades = [...new Set(settled.map((x) => x.gradeId).filter((x): x is number => x != null))];
  const maps = grades.length ? await monthMappings(tx, scope, month, grades) : [];
  const canCreate = !!s.syncFromMonth && month >= s.syncFromMonth;

  // assignment: sticky rows first, then by slot
  const sticky = existing.filter(isSticky);
  const byRow = new Map<number, Settled[]>();
  const bySlot = new Map<string, { res: SlotResolution; items: Settled[] }>();
  for (const it of settled) {
    const res = resolveSlot(maps, it.gradeId, it.subjectId);
    const row = sticky.find((r) => it.groupId != null && r.sourceGroupIds.includes(it.groupId)) ?? sticky.find((r) => r.slotKey === res.slot);
    if (row) {
      byRow.set(row.id, [...(byRow.get(row.id) ?? []), it]);
      continue;
    }
    const plain = existing.find((r) => !isSticky(r) && r.slotKey === res.slot);
    if (plain) {
      byRow.set(plain.id, [...(byRow.get(plain.id) ?? []), it]);
      continue;
    }
    if (!canCreate) continue;
    const g = bySlot.get(res.slot) ?? { res, items: [] };
    g.items.push(it);
    bySlot.set(res.slot, g);
  }

  const groupsOf = (items: Settled[]) => [...new Set(items.map((x) => x.groupId).filter((x): x is number => x != null))];
  const grace = sql`now() + make_interval(secs => ${o.offGraceSec})`;

  for (const r of existing) {
    const items = byRow.get(r.id);
    const want = !!items?.length;
    const held = leased(r) || r.inDoubt;
    if (isSticky(r)) {
      const sources = want ? sql`source_group_ids = ${pgArray(groupsOf(items!))}::int[], source_installment_ids = ${pgArray(items!.map((x) => x.id))}::int[],` : sql``;
      if (want === r.desired) {
        if (want) await tx.execute(sql`update lms_subscriptions set ${sources} updated_at = now() where id = ${r.id}`);
        continue;
      }
      if (want) {
        // paid again
        if (!held && r.status === 'removing') {
          await tx.execute(sql`update lms_subscriptions set ${sources} desired = true, status = 'active', status_reason = ${r.adopted ? 'adopted' : null},
            next_attempt_at = null, updated_at = now() where id = ${r.id}`);
        } else {
          const next = held || r.status === 'suspended' || r.status === 'removed' || r.status === 'removing' ? sql`now()` : sql`null`;
          await tx.execute(sql`update lms_subscriptions set ${sources} desired = true, next_attempt_at = ${next}, updated_at = now() where id = ${r.id}`);
        }
      } else {
        // no longer settled
        if (!held && r.status === 'active') {
          await tx.execute(sql`update lms_subscriptions set desired = false, status = 'removing', next_attempt_at = ${grace}, updated_at = now() where id = ${r.id}`);
        } else {
          const next = held ? sql`now()` : r.status === 'conflict' || r.status === 'removing' ? grace : sql`null`;
          await tx.execute(sql`update lms_subscriptions set desired = false, next_attempt_at = ${next}, updated_at = now() where id = ${r.id}`);
        }
      }
      continue;
    }
    // an untouched row
    if (!want) {
      if (leased(r)) await tx.execute(sql`update lms_subscriptions set desired = false, updated_at = now() where id = ${r.id}`);
      else await tx.execute(sql`delete from lms_subscriptions where id = ${r.id}`);
      continue;
    }
    // items reached an untouched row through its slot: the first one's resolution is the row's
    await updateUntouched(tx, r, resolveSlot(maps, items![0]!.gradeId, items![0]!.subjectId), items!, groupsOf(items!));
  }

  for (const { res, items } of bySlot.values()) {
    const status: LmsSyncStatus = res.kind === 'mapped' ? 'pending' : res.kind === 'none' ? 'disabled' : 'no_mapping';
    const m = res.mapping;
    await tx.execute(sql`
      insert into lms_subscriptions (student_id, period_month, environment, instance_id, slot_key, grade_id, subject_id, mapping_id,
        lms_course_id, lms_group_id, course_name, lms_group_name, desired, status, status_reason, source_group_ids, source_installment_ids,
        next_attempt_at)
      values (${studentId}, ${month}::date, ${scope.environment}, ${scope.instanceId}, ${res.slot}, ${res.gradeId}::int, ${res.subjectId}::int,
        ${m?.id ?? null}::int, ${m?.courseId ?? null}::int, ${m?.groupId ?? null}::int, ${m?.courseName ?? null}, ${m?.groupName ?? null}, true,
        ${status}, ${res.kind === 'none' ? 'no_course' : null}, ${pgArray(groupsOf(items))}::int[], ${pgArray(items.map((x) => x.id))}::int[],
        ${status === 'pending' ? sql`now()` : sql`null`})
      on conflict (student_id, period_month, environment, instance_id, slot_key) do update set desired = true,
        source_group_ids = excluded.source_group_ids, source_installment_ids = excluded.source_installment_ids, updated_at = now()`);
  }
}

/** A desired row that never reached the LMS: sources, course snapshot, and its status derived from the slot. */
async function updateUntouched(tx: TenantConn, r: SubscriptionRowDb, res: SlotResolution, items: Settled[], groups: number[]): Promise<void> {
  const m = res.mapping;
  let status: LmsSyncStatus = r.status;
  let reason = r.statusReason ?? null;
  let next: 'now' | 'keep' | 'null' = 'keep';
  const skipped = r.status === 'disabled' && r.statusReason === 'skipped';
  if (!skipped) {
    if (res.kind === 'none') {
      status = 'disabled';
      reason = 'no_course';
      next = 'null';
    } else if (res.kind === 'nomap') {
      status = 'no_mapping';
      reason = null;
      next = 'null';
    } else {
      const retarget = !!m && (r.lmsCourseId !== m.courseId || r.lmsGroupId !== m.groupId || r.mappingId !== m.id);
      if (r.status === 'no_mapping' || r.status === 'disabled' || (r.status === 'failed' && retarget)) {
        status = 'pending';
        reason = null;
        next = 'now';
      } else if (r.status === 'pending' && !r.nextAttemptAt) {
        next = 'now';
      }
    }
  }
  const nextSql = next === 'now' ? sql`now()` : next === 'null' ? sql`null` : sql`next_attempt_at`;
  const attempts = status === 'pending' && r.status !== 'pending' ? sql`0` : sql`attempts`;
  await tx.execute(sql`
    update lms_subscriptions set desired = true, status = ${status}, status_reason = ${reason},
      source_group_ids = ${pgArray(groups)}::int[], source_installment_ids = ${pgArray(items.map((x) => x.id))}::int[],
      grade_id = ${res.gradeId}::int, subject_id = ${res.subjectId}::int,
      mapping_id = coalesce(${m?.id ?? null}::int, mapping_id), lms_course_id = coalesce(${m?.courseId ?? null}::int, lms_course_id),
      lms_group_id = case when ${m?.id ?? null}::int is null then lms_group_id else ${m?.groupId ?? null}::int end,
      course_name = coalesce(${m?.courseName ?? null}, course_name),
      lms_group_name = case when ${m?.id ?? null}::int is null then lms_group_name else ${m?.groupName ?? null} end,
      attempts = ${attempts}, next_attempt_at = ${nextSql}, updated_at = now()
    where id = ${r.id}`);
}
