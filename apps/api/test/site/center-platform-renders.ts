/**
 * The platform marketing renders the S2 byte-identity spec fingerprints (center-platform-bytes.spec.ts): the showcase
 * pages (every platform block in every layout) in both languages, live and preview, and every built-in view, at a
 * fixed clock. The same function was run on the base of S2 (int 15ba05d = p3-0) to record the expected hashes — the
 * center renderer must not change one byte of the marketing site.
 */
import { createHash } from 'node:crypto';
import { renderPlatformPage, renderPlatformView, renderPreviewDocument, type SiteView } from '../../src/site-kit/api.js';
import { GLOBALS, MEDIA, ORIGIN, POSTS, SETTINGS, draft, live, page, plans, showcaseDocs } from './fixtures.js';

const sha = (s: string): string => createHash('sha256').update(s).digest('hex').slice(0, 16);
const fp = (r: { status: number; headers: Record<string, string>; html: string }): string => sha(`${r.status}\n${JSON.stringify(r.headers)}\n${r.html}`);

/** name → fingerprint (status, headers and the whole document). The caller fixes the clock first. */
export function platformFingerprints(): Record<string, string> {
  const out: Record<string, string> = {};
  showcaseDocs().forEach((doc, i) => {
    for (const lang of ['ar', 'en'] as const) {
      const p = page(doc, { id: 100 + i, slug: i === 0 ? 'home' : `showcase-${i}`, kind: i === 0 ? 'home' : 'standard' });
      const path = lang === 'ar' ? (i === 0 ? '/' : `/p/showcase-${i}`) : i === 0 ? '/en' : `/en/p/showcase-${i}`;
      out[`page-${i}-${lang}`] = fp(renderPlatformPage(live(p, { lang, path })));
      out[`preview-${i}-${lang}`] = fp(renderPreviewDocument(draft(p, { lang, path })));
    }
  });
  const views: [string, SiteView][] = [
    ['blog-index', { kind: 'blog-index', page: 1 }],
    ['blog-tag', { kind: 'blog-tag', tag: 'news' }],
    ['blog-post', { kind: 'blog-post', post: POSTS.blog[0]! }],
    ['help-hub', { kind: 'help-hub' }],
    ['help-category', { kind: 'help-category', category: POSTS.categories[0]! }],
    ['help-article', { kind: 'help-article', category: POSTS.categories[0]!, post: POSTS.help[0]! }],
    ['help-search', { kind: 'help-search', q: 'إيصال', results: POSTS.help }],
    ['signin', { kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live' }],
    ['signin-find', { kind: 'signin', find: true, baseDomain: 'ecms.tadreb.live' }],
    ['not-found', { kind: 'not-found' }],
    ['error', { kind: 'error' }],
  ];
  for (const [name, view] of views) {
    for (const lang of ['ar', 'en'] as const) {
      out[`view-${name}-${lang}`] = fp(renderPlatformView({
        lang, path: lang === 'ar' ? '/x' : '/en/x', origin: ORIGIN, globals: GLOBALS, plans: plans(true), settings: SETTINGS, media: MEDIA, posts: POSTS,
        assets: { css: '/site.css?v=12345678', js: '/site.js?v=abcdef01', fonts: { ar: '/media/rubik-arabic-wght-normal-X.woff2' } },
        view, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site',
      }));
    }
  }
  return out;
}
