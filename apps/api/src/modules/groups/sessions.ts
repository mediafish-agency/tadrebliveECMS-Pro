/**
 * Session generation from the group schedule. Idempotent: the unique (group_id, date, start_time)
 * index + ON CONFLICT DO NOTHING, one multi-row INSERT per call. starts_at is computed in SQL as
 * Cairo local time so Egypt's daylight saving time is handled.
 */
import { sql } from 'drizzle-orm';
import { addDays, cairoToday, weekdayOf, type ScheduleSlot } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { maxDate } from '../billing/dates.js';
import { loadCenter, one, pgArray, rows } from '../billing/sql.js';
import { MAX_RANGE_DAYS, sessionOccurrences } from './schedule.js';

interface GroupSchedule {
  id: number;
  state: string;
  active: boolean;
  schedule: ScheduleSlot[];
  startDate: string;
  endDate: string | null;
  roomId: number | null;
  teacherId: number;
}

export async function loadGroupSchedule(conn: TenantConn, groupId: number): Promise<GroupSchedule> {
  const g = await one<GroupSchedule>(conn, sql`
    select id, state, active, schedule, start_date as "startDate", end_date as "endDate", room_id as "roomId", teacher_id as "teacherId"
    from groups where id = ${groupId}`);
  if (!g) throw apiError(404, 'group_not_found', { ar: 'المجموعة دي مش موجودة', en: 'Group not found' });
  return g;
}

/**
 * Generate the group's sessions between max(group start, from ?? today) and
 * min(group end, to ?? today + center horizon). Returns how many were created.
 */
export async function generateSessions(tx: TenantConn, groupId: number, range: { from?: string; to?: string } = {}): Promise<number> {
  const g = await loadGroupSchedule(tx, groupId);
  if (g.state !== 'active' || !g.active) {
    throw apiError(409, 'group_not_active', { ar: 'فعّل المجموعة الأول علشان نطلّع الحصص', en: 'Activate the group first to generate sessions' });
  }
  const center = await loadCenter(tx);
  const today = cairoToday();
  const from = maxDate([g.startDate, range.from ?? today]);
  let to = range.to ?? addDays(today, center.sessionHorizonDays);
  if (g.endDate && g.endDate < to) to = g.endDate;
  const cap = addDays(from, MAX_RANGE_DAYS);
  if (to > cap) to = cap;

  const occ = sessionOccurrences(g.schedule, from, to, center.holidays);
  if (!occ.length) return 0;
  const created = await rows<{ id: number }>(tx, sql`
    insert into class_sessions (group_id, date, start_time, end_time, starts_at, room_id, teacher_id)
    select ${groupId}, v.d, v.s, v.e, (v.d + v.s) at time zone 'Africa/Cairo', coalesce(v.r, ${g.roomId}::int), ${g.teacherId}::int
    from unnest(${pgArray(occ.map((o) => o.date))}::date[], ${pgArray(occ.map((o) => o.start))}::time[],
                ${pgArray(occ.map((o) => o.end))}::time[], ${pgArray(occ.map((o) => o.roomId))}::int[]) as v(d, s, e, r)
    on conflict (group_id, date, start_time) do nothing
    returning id`);
  return created.length;
}

/**
 * Make sure every active group meeting on `date` has its session row (attendance screen / dashboard).
 * One statement for all groups; optionally limited to one teacher's groups.
 */
export async function ensureSessionsForDate(conn: TenantConn, date: string, teacherId: number | null = null): Promise<number> {
  const created = await rows<{ id: number }>(conn, sql`
    insert into class_sessions (group_id, date, start_time, end_time, starts_at, room_id, teacher_id)
    select g.id, ${date}::date, (s->>'start')::time, (s->>'end')::time,
      (${date}::date + (s->>'start')::time) at time zone 'Africa/Cairo',
      coalesce(nullif(s->>'roomId', '')::int, g.room_id), g.teacher_id
    from groups g
    cross join lateral jsonb_array_elements(g.schedule) s
    where g.state = 'active' and g.active
      and (s->>'day')::int = ${weekdayOf(date)}
      and g.start_date <= ${date}::date and (g.end_date is null or g.end_date >= ${date}::date)
      and not exists (select 1 from center_settings c where c.id = 1 and ${date}::date = any(c.holidays))
      ${teacherId != null ? sql`and g.teacher_id = ${teacherId}` : sql``}
    on conflict (group_id, date, start_time) do nothing
    returning id`);
  return created.length;
}

/** Delete the group's not-yet-taken sessions from `from` on (schedule/date change, group closed). */
export async function pruneFutureSessions(tx: TenantConn, groupId: number, from: string): Promise<number> {
  const deleted = await rows<{ id: number }>(tx, sql`
    delete from class_sessions s
    where s.group_id = ${groupId} and s.date >= ${from}::date and s.state = 'scheduled'
      and not exists (select 1 from attendance a where a.session_id = s.id)
    returning s.id`);
  return deleted.length;
}
