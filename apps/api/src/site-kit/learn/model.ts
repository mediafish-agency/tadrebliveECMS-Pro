/**
 * L-S1 — the render model of a center's PUBLIC learning catalog (`CenterSitePayload.learn`, @ecms/shared
 * PublicLearnCatalog; written by cms/center/public-learn.ts). Like blocks/center/model.ts, the snapshot is re-read
 * DEFENSIVELY into fresh objects that hold only the whitelisted fields the pages show: texts coerced to strings, slugs
 * to CENTER_SLUG_RE, YouTube ids to LRN_YOUTUBE_ID_RE, lesson kinds to the six (Phase 9b: + `embed`, a lesson from
 * another platform), the outline's preview references to the previews that exist, a preview from another platform to
 * its canonical frame (isCanonicalLrnEmbed: what the parser makes of its own src — never YouTube's, never anything
 * else), images to this center's `/files/t<id>/lrn/…` variants. Whatever else a payload carries never
 * reaches a page. A malformed part is dropped, never thrown on. Built once per payload object (WeakMap). Pure.
 */
import {
  LEARN_CATALOG_LIMITS, LRN_YOUTUBE_ID_RE, isCanonicalLrnEmbed, isCenterSlug, type CenterSitePayload, type L, type LrnDocMedia, type LrnEmbed, type PublicLearnCourse,
} from '@ecms/shared';
import { LRN_DIAGRAM_SVG_PATH_RE, LRN_IMAGE_PATH_RE } from '../learning-render.js';

export type LearnLessonKind = PublicLearnCourse['outline'][number]['lessons'][number]['kind'];
const KINDS: readonly LearnLessonKind[] = ['video', 'youtube', 'text', 'pdf', 'quiz', 'embed'];

export interface LearnLessonModel { title: L; kind: LearnLessonKind; durationSec: number | null; preview: number | null }
export interface LearnUnitModel { title: L; lessons: LearnLessonModel[]; more: number }
export type LearnPreviewModel =
  | { kind: 'text'; title: L; body: unknown }
  | { kind: 'youtube'; title: L; youtubeId: string; /** Phase 9b: seconds (the stored embed's start) */ start: number | null }
  /** Phase 9b: a lesson from another platform (never YouTube's: that is `youtube`) */
  | { kind: 'embed'; title: L; embed: LrnEmbed };

export interface LearnCourseModel {
  slug: string;
  title: L;
  summary: L;
  /** the description document as stored (renderLrnDoc validates it again) */
  description: unknown;
  teacher: { displayName: L; slug: string | null } | null;
  grade: { id: number; name: L } | null;
  subject: { id: number; name: L } | null;
  coverMediaId: number | null;
  lessonCount: number;
  durationSec: number;
  priceText: L | null;
  outline: LearnUnitModel[];
  previews: LearnPreviewModel[];
}

export interface LearnModel {
  courses: LearnCourseModel[];
  /** courses the budget left out (still in the portal) */
  more: number;
  docMedia: LrnDocMedia;
}

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Rec) : {});
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const count = (v: unknown, max = 1_000_000): number => (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 ? Math.min(v, max) : 0);
const posInt = (v: unknown): number | null => (typeof v === 'number' && Number.isSafeInteger(v) && v > 0 ? v : null);
const lText = (v: unknown, max: number): L => {
  const o = rec(v);
  return { ar: str(o['ar'], max), en: str(o['en'], max) };
};
const filled = (l: L): boolean => l.ar.trim() !== '' || l.en.trim() !== '';
const ref = (v: unknown): { id: number; name: L } | null => {
  const o = rec(v);
  const id = posInt(o['id']);
  const name = lText(o['name'], 120);
  return id && filled(name) ? { id, name } : null;
};

function teacherOf(v: unknown): LearnCourseModel['teacher'] {
  const o = rec(v);
  const displayName = lText(o['displayName'], 80);
  if (!filled(displayName)) return null;
  return { displayName, slug: isCenterSlug(o['slug']) ? o['slug'] : null };
}

function previewOf(v: unknown, blockedHosts: readonly string[]): LearnPreviewModel | null {
  const o = rec(v);
  const title = lText(o['title'], 200);
  if (o['kind'] === 'youtube') {
    if (typeof o['youtubeId'] !== 'string' || !LRN_YOUTUBE_ID_RE.test(o['youtubeId'])) return null;
    const start = o['start'];
    return { kind: 'youtube', title, youtubeId: o['youtubeId'], start: typeof start === 'number' && Number.isSafeInteger(start) && start > 0 && start < 10_000_000 ? start : null };
  }
  if (o['kind'] === 'embed') {
    const e = o['embed'];
    // security review #13: never a frame of this site's own hosts (the renderer passes them), as the snapshot's builder
    if (!isCanonicalLrnEmbed(e, { blockedHosts }) || e.provider === 'youtube') return null;
    return { kind: 'embed', title, embed: { v: e.v, provider: e.provider, src: e.src, title: e.title, aspect: e.aspect } };
  }
  if (o['kind'] === 'text') return o['body'] && typeof o['body'] === 'object' ? { kind: 'text', title, body: o['body'] } : null;
  return null;
}

function courseOf(v: unknown, blockedHosts: readonly string[]): LearnCourseModel | null {
  const o = rec(v);
  if (!isCenterSlug(o['slug'])) return null;
  const title = lText(o['title'], 200);
  if (!filled(title)) return null;
  // a preview the outline points at must exist; a missing one is dropped from both
  const raw = arr(o['previews']).slice(0, LEARN_CATALOG_LIMITS.previewsPerCourse);
  const kept = raw.map((p) => previewOf(p, blockedHosts));
  const index = new Map<number, number>();
  const previews: LearnPreviewModel[] = [];
  kept.forEach((p, i) => {
    if (p) {
      index.set(i, previews.length);
      previews.push(p);
    }
  });
  let lessons = 0;
  const outline: LearnUnitModel[] = arr(o['outline']).flatMap((u) => {
    const ur = rec(u);
    const list = arr(ur['lessons']).flatMap((x): LearnLessonModel[] => {
      const lr = rec(x);
      const kind = KINDS.find((k) => k === lr['kind']);
      if (!kind || lessons >= LEARN_CATALOG_LIMITS.lessonsPerCourse) return [];
      lessons++;
      const p = typeof lr['preview'] === 'number' ? index.get(lr['preview']) : undefined;
      const dur = lr['durationSec'];
      return [{ title: lText(lr['title'], 200), kind, durationSec: typeof dur === 'number' && Number.isSafeInteger(dur) && dur > 0 ? dur : null, preview: p ?? null }];
    });
    const more = count(ur['more'], 100_000);
    return list.length || more ? [{ title: lText(ur['title'], 200), lessons: list, more }] : [];
  });
  const price = o['priceText'] ? lText(o['priceText'], 120) : null;
  return {
    slug: o['slug'], title, summary: lText(o['summary'], 300), description: o['description'] && typeof o['description'] === 'object' ? o['description'] : null,
    teacher: teacherOf(o['teacher']), grade: ref(o['grade']), subject: ref(o['subject']), coverMediaId: posInt(o['coverMediaId']),
    lessonCount: count(o['lessonCount'], 100_000), durationSec: count(o['durationSec']), priceText: price && filled(price) ? price : null, outline, previews,
  };
}

/** The image variants of THIS center only (`/files/t<tenantId>/lrn/…`), keyed by `lrn_media` id. */
function mediaOf(v: unknown, tenantId: number): LrnDocMedia {
  const out: LrnDocMedia = {};
  const own = (re: RegExp, path: string): boolean => re.exec(path)?.[1] === String(tenantId);
  for (const [k, list] of Object.entries(rec(v))) {
    const id = /^[1-9][0-9]{0,9}$/.test(k) ? Number(k) : 0;
    // Phase 9b (depth): a diagram's `d<id>v<version>` (its SVG first, then its background's variants)
    const diagram = /^d[1-9][0-9]{0,9}v[1-9][0-9]{0,9}$/.test(k);
    if (!id && !diagram) continue;
    const variants = arr(list).flatMap((x, i) => {
      const r = rec(x);
      const w = posInt(r['w']);
      const path = typeof r['path'] === 'string' ? r['path'] : '';
      // an image's WebP variants; a molecule's SVG (its one entry); a diagram's SVG (the first entry) then WebP variants
      const ok = diagram ? (i === 0 ? own(LRN_DIAGRAM_SVG_PATH_RE, path) : own(LRN_IMAGE_PATH_RE, path)) : own(LRN_IMAGE_PATH_RE, path) || own(LRN_DIAGRAM_SVG_PATH_RE, path);
      return w && ok ? [{ w, path }] : [];
    });
    if (diagram && !own(LRN_DIAGRAM_SVG_PATH_RE, variants[0]?.path ?? '')) continue;
    if (variants.length) (out as unknown as Record<string, { w: number; path: string }[]>)[diagram ? k : String(id)] = variants;
  }
  return out;
}

const cache = new WeakMap<object, Map<string, LearnModel | null>>();

/**
 * The learn model of a payload, or null when it has none (or none left after the re-read). `blockedHosts` (security
 * review #13): hosts no preview may frame — the renderer passes the site's own (its origin, the canonical domain, the
 * platform's); a preview naming one is left out. Routing (which slugs exist) does not depend on them.
 */
export function learnModel(payload: CenterSitePayload, blockedHosts: readonly string[] = []): LearnModel | null {
  const raw = (payload as { learn?: unknown }).learn;
  if (!raw || typeof raw !== 'object') return null;
  const key = blockedHosts.join(' ');
  let byHosts = cache.get(raw);
  if (byHosts?.has(key)) return byHosts.get(key)!;
  const o = rec(raw);
  const seen = new Set<string>();
  const courses = arr(o['courses']).slice(0, LEARN_CATALOG_LIMITS.courses).flatMap((c) => {
    const m = courseOf(c, blockedHosts);
    if (!m || seen.has(m.slug)) return [];
    seen.add(m.slug);
    return [m];
  });
  const model = courses.length ? { courses, more: count(o['more'], 100_000), docMedia: mediaOf(o['docMedia'], payload.tenantId) } : null;
  if (!byHosts) cache.set(raw, (byHosts = new Map()));
  if (byHosts.size > 8) byHosts.clear();
  byHosts.set(key, model);
  return model;
}
