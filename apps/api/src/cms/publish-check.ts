/**
 * Publish validation (docs/SAAS-DESIGN.md §5.3 «نشر»): what must be true before content goes live, as CmsPublishIssue[]
 * (the editor lists them; publish answers 422 cms_publish_invalid with `details.issues`). Saving a draft only checks
 * the schema; these are the completeness and integrity rules on top:
 *  - every required field is filled in each language the page is offered in, unless the section is hidden in that
 *    language (missingRequired of the block catalog) — so English is required on the marketing pages, which must be
 *    offered in both languages (BILINGUAL_PAGE_KINDS);
 *  - every image has alt text in each shown language (the use's own alt, or the library's), and still exists;
 *  - internal links resolve: a live page, a published post, a redirect, an SPA / console route, an uploaded file, or
 *    an anchor of the page itself; external links were checked by the schema (isSafeHref);
 *  - Markdown (rich text, FAQ answers, posts) links pass isSafeHref and its images are uploaded files that exist;
 *  - SEO title ≤ 60 and description ≤ 160 characters;
 *  - a video facade has its self-hosted poster (img-src 'self': the renderer cannot show YouTube's);
 *  - Phase 7 (docs/PHASE7-PLAN.md §C.2): every media field holds its kind of item (`file` / `clip` a video, the others
 *    an image: `media_kind`); a file video has a poster (its block's, else its library item's) and alt text; a loop
 *    (`playback: 'loop'`, every `clip`) is ≤ MEDIA_LIMITS.video.loopMaxDurationMs and has no audio track
 *    (`video_loop_long`, `video_loop_audio`); a click video has its title (missingRequired); Markdown images have alt
 *    text in each offered language (`md_image_alt_missing`) and name a stored variant of a library image
 *    (`md_image_unknown`).
 * Pure: the caller loads what links and media resolve against (LinkContext).
 */
import {
  CMS_LIMITS, LEGACY_CONSOLE_PATHS, MEDIA_LIMITS, SITE_BLOCKS, SPA_ROOT_PATHS, isAllowedImageSrc, isSafeHref, isSiteBlockType, matchesAnyPath, missingRequired, seoTitle,
  type BlockDef, type BlockField, type CmsGlobalKey, type CmsMediaKind, type CmsMediaVariant, type CmsPageKind, type CmsPublishIssue, type L, type Lang,
  type SitePageDoc, type SiteSection, type SiteSeo,
} from '@ecms/shared';
import { relFromPublicPath } from '../core/media/storage.js';
import { requiredGlobalTexts } from './globals-schema.js';
import { markdownRefs } from './markdown.js';
import { normalizePath, stripLangPrefix } from './paths.js';

export interface MediaInfo {
  id: number;
  sha256: string;
  alt: L;
  /** Phase 7: absent = an image (the API always loads it; older callers and tests may leave it out) */
  kind?: CmsMediaKind;
  /** a video's length */
  durationMs?: number | null;
  /** a video's poster (an image item) */
  posterMediaId?: number | null;
  /** a video's file has an audio track */
  audio?: boolean;
  /** the stored files' public paths (`/files/p/…`): a Markdown image must be one of them */
  paths?: readonly string[];
}

/** A library row as the publish checks need it (loadLinkContext; cms-sync's planned items). */
export function mediaInfoOf(m: { id: number; sha256: string; alt: L; kind?: CmsMediaKind | null; durationMs?: number | null; posterMediaId?: number | null; variants?: readonly CmsMediaVariant[] | null }): MediaInfo {
  const variants = m.variants ?? [];
  return {
    id: m.id, sha256: m.sha256, alt: m.alt, kind: m.kind ?? 'image', durationMs: m.durationMs ?? null, posterMediaId: m.posterMediaId ?? null,
    audio: variants.some((v) => v.audio === true), paths: variants.map((v) => v.path),
  };
}

const kindOf = (m: MediaInfo): CmsMediaKind => m.kind ?? 'image';
/** The data keys whose media reference is a VIDEO (a video block's `file`, an item's `clip`); every other one is an image. */
const VIDEO_KEYS: ReadonlySet<string> = new Set(['file', 'clip']);

export interface LinkContext {
  /** Arabic paths that are live (pages, posts, redirect sources, the site's fixed routes) */
  paths: ReadonlySet<string>;
  /** media items that exist (not deleted), by id */
  media: ReadonlyMap<number, MediaInfo>;
  /** SEO-A: the brand's product name per language (platform_settings.brand) — what the `<title>` appends; absent = «ECMS Pro» */
  product?: L;
}

/** The product name the site renders when platform_settings has none (the renderer's own fallback). */
const DEFAULT_PRODUCT = 'ECMS Pro';

/** Routes ecms-site serves from other data than CMS pages (always there). */
const FIXED_SITE_PATHS = new Set(['/signin', '/blog', '/help', '/robots.txt', '/sitemap.xml', '/.well-known/security.txt']);

const issue = (sectionId: string | null, path: string, lang: Lang | null, code: CmsPublishIssue['code']): CmsPublishIssue => ({ sectionId, path, lang, code });
const blank = (s: string | undefined | null): boolean => !s || !s.trim();

/** Whether an uploaded-file path (`/files/p/…`) names a media item that exists. */
function fileExists(path: string, ctx: LinkContext): boolean {
  const rel = relFromPublicPath(path);
  if (!rel) return false;
  const sha = rel.slice(5, 69);
  for (const m of ctx.media.values()) if (m.sha256 === sha) return true;
  return false;
}

/**
 * Whether an internal link (`/…`, `#…`) resolves; external ones are not checked here (true). `anchors` = the anchors
 * of the page the link is on (undefined: an anchor is not checked, e.g. in the site-wide navigation).
 */
export function internalLinkOk(href: string, ctx: LinkContext, anchors?: ReadonlySet<string>): boolean {
  if (href.startsWith('#')) return !anchors || anchors.has(href.slice(1));
  if (!href.startsWith('/')) return true;
  const path = stripLangPrefix(normalizePath(href));
  if (path.startsWith('/files/')) return fileExists(path, ctx);
  return ctx.paths.has(path) || FIXED_SITE_PATHS.has(path) || matchesAnyPath(SPA_ROOT_PATHS, path) || matchesAnyPath(LEGACY_CONSOLE_PATHS, path);
}

/** Visit every value of a JSON tree with its dotted path. */
function walk(value: unknown, path: string, visit: (v: unknown, path: string, key: string) => void, key = ''): void {
  visit(value, path, key);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, path ? `${path}.${i}` : String(i), visit, String(i)));
  else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, visit, k);
  }
}

/** The Markdown values of a section (fields of kind 'markdown', also inside lists) with their paths. */
function markdownFields(section: SiteSection): { path: string; value: L }[] {
  if (!isSiteBlockType(section.type)) return [];
  const out: { path: string; value: L }[] = [];
  const visit = (fields: readonly BlockField[], data: Record<string, unknown> | undefined, prefix: string) => {
    for (const f of fields) {
      const v = data?.[f.key];
      if (f.kind === 'markdown' && v && typeof v === 'object') out.push({ path: prefix + f.key, value: v as L });
      if (f.kind === 'list' && f.item && !f.scalar && Array.isArray(v)) v.forEach((item, i) => visit(f.item!, item as Record<string, unknown>, `${prefix}${f.key}.${i}.`));
    }
  };
  visit((SITE_BLOCKS[section.type] as BlockDef).fields, section.data as Record<string, unknown>, '');
  return out;
}

/**
 * Whether an image path is a stored variant of a live library IMAGE (Phase 7: the exact file, not just the item's
 * address — a path that names a width the item does not have shows nothing). A library loaded without paths (older
 * callers) is checked by the address alone.
 */
function variantExists(path: string, ctx: LinkContext): boolean {
  const rel = relFromPublicPath(path);
  if (!rel) return false;
  const sha = rel.slice(5, 69);
  for (const m of ctx.media.values()) {
    if (m.sha256 !== sha) continue;
    return kindOf(m) === 'image' && (!m.paths || m.paths.includes(path));
  }
  return false;
}

/** Problems of one Markdown text in `lang`. */
export function markdownIssues(md: string, lang: Lang, ctx: LinkContext, sectionId: string | null, path: string, anchors?: ReadonlySet<string>): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const ref of markdownRefs(md)) {
    if (ref.kind === 'image') {
      if (!isAllowedImageSrc(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
      else if (!fileExists(ref.target, ctx)) out.push(issue(sectionId, path, lang, 'link_broken'));
      else if (!variantExists(ref.target, ctx)) out.push(issue(sectionId, path, lang, 'md_image_unknown'));
      if (blank(ref.alt)) out.push(issue(sectionId, path, lang, 'md_image_alt_missing'));
    } else if (!isSafeHref(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
    else if (!internalLinkOk(ref.target, ctx, anchors)) out.push(issue(sectionId, path, lang, 'link_broken'));
  }
  return out;
}

/**
 * SEO lengths per offered language, and the OG image(s). SEO-A: the title limit counts the `<title>` the site renders —
 * the SEO title, else the page's / post's own title (`fallbackTitle`), plus « | <product>» (seoTitle(), the rule of
 * docs/design/copy/seo.py and the seed spec) — not the stored part alone.
 */
export function seoIssues(seo: SiteSeo, langs: readonly Lang[], ctx: LinkContext, path = 'seo', fallbackTitle: L | null = null): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const lang of langs) {
    const part = seo.title[lang].trim() || fallbackTitle?.[lang]?.trim() || '';
    const product = ctx.product?.[lang]?.trim() || ctx.product?.ar?.trim() || DEFAULT_PRODUCT;
    if (part && seoTitle(part, product).length > CMS_LIMITS.seoTitleMax) out.push(issue(null, `${path}.title`, lang, 'seo_title_long'));
    if (seo.description[lang].length > CMS_LIMITS.seoDescriptionMax) out.push(issue(null, `${path}.description`, lang, 'seo_description_long'));
  }
  for (const key of ['ogImageMediaId', 'ogImageMediaIdEn'] as const) {
    const id = seo[key];
    if (id === null || id === undefined) continue;
    const og = ctx.media.get(id);
    if (!og) out.push(issue(null, `${path}.${key}`, null, 'link_broken'));
    else if (kindOf(og) !== 'image') out.push(issue(null, `${path}.${key}`, null, 'media_kind'));
  }
  return out;
}

/**
 * Media references of a JSON value (objects with a numeric `mediaId`): existence, the kind the field takes (a `file` /
 * `clip` is a video, everything else an image), and alt text per shown language.
 */
function mediaIssues(data: unknown, sectionId: string | null, shown: readonly Lang[], ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  walk(data, '', (v, path, key) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const ref = v as { mediaId?: unknown; alt?: Partial<L> };
    if (typeof ref.mediaId !== 'number') return;
    const media = ctx.media.get(ref.mediaId);
    if (!media) {
      out.push(issue(sectionId, path, null, 'link_broken'));
      return;
    }
    if (kindOf(media) !== (VIDEO_KEYS.has(key) ? 'video' : 'image')) out.push(issue(sectionId, path, null, 'media_kind'));
    for (const lang of shown) if (blank(ref.alt?.[lang]) && blank(media.alt[lang])) out.push(issue(sectionId, path, lang, 'alt_missing'));
  });
  return out;
}

/** A loop's limits (a `playback: 'loop'` video, every `clip`): short, and no audio track. */
function loopIssues(media: MediaInfo | undefined, sectionId: string, path: string): CmsPublishIssue[] {
  if (!media || kindOf(media) !== 'video') return [];
  const out: CmsPublishIssue[] = [];
  if ((media.durationMs ?? 0) > MEDIA_LIMITS.video.loopMaxDurationMs) out.push(issue(sectionId, path, null, 'video_loop_long'));
  if (media.audio) out.push(issue(sectionId, path, null, 'video_loop_audio'));
  return out;
}

/** Whether a video item's own poster is a live image. */
const hasPoster = (media: MediaInfo | undefined, ctx: LinkContext): boolean => {
  const poster = media?.posterMediaId ? ctx.media.get(media.posterMediaId) : undefined;
  return !!poster && kindOf(poster) === 'image';
};

/**
 * Phase 7: a file video (its poster, a loop's limits) and every item `clip` (a loop over its picture: the item's
 * `media` is its still, else the clip's own poster).
 */
function videoIssues(section: SiteSection, ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  if (section.type === 'video') {
    const v = section.data as { source?: string; file?: { mediaId: number } | null; playback?: string; poster: { mediaId: number } | null };
    if (v.source === 'file' && v.file) {
      const media = ctx.media.get(v.file.mediaId);
      if (media && kindOf(media) === 'video' && !v.poster && !hasPoster(media, ctx)) out.push(issue(section.id, 'poster', null, 'required'));
      if (v.playback === 'loop') out.push(...loopIssues(media, section.id, 'file'));
    }
  }
  walk(section.data, '', (v, path, key) => {
    if (key !== 'clip' || !v || typeof v !== 'object' || typeof (v as { mediaId?: unknown }).mediaId !== 'number') return;
    const media = ctx.media.get((v as { mediaId: number }).mediaId);
    out.push(...loopIssues(media, section.id, path));
    const item = path.slice(0, -'.clip'.length);
    const still = item ? item.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), section.data) : section.data;
    const hasStill = !!(still as { media?: unknown } | undefined)?.media;
    if (media && kindOf(media) === 'video' && !hasStill && !hasPoster(media, ctx)) out.push(issue(section.id, `${item ? `${item}.` : ''}media`, null, 'required'));
  });
  return out;
}

/** Links of a JSON value (every string under a key `href`). */
function linkIssues(data: unknown, sectionId: string | null, ctx: LinkContext, anchors?: ReadonlySet<string>): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  walk(data, '', (v, path, key) => {
    if (key !== 'href' || typeof v !== 'string') return;
    const at = path.slice(0, -'.href'.length) || 'href';
    if (!isSafeHref(v)) out.push(issue(sectionId, at, null, 'link_unsafe'));
    else if (!internalLinkOk(v, ctx, anchors)) out.push(issue(sectionId, at, null, 'link_broken'));
  });
  return out;
}

/**
 * The marketing site's core pages (and the error pages every `/en/…` URL can hit): always offered in English as well
 * (§5.1, Arabic at `/…` and English at `/en/…`). Landing, legal and standard pages may be Arabic only.
 */
export const BILINGUAL_PAGE_KINDS: readonly CmsPageKind[] = ['home', 'features', 'feature', 'pricing', 'contact', 'demo', 'about', 'system_404', 'system_500'];

/** Every problem that keeps a page document from going live. */
export function pageIssues(doc: SitePageDoc, page: { title: L; langs: readonly Lang[]; kind?: CmsPageKind }, ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  if (page.kind && BILINGUAL_PAGE_KINDS.includes(page.kind) && !page.langs.includes('en')) out.push(issue(null, 'langs', 'en', 'required'));
  for (const lang of page.langs) if (blank(page.title[lang])) out.push(issue(null, 'title', lang, 'required'));
  const anchors = new Set(doc.sections.map((s) => s.anchor).filter((a): a is string => !!a));
  for (const section of doc.sections) {
    const shown = page.langs.filter((l) => !section.hidden?.[l]);
    if (!shown.length) continue; // hidden everywhere: never rendered
    for (const lang of shown) for (const path of missingRequired(section, lang)) out.push(issue(section.id, path, lang, 'required'));
    if (section.type === 'video') {
      const v = section.data as { youtubeId: string | null; poster: unknown; source?: string };
      if (v.source !== 'file' && v.youtubeId && !v.poster) out.push(issue(section.id, 'poster', null, 'required'));
    }
    out.push(...mediaIssues(section.data, section.id, shown, ctx), ...videoIssues(section, ctx), ...linkIssues(section.data, section.id, ctx, anchors));
    for (const md of markdownFields(section)) {
      for (const lang of shown) out.push(...markdownIssues(md.value[lang] ?? '', lang, ctx, section.id, md.path, anchors));
    }
  }
  // the home page's <title> without an SEO title is the product alone (api.ts): no fallback to count there
  out.push(...seoIssues(doc.seo, page.langs, ctx, 'seo', page.kind === 'home' ? null : page.title));
  return dedupe(out);
}

/** Problems of a global's value before it goes live (the site is offered in Arabic and English). */
export function globalIssues(key: CmsGlobalKey, value: unknown, ctx: LinkContext): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  for (const path of requiredGlobalTexts(key, value)) {
    const v = path.split('.').reduce<unknown>((o, k) => (o && typeof o === 'object' ? (o as Record<string, unknown>)[k] : undefined), value) as Partial<L> | undefined;
    for (const lang of ['ar', 'en'] as const) if (blank(v?.[lang])) out.push(issue(null, path, lang, 'required'));
  }
  out.push(...linkIssues(value, null, ctx));
  if (key === 'seo_defaults') {
    const og = (value as { ogImageMediaId: number | null }).ogImageMediaId;
    if (og !== null && !ctx.media.has(og)) out.push(issue(null, 'ogImageMediaId', null, 'link_broken'));
    else if (og !== null && kindOf(ctx.media.get(og)!) !== 'image') out.push(issue(null, 'ogImageMediaId', null, 'media_kind'));
  }
  return dedupe(out);
}

/** Problems of a blog / help post before it goes live (`hasPath` false: a help article without its category). */
export function postIssues(
  post: { title: L; bodyMd: L; langs: readonly Lang[]; seo: SiteSeo; coverMediaId: number | null; hasPath?: boolean },
  ctx: LinkContext,
): CmsPublishIssue[] {
  const out: CmsPublishIssue[] = [];
  // a help article lives at /help/<category>/<slug>: without a category it has no address
  if (post.hasPath === false) out.push(issue(null, 'categoryId', null, 'required'));
  for (const lang of post.langs) {
    if (blank(post.title[lang])) out.push(issue(null, 'title', lang, 'required'));
    if (blank(post.bodyMd[lang])) out.push(issue(null, 'bodyMd', lang, 'required'));
    if (post.bodyMd[lang].length > CMS_LIMITS.postBodyMax) out.push(issue(null, 'bodyMd', lang, 'too_long'));
    out.push(...markdownIssues(post.bodyMd[lang], lang, ctx, null, 'bodyMd'));
  }
  if (post.coverMediaId !== null) {
    const cover = ctx.media.get(post.coverMediaId);
    if (!cover) out.push(issue(null, 'coverMediaId', null, 'link_broken'));
    else if (kindOf(cover) !== 'image') out.push(issue(null, 'coverMediaId', null, 'media_kind'));
    else for (const lang of post.langs) if (blank(cover.alt[lang])) out.push(issue(null, 'coverMediaId', lang, 'alt_missing'));
  }
  out.push(...seoIssues(post.seo, post.langs, ctx, 'seo', post.title));
  return dedupe(out);
}

function dedupe(list: CmsPublishIssue[]): CmsPublishIssue[] {
  const seen = new Set<string>();
  return list.filter((i) => {
    const k = `${i.sectionId}|${i.path}|${i.lang}|${i.code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
