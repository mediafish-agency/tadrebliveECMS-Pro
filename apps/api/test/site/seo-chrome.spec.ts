/**
 * SEO-A: the copy deck's SEO rows for the site's own views (docs/design/copy/seo.md, built by seo.py) are what renders:
 * `/blog`, `/help`, `/signin`, `/signin?find=1` (site-kit/i18n.ts, through renderPlatformView) and `/signup` (the app's
 * page: apps/web/public/i18n/signup/*.json docTitle / docDescription). A change on one side only fails here.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { seoTitle, type Lang } from '@ecms/shared';
import { renderPlatformView, type SiteView } from '../../src/site-kit/api.js';
import { GLOBALS, MEDIA, ORIGIN, POSTS, SETTINGS, plans } from './fixtures.js';

const ROOT = resolve(__dirname, '../../../..');
const unpipe = (s: string) => s.replace(/\\\|/g, '|');

/** seo.md's row of a path: [arTitle, arDesc, enTitle, enDesc] (the counts in brackets dropped). */
function deckRow(path: string): [string, string, string, string] {
  const md = readFileSync(resolve(ROOT, 'docs/design/copy/seo.md'), 'utf8');
  const line = md.split('\n').find((l) => l.startsWith(`| \`${path}\` |`));
  if (!line) throw new Error(`seo.md has no row ${path}`);
  const cells = line.split(/(?<!\\)\|/).slice(2, 6).map((c) => unpipe(c.trim()).replace(/ \(\d+\)$/, ''));
  return cells as [string, string, string, string];
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

function render(v: SiteView, lang: Lang, path: string) {
  return renderPlatformView({
    lang, path: lang === 'en' ? `/en${path}` : path, origin: ORIGIN, globals: { ...GLOBALS, seoDefaults: null }, plans: plans(true), settings: SETTINGS, media: MEDIA, posts: POSTS,
    view: v, baseDomain: 'ecms.tadreb.live', preview: false, csp: 'site',
  }).html;
}

describe('the chrome views render their seo.md rows', () => {
  const views: [string, SiteView, string][] = [
    ['/blog', { kind: 'blog-index', page: 1 }, '/blog'],
    ['/help', { kind: 'help-hub' }, '/help'],
    ['/signin', { kind: 'signin', find: false, baseDomain: 'ecms.tadreb.live' }, '/signin'],
    ['/signin?find=1', { kind: 'signin', find: true, baseDomain: 'ecms.tadreb.live' }, '/signin'],
  ];
  for (const [row, view, path] of views) {
    it(row, () => {
      const [arT, arD, enT, enD] = deckRow(row);
      for (const [lang, title, desc] of [['ar', arT, arD], ['en', enT, enD]] as const) {
        const html = render(view, lang, path);
        expect(html, `${row} ${lang}`).toContain(`<title>${esc(seoTitle(title, 'ECMS Pro'))}</title>`);
        expect(html, `${row} ${lang}`).toContain(`<meta name="description" content="${esc(desc)}">`);
      }
    });
  }

  it('/signup: the app page\'s tab title and description', () => {
    const [arT, arD, enT, enD] = deckRow('/signup');
    for (const [lang, title, desc] of [['ar', arT, arD], ['en', enT, enD]] as const) {
      const json = JSON.parse(readFileSync(resolve(ROOT, `apps/web/public/i18n/signup/${lang}.json`), 'utf8')) as Record<string, string>;
      expect(json['docTitle'], lang).toBe(`${title} — ECMS Pro`);
      expect(json['docDescription'], lang).toBe(desc);
    }
  });
});
