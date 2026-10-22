/**
 * POST /api/kiosk/check-in — the self check-in device «جهاز الحضور الذاتي»: the exact code (a scan; normalizeScanText
 * undoes the Arabic layout), then the student's own groups' sessions today (members only: guests never check in at
 * the door), the one pickKioskSession chooses, and the reception's check-in on it (checkInLocked: the `checkIn` write,
 * the server's late rule, settlement; never `done`). The answer is the whitelist of KioskCheckInResult only.
 */
import { HttpException } from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { cairoToday, firstNameAr, normalizeScanText, type AttendanceStatus, type KioskCheckInResult } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { checkInLocked, lockSession } from '../attendance/attendance.service.js';
import { loadCenter, one, rows } from '../billing/sql.js';
import { membersOn } from '../marks/roster.js';
import { portalPushEvent } from '../push/hooks.js';
import { pickKioskSession, type KioskSessionOption } from './kiosk-session.js';

interface KioskSessionRow extends KioskSessionOption {
  groupName: string;
  subject: string | null;
  startTime: string;
}

/**
 * The whitelist (KioskCheckInResult): built field by field, nothing else of the student or the session leaves. An
 * excused student is never greeted as checked in: nothing was recorded, the desk decides (`excused`).
 */
function greet(nameAr: string, s: Pick<KioskSessionRow, 'groupName' | 'subject' | 'startTime'>, result: 'checked_in' | 'already', status: AttendanceStatus): KioskCheckInResult {
  if (status === 'excused') return { ok: false, reason: 'excused' };
  return {
    ok: true, result, firstName: firstNameAr(nameAr), groupName: s.groupName, subject: s.subject, startTime: s.startTime,
    status: status === 'late' ? 'late' : 'present',
  };
}

export async function kioskCheckIn(tx: TenantConn, rawCode: string, userId: number | null, now: Date = new Date()): Promise<KioskCheckInResult> {
  const code = normalizeScanText(rawCode);
  if (!code) return { ok: false, reason: 'not_found' };
  const st = await one<{ id: number; nameAr: string; status: string; active: boolean }>(tx, sql`
    select id, name_ar as "nameAr", status, active from students
    where lower(code) = lower(${code}) order by (code = ${code}) desc, id limit 1`);
  if (!st) return { ok: false, reason: 'not_found' };
  if (!st.active || st.status !== 'active') return { ok: false, reason: 'inactive' };

  const today = cairoToday(now);
  const [center, list] = await Promise.all([
    loadCenter(tx),
    rows<KioskSessionRow>(tx, sql`
      select x.id as "sessionId", coalesce(x.starts_at, (x.date + x.start_time) at time zone 'Africa/Cairo') as "startsAt",
        (x.date + x.end_time) at time zone 'Africa/Cairo' as "endsAt", x.state, a.status,
        g.name as "groupName", sub.name_ar as subject, to_char(x.start_time, 'HH24:MI') as "startTime"
      from class_sessions x join groups g on g.id = x.group_id
      left join subjects sub on sub.id = g.subject_id
      left join attendance a on a.session_id = x.id and a.student_id = ${st.id}
      where x.date = ${today}::date and x.state <> 'cancelled' and ${st.id} in (${membersOn(sql`x.group_id`, sql`x.date`)})`),
  ]);
  const pick = pickKioskSession(list.map((r) => ({ ...r, startsAt: new Date(r.startsAt), endsAt: new Date(r.endsAt) })), now, center.selfCheckinBeforeMin);
  if (pick.kind === 'none') return { ok: false, reason: 'no_session_now' };
  if (pick.kind === 'already') return greet(st.nameAr, pick.session, 'already', pick.session.status!);

  try {
    const s = await lockSession(tx, pick.session.sessionId, null);
    const r = await checkInLocked(tx, s, { studentId: st.id }, userId, now);
    // Phase 8 (P8-A3): the portal's `attendance.arrived` (the guardian's switch, off by default; a no-op unless the app's push is on)
    if (r.result === 'checked_in') await portalPushEvent(tx, { kind: 'attendance.arrived', studentIds: [st.id], params: { sessionId: s.id, groupId: s.groupId, date: s.date, at: now.toISOString() }, key: `attendance.arrived:${s.id}` });
    return greet(st.nameAr, pick.session, r.result === 'checked_in' ? 'checked_in' : 'already', r.status);
  } catch (e) {
    // the session was cancelled, or the student left the group, since the choice: no session for them now (the guards
    // are the only 4xx of this endpoint). Thrown before any write: the transaction is untouched.
    if (e instanceof HttpException) return { ok: false, reason: 'no_session_now' };
    throw e;
  }
}
