/**
 * PORTAL_ACCESS_RESOLVER (contracts.ts) — A7's: WHO SEES WHAT, computed LIVE on every request (nothing cached), for a
 * verified phone P (E.164, `portal_identities.phone_e164`):
 *
 *   linked = { students.guardian_phone = P }   when settings.allowGuardians   (via 'guardian')
 *          ∪ { students.phone = P }            when settings.allowStudents    (via 'student')
 *          ∪ { portal_contacts.phone_e164 = P }                               (via 'contact', the second guardians)
 *   minus portal_blocks (P, student), only students not archived (`students.active`) whose `status` ∈
 *   settings.allowedStatuses; ordered by student id. `students.whatsapp` is NEVER used (it has no index and it is not a
 *   number the center confirmed as the family's).
 *
 * Matching is exact on E.164: every write path stores students' phones normalized (the engine's `phone` coercion and the
 * import pipeline: normalizeEgMobile / normalizeEgPhone → `+20…`), the identity's phone is E.164 by its CHECK, contacts
 * and blocks by theirs. A guardian landline (allowed on the record) never equals a mobile, so it never signs in.
 *
 * ONE statement, every branch an index lookup (students_guardian_phone_idx, students_phone_idx,
 * portal_contacts_phone_idx), the students joined by primary key and the block an anti-join on
 * portal_blocks_phone_student_uq: no scan of `students`, whatever the center's size (test/portal/data/perf spec).
 * The guard asks studentIdsFor() on every @PortalApi() call (none → 401 portal_no_access), so a phone corrected on the
 * record, a removed contact, a block, a status change or a switched setting takes effect on the very next call.
 */
import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PORTAL_PHONE_RE, type PortalLinkKind } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import type { PortalAccessResolver, PortalSettingsRow } from '../contracts.js';

export interface PortalLink {
  studentId: number;
  via: PortalLinkKind;
}

/** The rule's settings (the portal_settings row, or a test's subset). */
export type AccessSettings = Pick<PortalSettingsRow, 'allowGuardians' | 'allowStudents' | 'allowedStatuses'>;

/** `via` precedence when one phone reaches a student several ways: guardian > student > contact. */
const VIA_RANK: Record<PortalLinkKind, number> = { guardian: 1, student: 2, contact: 3 };
const VIA_OF: Record<number, PortalLinkKind> = { 1: 'guardian', 2: 'student', 3: 'contact' };

/** The resolver's statement (exported for the query-plan spec). */
export function accessQuery(phoneE164: string, settings: AccessSettings): SQL {
  const branches: SQL[] = [];
  if (settings.allowGuardians) branches.push(sql`select s.id as student_id, ${sql.raw(String(VIA_RANK.guardian))} as rank from students s where s.guardian_phone = ${phoneE164}`);
  if (settings.allowStudents) branches.push(sql`select s.id as student_id, ${sql.raw(String(VIA_RANK.student))} as rank from students s where s.phone = ${phoneE164}`);
  branches.push(sql`select c.student_id, ${sql.raw(String(VIA_RANK.contact))} as rank from portal_contacts c where c.phone_e164 = ${phoneE164}`);
  return sql`
    select l.student_id as "studentId", min(l.rank)::int as rank
    from (${sql.join(branches, sql` union all `)}) l
    join students st on st.id = l.student_id
    where st.active and st.status = any(${pgArray(settings.allowedStatuses ?? [])}::text[])
      and not exists (select 1 from portal_blocks b where b.phone_e164 = ${phoneE164} and b.student_id = l.student_id)
    group by l.student_id
    order by l.student_id`;
}

@Injectable()
export class PortalAccessService implements PortalAccessResolver {
  async studentIdsFor(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<number[]> {
    return (await this.linksFor(conn, phoneE164, settings)).map((l) => l.studentId);
  }

  async linksFor(conn: TenantConn, phoneE164: string, settings: PortalSettingsRow): Promise<{ studentId: number; via: PortalLinkKind }[]> {
    return resolveLinks(conn, phoneE164, settings);
  }
}

/**
 * The rule itself. Nothing for anything but an E.164 Egyptian mobile (PORTAL_PHONE_RE: what an identity holds) or when
 * no status is allowed — no query then.
 */
export async function resolveLinks(conn: TenantConn, phoneE164: string, settings: AccessSettings): Promise<PortalLink[]> {
  if (!PORTAL_PHONE_RE.test(phoneE164 ?? '') || !settings.allowedStatuses?.length) return [];
  const r = await rows<{ studentId: number; rank: number }>(conn, accessQuery(phoneE164, settings));
  return r.map((x) => ({ studentId: x.studentId, via: VIA_OF[x.rank] ?? 'contact' }));
}
