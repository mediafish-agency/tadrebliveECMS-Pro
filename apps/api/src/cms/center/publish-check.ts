/**
 * Publish validation of a center page (docs/SAAS-DESIGN.md §6; the CMS's publish-check.ts rules over the CENTER block
 * catalog), as CenterPublishIssue[] (422 site_publish_invalid with `details.issues`). Saving a draft only checks the
 * schema; before a page goes live:
 *  - the title and every required field are filled in each language the page is offered in (the site's languages ∩ the
 *    page's), unless the section is hidden in it (CENTER_BLOCK_CATALOG.missingRequired);
 *  - the guardian's consent is confirmed AND stamped by the server for every achievement / testimonial / gallery that
 *    shows a student (consentIssues(): code `consent_missing`);
 *  - every image is a live item of this center's library with alt text in each shown language;
 *  - links pass isSafeHref and internal ones resolve: a page of this site (any page not archived: the starter's pages
 *    link to each other and are published one by one), a published course / teacher, the staff app's root routes
 *    (/admin…), the center's own files, or an anchor of the page; Markdown links and images likewise (images only from
 *    the center's own library);
 *  - SEO title ≤ 60 and description ≤ 160 characters; a video facade has its self-hosted poster (decoration: no alt
 *    text asked for it — CENTER_DECORATIVE_MEDIA).
 * Pure: the caller loads what links and media resolve against (CenterLinkContext).
 */
import {
  CENTER_BLOCK_CATALOG, CENTER_BLOCKS, CENTER_SPA_ROOT_PATHS, CMS_LIMITS, consentIssues, isAllowedImageSrc, isCenterBlockType, isCenterDecorativeMedia, isSafeHref, matchesAnyPath,
  type BlockDef, type BlockField, type CenterPageDoc, type CenterPublishIssue, type CenterSection, type L, type Lang,
} from '@ecms/shared';
import { markdownRefs } from '../markdown.js';
import { normalizePath, stripLangPrefix } from '../paths.js';
import { centerShaOfPublicPath } from './storage.js';

export interface CenterMediaInfo {
  id: number;
  sha256: string;
  alt: L;
}

export interface CenterLinkContext {
  tenantId: number;
  /** Arabic paths of the site: its pages (not archived), published course / teacher pages */
  paths: ReadonlySet<string>;
  /** live media items, by id */
  media: ReadonlyMap<number, CenterMediaInfo>;
}

/** Paths a center site always has (ecms-site serves them from other data). */
const FIXED_PATHS = new Set(['/', '/robots.txt', '/sitemap.xml']);

const issue = (sectionId: string | null, path: string, lang: Lang | null, code: CenterPublishIssue['code']): CenterPublishIssue => ({ sectionId, path, lang, code });
const blank = (s: string | undefined | null): boolean => !s || !s.trim();

function fileExists(path: string, ctx: CenterLinkContext): boolean {
  const sha = centerShaOfPublicPath(ctx.tenantId, path);
  if (!sha) return false;
  for (const m of ctx.media.values()) if (m.sha256 === sha) return true;
  return false;
}

/** Whether an internal link (`/…`, `#…`) resolves on this center's site; external links: true (the schema checked them). */
export function centerLinkOk(href: string, ctx: CenterLinkContext, anchors?: ReadonlySet<string>): boolean {
  if (href.startsWith('#')) return !anchors || anchors.has(href.slice(1));
  if (!href.startsWith('/')) return true;
  const path = stripLangPrefix(normalizePath(href));
  if (path.startsWith('/files/')) return fileExists(path, ctx);
  return FIXED_PATHS.has(path) || ctx.paths.has(path) || matchesAnyPath(CENTER_SPA_ROOT_PATHS, path);
}

function walk(value: unknown, path: string, visit: (v: unknown, path: string, key: string) => void, key = ''): void {
  visit(value, path, key);
  if (Array.isArray(value)) value.forEach((v, i) => walk(v, path ? `${path}.${i}` : String(i), visit, String(i)));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) walk(v, path ? `${path}.${k}` : k, visit, k);
}

/** The Markdown values of a section (fields of kind 'markdown', also inside lists) with their paths. */
function markdownFields(section: CenterSection): { path: string; value: L }[] {
  if (!isCenterBlockType(section.type)) return [];
  const out: { path: string; value: L }[] = [];
  const visit = (fields: readonly BlockField[], data: Record<string, unknown> | undefined, prefix: string) => {
    for (const f of fields) {
      const v = data?.[f.key];
      if (f.kind === 'markdown' && v && typeof v === 'object') out.push({ path: prefix + f.key, value: v as L });
      if (f.kind === 'list' && f.item && !f.scalar && Array.isArray(v)) v.forEach((item, i) => visit(f.item!, item as Record<string, unknown>, `${prefix}${f.key}.${i}.`));
    }
  };
  visit((CENTER_BLOCKS[section.type] as unknown as BlockDef).fields, section.data as Record<string, unknown>, '');
  return out;
}

function markdownIssues(md: string, lang: Lang, ctx: CenterLinkContext, sectionId: string | null, path: string, anchors?: ReadonlySet<string>): CenterPublishIssue[] {
  const out: CenterPublishIssue[] = [];
  for (const ref of markdownRefs(md)) {
    if (ref.kind === 'image') {
      if (!isAllowedImageSrc(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
      else if (!fileExists(ref.target, ctx)) out.push(issue(sectionId, path, lang, 'link_broken'));
    } else if (!isSafeHref(ref.target)) out.push(issue(sectionId, path, lang, 'link_unsafe'));
    else if (!centerLinkOk(ref.target, ctx, anchors)) out.push(issue(sectionId, path, lang, 'link_broken'));
  }
  return out;
}

function mediaIssues(data: unknown, sectionId: string | null, shown: readonly Lang[], ctx: CenterLinkContext, type = ''): CenterPublishIssue[] {
  const out: CenterPublishIssue[] = [];
  walk(data, '', (v, path) => {
    if (!v || typeof v !== 'object' || Array.isArray(v)) return;
    const ref = v as { mediaId?: unknown; alt?: Partial<L> };
    if (typeof ref.mediaId !== 'number') return;
    const media = ctx.media.get(ref.mediaId);
    if (!media) {
      out.push(issue(sectionId, path, null, 'link_broken'));
      return;
    }
    if (isCenterDecorativeMedia(type, path)) return; // drawn with alt="" inside the named element (a video's poster)
    for (const lang of shown) if (blank(ref.alt?.[lang]) && blank(media.alt[lang])) out.push(issue(sectionId, path, lang, 'alt_missing'));
  });
  return out;
}

function linkIssues(data: unknown, sectionId: string | null, ctx: CenterLinkContext, anchors?: ReadonlySet<string>): CenterPublishIssue[] {
  const out: CenterPublishIssue[] = [];
  walk(data, '', (v, path, key) => {
    if (key !== 'href' || typeof v !== 'string') return;
    const at = path.slice(0, -'.href'.length) || 'href';
    if (!isSafeHref(v)) out.push(issue(sectionId, at, null, 'link_unsafe'));
    else if (!centerLinkOk(v, ctx, anchors)) out.push(issue(sectionId, at, null, 'link_broken'));
  });
  return out;
}

/** Every problem that keeps a center page document from going live in `langs` (the site's ∩ the page's languages). */
export function centerPageIssues(doc: CenterPageDoc, page: { title: L; langs: readonly Lang[] }, ctx: CenterLinkContext): CenterPublishIssue[] {
  const out: CenterPublishIssue[] = [];
  for (const lang of page.langs) if (blank(page.title[lang])) out.push(issue(null, 'title', lang, 'required'));
  const anchors = new Set(doc.sections.map((s) => s.anchor).filter((a): a is string => !!a));
  for (const section of doc.sections) {
    const shown = page.langs.filter((l) => !section.hidden?.[l]);
    if (!shown.length) continue; // hidden everywhere: never rendered
    if (!isCenterBlockType(section.type)) {
      out.push(issue(section.id, 'type', null, 'required'));
      continue;
    }
    for (const lang of shown) for (const path of CENTER_BLOCK_CATALOG.missingRequired(section, lang)) out.push(issue(section.id, path, lang, 'required'));
    for (const path of consentIssues(section)) out.push(issue(section.id, path, null, 'consent_missing'));
    if (section.type === 'video') {
      const v = section.data as { youtubeId: string | null; poster: unknown };
      if (v.youtubeId && !v.poster) out.push(issue(section.id, 'poster', null, 'required'));
    }
    out.push(...mediaIssues(section.data, section.id, shown, ctx, section.type), ...linkIssues(section.data, section.id, ctx, anchors));
    for (const md of markdownFields(section)) for (const lang of shown) out.push(...markdownIssues(md.value[lang] ?? '', lang, ctx, section.id, md.path, anchors));
  }
  for (const lang of page.langs) {
    if (doc.seo.title[lang].length > CMS_LIMITS.seoTitleMax) out.push(issue(null, 'seo.title', lang, 'seo_title_long'));
    if (doc.seo.description[lang].length > CMS_LIMITS.seoDescriptionMax) out.push(issue(null, 'seo.description', lang, 'seo_description_long'));
  }
  if (doc.seo.ogImageMediaId !== null && !ctx.media.has(doc.seo.ogImageMediaId)) out.push(issue(null, 'seo.ogImageMediaId', null, 'link_broken'));
  return dedupe(out);
}

/** Problems of the site-wide settings that go live with «نشر الموقع» (links of the header / footer, the SEO image). */
export function centerSettingsIssues(s: { header: unknown; footer: unknown; seoDefaults: { ogImageMediaId: number | null } }, ctx: CenterLinkContext): CenterPublishIssue[] {
  const out = [...linkIssues(s.header, null, ctx).map((i) => ({ ...i, path: `header.${i.path}` })), ...linkIssues(s.footer, null, ctx).map((i) => ({ ...i, path: `footer.${i.path}` }))];
  if (s.seoDefaults.ogImageMediaId !== null && !ctx.media.has(s.seoDefaults.ogImageMediaId)) out.push(issue(null, 'seoDefaults.ogImageMediaId', null, 'link_broken'));
  return dedupe(out);
}

function dedupe(list: CenterPublishIssue[]): CenterPublishIssue[] {
  const seen = new Set<string>();
  return list.filter((i) => {
    const k = `${i.sectionId}|${i.path}|${i.lang}|${i.code}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
