/**
 * Links in the editor (docs/SAAS-DESIGN.md §5.3 "Pickers"): a target is a CMS page (its public path), an in-page
 * anchor (`#pricing`) or a URL from the allowlist `https | mailto | tel | wa.me | same-site path` (@ecms/shared
 * isSafeHref, the rule the API's zod check and the renderer apply too). Pure helpers for the link picker and the
 * publish check's broken-link rule.
 */
import { isSafeHref, type CmsPageKind } from '@ecms/shared';

export type LinkTargetKind = 'page' | 'anchor' | 'url';

/** Pages without a public path of their own (the renderer answers them for errors). */
const SYSTEM_KINDS: ReadonlySet<string> = new Set<CmsPageKind>(['system_404', 'system_500']);

/** The Arabic public path of a marketing-site page ('/' for home, '/<slug>' otherwise); null for the 404 / 500 pages. */
export function pagePublicPath(page: { kind: string; slug: string }): string | null {
  if (SYSTEM_KINDS.has(page.kind)) return null;
  return page.kind === 'home' ? '/' : `/${page.slug}`;
}

/** The English path of a public path ('/' → '/en', '/pricing' → '/en/pricing'). */
export const englishPath = (path: string): string => (path === '/' ? '/en' : `/en${path}`);

/**
 * Same-site paths that are not CMS pages but always exist on the platform host (rendered by ecms-site from data, or
 * the SPA): a link to them is never «broken». Trailing `*` = the path and anything under it.
 */
export const BUILT_IN_PATHS: readonly string[] = ['/signup', '/signin', '/blog*', '/help*', '/download', '/downloads', '/admin*', '/files/*'];

const builtIn = (path: string, list: readonly string[]): boolean =>
  list.some((p) => {
    if (!p.endsWith('*')) return path === p;
    const base = p.slice(0, -1).replace(/\/$/, '');
    return path === base || path.startsWith(`${base}/`);
  });

/** The kind of target an href is (for the picker's tab). */
export function linkTargetKind(href: string, pagePaths: ReadonlySet<string>): LinkTargetKind {
  if (href.startsWith('#')) return 'anchor';
  if (href.startsWith('/') && pagePaths.has(stripLang(pathOf(href)))) return 'page';
  return 'url';
}

/** The path of a same-site href without its query and fragment. */
export const pathOf = (href: string): string => href.replace(/[?#].*$/s, '') || '/';

/** '/en/pricing' → '/pricing', '/en' → '/' (links are checked against the Arabic paths). */
export const stripLang = (path: string): string => (path === '/en' ? '/' : path.startsWith('/en/') ? path.slice(3) : path);

/**
 * Whether a same-site href points nowhere: a path that is neither a CMS page nor a built-in route, or an anchor that
 * no section of the page carries. External links (https, mailto, tel, wa.me) are never checked.
 */
export function isBrokenLink(
  href: string, pagePaths: ReadonlySet<string>, anchors: ReadonlySet<string>, builtInPaths: readonly string[] = BUILT_IN_PATHS,
): boolean {
  if (href.startsWith('#')) return !anchors.has(href.slice(1));
  if (!href.startsWith('/')) return false;
  const path = stripLang(pathOf(href));
  const p = path.length > 1 ? path.replace(/\/+$/, '') : path;
  return !pagePaths.has(p) && !builtIn(p, builtInPaths);
}

/** A URL typed in the picker, made allowlisted when it can be: 'wa.me/2010…' and 'example.com' get https://. */
export function normalizeHref(input: string): string {
  const s = input.trim();
  if (!s) return s;
  if (isSafeHref(s)) return s;
  if (/^(?:www\.)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:[/?#].*)?$/i.test(s)) return `https://${s}`;
  return s;
}

/** A WhatsApp click-to-chat link for a number in international digits ('2010…'). */
export const whatsappHref = (digits: string): string => `https://wa.me/${digits.replace(/\D/g, '')}`;

/** The public path of a page in the editor's scope (SiteEditorApi.publicPath; the marketing site's rule without one). */
export function publicPathIn(api: { publicPath?(page: { kind: string; slug: string }): string | null } | null | undefined, page: { kind: string; slug: string }): string | null {
  return api?.publicPath ? api.publicPath(page) : pagePublicPath(page);
}
