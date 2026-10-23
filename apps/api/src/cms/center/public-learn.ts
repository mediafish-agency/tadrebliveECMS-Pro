/**
 * L-S1 — the PUBLIC learning catalog of a center's website (`CenterSitePayload.learn`, @ecms/shared site/center-dto.ts
 * PublicLearnCatalog; docs/PHASE9-LMS-PLAN.md §9.3, §4.8). Like public-catalog.ts, the only place where «التعلّم»'s live
 * data becomes public, built field by field from named columns — never by spreading a row:
 *
 *   shown   the published, PUBLIC courses (`lrn_courses.status = 'published'`, `visibility = 'public'`): slug, title,
 *           summary, the description document (re-validated strictly; dropped when it does not pass), the teacher's
 *           public display name (public-catalog.ts's rule: the visible profile's name and slug, else «أ. <name>»), grade,
 *           subject, the cover (a live image), the count and total duration of the published lessons, the outline (unit
 *           and lesson titles, kinds, durations), at most 2 free previews (text bodies ≤ 8 KB, YouTube ids, Phase 9b: a
 *           lesson from another platform as its canonical LrnEmbed — only one isCanonicalLrnEmbed() accepts, never framed
 *           otherwise — and a YouTube preview's start time when its stored embed has one), the «نص
 *           السعر» only when the center typed one, and `docMedia` (the variants of the images shown: live images only);
 *   never   a learner (or a count of them), a student, a quiz, a question, an answer, an attempt, a media path or a
 *           YouTube id of a lesson that is not a free preview, a PDF, an access rule, a draft or a hidden course.
 *
 * ABSENT (null here) unless «التعلّم» is OPEN for the center — the platform lists it, `lrn_settings.enabled`, and the
 * portal open — AND it has at least one public course: every payload before Phase 9, and every center without public
 * courses, stays byte for byte as it was (test/learning/site-off.int.spec.ts pins it).
 *
 * The budget (LEARN_CATALOG_LIMITS, trimmed IN THIS ORDER): at most 60 courses (the newest first; the rest counted in
 * `more`, still visible in the portal), outlines of at most 120 lessons a course (each unit counts what it leaves out),
 * at most 2 previews a course each ≤ 8 KB of JSON; then the whole `learn` is measured and the oldest courses go until it
 * fits its share (≤ 160 KB, and never more than what the rest of the payload leaves under the 512 KB cap: the site's
 * own pages always win).
 *
 * Item 20 (p9-fix): the publish check REPORTS each trim — `trims` (an array the caller passes; the publish's) gets a
 * CenterLearnTrim per course or preview left out (courses past the cap named up to CENTER_LEARN_TRIM_NAMED, the rest
 * counted), per outline cut, per course the byte budget dropped; learnTrimIssues() makes them the publish's
 * `learn_trimmed` WARNINGS (never a refusal). Reporting changes no byte of the catalog, and a closed «التعلّم» never
 * reaches this file: the publish's answer is the one of before.
 */
import { sql } from 'drizzle-orm';
import { eq } from 'drizzle-orm';
import {
  CENTER_LEARN_TRIM_NAMED, LEARN_CATALOG_LIMITS, LRN_YOUTUBE_ID_RE, cairoToday, checkLrnDoc, isCanonicalLrnEmbed, lrnDocDiagrams, lrnDocSchemaFor,
  lrnDocsMediaIds, portalAvailableFor,
  type CenterLearnTrim, type CenterPublishIssue, type L, type LearningPlatformSetting, type LrnDoc, type LrnDocMedia, type LrnEmbed, type PublicLearnCatalog,
  type PublicLearnCourse,
} from '@ecms/shared';
import { accessModeOf } from '../../auth/subscription-access.js';
import { getSetting } from '../../commerce/settings/platform-settings.js';
import { tenants } from '../../db/platform.schema.js';
import type { PlatformConn, TenantConn } from '../../db/types.js';
import { docMediaFor } from '../../learning/media/doc-media.js';
import { availabilityOf, loadLrnSettings } from '../../learning/learning-state.js';
import { rows } from '../../modules/billing/sql.js';
import { loadPortalSettings } from '../../portal/portal-state.js';
// Phase 9b (depth): the opt-in nodes the site draws (callout, diagram, molecule) and the diagrams' docMedia keys
import { LRN_DIAGRAM_SVG_PATH_RE, LRN_SITE_DOC_NODES, lrnDiagramMediaKey } from '../../site-kit/learning-render.js';

/**
 * Is «التعلّم» OPEN for the center (what the learn catalog needs)? The platform first: a center it has not listed costs
 * no tenant query at all (its database may predate 0017). Then the center's access (a locked center's portal is
 * closed), the portal (enabled) and `lrn_settings.enabled`. No catch: inside a publish transaction a failed read has
 * already aborted it, so the real error is the one to raise (snapshot.ts sitePortalOpen's rule).
 * Phase 10 (B2): the platform's answer is THE availability rule (learning-state.ts availabilityOf) — with `byPlan` on,
 * the center's entitlements read now on the publish's connection (strict: an error raises).
 */
export async function siteLearnOpen(conn: TenantConn, tenantId: number, pconn: PlatformConn): Promise<boolean> {
  const learning = (await getSetting('learning', pconn)) as LearningPlatformSetting;
  if (!(await availabilityOf(learning, tenantId, { conn: pconn, fresh: true, strict: true })).available) return false;
  if (!portalAvailableFor(await getSetting('portal', pconn), tenantId)) return false;
  const [t] = await pconn.select({ access: tenants.access }).from(tenants).where(eq(tenants.id, tenantId)).limit(1);
  if (accessModeOf(t) === 'billing_only') return false;
  if ((await loadPortalSettings(conn))?.enabled !== true) return false;
  return (await loadLrnSettings(conn))?.enabled === true;
}

/* ------------------------------------------------------------------ rows */

interface CourseRow {
  id: number;
  slug: string;
  title: unknown;
  summary: unknown;
  description: unknown;
  cover: number | null;
  settings: unknown;
  teacherTitle: string | null;
  teacherAr: string | null;
  teacherEn: string | null;
  profileName: unknown;
  profileSlug: string | null;
  gradeId: number | null;
  gradeAr: string | null;
  gradeEn: string | null;
  subjectId: number | null;
  subjectAr: string | null;
  subjectEn: string | null;
}

interface LessonRow {
  courseId: number;
  unitId: number;
  unitTitle: unknown;
  id: number;
  kind: PublicLearnCourse['outline'][number]['lessons'][number]['kind'];
  title: unknown;
  durationSec: number | null;
  freePreview: boolean;
  youtubeId: string | null;
  body: unknown;
  /** Phase 9b (tenant 0019): a free preview's frame — a YouTube lesson's (its start), an `embed` lesson's */
  embed: unknown;
  unitRelease: unknown;
  release: unknown;
}

/**
 * Is a preview's lesson released today (Cairo)? Its unit's release and its own: `now` / none, or a `date` on or before
 * today; a `drip` or `session` release depends on the learner — never public (p9-int, the security review: a preview
 * scheduled for next week was on the site at once while the portal kept it locked).
 */
function releasedToday(...releases: unknown[]): boolean {
  const today = cairoToday();
  return releases.every((r) => {
    const x = r && typeof r === 'object' ? (r as { type?: unknown; at?: unknown }) : null;
    if (!x || x.type === 'now' || x.type === undefined) return true;
    return x.type === 'date' && typeof x.at === 'string' && x.at.slice(0, 10) <= today;
  });
}

const str = (v: unknown, max = 5000): string => (typeof v === 'string' ? v.slice(0, max) : '');
/** A stored bilingual value as a clean L (only the two strings). */
const asL = (v: unknown, max = 5000): L => {
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  return { ar: str(o['ar'], max), en: str(o['en'], max) };
};
const filled = (l: L | null | undefined): l is L => !!l && (l.ar.trim() !== '' || l.en.trim() !== '');

const TITLES: Record<string, { ar: string; en: string }> = { mr: { ar: 'أ. ', en: 'Mr. ' }, ms: { ar: 'أ. ', en: 'Ms. ' }, dr: { ar: 'د. ', en: 'Dr. ' } };

/** The teacher's public name (public-catalog.ts's rule): the visible profile's, else «أ. <name>»; null for a center-wide course. */
function teacherOf(r: CourseRow): PublicLearnCourse['teacher'] {
  if (!r.teacherAr) return null;
  const t = TITLES[r.teacherTitle ?? ''] ?? { ar: '', en: '' };
  const profile = r.profileSlug ? asL(r.profileName, 80) : null;
  if (r.profileSlug && filled(profile)) return { displayName: { ar: profile.ar || `${t.ar}${r.teacherAr}`, en: profile.en || profile.ar }, slug: r.profileSlug };
  return { displayName: { ar: `${t.ar}${r.teacherAr}`, en: `${t.en}${r.teacherEn?.trim() || r.teacherAr}` }, slug: null };
}

/** A document that passes the strict schema and its kind's limits, else null (never published half-checked). */
function cleanDoc(v: unknown, kind: 'description' | 'preview'): LrnDoc | null {
  if (!v) return null;
  const r = checkLrnDoc(v, kind, { nodes: LRN_SITE_DOC_NODES });
  return r.ok ? r.doc : null;
}

const bytesOf = (v: unknown): number => Buffer.byteLength(JSON.stringify(v), 'utf8');

/**
 * Phase 9b: a free preview's frame from another platform, field by field — only a canonical one (isCanonicalLrnEmbed:
 * what the parser makes of its own src), never YouTube's (that is the `youtube` preview), else null (never framed).
 * Security review #13: never a frame of `blockedHosts` either (the platform's hosts and the center's own domains: a
 * same-origin frame would escape its sandbox) — the snapshot passes them (snapshot.ts learnFor).
 */
export function publicEmbed(v: unknown, blockedHosts: readonly string[] = []): LrnEmbed | null {
  if (!isCanonicalLrnEmbed(v, { blockedHosts }) || v.provider === 'youtube') return null;
  return { v: v.v, provider: v.provider, src: v.src, title: v.title, aspect: v.aspect };
}

/**
 * Phase 9b: a YouTube preview's start (seconds) from its stored embed — the canonical youtube-nocookie address of THIS
 * video with `?start=n`; null when it has none (the preview's bytes are then the ones of before).
 */
export function youtubeStart(v: unknown, youtubeId: string): number | null {
  if (!isCanonicalLrnEmbed(v) || v.provider !== 'youtube') return null;
  const m = /^https:\/\/www\.youtube-nocookie\.com\/embed\/([A-Za-z0-9_-]{11})\?start=([1-9][0-9]{0,6})$/.exec(v.src);
  return m && m[1] === youtubeId ? Number(m[2]) : null;
}

/** Does a document hold a formula (the page loads KaTeX's CSS)? */
function hasMath(doc: unknown): boolean {
  if (!doc || typeof doc !== 'object') return false;
  const n = doc as { type?: string; content?: unknown[] };
  if (n.type === 'inlineMath' || n.type === 'blockMath' || n.type === 'chem' || n.type === 'chemBlock') return true;
  return Array.isArray(n.content) && n.content.some(hasMath);
}

/** The documents a course shows (its description and its text previews). */
const docsOf = (c: PublicLearnCourse): LrnDoc[] => [
  ...(c.description ? [c.description as LrnDoc] : []),
  ...c.previews.flatMap((p) => (p.kind === 'text' && p.body ? [p.body as LrnDoc] : [])),
];

/** The docMedia of the kept courses: only the ids they show, from `all`. */
function mediaFor(courses: readonly PublicLearnCourse[], all: LrnDocMedia): LrnDocMedia {
  const ids = new Set<number>([...lrnDocsMediaIds(courses.flatMap(docsOf)), ...courses.flatMap((c) => (c.coverMediaId ? [c.coverMediaId] : []))]);
  const out: LrnDocMedia = {};
  for (const id of [...ids].sort((a, b) => a - b)) if (all[id]) out[id] = all[id]!;
  // Phase 9b (depth): the diagrams the kept documents show (`d<id>v<version>` keys, after the numeric ids)
  const byKey = all as unknown as Record<string, { w: number; path: string }[] | undefined>;
  const into = out as unknown as Record<string, { w: number; path: string }[]>;
  for (const d of courses.flatMap(docsOf).flatMap(lrnDocDiagrams)) {
    const key = lrnDiagramMediaKey(d.diagramId, d.version);
    if (byKey[key] && !into[key]) into[key] = byKey[key]!;
  }
  return out;
}

/**
 * The catalog of the courses, cut to `budgetBytes`: the oldest courses go (counted in `more`) until it fits. null when
 * no course is left. `trims` (item 20): each course dropped (newest first, as the catalog lists them) as a `bytes` trim.
 */
export function fitLearn(courses: readonly PublicLearnCourse[], more: number, all: LrnDocMedia, budgetBytes: number, trims?: CenterLearnTrim[]): PublicLearnCatalog | null {
  const kept = [...courses];
  let left = more;
  const dropped: PublicLearnCourse[] = [];
  const report = () => {
    if (!trims || !dropped.length) return;
    // a course off the site entirely: its outline's and previews' trims say nothing more
    const gone = new Set(dropped.map((c) => c.slug));
    for (let i = trims.length - 1; i >= 0; i--) if (trims[i]!.reason !== 'courses_cap' && gone.has(trims[i]!.course?.slug ?? '')) trims.splice(i, 1);
    for (const c of dropped.reverse()) trims.push({ reason: 'bytes', course: { slug: c.slug, title: c.title }, lesson: null, count: 1 });
  };
  for (;;) {
    if (!kept.length) {
      report();
      return null;
    }
    const out: PublicLearnCatalog = { courses: kept, more: left, math: kept.some((c) => docsOf(c).some(hasMath)), docMedia: mediaFor(kept, all) };
    if (bytesOf(out) <= budgetBytes) {
      report();
      return out;
    }
    dropped.push(kept.pop()!);
    left++;
  }
}

/** Item 20: the publish's `learn_trimmed` warnings, one per trim (path `learn`; never a refusal). */
export function learnTrimIssues(trims: readonly CenterLearnTrim[]): CenterPublishIssue[] {
  return trims.map((learn) => ({ sectionId: null, path: 'learn', lang: null, code: 'learn_trimmed', learn }));
}

/* ------------------------------------------------------------------ the catalog */

/**
 * Build the public learn catalog of the center behind `conn` (read only), or null when it has no public course. The
 * caller decides whether «التعلّم» is open (siteLearnOpen) and the share of the payload it may take (`budgetBytes`).
 * `trims` (item 20, the publish's): what was left out and why, in the builder's order (CenterLearnTrim) — the catalog
 * is the same with or without it (the names of the courses past the cap are read only when it is given).
 */
export async function buildPublicLearn(
  conn: TenantConn, budgetBytes: number = LEARN_CATALOG_LIMITS.bytes, trims?: CenterLearnTrim[],
  /** security review #13: the hosts no preview may frame (embeds.ts centerEmbedHosts: the platform's + the center's domains) */
  blockedHosts: readonly string[] = [],
): Promise<PublicLearnCatalog | null> {
  const L = LEARN_CATALOG_LIMITS;
  const all = await rows<CourseRow>(conn, sql`
    select c.id, c.slug, c.title, c.summary, c.description, c.cover_media_id as cover, c.settings,
      t.title as "teacherTitle", t.name_ar as "teacherAr", t.name_en as "teacherEn",
      case when tp.visible and t.active then tp.display_name end as "profileName",
      case when tp.visible and t.active then tp.slug end as "profileSlug",
      g.id as "gradeId", g.name_ar as "gradeAr", g.name_en as "gradeEn",
      s.id as "subjectId", s.name_ar as "subjectAr", s.name_en as "subjectEn"
    from lrn_courses c
    left join teachers t on t.id = c.teacher_id
    left join teacher_profiles tp on tp.teacher_id = c.teacher_id
    left join grades g on g.id = c.grade_id
    left join subjects s on s.id = c.subject_id
    where c.status = 'published' and c.visibility = 'public'
    order by c.published_at desc nulls last, c.id desc
    limit ${L.courses + 1}`);
  if (!all.length) return null;
  const total = Number(((await rows<{ n: number }>(conn, sql`select count(*)::int as n from lrn_courses where status = 'published' and visibility = 'public'`))[0]?.n) ?? all.length);
  const list = all.slice(0, L.courses);
  if (trims && total > list.length) {
    // the public courses past the cap: the newest of them named, the rest counted (the oldest go first, as `more` says)
    const past = await rows<{ slug: string; title: unknown }>(conn, sql`
      select c.slug, c.title from lrn_courses c where c.status = 'published' and c.visibility = 'public'
      order by c.published_at desc nulls last, c.id desc offset ${L.courses} limit ${CENTER_LEARN_TRIM_NAMED}`);
    for (const p of past) trims.push({ reason: 'courses_cap', course: { slug: p.slug, title: asL(p.title, 200) }, lesson: null, count: 1 });
    const unnamed = total - list.length - past.length;
    if (unnamed > 0) trims.push({ reason: 'courses_cap', course: null, lesson: null, count: unnamed });
  }
  const ids = list.map((c) => Number(c.id));
  const lessons = await rows<LessonRow>(conn, sql`
    select l.course_id as "courseId", u.id as "unitId", u.title as "unitTitle", l.id, l.kind, l.title, l.duration_sec as "durationSec",
      l.free_preview as "freePreview", case when l.free_preview and l.kind = 'youtube' then l.youtube_id end as "youtubeId",
      case when l.free_preview and l.kind = 'text' then l.body end as body,
      case when l.free_preview and l.kind in ('youtube', 'embed') then l.embed end as embed, u.release as "unitRelease", l.release
    from lrn_lessons l join lrn_units u on u.id = l.unit_id
    where l.course_id = any(${`{${ids.join(',')}}`}::int[]) and l.status = 'published'
    order by l.course_id, u.sort, u.id, l.sort, l.id`);

  const courses: PublicLearnCourse[] = list.map((c) => {
    const own = lessons.filter((l) => Number(l.courseId) === Number(c.id));
    const outline: PublicLearnCourse['outline'] = [];
    const previews: PublicLearnCourse['previews'] = [];
    let unitId: number | null = null;
    let shown = 0;
    let cut = 0;
    const named = { slug: c.slug, title: asL(c.title, 200) };
    for (const l of own) {
      if (unitId !== Number(l.unitId)) {
        unitId = Number(l.unitId);
        outline.push({ title: asL(l.unitTitle, 200), lessons: [], more: 0 });
      }
      const unit = outline[outline.length - 1]!;
      if (shown >= L.lessonsPerCourse) {
        unit.more++;
        cut++;
        continue;
      }
      shown++;
      let preview: number | null = null;
      if (l.freePreview && releasedToday(l.unitRelease, l.release)) {
        const title = asL(l.title, 200);
        let p: PublicLearnCourse['previews'][number] | null = null;
        // (item 20) a text body over the preview's 8 KB (checkLrnDoc's too_large) is a size trim, not a bad document
        let tooLarge = false;
        if (l.kind === 'youtube' && l.youtubeId && LRN_YOUTUBE_ID_RE.test(l.youtubeId)) {
          // Phase 9b: `start` only when the stored embed has one (absent: the preview's bytes of before)
          const start = youtubeStart(l.embed, l.youtubeId);
          p = start ? { kind: 'youtube', title, youtubeId: l.youtubeId, start } : { kind: 'youtube', title, youtubeId: l.youtubeId };
        } else if (l.kind === 'embed') {
          // Phase 9b: a lesson from another platform — its canonical frame only (a row that fails the check is no preview)
          const embed = publicEmbed(l.embed, blockedHosts);
          if (embed) p = { kind: 'embed', title, embed };
        } else if (l.kind === 'text' && l.body) {
          const r = checkLrnDoc(l.body, 'preview', { nodes: LRN_SITE_DOC_NODES });
          if (r.ok) p = { kind: 'text', title, body: r.doc };
          else tooLarge = r.issues.some((i) => i.code === 'too_large');
        }
        // (item 20) a preview past the first 2 or over 8 KB is reported; the catalog is the one of before, byte for byte
        if ((p || tooLarge) && previews.length >= L.previewsPerCourse) trims?.push({ reason: 'previews_cap', course: named, lesson: title, count: 1 });
        else if (tooLarge || (p && bytesOf(p) > L.previewBytes)) trims?.push({ reason: 'preview_bytes', course: named, lesson: title, count: 1 });
        else if (p) {
          preview = previews.length;
          previews.push(p);
        }
      }
      unit.lessons.push({ title: asL(l.title, 200), kind: l.kind, durationSec: l.durationSec === null ? null : Number(l.durationSec), preview });
    }
    if (cut) trims?.push({ reason: 'lessons_cap', course: named, lesson: null, count: cut });
    const settings = (c.settings && typeof c.settings === 'object' ? c.settings : {}) as { priceText?: unknown };
    const price = settings.priceText ? asL(settings.priceText, 120) : null;
    return {
      slug: c.slug,
      title: asL(c.title, 200),
      summary: asL(c.summary, 300),
      description: cleanDoc(c.description, 'description'),
      teacher: teacherOf(c),
      grade: c.gradeId ? { id: Number(c.gradeId), name: { ar: c.gradeAr ?? '', en: c.gradeEn?.trim() || c.gradeAr || '' } } : null,
      subject: c.subjectId ? { id: Number(c.subjectId), name: { ar: c.subjectAr ?? '', en: c.subjectEn?.trim() || c.subjectAr || '' } } : null,
      coverMediaId: c.cover ? Number(c.cover) : null,
      lessonCount: own.length,
      durationSec: own.reduce((n, l) => n + (l.durationSec ? Number(l.durationSec) : 0), 0),
      priceText: filled(price) ? price : null,
      outline,
      previews,
    };
  });

  // the images shown: the descriptions', the text previews' and the covers — live ones only (a dead cover goes)
  const media = await docMediaFor(conn, [...courses.flatMap(docsOf), ...courses.flatMap((c) => (c.coverMediaId ? [coverDoc(c.coverMediaId)] : []))]);
  for (const c of courses) if (c.coverMediaId && !media[c.coverMediaId]) c.coverMediaId = null;
  return fitLearn(courses, Math.max(0, total - courses.length), media, budgetBytes, trims);
}

/** A one-image document, so the cover goes through the same live-image query as the documents' images. */
const coverDoc = (mediaId: number): LrnDoc => ({ type: 'doc', schemaVersion: 1, content: [{ type: 'image', attrs: { mediaId, alt: 'cover', width: 'auto' } }] });

/**
 * The share of the payload `learn` may take: LEARN_CATALOG_LIMITS.bytes, and never more than what the rest of the
 * payload (`without`) leaves under `maxBytes` (the site's own pages always win).
 */
export function learnBudget(without: unknown, maxBytes: number): number {
  const rest = bytesOf(without);
  // `,"learn":` and the braces around it
  return Math.max(0, Math.min(LEARN_CATALOG_LIMITS.bytes, maxBytes - rest - 16));
}

/* ------------------------------------------------------------------ the whitelist walker */

const KEYS: Record<string, readonly string[]> = {
  catalog: ['courses', 'more', 'math', 'docMedia'],
  course: ['slug', 'title', 'summary', 'description', 'teacher', 'grade', 'subject', 'coverMediaId', 'lessonCount', 'durationSec', 'priceText', 'outline', 'previews'],
  l: ['ar', 'en'],
  teacher: ['displayName', 'slug'],
  ref: ['id', 'name'],
  unit: ['title', 'lessons', 'more'],
  lesson: ['title', 'kind', 'durationSec', 'preview'],
  previewText: ['kind', 'title', 'body'],
  previewYoutube: ['kind', 'title', 'youtubeId', 'start'],
  previewEmbed: ['kind', 'title', 'embed'],
  embed: ['v', 'provider', 'src', 'title', 'aspect'],
  variant: ['w', 'path'],
};

/**
 * Every path of `learn` that is not in the whitelist ([] = clean): an unexpected key anywhere, a document that is not a
 * strict LrnDoc, a YouTube id that is not one, a media path outside `/files/t<id>/lrn/`. The snapshot spec runs it on
 * every catalog it builds; the forbidden-keys walker (forbiddenPublicKeys) runs on the whole payload at every write.
 */
export function learnWhitelistIssues(learn: unknown): string[] {
  const out: string[] = [];
  const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
  const keys = (v: unknown, shape: string, path: string): v is Record<string, unknown> => {
    if (!obj(v)) {
      out.push(`${path}: not an object`);
      return false;
    }
    for (const k of Object.keys(v)) if (!KEYS[shape]!.includes(k)) out.push(`${path}.${k}`);
    return true;
  };
  const lText = (v: unknown, path: string) => {
    if (keys(v, 'l', path) && (typeof v['ar'] !== 'string' || typeof v['en'] !== 'string')) out.push(`${path}: not texts`);
  };
  const doc = (v: unknown, path: string) => {
    if (v !== null && !lrnDocSchemaFor(LRN_SITE_DOC_NODES).safeParse(v).success) out.push(`${path}: not a strict LrnDoc`);
  };
  if (!keys(learn, 'catalog', 'learn')) return out;
  const courses = Array.isArray(learn['courses']) ? learn['courses'] : [];
  courses.forEach((c, i) => {
    const p = `learn.courses.${i}`;
    if (!keys(c, 'course', p)) return;
    lText(c['title'], `${p}.title`);
    lText(c['summary'], `${p}.summary`);
    doc(c['description'], `${p}.description`);
    if (c['teacher'] !== null && keys(c['teacher'], 'teacher', `${p}.teacher`)) lText((c['teacher'] as Record<string, unknown>)['displayName'], `${p}.teacher.displayName`);
    for (const r of ['grade', 'subject'] as const) if (c[r] !== null && keys(c[r], 'ref', `${p}.${r}`)) lText((c[r] as Record<string, unknown>)['name'], `${p}.${r}.name`);
    if (c['priceText'] !== null) lText(c['priceText'], `${p}.priceText`);
    (Array.isArray(c['outline']) ? c['outline'] : []).forEach((u, j) => {
      if (!keys(u, 'unit', `${p}.outline.${j}`)) return;
      lText(u['title'], `${p}.outline.${j}.title`);
      (Array.isArray(u['lessons']) ? u['lessons'] : []).forEach((l, k) => {
        if (keys(l, 'lesson', `${p}.outline.${j}.lessons.${k}`)) lText(l['title'], `${p}.outline.${j}.lessons.${k}.title`);
      });
    });
    (Array.isArray(c['previews']) ? c['previews'] : []).forEach((pv, j) => {
      const pp = `${p}.previews.${j}`;
      if (!obj(pv)) return void out.push(`${pp}: not an object`);
      if (pv['kind'] === 'text') {
        keys(pv, 'previewText', pp);
        doc(pv['body'], `${pp}.body`);
      } else if (pv['kind'] === 'youtube') {
        keys(pv, 'previewYoutube', pp);
        if (typeof pv['youtubeId'] !== 'string' || !LRN_YOUTUBE_ID_RE.test(pv['youtubeId'])) out.push(`${pp}.youtubeId`);
        if ('start' in pv && !(typeof pv['start'] === 'number' && Number.isSafeInteger(pv['start']) && pv['start'] > 0)) out.push(`${pp}.start`);
      } else if (pv['kind'] === 'embed') {
        keys(pv, 'previewEmbed', pp);
        // only the canonical frame of another platform, field for field
        if (keys(pv['embed'], 'embed', `${pp}.embed`) && !publicEmbed(pv['embed'])) out.push(`${pp}.embed: not a canonical frame of another platform`);
      } else out.push(`${pp}.kind`);
      lText(pv['title'], `${pp}.title`);
    });
  });
  const media = learn['docMedia'];
  if (!obj(media)) out.push('learn.docMedia: not an object');
  else for (const [id, list] of Object.entries(media)) {
    // Phase 9b (depth): a diagram's key `d<id>v<version>` (its SVG first), and a molecule's SVG under its numeric id
    if (!/^[1-9][0-9]*$/.test(id) && !/^d[1-9][0-9]*v[1-9][0-9]*$/.test(id)) out.push(`learn.docMedia.${id}`);
    (Array.isArray(list) ? list : []).forEach((v, k) => {
      if (keys(v, 'variant', `learn.docMedia.${id}.${k}`) && (typeof v['path'] !== 'string'
        || !(/^\/files\/t[1-9][0-9]*\/lrn\/[0-9a-f]{2}\/[0-9a-f]{64}-[1-9][0-9]{0,4}\.webp$/.test(v['path']) || LRN_DIAGRAM_SVG_PATH_RE.test(v['path'])))) {
        out.push(`learn.docMedia.${id}.${k}.path`);
      }
    });
  }
  return out;
}
