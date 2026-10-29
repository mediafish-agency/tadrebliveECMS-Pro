/**
 * Paths of a published center site (S2; @ecms/shared SITE_PATHS, CENTER_PAGE_PATHS): which page, course or teacher a
 * path shows, in which language, the header / footer menus and the sitemap entries. Pure: ecms-site (center-handler)
 * and the renderer (layout) share it. English lives under `/en` only when the center turned it on AND the page is
 * offered and complete in English.
 */
import {
  CENTER_PAGE_PATHS, CENTER_PAGE_TITLES, SITE_PATHS, centerPagePath, isCenterSlug, isEnglishText, matchesAnyPath, type CenterPageKind, type Lang, type PublicCourse,
  type PublicTeacher,
} from '@ecms/shared';
import type { SitemapEntry } from '../../sitemap.js';
import { CT } from './i18n.js';
import type { CenterModel, CenterPageModel } from './model.js';
import { centerLangPath } from './ui.js';
import { centerPageComplete, tlOr } from './seo.js';

export type CenterRoute =
  | { kind: 'page'; lang: Lang; page: CenterPageModel }
  | { kind: 'course'; lang: Lang; slug: string }
  | { kind: 'teacher'; lang: Lang; slug: string }
  | { kind: 'not-found'; lang: Lang }
  | { kind: 'robots' }
  | { kind: 'sitemap' };

/** A site path (SITE_PATHS) of a center host; every other path is not the site's (the SPA's, the API's …). */
export const isCenterSitePath = (path: string): boolean => matchesAnyPath(SITE_PATHS, path);

/** The page of `kind` (a fixed kind) or the custom page `slug`, when published. */
export function pageOf(m: CenterModel, kind: CenterPageKind, slug = ''): CenterPageModel | null {
  return m.pages.find((p) => p.kind === kind && (kind !== 'custom' || p.slug === slug)) ?? null;
}

/** Is `page` shown in `lang` (offered by the site and the page, complete in that language)? */
export const pageOffered = (m: CenterModel, page: CenterPageModel, lang: Lang): boolean => centerPageComplete(m, page, lang);

/**
 * SEO-B: a course / teacher page exists in English only when the item has English text (its English title — the
 * public catalog copies the Arabic where there is none, and that is not English), so `/en` never serves an Arabic page
 * dressed in English chrome: otherwise the English path is the 404, without hreflang or a sitemap entry.
 */
export function courseOffered(m: Pick<CenterModel, 'langs'>, c: Pick<PublicCourse, 'title' | 'subject' | 'grade'>, lang: Lang): boolean {
  if (lang === 'ar') return true;
  // the English title the page shows: its own, else the subject and grade (the course card's rule, catalog.ts courseTitle)
  const title = c.title.en.trim() || [c.subject.name.en.trim(), c.grade.name.en.trim()].filter(Boolean).join(' – ');
  return m.langs.includes('en') && isEnglishText(title);
}
export function teacherOffered(m: Pick<CenterModel, 'langs'>, t: Pick<PublicTeacher, 'displayName'>, lang: Lang): boolean {
  return lang === 'ar' || (m.langs.includes('en') && isEnglishText(t.displayName.en));
}

/** What a (normalized, no trailing slash) path of a published center shows; null = not a site path. */
export function resolveCenterRoute(m: CenterModel, path: string): CenterRoute | null {
  if (path === '/robots.txt') return { kind: 'robots' };
  if (path === '/sitemap.xml') return { kind: 'sitemap' };
  if (!isCenterSitePath(path)) return null;
  let lang: Lang = 'ar';
  let rest = path;
  if (path === '/en' || path.startsWith('/en/')) {
    lang = 'en';
    rest = path === '/en' ? '/' : path.slice(3);
    if (!m.langs.includes('en')) return { kind: 'not-found', lang: 'ar' };
  }
  const detail = /^\/(courses|teachers)\/([^/]+)$/.exec(rest);
  if (detail) {
    const slug = detail[2]!;
    if (!isCenterSlug(slug)) return { kind: 'not-found', lang };
    if (detail[1] === 'courses') {
      const c = m.courses.find((x) => x.slug === slug);
      return c && courseOffered(m, c, lang) ? { kind: 'course', lang, slug } : { kind: 'not-found', lang };
    }
    const t = m.teachers.find((x) => x.slug === slug);
    return t && teacherOffered(m, t, lang) ? { kind: 'teacher', lang, slug } : { kind: 'not-found', lang };
  }
  const custom = /^\/p\/([^/]+)$/.exec(rest);
  let page: CenterPageModel | null = null;
  if (custom) page = isCenterSlug(custom[1]!) ? pageOf(m, 'custom', custom[1]!) : null;
  else {
    const kind = (Object.keys(CENTER_PAGE_PATHS) as Exclude<CenterPageKind, 'custom'>[]).find((k) => CENTER_PAGE_PATHS[k] === rest);
    page = kind ? pageOf(m, kind) : null;
  }
  if (!page || !pageOffered(m, page, lang)) return { kind: 'not-found', lang };
  return { kind: 'page', lang, page };
}

/**
 * SEO-B: where an old address of a renamed page / course / teacher (`site_redirects`, in the snapshot) moved — the
 * Arabic or English path of the new one — only while the old path resolves to nothing and the new one to a real page
 * (else the 404 stays). The writer collapses chains; a snapshot is never trusted blindly: at most 5 steps, never a loop.
 */
export function redirectFor(m: CenterModel, path: string): string | null {
  if (!m.redirects.size) return null;
  const en = path.startsWith('/en/');
  let at = en ? path.slice(3) : path;
  const seen = new Set<string>([at]);
  for (let i = 0; i < 5; i++) {
    const next = m.redirects.get(at);
    if (!next || seen.has(next)) return null;
    seen.add(next);
    const target = en ? `/en${next}` : next;
    const r = resolveCenterRoute(m, target);
    // the first live page on the way is the answer (a stale step past it is never followed)
    if (r && (r.kind === 'page' || r.kind === 'course' || r.kind === 'teacher')) return target;
    at = next;
  }
  return null;
}

/** A page's title in `lang`: its own, else the kind's default («المجموعات الدراسية»). */
export function pageTitleOf(page: CenterPageModel, lang: Lang): string {
  return page.title[lang].trim() || (page.kind === 'custom' ? '' : CENTER_PAGE_TITLES[page.kind][lang]) || tlOr(page.title, 'ar');
}

export interface NavItem { label: string; href: string }

/**
 * Phase 9 (p9-int; docs/PHASE9-LMS-PLAN.md §9.3): «التعلّم الإلكتروني» (`/learn`) closes the header menu while the
 * snapshot's learn catalog lists a course — never cut by the menu's own cap, never twice (a center's own link to it
 * stays as it is). A snapshot without `learn` (learning not open, no public course) gets not one byte more.
 */
function withLearnLink(m: CenterModel, lang: Lang, items: NavItem[]): NavItem[] {
  if (!m.learnCourses.length) return items;
  const href = centerLangPath('/learn', lang);
  return items.some((x) => x.href === href) ? items : [...items, { label: CT.learn[lang], href }];
}

/** The header menu: site_settings.header.nav when set, else the published pages marked for the header (then all fixed pages). */
export function headerNav(m: CenterModel, lang: Lang): NavItem[] {
  const offered = (p: CenterPageModel | null): p is CenterPageModel => !!p && pageOffered(m, p, lang);
  const item = (p: CenterPageModel): NavItem | null => {
    const href = centerPagePath(p, lang);
    const label = pageTitleOf(p, lang);
    return href && label ? { label, href } : null;
  };
  const out: NavItem[] = [];
  if (m.settings.header.nav.length) {
    for (const n of m.settings.header.nav) {
      if ('kind' in n) {
        const p = pageOf(m, n.kind);
        const it = offered(p) ? item(p) : null;
        if (it) out.push(it);
      } else if ('pageId' in n) {
        const p = m.pages.find((x) => x.id === n.pageId) ?? null;
        const it = offered(p) ? item(p) : null;
        if (it) out.push(it);
      } else {
        const label = n.link.label[lang].trim();
        if (label) out.push({ label, href: n.link.href });
      }
    }
    return withLearnLink(m, lang, out.slice(0, 8));
  }
  const marked = m.pages.filter((p) => p.nav.header && p.kind !== 'home' && offered(p)).sort((a, b) => a.nav.order - b.nav.order);
  const pages = marked.length ? marked : FIXED_ORDER.map((k) => pageOf(m, k)).filter(offered);
  return withLearnLink(m, lang, pages.map(item).filter((x): x is NavItem => !!x).slice(0, 7));
}

const FIXED_ORDER: Exclude<CenterPageKind, 'custom' | 'home'>[] = ['courses', 'teachers', 'schedule', 'results', 'gallery', 'news', 'about', 'contact', 'register'];

/** The footer's page links: pages marked for the footer, else the fixed pages. */
export function footerNav(m: CenterModel, lang: Lang): NavItem[] {
  const offered = (p: CenterPageModel | null): p is CenterPageModel => !!p && pageOffered(m, p, lang);
  const marked = m.pages.filter((p) => p.nav.footer && offered(p)).sort((a, b) => a.nav.order - b.nav.order);
  const pages = marked.length ? marked : FIXED_ORDER.map((k) => pageOf(m, k)).filter(offered);
  return pages.flatMap((p) => {
    const href = centerPagePath(p, lang);
    const label = pageTitleOf(p, lang);
    return href && label ? [{ label, href }] : [];
  }).slice(0, 10);
}

/** The sitemap of a published center: its indexable pages, course and teacher pages, per language. */
export function centerSitemapEntries(m: CenterModel): SitemapEntry[] {
  const out: SitemapEntry[] = [];
  for (const p of m.pages) {
    if (p.seo.noindex) continue;
    const paths: Partial<Record<Lang, string>> = {};
    for (const lang of m.langs) {
      const path = centerPagePath(p, lang);
      if (path && pageOffered(m, p, lang)) paths[lang] = path;
    }
    if (paths.ar || paths.en) out.push({ paths, lastmod: p.publishedAt });
  }
  const lastmod = m.dataRefreshedAt ?? m.publishedAt;
  // SEO-B: a course / teacher marked «noindex» stays out; its English page only with English text
  for (const c of m.courses) if (!c.seo?.noindex) out.push({ paths: langPaths(`/courses/${c.slug}`, courseOffered(m, c, 'en')), lastmod });
  for (const t of m.teachers) if (!t.seo?.noindex) out.push({ paths: langPaths(`/teachers/${t.slug}`, teacherOffered(m, t, 'en')), lastmod });
  return out;
}

const langPaths = (path: string, english: boolean): Partial<Record<Lang, string>> => (english ? { ar: path, en: `/en${path}` } : { ar: path });
