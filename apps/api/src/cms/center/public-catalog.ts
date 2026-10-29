/**
 * The PUBLIC CATALOG of a center's website (docs/SAAS-DESIGN.md §6 «Safe public data»; @ecms/shared site/center-dto.ts
 * PublicCatalog — the whitelist). This is the ONLY place where live center data (groups, teachers, plans, enrollments)
 * becomes public, so it is built field by field from named columns into the whitelisted DTOs — never by spreading a
 * row — and nothing else leaves:
 *
 *   shown   subject, teacher display name and title (their public profile when visible, else «أ. <name>»), grade,
 *           audience, the weekly days and times, the start date, group_public's title / description / cover, the fee
 *           (the default plan's amount and type) only when site_settings.show_fees / group_public.show_fee allow it,
 *           and a seat BUCKET («متاح» / «أماكن محدودة» / «مكتمل», seatBucket()) only when show_seats;
 *   never   a room (the schedule loses its roomId), a teacher's phone / WhatsApp / share / notes, the group's internal
 *           name / code / notes, a roster, a student, an exact count (enrolled / capacity), a balance.
 *
 * A group is a public course when `group_public.visible`, or — under `auto_publish_groups` — every active group the
 * center did not hide explicitly (no group_public row, or one with `visible`; an auto-published group without a row gets
 * the slug `group-<id>`): a group hidden on purpose stays hidden when auto-publish is switched on. Never an archived or
 * closed group, nor
 * one whose end date passed. A teacher is public when `teacher_profiles.visible` and the teacher is active; their photo
 * only with the teacher's consent (`photo_consent_at`). Media ids are kept only while the item exists. The built
 * snapshot is walked with forbiddenPublicKeys() before it is written (snapshot.ts).
 */
import { sql } from 'drizzle-orm';
import {
  CENTER_SEO_LIMITS, cairoToday, hasItemSeo, seatBucket,
  type CenterItemSeo, type L, type PublicCatalog, type PublicCourse, type PublicCourseFee, type PublicScheduleSlot, type PublicTeacher,
} from '@ecms/shared';
import type { TenantConn } from '../../db/types.js';
import { rows } from '../../modules/billing/sql.js';

/** The site settings the catalog depends on. */
export interface CatalogSettings {
  showFees: boolean;
  showSeats: boolean;
  autoPublishGroups: boolean;
}

interface GroupRow {
  id: number;
  audience: string | null;
  schedule: unknown;
  startDate: string;
  capacity: number;
  enrolled: number;
  subjectId: number;
  subjectAr: string;
  subjectEn: string | null;
  gradeId: number;
  gradeAr: string;
  gradeShort: string | null;
  gradeEn: string | null;
  gradeSeq: number;
  teacherId: number;
  teacherTitle: string | null;
  teacherAr: string;
  teacherEn: string | null;
  profileName: L | null;
  profileSlug: string | null;
  planAmount: number;
  planType: PublicCourseFee['type'];
  planInstallments: number;
  gpSlug: string | null;
  gpTitle: L | null;
  gpDescription: L | null;
  gpCover: number | null;
  gpShowFee: boolean | null;
  gpSort: number | null;
  gpSeo: unknown;
}

interface ProfileRow {
  teacherId: number;
  slug: string;
  displayName: L;
  headline: L;
  bio: L;
  photo: number | null;
  qualifications: unknown;
  yearsExperience: number | null;
  sort: number;
  seo: unknown;
}

const TITLES: Record<string, { prefix: L; title: L }> = {
  mr: { prefix: { ar: 'أ. ', en: 'Mr. ' }, title: { ar: 'أستاذ', en: 'Mr.' } },
  ms: { prefix: { ar: 'أ. ', en: 'Ms. ' }, title: { ar: 'أستاذة', en: 'Ms.' } },
  dr: { prefix: { ar: 'د. ', en: 'Dr. ' }, title: { ar: 'دكتور', en: 'Dr.' } },
};
const NO_TITLE = { prefix: { ar: '', en: '' }, title: { ar: '', en: '' } };

const str = (v: unknown, max = 5000): string => (typeof v === 'string' ? v.slice(0, max) : '');
/** A stored bilingual value as a clean L (only the two strings). */
const asL = (v: unknown, max = 5000): L => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { ar: str(o['ar'], max), en: str(o['en'], max) };
};
const filled = (l: L | null): boolean => !!l && (l.ar.trim() !== '' || l.en.trim() !== '');

/** SEO-B: a stored item SEO as the public field — `{seo}` only when it says something (else nothing: the bytes of before). */
function publicSeo(raw: unknown): { seo?: CenterItemSeo } {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const seo: CenterItemSeo = { title: asL(o['title'], CENTER_SEO_LIMITS.titleMax), description: asL(o['description'], CENTER_SEO_LIMITS.descriptionMax), noindex: o['noindex'] === true };
  return hasItemSeo(seo) ? { seo } : {};
}
const TIME_RE = /^([01][0-9]|2[0-3]):[0-5][0-9]$/;

/** groups.schedule without its rooms: only valid {day, start, end}, by day and time. */
export function publicSchedule(raw: unknown): PublicScheduleSlot[] {
  if (!Array.isArray(raw)) return [];
  const out: PublicScheduleSlot[] = [];
  for (const s of raw.slice(0, 21)) {
    const o = (s && typeof s === 'object' ? s : {}) as Record<string, unknown>;
    const day = Number(o['day']);
    const start = str(o['start'], 5);
    const end = str(o['end'], 5);
    if (Number.isInteger(day) && day >= 0 && day <= 6 && TIME_RE.test(start) && TIME_RE.test(end)) out.push({ day, start, end });
  }
  return out.sort((a, b) => a.day - b.day || a.start.localeCompare(b.start));
}

/** The teacher's public name and title on a course card. */
function courseTeacher(g: GroupRow): PublicCourse['teacher'] {
  const t = TITLES[g.teacherTitle ?? ''] ?? NO_TITLE;
  if (g.profileSlug && g.profileName && filled(g.profileName)) {
    const name = asL(g.profileName, 80);
    return { displayName: { ar: name.ar || `${t.prefix.ar}${g.teacherAr}`, en: name.en || name.ar }, title: t.title, slug: g.profileSlug };
  }
  return {
    displayName: { ar: `${t.prefix.ar}${g.teacherAr}`, en: `${t.prefix.en}${g.teacherEn?.trim() || g.teacherAr}` },
    title: t.title,
    slug: null,
  };
}

/** The live media ids among `ids`. */
async function liveMedia(conn: TenantConn, ids: readonly number[]): Promise<Set<number>> {
  if (!ids.length) return new Set();
  const r = await rows<{ id: number }>(conn, sql`select id from site_media where id = any(${`{${[...new Set(ids)].join(',')}}`}::int[]) and deleted_at is null`);
  return new Set(r.map((x) => Number(x.id)));
}

/** Build the whitelisted catalog of the center behind `conn` (read only; a consistent snapshot inside a transaction). */
export async function buildPublicCatalog(conn: TenantConn, settings: CatalogSettings, today: string = cairoToday()): Promise<PublicCatalog> {
  const groups = await rows<GroupRow>(conn, sql`
    select g.id, g.audience, g.schedule, g.start_date as "startDate", g.capacity,
      (select count(*)::int from enrollments e where e.group_id = g.id and e.state = 'active') as enrolled,
      s.id as "subjectId", s.name_ar as "subjectAr", s.name_en as "subjectEn",
      gr.id as "gradeId", gr.name_ar as "gradeAr", gr.short_ar as "gradeShort", gr.name_en as "gradeEn", gr.sequence as "gradeSeq",
      t.id as "teacherId", t.title as "teacherTitle", t.name_ar as "teacherAr", t.name_en as "teacherEn",
      case when tp.visible and t.active then tp.display_name end as "profileName",
      case when tp.visible and t.active then tp.slug end as "profileSlug",
      pp.amount as "planAmount", pp.type as "planType", pp.installments_count as "planInstallments",
      gp.slug as "gpSlug", gp.title as "gpTitle", gp.description as "gpDescription", gp.cover_media_id as "gpCover",
      gp.show_fee as "gpShowFee", gp.sort as "gpSort", gp.seo as "gpSeo"
    from groups g
    join subjects s on s.id = g.subject_id
    join grades gr on gr.id = g.grade_id
    join teachers t on t.id = g.teacher_id
    join payment_plans pp on pp.id = g.default_plan_id
    left join group_public gp on gp.group_id = g.id
    left join teacher_profiles tp on tp.teacher_id = g.teacher_id
    where g.active and g.state <> 'closed' and (g.end_date is null or g.end_date >= ${today}::date)
      and coalesce(gp.visible, ${settings.autoPublishGroups}::boolean and g.state = 'active')
    order by coalesce(gp.sort, 0), g.start_date, g.id`);

  const profiles = await rows<ProfileRow>(conn, sql`
    select tp.teacher_id as "teacherId", tp.slug, tp.display_name as "displayName", tp.headline, tp.bio_md as bio,
      case when tp.photo_consent_at is not null then tp.photo_media_id end as photo,
      tp.qualifications, tp.years_experience as "yearsExperience", tp.sort, tp.seo
    from teacher_profiles tp join teachers t on t.id = tp.teacher_id
    where tp.visible and t.active
    order by tp.sort, tp.teacher_id`);

  const media = await liveMedia(conn, [...groups.map((g) => g.gpCover), ...profiles.map((p) => p.photo)].filter((x): x is number => typeof x === 'number'));

  const takenSlugs = new Set(groups.map((g) => g.gpSlug).filter((s): s is string => !!s));
  const courses: PublicCourse[] = groups.map((g) => {
    let slug = g.gpSlug;
    if (!slug) {
      slug = `group-${g.id}`;
      for (let n = 2; takenSlugs.has(slug); n++) slug = `group-${g.id}-${n}`;
      takenSlugs.add(slug);
    }
    const gradeAr = g.gradeShort?.trim() || g.gradeAr;
    const ownTitle = g.gpTitle ? asL(g.gpTitle, 120) : null;
    const showFee = g.gpShowFee ?? settings.showFees;
    const fee: PublicCourseFee | null = showFee
      ? { amount: Number(g.planAmount), type: g.planType, ...(g.planType === 'installments' ? { installmentsCount: Number(g.planInstallments) } : {}) }
      : null;
    return {
      slug,
      title: {
        ar: ownTitle?.ar.trim() || `${g.subjectAr} — ${gradeAr}`,
        en: ownTitle?.en.trim() || `${g.subjectEn?.trim() || g.subjectAr} — ${g.gradeEn?.trim() || gradeAr}`,
      },
      description: g.gpDescription ? asL(g.gpDescription, 2000) : { ar: '', en: '' },
      subject: { id: Number(g.subjectId), name: { ar: g.subjectAr, en: g.subjectEn?.trim() || g.subjectAr } },
      grade: { id: Number(g.gradeId), name: { ar: g.gradeAr, en: g.gradeEn?.trim() || g.gradeAr } },
      audience: ['boys', 'girls', 'mixed'].includes(g.audience ?? '') ? g.audience! : 'mixed',
      teacher: courseTeacher(g),
      schedule: publicSchedule(g.schedule),
      startDate: String(g.startDate).slice(0, 10),
      fee,
      seats: settings.showSeats ? seatBucket(Number(g.enrolled), Number(g.capacity)) : null,
      coverMediaId: g.gpCover && media.has(Number(g.gpCover)) ? Number(g.gpCover) : null,
      sort: Number(g.gpSort ?? 0),
      ...publicSeo(g.gpSeo),
    };
  });

  const subjectsOf = new Map<number, Map<number, L>>();
  for (const g of groups) {
    const m = subjectsOf.get(Number(g.teacherId)) ?? new Map<number, L>();
    m.set(Number(g.subjectId), { ar: g.subjectAr, en: g.subjectEn?.trim() || g.subjectAr });
    subjectsOf.set(Number(g.teacherId), m);
  }
  const teachers: PublicTeacher[] = profiles.map((p) => ({
    slug: p.slug,
    displayName: asL(p.displayName, 80),
    headline: asL(p.headline, 120),
    bio: asL(p.bio, 5000),
    photoMediaId: p.photo && media.has(Number(p.photo)) ? Number(p.photo) : null,
    qualifications: (Array.isArray(p.qualifications) ? p.qualifications : []).slice(0, 12).map((q) => asL(q, 120)),
    yearsExperience: p.yearsExperience === null || p.yearsExperience === undefined ? null : Number(p.yearsExperience),
    subjects: [...(subjectsOf.get(Number(p.teacherId))?.values() ?? [])],
    sort: Number(p.sort ?? 0),
    ...publicSeo(p.seo),
  }));

  const grades = new Map<number, { id: number; name: L; sequence: number }>();
  const subjects = new Map<number, { id: number; name: L }>();
  for (const g of groups) {
    grades.set(Number(g.gradeId), { id: Number(g.gradeId), name: { ar: g.gradeAr, en: g.gradeEn?.trim() || g.gradeAr }, sequence: Number(g.gradeSeq) });
    subjects.set(Number(g.subjectId), { id: Number(g.subjectId), name: { ar: g.subjectAr, en: g.subjectEn?.trim() || g.subjectAr } });
  }
  return {
    courses,
    teachers,
    grades: [...grades.values()].sort((a, b) => a.sequence - b.sequence || a.id - b.id),
    subjects: [...subjects.values()].sort((a, b) => a.name.ar.localeCompare(b.name.ar, 'ar') || a.id - b.id),
  };
}

/** The media ids the catalog shows (covers, teacher photos). */
export function catalogMediaIds(c: PublicCatalog): number[] {
  return [...c.courses.map((x) => x.coverMediaId), ...c.teachers.map((x) => x.photoMediaId)].filter((x): x is number => typeof x === 'number');
}
