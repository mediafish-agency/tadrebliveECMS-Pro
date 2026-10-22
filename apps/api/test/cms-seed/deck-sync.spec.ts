/**
 * The copy deck (docs/design/copy/**) mirrors the CMS seed (apps/api/src/cms/seed/**), which is the source of truth
 * since C1b: a text changed on one side only fails here, with the file and the text to fix.
 *  - The help articles, the blog posts and the legal texts are compared whole: front matter, then the Arabic and the
 *    English Markdown, line for line. R5: a legal page publishes its text without the sections of a closed gate
 *    (cms/seed/gates.ts), and the privacy and cookie policies as published are exactly the texts the lawyer approved
 *    (docs/design/copy/drafts/*-v2.md).
 *  - Every other seeded text (page sections, titles, SEO, globals, categories, the plan's texts) must appear in the deck
 *    as it is (Markdown emphasis, links and «[للمراجعة …]» notes aside), or fill one of the deck's `{{placeholder}}`
 *    templates with texts of the deck («جرّب {{feature}} في مركزك»).
 *  - The deck's own Arabic lint (docs/design/copy/lint.py) is clean, when python3 is installed.
 */
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { L } from '@ecms/shared';
import {
  BLOG_POSTS, HELP_ARTICLES, LEGAL_TEXTS, SEED_CATEGORIES, SEED_GLOBAL_KEYS, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS,
  ALL_GATES, NO_GATES, legalBody, legalTextFor, seedGlobals, seedPageDoc,
} from '../../src/cms/seed/index.js';
import { manifestLibrary } from './manifest-media.js';

const ROOT = resolve(__dirname, '../../../..');
const COPY = join(ROOT, 'docs/design/copy');

const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((n) => (statSync(join(dir, n)).isDirectory() ? files(join(dir, n)) : n.endsWith('.md') ? [join(dir, n)] : []));
const read = (rel: string) => readFileSync(join(COPY, rel), 'utf8');

/* ------------------------------------------------------------------ long-form: whole Markdown */

function frontMatter(text: string): { fm: Record<string, string | string[]>; rest: string } {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return { fm: {}, rest: text };
  const fm: Record<string, string | string[]> = {};
  for (const line of m[1]!.split('\n')) {
    const mm = /^([a-z_]+): (.*)$/.exec(line);
    if (!mm) continue;
    const v = mm[2]!.trim();
    fm[mm[1]!] = v.startsWith('[') ? v.slice(1, -1).split(',').map((x) => x.trim()) : v.replace(/^"(.*)"$/, '$1');
  }
  return { fm, rest: text.slice(m[0].length) };
}

/** `seo_title_*` (each language falls back to its title), or undefined when the post has none. */
const seoTitleOf = (fm: Record<string, string | string[]>): L | undefined =>
  fm['seo_title_ar'] || fm['seo_title_en']
    ? { ar: (fm['seo_title_ar'] ?? fm['title_ar']) as string, en: (fm['seo_title_en'] ?? fm['title_en']) as string }
    : undefined;

const trimBlank = (lines: string[]) => {
  while (lines.length && !lines[0]!.trim()) lines.shift();
  while (lines.length && !lines[lines.length - 1]!.trim()) lines.pop();
  return lines;
};
const isReviewNote = (s: string) => /^\[(للمراجعة|REVIEW)[:\]]/.test(s.trim());

/** The deck's `## العربية` and `## English` sections (no `---` rule, no closing review notes). */
function sections(md: string): L {
  const lines = md.split('\n');
  const a = lines.indexOf('## العربية');
  const e = lines.indexOf('## English');
  expect(a, 'an «## العربية» section').toBeGreaterThanOrEqual(0);
  expect(e, 'an «## English» section').toBeGreaterThan(a);
  const ar = trimBlank(lines.slice(a + 1, e));
  if (ar[ar.length - 1] === '---') ar.pop();
  const en = trimBlank(lines.slice(e + 1));
  while (en.length && (isReviewNote(en[en.length - 1]!) || !en[en.length - 1]!.trim())) en.pop();
  return { ar: trimBlank(ar).join('\n'), en: en.join('\n') };
}

describe('copy deck ↔ CMS seed: help, blog, legal', () => {
  it('help articles', () => {
    const deck = readdirSync(join(COPY, 'help')).filter((n) => /^\d\d-.*\.md$/.test(n)).sort();
    expect(HELP_ARTICLES.map((a) => a.file)).toEqual(deck);
    for (const a of HELP_ARTICLES) {
      const { fm, rest } = frontMatter(read(`help/${a.file}`));
      expect({ slug: a.slug, category: a.category, title: a.title, seoTitle: a.seoTitle, excerpt: a.excerpt, requires: a.requires }, a.file).toEqual({
        slug: fm['slug'], category: fm['category'], title: { ar: fm['title_ar'], en: fm['title_en'] }, seoTitle: seoTitleOf(fm),
        excerpt: { ar: fm['excerpt_ar'], en: fm['excerpt_en'] }, requires: fm['requires'],
      });
      expect(a.body, a.file).toEqual(sections(rest));
    }
  });

  it('blog posts', () => {
    const deck = readdirSync(join(COPY, 'blog')).filter((n) => /^\d\d-.*\.md$/.test(n)).sort();
    expect(BLOG_POSTS.map((p) => p.file)).toEqual(deck);
    for (const p of BLOG_POSTS) {
      const { fm, rest } = frontMatter(read(`blog/${p.file}`));
      expect({ slug: p.slug, tags: p.tags, author: p.author, title: p.title, seoTitle: p.seoTitle, excerpt: p.excerpt }, p.file).toEqual({
        slug: fm['slug'], tags: fm['tags'], author: { ar: fm['author_ar'], en: fm['author_en'] }, title: { ar: fm['title_ar'], en: fm['title_en'] },
        seoTitle: seoTitleOf(fm), excerpt: { ar: fm['excerpt_ar'], en: fm['excerpt_en'] },
      });
      expect(p.body, p.file).toEqual(sections(rest));
    }
  });

  it('legal texts, and each legal page shows its text under the draft notice (R5: without a closed gate\'s sections)', () => {
    expect(LEGAL_TEXTS.map((t) => t.file).sort()).toEqual(readdirSync(join(COPY, 'legal')).filter((n) => n.endsWith('.md')).sort());
    for (const t of LEGAL_TEXTS) {
      expect(t.body, t.file).toEqual(sections(read(`legal/${t.file}`)));
      const page = SEED_PAGES.find((p) => p.slug === `legal/${t.key}`)!;
      expect((page.doc.sections[1]!.data as { body: L }).body, t.file).toEqual(legalBody(legalTextFor(t, NO_GATES)));
      // the page with every gate open: the deck's whole text
      if (t.gated?.length) expect((page.gated!.doc.sections[1]!.data as { body: L }).body, t.file).toEqual(legalBody(t.body));
      else expect(page.gated, t.file).toBeUndefined();
      expect(legalTextFor(t, ALL_GATES), t.file).toEqual(t.body);
    }
  });

  it('R5: the privacy and cookie policies as published are the texts the lawyer approved (drafts/*-v2.md), version 2.0', () => {
    for (const key of ['privacy', 'cookies'] as const) {
      const t = LEGAL_TEXTS.find((x) => x.key === key)!;
      expect(legalTextFor(t, NO_GATES), key).toEqual(sections(read(`drafts/${key}-v2.md`)));
      expect(t.version, key).toBe('2.0');
      expect(SEED_PAGES.find((p) => p.slug === `legal/${key}`)!.legalVersion, key).toBe('2.0');
    }
  });
});

/* ------------------------------------------------------------------ every other text: present in the deck */

/** Markdown emphasis and links reduced to their text, review notes dropped, the table pipe unescaped, spaces collapsed. */
const plain = (s: string) => s
  .replace(/\s*\[(?:للمراجعة|REVIEW)\b[^\]]*\]/g, '')
  .replace(/\[([^\]]+)\]\([^)\s]+\)/g, '$1')
  .replace(/\*\*/g, '')
  .replace(/\\\|/g, '|')
  .replace(/\s+/g, ' ')
  .trim();

/** every deck file but the articles, posts and legal texts (compared whole above) */
const DECK_FILES = files(COPY).filter((f) => !/\/(?:help|blog)\/\d\d-[^/]*\.md$|\/legal\//.test(f));
const DECK = plain(DECK_FILES.map((f) => readFileSync(f, 'utf8')).join('\n'));
const DECK_LOWER = DECK.toLowerCase();

/** The deck's table cells and list lines that hold a `{{placeholder}}`, as anchored patterns. */
const TEMPLATES: RegExp[] = DECK_FILES.flatMap((f) => readFileSync(f, 'utf8').split('\n'))
  .flatMap((line) => line.split(/(?<!\\)\|/))
  .map((cell) => plain(cell.replace(/^\s*[-*]\s+/, '')))
  .filter((cell) => /\{\{[a-z]+\}\}/i.test(cell))
  .map((cell) => new RegExp(`^${cell.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\\\{\\\{[a-z]+\\\}\\\}/gi, '(.+)')}$`));

function inDeck(text: string): boolean {
  const t = plain(text);
  if (!t || DECK.includes(t)) return true;
  // a sentence with a link the deck lists apart (the 404 page's «دخول»): its text and the link's, each in the deck
  const parts = text.split(/\[([^\]]+)\]\([^)\s]+\)/);
  if (parts.length > 1) return parts.every((x) => inDeck(x));
  // a template filled with texts of the deck («جرّب {{feature}} في مركزك» → «جرّب شاشة الاستقبال في مركزك»)
  for (const re of TEMPLATES) {
    const m = re.exec(t);
    if (m && m.slice(1).every((g) => DECK_LOWER.includes(g.toLowerCase()))) return true;
  }
  return false;
}

/** The pieces of a seeded text the deck must hold: a Markdown text line by line, headings and list marks aside. */
function pieces(text: string): string[] {
  if (!text.includes('\n')) return [text];
  return text.split('\n').map((line) => line.replace(/^\s*(?:#{1,6}|>|[-*]|\d+\.)\s+/, '')).filter((line) => line.trim() && !/^\[![a-z]+\]$/.test(line.trim()));
}

function stringsOf(value: unknown, path = ''): [string, string][] {
  if (typeof value === 'string') return [[path, value]];
  if (Array.isArray(value)) return value.flatMap((v, i) => stringsOf(v, `${path}.${i}`));
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([k, v]) => {
      const p = path ? `${path}.${k}` : k;
      if (v && typeof v === 'object' && typeof (v as L).ar === 'string' && typeof (v as L).en === 'string') return [[`${p}.ar`, (v as L).ar], [`${p}.en`, (v as L).en]] as [string, string][];
      if (['href', 'id', 'type', 'variant', 'anchor', 'icon', 'mock', 'visual', 'size', 'screen', 'device', 'form', 'kind', 'slug', 'category', 'file', 'defaultPeriod', 'width', 'background', 'spacing', 'hidden', 'frame', 'framePath'].includes(k)) return [];
      return stringsOf(v, p);
    });
  }
  return [];
}

describe('copy deck ↔ CMS seed: every other text', () => {
  const missing = (owner: string, value: unknown) =>
    stringsOf(value).flatMap(([path, text]) => pieces(text).filter((x) => !inDeck(x)).map((x) => `${owner} ${path}: «${x}»`));

  it('page texts and SEO (legal bodies aside: compared whole above)', () => {
    const out = SEED_PAGES.flatMap((p) => missing(p.slug, {
      title: p.title,
      seo: p.doc.seo,
      sections: p.doc.sections.filter((s) => !(p.kind === 'legal' && s.type === 'rich-text')),
    }));
    expect(out).toEqual([]);
  });

  it('Phase 7: the texts a page shows only WITH the media (the real screens, the how-to tours)', () => {
    const lib = manifestLibrary();
    const out = SEED_PAGES.filter((p) => p.media).flatMap((p) => missing(p.slug, { sections: seedPageDoc(p, lib.ctx).sections }));
    expect(out).toEqual([]);
  });

  it('globals, categories, the plan texts and the posts’ SEO', () => {
    const g = seedGlobals();
    const out = [
      ...SEED_GLOBAL_KEYS.flatMap((k) => missing(`global ${k}`, g[k])),
      ...missing('categories', SEED_CATEGORIES.map((c) => ({ name: c.name, description: c.description }))),
      ...missing('plan', { tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES.map((f) => f.text) }),
      ...SEED_POSTS.flatMap((p) => missing(`post ${p.slug}`, { seo: p.seo })),
    ];
    expect(out).toEqual([]);
  });

  it('the matcher is not a rubber stamp', () => {
    expect(inDeck('مركزك التعليمي في نظام واحد')).toBe(true);
    expect(inDeck('جرّب شاشة الاستقبال في مركزك')).toBe(true);
    expect(inDeck('مركزك التعليمي في نظامين')).toBe(false);
    expect(inDeck('جرّب شيئًا لم يُكتب في مركزك')).toBe(false);
  });
});

/* ------------------------------------------------------------------ the deck's Arabic lint */

const python = spawnSync('python3', ['--version']).status === 0;

describe.skipIf(!python)('copy deck: Arabic lint (lint.py)', () => {
  it('is clean', () => {
    const r = spawnSync('python3', ['-I', join(COPY, 'lint.py'), COPY], { encoding: 'utf8' });
    expect(r.stdout.trim()).toBe('arabic lint: clean');
    expect(r.status).toBe(0);
  });
});
