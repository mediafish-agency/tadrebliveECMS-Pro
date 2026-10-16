/**
 * OWNER: C1. Which students a number belongs to — LIVE (the records' numbers now, nothing stored), BATCHED (every number
 * of a page in ONE statement) and INDEXED (each branch an index lookup: students_guardian_phone_idx, students_phone_idx,
 * students_whatsapp_idx, portal_contacts_phone_idx; the students joined by primary key) — the portal resolver's pattern
 * (portal/data/access.service.ts), with `students.whatsapp` too and WITHOUT the portal's settings / blocks / statuses:
 * staff see every student the number is on, an archived (or not active) one marked.
 *
 *   number ∈ students.guardian_phone → via `guardian`
 *          ∈ students.phone          → via `student`
 *          ∈ students.whatsapp       → via `whatsapp`
 *          ∈ portal_contacts         → via `contact` («رقم محمول إضافي»)
 *
 * One row per (number, student), the strongest `via` (that order); per number the active students first, then by `via`,
 * then by id; at most CHAT_LIMITS.matchesMax. A match is ChatMatch ONLY ({studentId, name, code, via, archived}): no
 * balance, no note, no other field of the record ever leaves here. Matching is exact on E.164: every write path stores
 * the students' numbers normalized (the engine's `phone` type, the import pipeline, the portal contacts' CHECK).
 */
import { sql } from 'drizzle-orm';
import { CHAT_LIMITS, type ChatMatch } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';

const E164 = /^\+[1-9]\d{6,14}$/;
const VIA_OF: Record<number, ChatMatch['via']> = { 1: 'guardian', 2: 'student', 3: 'whatsapp', 4: 'contact' };

interface MatchRow {
  phone: string;
  studentId: number;
  name: string;
  code: string;
  rank: number;
  archived: boolean;
}

/** The matches of every number given (see the file comment); a number without a student is absent from the map. */
export async function matchPhones(conn: TenantConn, phones: readonly string[]): Promise<Map<string, ChatMatch[]>> {
  const list = [...new Set(phones)].filter((p) => E164.test(p));
  const out = new Map<string, ChatMatch[]>();
  if (!list.length) return out;
  const arr = pgArray(list);
  const found = await rows<MatchRow>(conn, sql`
    select l.phone, s.id as "studentId", s.name_ar as name, s.code, min(l.rank)::int as rank, (not s.active or s.status <> 'active') as archived
    from (
      select s.guardian_phone as phone, s.id as sid, 1 as rank from students s where s.guardian_phone = any(${arr}::text[])
      union all select s.phone, s.id, 2 from students s where s.phone = any(${arr}::text[])
      union all select s.whatsapp, s.id, 3 from students s where s.whatsapp = any(${arr}::text[])
      union all select c.phone_e164, c.student_id, 4 from portal_contacts c where c.phone_e164 = any(${arr}::text[])
    ) l
    join students s on s.id = l.sid
    group by l.phone, s.id
    order by l.phone, (not s.active or s.status <> 'active'), min(l.rank), s.id`);
  for (const r of found) {
    const m = out.get(r.phone) ?? [];
    if (m.length >= CHAT_LIMITS.matchesMax) continue;
    m.push({ studentId: r.studentId, name: r.name, code: r.code, via: VIA_OF[r.rank] ?? 'contact', archived: r.archived });
    out.set(r.phone, m);
  }
  return out;
}

export interface StudentNumbers {
  id: number;
  name: string;
  /** the student's WhatsApp-capable numbers (E.164 mobiles), in the order a send prefers them */
  numbers: { phone: string; via: ChatMatch['via'] }[];
}

/**
 * A student's own numbers (guardian_phone, phone, whatsapp, the portal contacts): only E.164 MOBILES (a guardian's
 * landline never reaches WhatsApp), de-duplicated, in the order reminders choose (the guardian's first, then the
 * student's). Null for an unknown student.
 */
export async function studentNumbers(conn: TenantConn, studentId: number): Promise<StudentNumbers | null> {
  const s = (await rows<{ id: number; name: string; guardian: string | null; phone: string | null; whatsapp: string | null; contacts: string[] | null }>(conn, sql`
    select s.id, s.name_ar as name, s.guardian_phone as guardian, s.phone, s.whatsapp,
      (select array_agg(c.phone_e164 order by c.id) from portal_contacts c where c.student_id = s.id) as contacts
    from students s where s.id = ${studentId}`))[0];
  if (!s) return null;
  const mobile = (p: string | null | undefined): p is string => !!p && /^\+201[0125]\d{8}$/.test(p);
  const numbers: StudentNumbers['numbers'] = [];
  const add = (phone: string | null | undefined, via: ChatMatch['via']) => {
    if (mobile(phone) && !numbers.some((n) => n.phone === phone)) numbers.push({ phone, via });
  };
  add(s.guardian, 'guardian');
  add(s.phone, 'student');
  add(s.whatsapp, 'whatsapp');
  for (const c of s.contacts ?? []) add(c, 'contact');
  return { id: s.id, name: s.name, numbers };
}
