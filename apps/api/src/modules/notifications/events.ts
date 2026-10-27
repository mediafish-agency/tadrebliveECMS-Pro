/**
 * Notification producers' builders: each returns the event (kind + params + link + audience + dedupe key) from what
 * the producer already loaded, or null when there is nothing to tell. Display names the producer does not have are
 * NOT read separately: `paramsSql` folds them (a primary-key subquery) into the delivery statement itself. The web
 * renders the text from i18n keys `notif.k.<kind>.*` and these params:
 *   - names of people are L ({ar, en}); group names are plain text (one name per group); amounts / counts are numbers;
 *     dates 'YYYY-MM-DD', times 'HH:mm';
 *   - a summary (coalesced in a transaction, or one per user per sweep run) carries only { count } and links to a list.
 * Every builder returns null when notifications cannot be sent here (no center context, or inside an import).
 */
import { sql, type SQL } from 'drizzle-orm';
import { MODELS, cairoToday, type L, type NotifParams } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { one } from '../billing/sql.js';
import { canNotify, notify } from './bus.js';
import type { NotifEvent } from './deliver.js';

/** Who hears about money: finance report readers and those who may void receipts (never teacher-limited users). */
export const MONEY_PERMS = ['report:finance', 'payment:void'] as const;
/** Who hears about group seats: those who enroll students or edit groups (plus the group's teacher). */
export const SEATS_PERMS = ['enrollment:create', 'group:update'] as const;

/** A person's name as L, in SQL (alias with name_ar / name_en). */
export const personSql = (alias: string): SQL =>
  sql.raw(`jsonb_build_object('ar', ${alias}.name_ar, 'en', coalesce(nullif(${alias}.name_en, ''), ${alias}.name_ar))`);

/** A teacher's name with title as L, in SQL (alias of teachers) — same form as the session cards. */
export const teacherSql = (alias: string): SQL => sql.raw(`jsonb_build_object(
  'ar', case ${alias}.title when 'mr' then 'أ. ' when 'ms' then 'أ. ' when 'dr' then 'د. ' else '' end || ${alias}.name_ar,
  'en', case ${alias}.title when 'mr' then 'Mr. ' when 'ms' then 'Ms. ' when 'dr' then 'Dr. ' else '' end
    || coalesce(nullif(${alias}.name_en, ''), ${alias}.name_ar))`);

/* ------------------------------------------------------------------ money */

export interface PaymentFacts {
  paymentId: number;
  receiptNo: string;
  amount: number;
  studentId: number;
  method?: string;
}

/** The student's name (and the method when not given), read inside the delivery statement. */
const paymentSql = (p: PaymentFacts): SQL => sql`(
  select jsonb_build_object('studentName', ${personSql('st')}, 'method', p.method)
  from payments p join students st on st.id = p.student_id where p.id = ${p.paymentId})`;

const paymentParams = (p: PaymentFacts): NotifParams => ({
  paymentId: p.paymentId, receiptNo: p.receiptNo, amount: p.amount, studentId: p.studentId, ...(p.method ? { method: p.method } : {}),
});

/** A payment was collected (never for an idempotent replay: the caller emits after the insert only). */
export function paymentCollected(p: PaymentFacts, actorId: number | null): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'payment.collected', params: paymentParams(p), paramsSql: paymentSql(p), link: `/m/payment/${p.paymentId}`,
    ref: { paymentId: p.paymentId, studentId: p.studentId }, audience: { perms: MONEY_PERMS }, actorId,
  };
}

export function paymentVoided(p: PaymentFacts, reason: string, actorId: number | null): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'payment.voided', params: { ...paymentParams(p), reason }, paramsSql: paymentSql(p), link: `/m/payment/${p.paymentId}`,
    ref: { paymentId: p.paymentId, studentId: p.studentId }, audience: { perms: MONEY_PERMS }, actorId,
  };
}

export interface RefundFacts {
  refundId: number;
  refundNo: string;
  amount: number;
  studentId: number;
  method: string;
}

/** The student's name, read inside the delivery statement. */
const refundSql = (r: RefundFacts): SQL => sql`(
  select jsonb_build_object('studentName', ${personSql('st')})
  from refunds x join students st on st.id = x.student_id where x.id = ${r.refundId})`;

const refundParams = (r: RefundFacts): NotifParams => ({
  refundId: r.refundId, refundNo: r.refundNo, amount: r.amount, studentId: r.studentId, method: r.method,
});

/** Money was paid back to a student («استرداد»; never for an idempotent replay: emitted after the insert only). */
export function paymentRefunded(r: RefundFacts, withdrawnGroups: number, actorId: number | null): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'payment.refunded', params: { ...refundParams(r), withdrawnGroups }, paramsSql: refundSql(r), link: `/m/refund/${r.refundId}`,
    ref: { refundId: r.refundId, studentId: r.studentId }, audience: { perms: MONEY_PERMS }, actorId,
  };
}

/** A refund was cancelled («إلغاء الاسترداد»): its money is the student's credit again. */
export function paymentRefundVoided(r: RefundFacts, reason: string, actorId: number | null): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'payment.refund_voided', params: { ...refundParams(r), reason }, paramsSql: refundSql(r), link: `/m/refund/${r.refundId}`,
    ref: { refundId: r.refundId, studentId: r.studentId }, audience: { perms: MONEY_PERMS }, actorId,
  };
}

/* ------------------------------------------------------------------ attendance */

export interface SavedSession {
  id: number;
  groupId: number;
  groupTeacherId: number;
  teacherId: number | null;
  date: string;
}

/** The session's group name and start time, read inside the delivery statement. */
const sessionSql = (sessionId: number, extra: SQL = sql`'{}'::jsonb`): SQL => sql`(
  select jsonb_build_object('groupName', g.name, 'startTime', to_char(x.start_time, 'HH24:MI')) || ${extra}
  from class_sessions x join groups g on g.id = x.group_id where x.id = ${sessionId})`;

/**
 * Confirmed NEW guests who attended a saved sheet (a student of another group joined this session): one per guest,
 * to the session's teachers, never naming the guest's own group. The absences summary is not sent here: it comes
 * once the session is over (digests.ts), when the sheet is final.
 */
export function guestsJoined(s: SavedSession, guestIds: readonly number[], actorId: number | null): NotifEvent[] {
  if (!guestIds.length || !canNotify()) return [];
  const teachers = [s.groupTeacherId, s.teacherId];
  return guestIds.map((studentId): NotifEvent => ({
    kind: 'attendance.guest_joined', params: { sessionId: s.id, groupId: s.groupId, date: s.date, studentId },
    paramsSql: sessionSql(s.id, sql`(select jsonb_build_object('studentName', ${personSql('st')}) from students st where st.id = ${studentId})`),
    link: `/attendance/${s.id}`, ref: { sessionId: s.id, studentId },
    audience: { teacherIds: teachers, scope: { sessionId: s.id, groupId: s.groupId } }, dedupeKey: `guest:${s.id}:${studentId}`, actorId,
  }));
}

/* ------------------------------------------------------------------ sessions */

export interface SessionSnapshot {
  id: number;
  groupId: number;
  groupTeacherId: number;
  teacherId: number | null;
  date: string;
  startTime: string;
  state: string;
}

/**
 * A session edit (engine afterUpdate): moved (date / start), cancelled, or given another teacher — told to every
 * teacher involved (the group's, the session's before and after). Names are read inside the delivery statement.
 */
export function sessionChanged(old: SessionSnapshot, now: SessionSnapshot): NotifEvent[] {
  if (!canNotify()) return [];
  const cancelled = now.state === 'cancelled' && old.state !== 'cancelled';
  const moved = !cancelled && now.state !== 'cancelled' && (now.date !== old.date || now.startTime !== old.startTime);
  const substitute = (now.teacherId ?? null) !== (old.teacherId ?? null);
  if (!cancelled && !moved && !substitute) return [];
  const teacherIds = [now.groupTeacherId, old.teacherId, now.teacherId];
  const groupSql = sql`(select jsonb_build_object('groupName', g.name) from groups g where g.id = ${now.groupId})`;
  const base = { sessionId: now.id, groupId: now.groupId, date: now.date, startTime: now.startTime };
  const audience = { teacherIds, scope: { sessionId: now.id, groupId: now.groupId, teacherIds } };
  const ref = { sessionId: now.id, groupId: now.groupId };
  const out: NotifEvent[] = [];
  if (cancelled) out.push({ kind: 'session.cancelled', params: base, paramsSql: groupSql, link: `/m/group/${now.groupId}`, ref, audience });
  if (moved) {
    out.push({
      kind: 'session.moved', params: { ...base, fromDate: old.date, fromTime: old.startTime }, paramsSql: groupSql,
      link: `/attendance/${now.id}`, ref, audience,
    });
  }
  if (substitute) {
    const teacher = (id: number | null) => (id == null ? sql`'null'::jsonb` : sql`(select ${teacherSql('t')} from teachers t where t.id = ${id})`);
    out.push({
      kind: 'session.substitute', params: base,
      paramsSql: sql`${groupSql} || jsonb_build_object('teacherName', coalesce(${teacher(now.teacherId)}, 'null'::jsonb),
        'previousTeacherName', coalesce(${teacher(old.teacherId)}, 'null'::jsonb))`,
      link: `/attendance/${now.id}`, ref, audience,
    });
  }
  return out;
}

/* ------------------------------------------------------------------ group seats */

export interface CapacityGroup {
  id: number;
  name: string;
  capacity: number;
  teacherId: number | null;
}

export type CapacityCrossing = 'full' | 'low' | 'waitlist';

/** Seats left at or under which a group has «few seats»: max(2, ceil(10 % of the capacity)). */
export const lowSeatsThreshold = (capacity: number): number => Math.max(2, Math.ceil(capacity * 0.1));

/** Thresholds crossed by going from `before` to `after` free seats (+ students put on the waitlist). */
export function capacityCrossings(capacity: number, before: number, after: number, waitlisted: number): CapacityCrossing[] {
  const out: CapacityCrossing[] = [];
  const low = lowSeatsThreshold(capacity);
  if (before > 0 && after <= 0) out.push('full');
  else if (before > low && after > 0 && after <= low) out.push('low');
  if (waitlisted > 0) out.push('waitlist');
  return out;
}

const SEAT_KIND = { full: 'group.full', low: 'group.low_seats', waitlist: 'group.waitlist' } as const;

/**
 * Seats of a group changed: a notification only when a threshold is crossed (full, few seats left, someone put on
 * the waitlist), at most once per group, kind and Cairo day. To `enrollment:create` / `group:update` holders in scope
 * and the group's teacher.
 */
export async function noteCapacity(
  _tx: TenantConn, group: CapacityGroup, seatsBefore: number, seatsAfter: number, waitlisted: number,
): Promise<void> {
  if (!canNotify()) return;
  const crossed = capacityCrossings(group.capacity, seatsBefore, seatsAfter, waitlisted);
  if (!crossed.length) return;
  const day = cairoToday();
  const base = { groupId: group.id, groupName: group.name, capacity: group.capacity };
  const params: Record<CapacityCrossing, NotifParams> = {
    full: { ...base, active: group.capacity - seatsAfter },
    low: { ...base, seats: seatsAfter },
    waitlist: { ...base, waitlisted },
  };
  // the whole waitlist is counted inside the delivery statement (no read of its own)
  const waitingSql = sql`(select jsonb_build_object('waiting', count(*)::int) from enrollments where group_id = ${group.id} and state = 'waitlist')`;
  await notify(crossed.map((c): NotifEvent => ({
    kind: SEAT_KIND[c], params: params[c], ...(c === 'waitlist' ? { paramsSql: waitingSql } : {}), link: `/m/group/${group.id}`, ref: { groupId: group.id },
    audience: { perms: SEATS_PERMS, teacherIds: [group.teacherId], scope: { groupId: group.id } },
    dedupeKey: `seats:${group.id}:${day}:${c}`,
  })));
}

/**
 * Seats after one enrollment was created (engine / import: active or on the waitlist) or became active (waitlist
 * promotion, reactivation).
 */
export async function noteEnrollmentCapacity(tx: TenantConn, enrollmentId: number, how: 'created' | 'activated'): Promise<void> {
  if (!canNotify()) return;
  const e = await one<CapacityGroup & { state: string; active: number }>(tx, sql`
    select g.id, g.name, g.capacity, g.teacher_id as "teacherId", e.state,
      (select count(*)::int from enrollments x where x.group_id = g.id and x.state = 'active') as active
    from enrollments e join groups g on g.id = e.group_id where e.id = ${enrollmentId}`);
  if (!e) return;
  const after = e.capacity - e.active;
  const tookSeat = e.state === 'active';
  await noteCapacity(tx, e, tookSeat ? after + 1 : after, after, how === 'created' && e.state === 'waitlist' ? 1 : 0);
}

/* ------------------------------------------------------------------ system & account */

export interface ImportSummary {
  model: string;
  fileName: string;
  created: number;
  updated: number;
  skipped: number;
  failed: number;
  importJobId?: number | null;
  /** an exception ended the run (code / message for the log, not for display) */
  error?: string | null;
}

const modelLabel = (model: string): L => MODELS[model]?.label.many ?? { ar: model, en: model };

/** The import finished (`import.done`, also partial) or failed (nothing written, or an error): told to its runner only. */
export function importFinished(runnerId: number | null, s: ImportSummary): NotifEvent | null {
  if (runnerId == null || !canNotify()) return null;
  const failed = !!s.error || (s.created + s.updated === 0 && s.failed > 0);
  return {
    kind: failed ? 'import.failed' : 'import.done',
    params: {
      model: s.model, modelLabel: modelLabel(s.model), fileName: s.fileName, created: s.created, updated: s.updated, skipped: s.skipped,
      failed: s.failed, importJobId: s.importJobId ?? null,
    },
    link: failed ? `/m/${s.model}/import` : `/m/${s.model}`, ref: { model: s.model, importJobId: s.importJobId ?? null },
    audience: { userIds: [runnerId], excludeActor: false }, actorId: runnerId,
  };
}

export function userCreated(user: { id: number; name: string; login: string }): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'user.created', params: { userId: user.id, userName: user.name, login: user.login }, link: `/m/user/${user.id}`,
    ref: { userId: user.id }, audience: { perms: ['users:manage'] },
  };
}

/** «الصورة الشخصية»: a staff user's photo became visible in the portal (people.ts) — the admins see it and can remove it. */
export function userPortalPhoto(user: { id: number; name: string }): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'user.portal_photo', params: { userId: user.id, userName: user.name }, link: '/settings/center/users',
    ref: { userId: user.id }, audience: { perms: ['users:manage'] },
  };
}

/** The user's roles changed (by someone else): the new role names. */
export function rolesChanged(userId: number, roles: readonly { nameAr: string; nameEn: string | null }[]): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'account.roles_changed',
    params: { roles: { ar: roles.map((r) => r.nameAr).join('، '), en: roles.map((r) => r.nameEn || r.nameAr).join(', ') } },
    link: null, ref: { userId }, audience: { userIds: [userId] },
  };
}

/** The user's password was reset (always told, also when the actor reset their own). */
export function passwordReset(userId: number): NotifEvent | null {
  if (!canNotify()) return null;
  return { kind: 'account.password_reset', params: {}, link: null, ref: { userId }, audience: { userIds: [userId], excludeActor: false } };
}

/* ------------------------------------------------------------------ «الكتب والمذكرات» (inventory.ts) */

/**
 * `stock.low`: an item's available stock fell to its reorder level (inventory/stock.ts lowStockAfter: once, until it
 * rises above it again: the flag is written in the same transaction, so a rolled-back change tells nobody). To the
 * stock:manage holders and the owner, never a teacher-limited user — the one who caused it too.
 */
export function stockLow(p: { itemId: number; itemName: string; available: number; reorderLevel: number }): NotifEvent | null {
  if (!canNotify()) return null;
  return {
    kind: 'stock.low', params: { itemId: p.itemId, itemName: p.itemName, available: p.available, reorderLevel: p.reorderLevel },
    link: `/m/inv-item/${p.itemId}`, ref: { itemId: p.itemId },
    audience: { perms: ['stock:manage'], excludeTeacherLimited: true, excludeActor: false }, actorId: null,
  };
}
