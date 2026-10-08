/**
 * GET /api/pos/lookup?q= — the reception screen's scan / search box. One rule after the other, the first that finds
 * anyone wins (pos.ts PosMatch): the exact code (normalizeScanText: a scan typed through the Arabic layout; matched
 * case-insensitively on the lower(code) index), the national ID (14 digits), the student's or the guardian's phone
 * (siblings share a guardian's number: up to POS_LIMITS.candidatesMax), the name (search_text, every word; up to
 * candidatesMax). Archived and inactive students are found too, with their state: the screen says so.
 */
import { sql, type SQL } from 'drizzle-orm';
import {
  POS_LIMITS, escapeLike, normalizeEgPhone, normalizeScanText, toLatinDigits,
  type Lang, type PosCandidate, type PosMatch,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../billing/sql.js';
import { searchTokens } from '../../registry/query/search.js';

/** Grade name (alias gr = grades): the short Arabic name, the English one in the English UI. */
export const gradeName = (lang: Lang): SQL => (lang === 'en' ? sql`coalesce(gr.name_en, gr.name_ar)` : sql`coalesce(gr.short_ar, gr.name_ar)`);

/** PosCandidate columns of a student (alias st, joined grades gr); phones only with `contacts` (student:read). */
export function candidateCols(lang: Lang, contacts: boolean): SQL {
  return sql`st.id, st.code, ${lang === 'en' ? sql`coalesce(st.name_en, st.name_ar)` : sql`st.name_ar`} as name, st.name_ar as "nameAr",
    ${gradeName(lang)} as grade,
    ${contacts
      ? sql`st.phone, st.guardian_phone as "guardianPhone", st.guardian_name as "guardianName",`
      : sql`null as phone, null as "guardianPhone", null as "guardianName",`}
    st.status, st.active`;
}

export interface CandidatesResult {
  matchedBy: PosMatch | null;
  candidates: PosCandidate[];
  more: boolean;
}

/** The candidates for a scan / search text (see the file comment). */
export async function findCandidates(conn: TenantConn, raw: string, lang: Lang, contacts: boolean): Promise<CandidatesResult> {
  const limit = POS_LIMITS.candidatesMax;
  const find = async (where: SQL, order: SQL = sql`st.name_ar, st.id`): Promise<{ list: PosCandidate[]; more: boolean }> => {
    const list = await rows<PosCandidate>(conn, sql`
      select ${candidateCols(lang, contacts)}
      from students st left join grades gr on gr.id = st.grade_id
      where ${where}
      order by ${order}
      limit ${limit + 1}`);
    return { list: list.slice(0, limit), more: list.length > limit };
  };
  const hit = (matchedBy: PosMatch, r: { list: PosCandidate[]; more: boolean }): CandidatesResult | null =>
    (r.list.length ? { matchedBy, candidates: r.list, more: r.more } : null);

  const q = raw.trim();
  if (!q) return { matchedBy: null, candidates: [], more: false };

  // 1. the code: as scanned (Arabic layout undone) and as typed (digits only made Latin)
  const codes = [...new Set([normalizeScanText(q), toLatinDigits(q).trim()].filter(Boolean).map((c) => c.toLowerCase()))];
  const byCode = hit('code', await find(sql`lower(st.code) in (${sql.join(codes.map((c) => sql`${c}`), sql`, `)})`, sql`st.id`));
  if (byCode) return byCode;

  // 2. the national ID
  const nid = toLatinDigits(q).replace(/[\s-]/g, '');
  if (/^\d{14}$/.test(nid)) {
    const byNid = hit('nationalId', await find(sql`st.national_id = ${nid}`));
    if (byNid) return byNid;
  }

  // 3. the student's or the guardian's phone (E.164 as stored): the student's own number first
  const phone = normalizeEgPhone(q);
  if (phone) {
    const byPhone = hit('phone', await find(
      sql`(st.phone = ${phone} or st.guardian_phone = ${phone} or st.whatsapp = ${phone})`,
      sql`(st.phone is not distinct from ${phone}) desc, st.active desc, st.name_ar, st.id`,
    ));
    if (byPhone) return byPhone;
  }

  // 4. the name (every word, Arabic-normalized; search_text holds the name, the guardian's name and the numbers)
  const tokens = searchTokens(q);
  if (q.length >= POS_LIMITS.nameMinChars && tokens.length) {
    const like = sql.join(tokens.map((t) => sql`st.search_text like ${'%' + escapeLike(t) + '%'}`), sql` and `);
    const byName = hit('name', await find(like, sql`st.active desc, (st.status = 'active') desc, st.name_ar, st.id`));
    if (byName) return byName;
  }
  return { matchedBy: null, candidates: [], more: false };
}
