/**
 * Session generation from the group schedule. Idempotent: the unique (group_id, date, start_time)
 * index + ON CONFLICT DO NOTHING, one multi-row INSERT per call. starts_at is computed in SQL as
 * Cairo local time so Egypt's daylight saving time is handled.
 *
 * Generation only ever fills today and later: past days are history (a schedule change must not add
 * sessions the group never held). A slot that already has a session in any state — including a cancelled
 * one, or the cancelled placeholder a moved session leaves behind (session-hooks.ts) — is never re-created.
 */
import { sql } from 'drizzle-orm';
import { addDays, cairoToday, weekdayOf, type ScheduleSlot } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { onTenantWiped } from '../../core/tenancy/tenant-wiped.js';
import { apiError } from '../../core/http/errors.js';
import { maybeCtx } from '../../core/tenancy/tenant-context.js';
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

/** The group's schedule row; `lock` takes a share lock (waits for, then sees, a concurrent close or reshape). */
export async function loadGroupSchedule(conn: TenantConn, groupId: number, lock = false): Promise<GroupSchedule> {
  const g = await one<GroupSchedule>(conn, sql`
    select id, state, active, schedule, start_date as "startDate", end_date as "endDate", room_id as "roomId", teacher_id as "teacherId"
    from groups where id = ${groupId} ${lock ? sql`for share` : sql``}`);
  if (!g) throw apiError(404, 'group_not_found', { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' });
  return g;
}

/**
 * Generate the group's sessions between max(group start, today, from) and
 * min(group end, to ?? today + center horizon). Returns how many were created.
 */
export async function generateSessions(tx: TenantConn, groupId: number, range: { from?: string; to?: string } = {}): Promise<number> {
  const g = await loadGroupSchedule(tx, groupId, true);
  if (g.state !== 'active' || !g.active) {
    throw apiError(409, 'group_not_active', { ar: 'فعّل المجموعة أولًا لتوليد الحصص', en: 'Activate the group first to generate sessions' });
  }
  const center = await loadCenter(tx);
  // an offline operation may reach a day that has passed and was never generated: its own day counts as today
  const today = maybeCtx()?.offline?.date ?? cairoToday();
  const from = maxDate([g.startDate, today, range.from ?? today]);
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
 * One statement for all groups; optionally limited to one teacher's groups. Past dates are left as they are.
 * Only groups with a missing slot are share-locked (the usual call locks nothing): a group being closed or
 * reshaped right now is waited for and then skipped, so no session appears on a group that just closed.
 */
export async function ensureSessionsForDate(conn: TenantConn, date: string, teacherId: number | null = null): Promise<number> {
  if (date < cairoToday()) return 0;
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
      and not exists (
        select 1 from class_sessions x where x.group_id = g.id and x.date = ${date}::date and x.start_time = (s->>'start')::time)
    for share of g
    on conflict (group_id, date, start_time) do nothing
    returning id`);
  return created.length;
}

/** Centers whose sessions for today were generated by this process (once per center per Cairo day). */
const ensuredToday = new Map<number, string>();
// a reset center starts with no group: its first call of the day runs again (center-wipe.ts)
onTenantWiped('sessions-today', (t) => ensuredToday.delete(t.id));

/**
 * Today's sessions of every active group, generated once per center (`tenantId`) and Cairo day by this process (the menu
 * badges, the reception's student card): the first call of the day runs ensureSessionsForDate, the others return at once.
 * Best-effort: a failure is forgotten (the next call tries again) and never thrown — the caller's query still runs.
 */
export async function ensureTodayOnce(conn: TenantConn, tenantId: number, today: string = cairoToday()): Promise<void> {
  if (ensuredToday.get(tenantId) === today) return;
  ensuredToday.set(tenantId, today);
  try {
    await ensureSessionsForDate(conn, today);
  } catch {
    ensuredToday.delete(tenantId);
  }
}

/** Start of the note on the cancelled placeholder a moved session leaves on its schedule slot. */
/**
 * Stored marker (class_sessions.notes of the cancelled original of a moved session), matched with LIKE below: keep it
 * byte-identical. It is deliberately colloquial — rows already written carry it (docs/ARABIC-STYLE.md, «Never change»).
 */
export const MOVED_NOTE = 'الحصة اتنقلت';

/** 'HH:mm[:ss]' → «4:00 م» (the 12-hour clock with ص/م the app shows everywhere); anything else as is. */
export function arTime12(hhmm: string): string {
  const m = /^(\d{1,2}):(\d{2})/.exec(hhmm);
  if (!m) return hhmm;
  const h = Number(m[1]);
  return `${h % 12 || 12}:${m[2]} ${h < 12 ? 'ص' : 'م'}`;
}

export const movedNote = (date: string, start: string): string => `${MOVED_NOTE} ليوم ${date} الساعة ${arTime12(start)}`;

/**
 * Delete the group's not-yet-taken sessions from `from` on (schedule/date change, group closed), with the
 * placeholders of moved sessions: the future is rebuilt from the schedule. Sessions cancelled on purpose stay.
 */
export async function pruneFutureSessions(tx: TenantConn, groupId: number, from: string): Promise<number> {
  const deleted = await rows<{ id: number }>(tx, sql`
    delete from class_sessions s
    where s.group_id = ${groupId} and s.date >= ${from}::date
      and (s.state = 'scheduled' or (s.state = 'cancelled' and s.notes like ${`${MOVED_NOTE}%`}))
      and not exists (select 1 from attendance a where a.session_id = s.id)
      and not exists (select 1 from installments i where i.session_id = s.id and i.state <> 'cancelled')
    returning s.id`);
  return deleted.length;
}
