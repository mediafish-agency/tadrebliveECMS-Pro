/** SessionCard queries shared by the attendance screen and the dashboard. */
import { sql, type SQL } from 'drizzle-orm';
import type { Lang, SessionCard } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../billing/sql.js';

/** Teacher display name with title (alias t = teachers). */
export const teacherName = (lang: Lang): SQL => lang === 'en'
  ? sql`case t.title when 'mr' then 'Mr. ' when 'ms' then 'Ms. ' when 'dr' then 'Dr. ' else '' end || coalesce(t.name_en, t.name_ar)`
  : sql`case t.title when 'mr' then 'أ. ' when 'ms' then 'أ. ' when 'dr' then 'د. ' else '' end || t.name_ar`;

/** Subject name in the UI language (alias sub = subjects). */
export const subjectName = (lang: Lang): SQL => (lang === 'en' ? sql`coalesce(sub.name_en, sub.name_ar)` : sql`sub.name_ar`);

/** Restrict to one teacher's sessions (own group or substitute); null = everything. */
export const teacherFilter = (teacherId: number | null): SQL =>
  teacherId === null ? sql`true` : sql`(g.teacher_id = ${teacherId} or s.teacher_id = ${teacherId})`;

export interface SessionCardRow extends SessionCard {
  /** the subject in Arabic (the sheet's WhatsApp messages) */
  subjectAr: string | null;
  teacherId: number;
  topic: string | null;
  lessonNo: number | null;
  startsAt: Date | string;
}

/** Cards for sessions matching `where` (aliases: s = class_sessions, g = groups). One round trip. */
export function sessionCards(conn: TenantConn, where: SQL, lang: Lang): Promise<SessionCardRow[]> {
  return rows<SessionCardRow>(conn, sql`
    select s.id, s.group_id as "groupId", g.name as "groupName", ${subjectName(lang)} as subject, sub.name_ar as "subjectAr", ${teacherName(lang)} as teacher,
      r.name as room, s.date, to_char(s.start_time, 'HH24:MI') as "startTime", to_char(s.end_time, 'HH24:MI') as "endTime", s.state,
      (select count(*)::int from enrollments e
        where e.group_id = s.group_id and e.state = 'active' and e.start_date <= s.date and (e.end_date is null or e.end_date >= s.date)) as enrolled,
      coalesce(a.present, 0) as present, coalesce(a.absent, 0) as absent, coalesce(g.color, sub.color) as color,
      g.teacher_id as "teacherId", s.topic, s.lesson_no as "lessonNo",
      coalesce(s.starts_at, (s.date + s.start_time) at time zone 'Africa/Cairo') as "startsAt"
    from class_sessions s
    join groups g on g.id = s.group_id
    left join subjects sub on sub.id = g.subject_id
    left join teachers t on t.id = coalesce(s.teacher_id, g.teacher_id)
    left join rooms r on r.id = coalesce(s.room_id, g.room_id)
    left join lateral (
      select count(*) filter (where ma.status in ('present', 'late'))::int as present,
             -- an absent student who attended this lesson in another group is not absent (ecms_covered_by)
             count(*) filter (where ma.status = 'absent' and ecms_covered_by(ma.student_id, s.id) is null)::int as absent
      from attendance ma where ma.session_id = s.id
    ) a on true
    where ${where}
    order by s.date, s.start_time, g.name`);
}

/** Strip the internal columns off a card row. */
export function toCard(r: SessionCardRow): SessionCard {
  const { teacherId: _t, topic: _p, lessonNo: _l, startsAt: _s, subjectAr: _a, ...card } = r;
  return card;
}
