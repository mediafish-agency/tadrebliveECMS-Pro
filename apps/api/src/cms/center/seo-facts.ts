/**
 * SEO-B: the center facts the website's SEO texts are made of — the governorate's name, the subjects the center teaches
 * — and the starter site's description built from them (@ecms/shared starterDescription: name + governorate + up to
 * three subjects, within 160 characters). The starter writes it; the builder's check card («جاهزية محركات البحث») asks
 * the center to rewrite it while it is still that text (or the generic one the starter wrote before SEO-B).
 */
import { sql } from 'drizzle-orm';
import { GOVERNORATES, starterDescription, type L } from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';

/** A governorate code's name in both languages, or null. */
export function governorateName(code: string | null | undefined): L | null {
  const g = GOVERNORATES.find((x) => x.value === code);
  return g ? { ar: g.label.ar, en: g.label.en } : null;
}

/** The subjects of the center's running groups, the most taught first (English falls back to nothing, never to Arabic). */
export async function centerSubjects(conn: TenantConn): Promise<L[]> {
  const list = await rows<{ ar: string; en: string | null }>(conn, sql`
    select s.name_ar as ar, s.name_en as en from subjects s
    join groups g on g.subject_id = s.id and g.active and g.state <> 'closed'
    group by s.id, s.name_ar, s.name_en
    order by count(*) desc, s.name_ar, s.id
    limit 6`);
  return list.map((r) => ({ ar: r.ar, en: r.en?.trim() ?? '' }));
}

/** The starter's description for this center now. */
export async function starterDescriptionOf(conn: TenantConn, name: L, governorate: string | null | undefined): Promise<L> {
  return starterDescription(name, governorateName(governorate), await centerSubjects(conn));
}

/**
 * Whether `description` is still a text the starter wrote: today's (name, governorate, subjects), the one of a center
 * whose subjects changed since (the same opening and closing words around the center's name), or the generic one of
 * before SEO-B. The check card asks for a rewrite then.
 */
export function isStarterDescription(description: L, name: L, governorate: string | null | undefined, subjects: readonly L[]): boolean {
  const ar = description.ar.replace(/\s+/g, ' ').trim();
  if (!ar) return false;
  const gov = governorateName(governorate);
  const made = [starterDescription(name, gov, subjects).ar, starterDescription(name, gov, []).ar, legacyStarterDescription(name).ar];
  if (made.includes(ar)) return true;
  const head = `${name.ar.trim()}${gov ? ` في ${gov.ar}` : ''}: مجموعات دراسية`;
  return ar.startsWith(head) && ar.endsWith('مع متابعة مستمرة للطلاب وأولياء الأمور.');
}

/** The generic description the starter wrote before SEO-B (the check card asks for a rewrite of it too). */
export const legacyStarterDescription = (name: L): L => ({
  ar: `${name.ar}: مجموعات دراسية لمختلف الصفوف مع متابعة مستمرة للطلاب.`.slice(0, 160),
  en: `${name.en || name.ar}: study groups for many grades with regular follow-up.`.slice(0, 160),
});
