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
 *
 * Phase 9 «التعلّم» (L-A2; docs/PHASE9-LMS-PLAN.md §3.3, D4, D5): scopesFor() gives BOTH scopes of an identity —
 *   via        follow (every existing portal route)      study (lessons, quizzes; the learner API)
 *   guardian   while allow_guardians                      while allow_guardians AND lrn_settings.guardians_can_study
 *   contact    yes                                        while guardians_can_study
 *   student    while allow_students                       while allow_students OR student_sign_in ∈ {phone, phone_code}
 *   code       never                                      while student_sign_in ∈ {code, phone_code} (its own student)
 * — the portal's allowed_statuses for the follow scope, learning's for the study scope, archived students never,
 * portal_blocks on every phone via. Only while «التعلّم» is OPEN for the center (`learning` given); otherwise the follow
 * scope is EXACTLY linksFor's (the same statement) and nothing studies, so a center without learning sees no change.
 * Still one statement, every branch an index lookup. identityReach() is what the guard and the sign-in ask.
 */
import { Injectable } from '@nestjs/common';
import { sql, type SQL } from 'drizzle-orm';
import { PORTAL_PHONE_RE, type PortalLink as PortalScopedLink, type PortalLinkKind } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { learningAvailability, loadLrnSettings } from '../../learning/learning-state.js';
import { pgArray, rows } from '../../modules/billing/sql.js';
import type { PortalAccessResolver, PortalSettingsRow, PortalStudySettings, PortalWho } from '../contracts.js';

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

  async scopesFor(conn: TenantConn, who: PortalWho, settings: PortalSettingsRow, learning: PortalStudySettings | null): Promise<PortalScopedLink[]> {
    return resolveScopes(conn, who, settings, learning);
  }
}

/* ------------------------------------------------------------------ Phase 9: the two scopes */

/** lrn_settings.student_sign_in modes that let a student sign in by their own phone / by code + PIN. */
export const PHONE_SIGN_IN: readonly string[] = ['phone', 'phone_code'];
export const CODE_SIGN_IN: readonly string[] = ['code', 'phone_code'];

/** The scopes' statement for a phone while learning is open (exported for the query-plan spec). */
export function scopeQuery(phoneE164: string, settings: AccessSettings, learning: PortalStudySettings): SQL {
  const b = (v: boolean) => sql.raw(v ? 'true' : 'false');
  const branches: SQL[] = [];
  if (settings.allowGuardians) {
    branches.push(sql`select s.id as student_id, ${sql.raw(String(VIA_RANK.guardian))} as rank, true as follow, ${b(learning.guardiansCanStudy)} as study
      from students s where s.guardian_phone = ${phoneE164}`);
  }
  if (settings.allowStudents || PHONE_SIGN_IN.includes(learning.studentSignIn)) {
    branches.push(sql`select s.id as student_id, ${sql.raw(String(VIA_RANK.student))} as rank, ${b(settings.allowStudents)} as follow, true as study
      from students s where s.phone = ${phoneE164}`);
  }
  branches.push(sql`select c.student_id, ${sql.raw(String(VIA_RANK.contact))} as rank, true as follow, ${b(learning.guardiansCanStudy)} as study
    from portal_contacts c where c.phone_e164 = ${phoneE164}`);
  const follow = sql`bool_or(l.follow and st.status = any(${pgArray(settings.allowedStatuses ?? [])}::text[]))`;
  const study = sql`bool_or(l.study and st.status = any(${pgArray(learning.allowedStatuses ?? [])}::text[]))`;
  return sql`
    select l.student_id as "studentId", min(l.rank)::int as rank, ${follow} as follow, ${study} as study
    from (${sql.join(branches, sql` union all `)}) l
    join students st on st.id = l.student_id
    where st.active
      and not exists (select 1 from portal_blocks b where b.phone_e164 = ${phoneE164} and b.student_id = l.student_id)
    group by l.student_id
    having ${follow} or ${study}
    order by l.student_id`;
}

/**
 * Both scopes of an identity (the module comment's table). Without `learning`: a phone's follow scope (resolveLinks,
 * nothing studies), a code nobody.
 */
export async function resolveScopes(conn: TenantConn, who: PortalWho, settings: AccessSettings, learning: PortalStudySettings | null): Promise<PortalScopedLink[]> {
  if (who.kind === 'code') {
    if (!learning || !CODE_SIGN_IN.includes(learning.studentSignIn) || !learning.allowedStatuses?.length) return [];
    const r = await rows<{ id: number }>(conn, sql`
      select s.id from students s where s.id = ${who.studentId} and s.active and s.status = any(${pgArray(learning.allowedStatuses)}::text[])`);
    return r.map((x) => ({ studentId: x.id, via: 'code' as const, follow: false, study: true }));
  }
  if (!learning) return (await resolveLinks(conn, who.phoneE164, settings)).map((l) => ({ ...l, follow: true, study: false }));
  if (!PORTAL_PHONE_RE.test(who.phoneE164 ?? '')) return [];
  const r = await rows<{ studentId: number; rank: number; follow: boolean; study: boolean }>(conn, scopeQuery(who.phoneE164, settings, learning));
  return r.map((x) => ({ studentId: x.studentId, via: VIA_OF[x.rank] ?? 'contact', follow: x.follow === true, study: x.study === true }));
}

/**
 * The center's study settings while «التعلّم» is OPEN for it — the platform lists it and lrn_settings.enabled; the caller
 * knows the portal is open (the portal's gate or a @PortalPublic route) — else null. One platform read, then the row.
 * Fail-closed: a read error is null.
 */
export async function studySettingsFor(conn: TenantConn, tenantId: number): Promise<PortalStudySettings | null> {
  try {
    if (!(await learningAvailability(tenantId)).available) return null;
    const row = await loadLrnSettings(conn);
    return row?.enabled ? row : null;
  } catch {
    return null;
  }
}

/** What an identity reaches now: `follow` (studentIds: every existing portal route) and `study` (learnerIds). */
export interface IdentityReach {
  follow: number[];
  study: number[];
}

/**
 * An identity's two scopes now, for the guard and the sign-in (portal open). With a resolver that knows the scopes and
 * learning OPEN: scopesFor(); otherwise exactly the portal's rule before Phase 9 (a phone's studentIdsFor, a code
 * nobody) — no learning read at all without scopesFor.
 */
export async function identityReach(
  conn: TenantConn, resolver: PortalAccessResolver | null, who: { phoneE164: string | null; kind?: string | null; studentId?: number | null },
  settings: PortalSettingsRow, tenantId: number,
): Promise<IdentityReach> {
  const asWho: PortalWho | null = who.kind === 'code' ? (who.studentId ? { kind: 'code', studentId: who.studentId } : null) : who.phoneE164 ? { kind: 'phone', phoneE164: who.phoneE164 } : null;
  if (!resolver || !asWho) return { follow: [], study: [] };
  if (resolver.scopesFor) {
    const learning = await studySettingsFor(conn, tenantId);
    if (learning) {
      const links = await resolver.scopesFor(conn, asWho, settings, learning);
      return { follow: links.filter((l) => l.follow).map((l) => l.studentId), study: links.filter((l) => l.study).map((l) => l.studentId) };
    }
  }
  if (asWho.kind === 'code') return { follow: [], study: [] };
  return { follow: await resolver.studentIdsFor(conn, asWho.phoneE164, settings), study: [] };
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
