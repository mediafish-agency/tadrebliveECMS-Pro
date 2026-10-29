/**
 * GET /api/students/cards?ids=|groupId= — what the student cards «بطاقة الطالب» print (pos.ts StudentCardsResponse): the
 * center's name, logo and phone, and per student the code (the QR and the barcode hold it), the names and the grade.
 * A group prints the students with an ACTIVE enrollment that has not ended — today's members AND those starting later
 * (cards are printed before a group's first session; the attendance sheet's rule `membersOn` would leave them out), in
 * Arabic name order; ids print in the order given
 * (unknown ids are left out). A teacher-limited user: their own groups only — another group is 404, and of the ids only
 * students with an open enrollment (active, waitlist or suspended) in one of their groups: a student who left their
 * groups is no longer theirs to print.
 */
import { sql } from 'drizzle-orm';
import { cairoToday, renderableLogo, type StudentCardData, type StudentCardsResponse } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { apiError } from '../../core/http/errors.js';
import { loadCenter, one, pgArray, rows } from '../billing/sql.js';

/** A group's card holders: an active enrollment not ended by `today` (a future start included; waitlist, suspended,
 *  finished and cancelled enrollments print no card). */
const cardHolders = (groupId: number, today: string) => sql`
  select e.student_id from enrollments e
  where e.group_id = ${groupId} and e.state = 'active' and (e.end_date is null or e.end_date >= ${today}::date)`;

export const groupNotFound = () => apiError(404, 'group_not_found', { ar: 'هذه المجموعة غير موجودة', en: 'Group not found' });

const CARD_COLS = sql`st.id, st.code, st.name_ar as "nameAr", st.name_en as "nameEn", coalesce(gr.short_ar, gr.name_ar) as grade`;

export async function studentCardsData(
  conn: TenantConn, q: { ids?: readonly number[]; groupId?: number }, teacherId: number | null,
): Promise<StudentCardsResponse> {
  const center = await loadCenter(conn);
  const head: Pick<StudentCardsResponse, 'center'> = {
    center: { nameAr: center.nameAr, nameEn: center.nameEn, logoUrl: renderableLogo(center.logoUrl), phone: center.phone },
  };

  if (q.groupId !== undefined) {
    const group = await one<{ id: number; name: string }>(conn, sql`
      select g.id, g.name from groups g where g.id = ${q.groupId} ${teacherId !== null ? sql`and g.teacher_id = ${teacherId}` : sql``}`);
    if (!group) throw groupNotFound();
    const students = await rows<StudentCardData>(conn, sql`
      select ${CARD_COLS} from students st left join grades gr on gr.id = st.grade_id
      where st.id in (${cardHolders(group.id, cairoToday())})
      order by st.name_ar, st.id`);
    return { ...head, group, students };
  }

  const ids = [...new Set(q.ids ?? [])];
  if (!ids.length) return { ...head, group: null, students: [] };
  const found = await rows<StudentCardData>(conn, sql`
    select ${CARD_COLS} from students st left join grades gr on gr.id = st.grade_id
    where st.id = any(${pgArray(ids)}::int[])
      ${teacherId !== null ? sql`and exists (select 1 from enrollments e join groups g on g.id = e.group_id
        where e.student_id = st.id and g.teacher_id = ${teacherId} and e.state in ('active', 'waitlist', 'suspended'))` : sql``}`);
  const byId = new Map(found.map((s) => [s.id, s]));
  return { ...head, group: null, students: ids.map((id) => byId.get(id)).filter((s): s is StudentCardData => !!s) };
}
