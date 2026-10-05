/**
 * Notification producers' builders: each looks up the display names it needs by primary key and returns the event
 * (kind + params + link + audience + dedupe key), or null when there is nothing to tell. The web renders the text
 * from i18n keys `notif.k.<kind>.*` and these params:
 *   - names of people are L ({ar, en}); group names are plain text (one name per group); amounts / counts are numbers;
 *     dates 'YYYY-MM-DD', times 'HH:mm';
 *   - a coalesced summary (bus.ts) carries only { count } and links to /notifications.
 * Every builder returns null when notifications cannot be sent here (no center context, or inside an import).
 */
import { sql } from 'drizzle-orm';
import { MODELS, cairoToday, type L, type NotifParams } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { one, pgArray, rows } from '../billing/sql.js';
import { canNotify, notify } from './bus.js';
import type { NotifEvent } from './deliver.js';

/** Who hears about money: finance report readers and those who may void receipts (never teacher-limited users). */
export const MONEY_PERMS = ['report:finance', 'payment:void'] as const;
/** Who hears about group seats: those who enroll students or edit groups (plus the group's teacher). */
export const SEATS_PERMS = ['enrollment:create', 'group:update'] as const;

const TITLE_AR: Record<string, string> = { mr: 'أ. ', ms: 'أ. ', dr: 'د. ' };
const TITLE_EN: Record<string, string> = { mr: 'Mr. ', ms: 'Ms. ', dr: 'Dr. ' };

const personL = (nameAr: string, nameEn: string | null | undefined): L => ({ ar: nameAr, en: nameEn || nameAr });
const teacherL = (t: { title: string | null; nameAr: string; nameEn: string | null }): L => ({
  ar: `${TITLE_AR[t.title ?? ''] ?? ''}${t.nameAr}`,
  en: `${TITLE_EN[t.title ?? ''] ?? ''}${t.nameEn || t.nameAr}`,
});

/* ------------------------------------------------------------------ money */

interface PaymentRow {
  id: number;
  receiptNo: string;
  amount: number;
  method: string;
  studentId: number;
  nameAr: string;
  nameEn: string | null;
}

function loadPayment(conn: TenantConn, paymentId: number): Promise<PaymentRow | undefined> {
  return one<PaymentRow>(conn, sql`
    select p.id, p.receipt_no as "receiptNo", p.amount::float8 as amount, p.method, p.student_id as "studentId",
      st.name_ar as "nameAr", st.name_en as "nameEn"
    from payments p join students st on st.id = p.student_id where p.id = ${paymentId}`);
}

const paymentParams = (p: PaymentRow): NotifParams => ({
  paymentId: p.id, receiptNo: p.receiptNo, amount: p.amount, method: p.method, studentId: p.studentId, studentName: personL(p.nameAr, p.nameEn),
});

/** A payment was collected (never for an idempotent replay: the caller emits after the insert only). */
export async function paymentCollected(conn: TenantConn, paymentId: number, actorId: number | null): Promise<NotifEvent | null> {
  if (!canNotify()) return null;
  const p = await loadPayment(conn, paymentId);
  if (!p) return null;
  return {
    kind: 'payment.collected', params: paymentParams(p), link: `/m/payment/${p.id}`, ref: { paymentId: p.id, studentId: p.studentId },
    audience: { perms: MONEY_PERMS }, actorId,
  };
}

export async function paymentVoided(conn: TenantConn, paymentId: number, reason: string, actorId: number | null): Promise<NotifEvent | null> {
  if (!canNotify()) return null;
  const p = await loadPayment(conn, paymentId);
  if (!p) return null;
  return {
    kind: 'payment.voided', params: { ...paymentParams(p), reason }, link: `/m/payment/${p.id}`, ref: { paymentId: p.id, studentId: p.studentId },
    audience: { perms: MONEY_PERMS }, actorId,
  };
}

/* ------------------------------------------------------------------ attendance */

export interface SavedSession {
  id: number;
  groupId: number;
  groupTeacherId: number;
  teacherId: number | null;
}

/**
 * After a sheet was saved: the absences summary (absent marks NOT covered by the same lesson in another group,
 * ecms_covered_by) to `reminder:send` holders in scope and the session's teachers, once per session; and one
 * «guest joined» per confirmed guest who attended, to the session's teachers (never the guest's own group).
 */
export async function attendanceSaved(
  conn: TenantConn, s: SavedSession, guestsConfirmed: readonly number[], actorId: number | null,
): Promise<NotifEvent[]> {
  if (!canNotify()) return [];
  const head = await one<{ groupName: string; date: string; startTime: string; absent: number }>(conn, sql`
    select g.name as "groupName", x.date, to_char(x.start_time, 'HH24:MI') as "startTime",
      (select count(*)::int from attendance a
        where a.session_id = x.id and a.status = 'absent' and ecms_covered_by(a.student_id, x.id) is null) as absent
    from class_sessions x join groups g on g.id = x.group_id where x.id = ${s.id}`);
  if (!head) return [];
  const teachers = [s.groupTeacherId, s.teacherId];
  const scope = { sessionId: s.id, groupId: s.groupId };
  const base = { sessionId: s.id, groupId: s.groupId, groupName: head.groupName, date: head.date, startTime: head.startTime };
  const out: NotifEvent[] = [];
  if (head.absent > 0) {
    out.push({
      kind: 'attendance.absences', params: { ...base, count: head.absent }, link: `/attendance/${s.id}`, ref: { sessionId: s.id, groupId: s.groupId },
      audience: { perms: ['reminder:send'], teacherIds: teachers, scope }, dedupeKey: `absences:${s.id}`, actorId,
    });
  }
  if (guestsConfirmed.length) {
    const guests = await rows<{ id: number; nameAr: string; nameEn: string | null }>(conn, sql`
      select st.id, st.name_ar as "nameAr", st.name_en as "nameEn"
      from attendance a join students st on st.id = a.student_id
      where a.session_id = ${s.id} and a.student_id = any(${pgArray(guestsConfirmed)}::int[]) and a.status in ('present', 'late')
        and not exists (select 1 from enrollments e where e.group_id = ${s.groupId} and e.student_id = a.student_id and e.state = 'active'
          and e.start_date <= a.session_date and (e.end_date is null or e.end_date >= a.session_date))
      order by st.id`);
    for (const g of guests) {
      out.push({
        kind: 'attendance.guest_joined', params: { ...base, studentId: g.id, studentName: personL(g.nameAr, g.nameEn) },
        link: `/attendance/${s.id}`, ref: { sessionId: s.id, studentId: g.id },
        audience: { teacherIds: teachers, scope }, dedupeKey: `guest:${s.id}:${g.id}`, actorId,
      });
    }
  }
  return out;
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
 * teacher involved (the group's, the session's before and after).
 */
export async function sessionChanged(conn: TenantConn, old: SessionSnapshot, now: SessionSnapshot): Promise<NotifEvent[]> {
  if (!canNotify()) return [];
  const cancelled = now.state === 'cancelled' && old.state !== 'cancelled';
  const moved = !cancelled && now.state !== 'cancelled' && (now.date !== old.date || now.startTime !== old.startTime);
  const substitute = (now.teacherId ?? null) !== (old.teacherId ?? null);
  if (!cancelled && !moved && !substitute) return [];
  const teacherIds = [now.groupTeacherId, old.teacherId, now.teacherId];
  const [group, teachers] = await Promise.all([
    one<{ name: string }>(conn, sql`select name from groups where id = ${now.groupId}`),
    substitute
      ? rows<{ id: number; title: string | null; nameAr: string; nameEn: string | null }>(conn, sql`
          select id, title, name_ar as "nameAr", name_en as "nameEn" from teachers
          where id = any(${pgArray([old.teacherId, now.teacherId].filter((x): x is number => x != null))}::int[])`)
      : Promise.resolve([]),
  ]);
  const base = { sessionId: now.id, groupId: now.groupId, groupName: group?.name ?? '', date: now.date, startTime: now.startTime };
  const audience = { teacherIds, scope: { sessionId: now.id, groupId: now.groupId, teacherIds } };
  const ref = { sessionId: now.id, groupId: now.groupId };
  const out: NotifEvent[] = [];
  if (cancelled) out.push({ kind: 'session.cancelled', params: base, link: `/m/group/${now.groupId}`, ref, audience });
  if (moved) {
    out.push({ kind: 'session.moved', params: { ...base, fromDate: old.date, fromTime: old.startTime }, link: `/attendance/${now.id}`, ref, audience });
  }
  if (substitute) {
    const name = (id: number | null) => {
      const t = id == null ? undefined : teachers.find((x) => x.id === id);
      return t ? teacherL(t) : null;
    };
    out.push({
      kind: 'session.substitute', params: { ...base, teacherName: name(now.teacherId), previousTeacherName: name(old.teacherId) },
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
  tx: TenantConn, group: CapacityGroup, seatsBefore: number, seatsAfter: number, waitlisted: number,
): Promise<void> {
  if (!canNotify()) return;
  const crossed = capacityCrossings(group.capacity, seatsBefore, seatsAfter, waitlisted);
  if (!crossed.length) return;
  let waiting = 0;
  if (crossed.includes('waitlist')) {
    const w = await one<{ n: number }>(tx, sql`select count(*)::int as n from enrollments where group_id = ${group.id} and state = 'waitlist'`);
    waiting = w?.n ?? waitlisted;
  }
  const day = cairoToday();
  const base = { groupId: group.id, groupName: group.name, capacity: group.capacity };
  const params: Record<CapacityCrossing, NotifParams> = {
    full: { ...base, active: group.capacity - seatsAfter },
    low: { ...base, seats: seatsAfter },
    waitlist: { ...base, waitlisted, waiting },
  };
  await notify(crossed.map((c): NotifEvent => ({
    kind: SEAT_KIND[c], params: params[c], link: `/m/group/${group.id}`, ref: { groupId: group.id },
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
