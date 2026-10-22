/**
 * Generic-engine hooks of `session` (class_sessions):
 * - a session belongs to its group for good (moving it to another group would hand its roster and
 *   charges to whoever edits it), and only the administration assigns a substitute teacher;
 * - moving a session (date / start time) off a schedule slot leaves a cancelled placeholder on that slot,
 *   so session generation never re-creates it; moving it back replaces the placeholder;
 * - cancelling or deleting a session cancels its per-session charges (paid parts go back to credit),
 *   restoring a cancelled one charges its attendance again.
 * All run inside the engine's write transaction (the row is already locked FOR UPDATE).
 */
import { sql } from 'drizzle-orm';
import { cairoToday, weekdayOf, type ScheduleSlot } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { maybeUser } from '../../core/tenancy/tenant-context.js';
import type { ModelHooks, Row, Values } from '../../registry/hooks.js';
import { one, rows } from '../billing/sql.js';
import { releaseSessionCharges, resettleSession } from '../attendance/settlement.js';
import { notify } from '../notifications/bus.js';
import { sessionChanged } from '../notifications/events.js';
import { portalPushEvent, portalSessionChange } from '../push/hooks.js';
import { movedNote } from './sessions.js';

interface StoredSession {
  id: number;
  groupId: number;
  /** the group's teacher (groups.teacher_id) */
  groupTeacherId: number;
  teacherId: number | null;
  date: string;
  startTime: string;
  endTime: string;
  state: string;
  roomId: number | null;
  kind: string;
}

const MSG = {
  groupLocked: { ar: 'لا يمكن نقل الحصة إلى مجموعة أخرى — أنشئ حصة جديدة في تلك المجموعة', en: 'A session cannot move to another group; create a new session in that group instead' },
  teacherLocked: { ar: 'تغيير مدرس الحصة متاح لإدارة المركز فقط', en: 'Only the administration can change the session teacher' },
  groupNotFound: { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' },
};

const empty = (v: unknown) => v === undefined || v === null || v === '';
const hhmm = (t: string): string => t.slice(0, 5);

function idOf(v: unknown): number | null {
  const raw = v && typeof v === 'object' ? (v as { id?: unknown }).id : v;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** Teacher record rule of the current user (null = not limited); safe outside a request. */
function teacherScope(): number | null {
  const u = maybeUser();
  if (!u || u.isOwner || !u.roles.includes('teacher')) return null;
  return u.teacherId ?? -1;
}

/** Stored row as it was before the update, per transaction (beforeUpdate → afterUpdate). */
const before = new WeakMap<object, Map<number, StoredSession>>();

function stash(tx: TenantConn, s: StoredSession): void {
  let m = before.get(tx);
  if (!m) before.set(tx, (m = new Map()));
  m.set(s.id, s);
}

function unstash(tx: TenantConn, id: number): StoredSession | undefined {
  const m = before.get(tx);
  const s = m?.get(id);
  m?.delete(id);
  return s;
}

function loadSession(tx: TenantConn, id: number): Promise<StoredSession | undefined> {
  return one<StoredSession>(tx, sql`
    select s.id, s.group_id as "groupId", g.teacher_id as "groupTeacherId", s.teacher_id as "teacherId", s.date,
      to_char(s.start_time, 'HH24:MI') as "startTime", to_char(s.end_time, 'HH24:MI') as "endTime", s.state, s.room_id as "roomId", s.kind
    from class_sessions s join groups g on g.id = s.group_id where s.id = ${id} for update of s`);
}

/**
 * A cancelled session with no attendance and no live charge on exactly this slot is only a placeholder
 * (a moved or cancelled session): make room for a real session there.
 */
async function clearPlaceholder(tx: TenantConn, groupId: number, date: string, start: string, exceptId: number | null): Promise<void> {
  await tx.execute(sql`
    delete from class_sessions s
    where s.group_id = ${groupId} and s.date = ${date}::date and s.start_time = ${start}::time and s.state = 'cancelled'
      and s.id <> ${exceptId ?? 0}
      and not exists (select 1 from attendance a where a.session_id = s.id)
      and not exists (select 1 from installments i where i.session_id = s.id and i.state <> 'cancelled')`);
}

/** The slot a session left is still on the group's schedule and generation could re-create it there. */
async function leftScheduleSlot(tx: TenantConn, old: StoredSession): Promise<boolean> {
  if (old.date < cairoToday()) return false; // generation never looks at past days
  const g = await one<{ schedule: ScheduleSlot[]; startDate: string; endDate: string | null }>(tx, sql`
    select schedule, start_date as "startDate", end_date as "endDate" from groups where id = ${old.groupId}`);
  if (!g || old.date < g.startDate || (g.endDate && old.date > g.endDate)) return false;
  const day = weekdayOf(old.date);
  return (g.schedule ?? []).some((s) => s.day === day && hhmm(s.start) === old.startTime);
}

async function sessionBeforeCreate(values: Values, tx: TenantConn): Promise<Values> {
  const groupId = idOf(values['groupId']);
  if (!groupId) return values; // required-field validation is the engine's job
  const g = await one<{ teacherId: number }>(tx, sql`select teacher_id as "teacherId" from groups where id = ${groupId}`);
  if (!g) return values; // invalid reference → the engine maps the FK error
  const scope = teacherScope();
  if (scope !== null && g.teacherId !== scope) throw apiError(404, 'group_not_found', MSG.groupNotFound);
  if (scope !== null && !empty(values['teacherId']) && idOf(values['teacherId']) !== scope) {
    throw apiError(403, 'session_teacher_locked', MSG.teacherLocked);
  }
  const v = { ...values };
  if (empty(v['teacherId'])) v['teacherId'] = g.teacherId; // same as generated sessions: the group's teacher
  if (typeof v['date'] === 'string' && typeof v['startTime'] === 'string') await clearPlaceholder(tx, groupId, v['date'], v['startTime'], null);
  return v;
}

async function sessionAfterCreate(row: Row, tx: TenantConn): Promise<void> {
  await tx.execute(sql`
    update class_sessions set starts_at = (date + start_time) at time zone 'Africa/Cairo' where id = ${row.id}`);
}

async function sessionBeforeUpdate(id: number, values: Values, tx: TenantConn): Promise<Values> {
  const cur = await loadSession(tx, id);
  if (!cur) return values;
  if ('groupId' in values && idOf(values['groupId']) !== cur.groupId) throw apiError(409, 'session_group_locked', MSG.groupLocked);
  if ('teacherId' in values && teacherScope() !== null && idOf(values['teacherId']) !== cur.teacherId) {
    throw apiError(403, 'session_teacher_locked', MSG.teacherLocked);
  }
  const date = typeof values['date'] === 'string' ? values['date'] : cur.date;
  const start = typeof values['startTime'] === 'string' ? hhmm(values['startTime']) : cur.startTime;
  if (date !== cur.date || start !== cur.startTime) await clearPlaceholder(tx, cur.groupId, date, start, id);
  if ('date' in values || 'startTime' in values || 'state' in values || 'teacherId' in values) stash(tx, cur);
  return values;
}

async function sessionAfterUpdate(row: Row, changed: Values, tx: TenantConn): Promise<void> {
  const old = unstash(tx, row.id);
  if (!old) return;
  const now = await loadSession(tx, row.id);
  if (!now) return;

  if (now.date !== old.date || now.startTime !== old.startTime) {
    await tx.execute(sql`
      update class_sessions set starts_at = (date + start_time) at time zone 'Africa/Cairo' where id = ${row.id}`);
    if (now.date !== old.date) {
      // attendance and its charges follow the session's date
      await tx.execute(sql`update attendance set session_date = ${now.date}::date where session_id = ${row.id}`);
      await tx.execute(sql`
        update installments set due_date = ${now.date}::date where session_id = ${row.id} and kind = 'session' and state <> 'cancelled'`);
    }
    if (await leftScheduleSlot(tx, old)) {
      await tx.execute(sql`
        insert into class_sessions (group_id, date, start_time, end_time, starts_at, room_id, teacher_id, kind, state, notes)
        values (${old.groupId}, ${old.date}::date, ${old.startTime}::time, ${old.endTime}::time,
          (${old.date}::date + ${old.startTime}::time) at time zone 'Africa/Cairo', ${old.roomId}::int, ${old.teacherId}::int,
          ${old.kind}, 'cancelled', ${movedNote(now.date, now.startTime)})
        on conflict (group_id, date, start_time) do nothing`);
    }
  }

  if ('state' in changed && now.state !== old.state) {
    if (now.state === 'cancelled') await releaseSessionCharges(tx, [row.id], 'session cancelled');
    else if (old.state === 'cancelled') await resettleSession(tx, row.id);
  }
  // moved / cancelled / another teacher: told to the teachers involved
  await notify(sessionChanged(old, now));
  // Phase 8 (P8-A3): cancelled / moved, to the followers of the group's members (a no-op unless the app's push is on)
  await portalPushEvent(tx, portalSessionChange(old, now));
}

async function sessionBeforeDelete(ids: number[], tx: TenantConn): Promise<void> {
  await releaseSessionCharges(tx, ids, 'session deleted');
}

export const sessionHooks: ModelHooks = {
  beforeCreate: sessionBeforeCreate,
  afterCreate: sessionAfterCreate,
  beforeUpdate: sessionBeforeUpdate,
  afterUpdate: sessionAfterUpdate,
  beforeDelete: sessionBeforeDelete,
};

/**
 * Group reassigned to another teacher: its upcoming, not-yet-taken sessions follow the group (the old
 * teacher loses access to them); substitutes assigned by the administration and past sessions stay.
 */
export async function reassignFutureSessions(tx: TenantConn, groupId: number, fromTeacher: number | null, toTeacher: number): Promise<number> {
  const moved = await rows<{ id: number }>(tx, sql`
    update class_sessions set teacher_id = ${toTeacher}
    where group_id = ${groupId} and state = 'scheduled' and date >= ${cairoToday()}::date
      and (teacher_id is null or teacher_id = ${fromTeacher}::int)
    returning id`);
  return moved.length;
}
