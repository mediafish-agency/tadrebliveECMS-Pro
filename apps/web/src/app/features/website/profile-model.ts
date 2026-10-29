/**
 * The teachers' and groups' public sides, pure (docs/SAAS-DESIGN.md §6 «Safe public data»): what the builder shows
 * about each row and the write it sends. The catalog is A5's whitelist: a teacher's phone, share or notes and a group's
 * room, roster or exact counts never leave the API; the builder only edits the public text.
 */
import {
  CENTER_SEO_LIMITS, SEAT_BUCKET_LABELS, emptyItemSeo, isCenterSlug, seatBucket,
  type CenterItemSeo, type CenterSiteSettingsDto, type GroupPublicDto, type GroupPublicWrite, type L, type SeatBucket, type TeacherProfileDto, type TeacherProfileWrite,
} from '@ecms/shared';

export const emptyL = (): L => ({ ar: '', en: '' });
const trimL = (v: L): L => ({ ar: v.ar.trim(), en: v.en.trim() });

/** SEO-B: an item's SEO as sent (trimmed; a DTO from an older API without it: none). */
export const seoWrite = (s: CenterItemSeo | undefined): CenterItemSeo => {
  const v = s ?? emptyItemSeo();
  return { title: trimL(v.title), description: trimL(v.description), noindex: v.noindex };
};

/** SEO-B: an SEO text past its limit (the API refuses it). */
export const seoTooLong = (s: CenterItemSeo | undefined): boolean =>
  !!s && (['ar', 'en'] as const).some((l) => [...s.title[l].trim()].length > CENTER_SEO_LIMITS.titleMax || [...s.description[l].trim()].length > CENTER_SEO_LIMITS.descriptionMax);

/** What a teacher profile may be published with: an address and a public name in Arabic. */
export function teacherProblems(p: Pick<TeacherProfileDto, 'slug' | 'displayName'> & Partial<Pick<TeacherProfileDto, 'seo'>>): ('slug' | 'displayName' | 'seo')[] {
  const out: ('slug' | 'displayName' | 'seo')[] = [];
  if (!isCenterSlug(p.slug)) out.push('slug');
  if (!p.displayName.ar.trim()) out.push('displayName');
  if (seoTooLong(p.seo)) out.push('seo');
  return out;
}

/** The PUT of the teacher dialog: trimmed texts, empty qualification lines dropped, years 0–80 or null. */
export function teacherWrite(p: TeacherProfileDto): TeacherProfileWrite {
  const years = p.yearsExperience === null || Number.isNaN(p.yearsExperience) ? null : Math.max(0, Math.min(80, Math.round(p.yearsExperience)));
  return {
    visible: p.visible, slug: p.slug.trim(), displayName: trimL(p.displayName), headline: trimL(p.headline), bio: { ar: p.bio.ar, en: p.bio.en },
    photoMediaId: p.photoMediaId, photoConsent: !!p.photoMediaId && p.photoConsent,
    qualifications: p.qualifications.map(trimL).filter((q) => q.ar || q.en), yearsExperience: years, sort: p.sort, seo: seoWrite(p.seo),
  };
}

/** Whether the photo shows on the site: a photo and the teacher's consent (the server stamps who confirmed it). */
export const teacherPhotoShown = (p: Pick<TeacherProfileDto, 'photoMediaId' | 'photoConsent'>): boolean => !!p.photoMediaId && p.photoConsent;

/** The PUT of the group dialog. */
export function groupWrite(g: GroupPublicDto): GroupPublicWrite {
  return {
    visible: g.visible, slug: g.slug.trim(), title: trimL(g.title), description: { ar: g.description.ar, en: g.description.en },
    coverMediaId: g.coverMediaId, showFee: g.showFee, sort: g.sort, seo: seoWrite(g.seo),
  };
}

export function groupProblems(g: Pick<GroupPublicDto, 'slug' | 'title'> & Partial<Pick<GroupPublicDto, 'seo'>>): ('slug' | 'title' | 'seo')[] {
  const out: ('slug' | 'title' | 'seo')[] = [];
  if (!isCenterSlug(g.slug)) out.push('slug');
  if (!g.title.ar.trim()) out.push('title');
  if (seoTooLong(g.seo)) out.push('seo');
  return out;
}

/** Whether a group's fee shows on its course card: its own choice, else the site's «إظهار الرسوم» (hidden by default). */
export const feeShown = (g: Pick<GroupPublicDto, 'showFee'>, s: Pick<CenterSiteSettingsDto, 'showFees'> | null): boolean => g.showFee ?? s?.showFees ?? false;

/** Whether a group is a published course: its own switch, or every active group under «نشر المجموعات النشطة تلقائيًا». */
export const groupPublished = (g: Pick<GroupPublicDto, 'visible'>, active: boolean, s: Pick<CenterSiteSettingsDto, 'autoPublishGroups'> | null): boolean =>
  g.visible || (!!s?.autoPublishGroups && active);

/** What visitors read about a group's seats (never the numbers): its bucket, or null while seats are hidden. */
export function seatsShown(enrolled: number | null, capacity: number | null, s: Pick<CenterSiteSettingsDto, 'showSeats'> | null): { bucket: SeatBucket; label: L } | null {
  if (!s?.showSeats || enrolled === null || capacity === null) return null;
  const bucket = seatBucket(enrolled, capacity);
  return { bucket, label: SEAT_BUCKET_LABELS[bucket] };
}

/** A many2one value of an engine search (`{id, display}` or a bare id) → its text / id. */
export function m2oText(v: unknown): string {
  if (v && typeof v === 'object' && 'display' in v) return String((v as { display: unknown }).display ?? '');
  return '';
}
