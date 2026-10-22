/**
 * Phase 9b item 7 — the CMS seed's app gate (apps/api/src/cms/seed/held.ts), without a database: what is marked as
 * needing the app (help article 22, the privacy policy's section «تطبيقات ECMS Pro»), the held form of the privacy page
 * (the section left out, the next one renumbered, every other line as it was, no in-text reference left pointing at a
 * removed or renumbered section), the full form once the app is offered, nothing else in the seed linking to held
 * content (the sync's publish checks would refuse such a link), and seedOffer() failing closed.
 */
import { describe, expect, it } from 'vitest';
import { type L } from '@ecms/shared';
import {
  HELP_ARTICLES, LEGAL_TEXTS, NOTHING_OFFERED, SEED_PAGES, SEED_POSTS, heldLegalText, legalBody, pageHeld, pageUnder, seedGlobals, seedOffer,
  withoutSections, type SeedOffer,
} from '../../src/cms/seed/index.js';
import { bothLangPaths, cmsPostPath } from '../../src/cms/paths.js';

const APPS: SeedOffer = new Set(['apps']);
const privacyText = LEGAL_TEXTS.find((t) => t.key === 'privacy')!;
const privacyPage = SEED_PAGES.find((p) => p.slug === 'legal/privacy')!;
const bodyOf = (doc: unknown): L => ((doc as { sections: { type: string; data: { body: L } }[] }).sections.find((s) => s.type === 'rich-text')!.data.body);
const AR = '٠١٢٣٤٥٦٧٨٩';
const num = (s: string): number => Number([...s].map((c) => (AR.includes(c) ? String(AR.indexOf(c)) : c)).join(''));
const headings = (md: string): string[] => md.split('\n').filter((l) => /^### /.test(l));

describe('the seed\'s app content (Phase 9b item 7)', () => {
  it('marks exactly help article 22 and the privacy policy\'s apps section as needing the app', () => {
    expect(HELP_ARTICLES.filter((a) => a.requires).map((a) => [a.file, a.slug, a.requires])).toEqual([['22-kiosk-tablet.md', 'kiosk-tablet', 'apps']]);
    expect(SEED_POSTS.filter((p) => p.requires).map((p) => `${p.kind}/${p.slug}:${p.requires}`)).toEqual(['help/kiosk-tablet:apps']);
    expect(LEGAL_TEXTS.filter((t) => t.heldSections?.length).map((t) => t.key)).toEqual(['privacy']);
    expect(privacyText.heldSections).toEqual([{ requires: 'apps', heading: { ar: '### ١١. تطبيقات ECMS Pro', en: '### 11. The ECMS Pro apps' } }]);
    expect(SEED_PAGES.filter((p) => p.whileHeld).map((p) => p.slug)).toEqual(['legal/privacy']);
  });

  it('the privacy page: its doc is the full text (the deck\'s), its held form leaves the apps section out and renumbers the next one', () => {
    expect(bodyOf(privacyPage.doc)).toEqual(legalBody(privacyText.body));
    const h = privacyPage.whileHeld!;
    expect(h.requires).toBe('apps');
    expect(h.sections).toEqual(['١١. تطبيقات ECMS Pro']);
    const held = heldLegalText(privacyText);
    expect(bodyOf(h.doc)).toEqual(legalBody(held));
    // the page is otherwise the same (its hero, its SEO)
    expect(h.doc.seo).toEqual(privacyPage.doc.seo);
    expect(h.doc.sections.map((s) => s.id)).toEqual(privacyPage.doc.sections.map((s) => s.id));
    expect(h.doc.sections[0]).toEqual(privacyPage.doc.sections[0]);
    for (const lang of ['ar', 'en'] as const) {
      const full = headings(privacyText.body[lang]);
      const now = headings(held[lang]);
      expect(full).toHaveLength(12);
      expect(now).toHaveLength(11);
      // 1–10 unchanged, 11 gone, 12 → 11
      expect(now.slice(0, 10)).toEqual(full.slice(0, 10));
      expect(now[10]).toBe(lang === 'ar' ? '### ١١. التعديلات والتواصل' : '### 11. Changes and contact');
      expect(now.map((x) => num(/^### ([٠-٩0-9]+)\./.exec(x)![1]!))).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
      // every other line is the full text's, in order: the held text is the full one minus the section
      const lines = held[lang].split('\n').map((l) => l.replace(/^### [٠-٩0-9]+\./, '### #.'));
      const fullLines = privacyText.body[lang].split('\n').map((l) => l.replace(/^### [٠-٩0-9]+\./, '### #.'));
      const start = fullLines.indexOf(lang === 'ar' ? '### #. تطبيقات ECMS Pro' : '### #. The ECMS Pro apps');
      const end = fullLines.findIndex((l, i) => i > start && l.startsWith('### '));
      expect(lines).toEqual([...fullLines.slice(0, start), ...fullLines.slice(end)]);
      expect(held[lang]).not.toMatch(/Google Play|App Store|Firebase|تطبيق الكمبيوتر|desktop app/);
    }
  });

  it('no reference in the held privacy text points at a removed or renumbered section (references to the terms aside)', () => {
    const removed = 11;
    const held = heldLegalText(privacyText);
    const ar = [...held.ar.matchAll(/البند ([٠-٩]+)(?! من الشروط)/g)].map((m) => num(m[1]!));
    const en = [...held.en.matchAll(/section (\d+)(?! of the terms)/g)].map((m) => num(m[1]!));
    expect(ar.length).toBeGreaterThan(0);
    expect(en.length).toBeGreaterThan(0);
    for (const n of [...ar, ...en]) expect(n).toBeLessThan(removed);
  });

  it('pageUnder: the held form while the app is not offered, the seed page itself once it is', () => {
    expect(pageHeld(privacyPage, NOTHING_OFFERED)).toBe(true);
    expect(pageHeld(privacyPage, APPS)).toBe(false);
    expect(pageUnder(privacyPage, APPS)).toBe(privacyPage);
    const held = pageUnder(privacyPage, NOTHING_OFFERED);
    expect(held.doc).toBe(privacyPage.whileHeld!.doc);
    expect(held.whileHeld).toBeUndefined();
    expect(held).toMatchObject({ slug: 'legal/privacy', kind: 'legal', legalVersion: privacyPage.legalVersion, nav: privacyPage.nav });
    expect(heldLegalText(privacyText, APPS)).toBe(privacyText.body);
    for (const p of SEED_PAGES.filter((x) => !x.whileHeld)) expect(pageUnder(p, NOTHING_OFFERED)).toBe(p);
  });

  it('withoutSections: the section through the line before the next heading, the later numbered headings renumbered; a missing heading throws', () => {
    const md = ['### ١. أ', 'نص أ', '', '### ٢. ب', 'نص ب', '#### فرعي', 'نص', '', '### ٣. ج', 'نص ج', '', '### ٤. د'].join('\n');
    expect(withoutSections(md, ['### ٢. ب'])).toBe(['### ١. أ', 'نص أ', '', '### ٢. ج', 'نص ج', '', '### ٣. د'].join('\n'));
    expect(withoutSections('### 9. a\nx\n\n### 10. b\ny', ['### 9. a'])).toBe('### 9. b\ny');
    expect(() => withoutSections(md, ['### ٥. هـ'])).toThrow(/held section\(s\) not found: ### ٥\. هـ/);
  });

  it('nothing else in the seed links to held content (the sync would refuse a link to a post it does not write)', () => {
    const held = SEED_POSTS.filter((p) => p.requires).flatMap((p) => bothLangPaths(cmsPostPath(p.kind, p.slug, p.category)!));
    expect(held).toEqual(['/help/attendance/kiosk-tablet', '/en/help/attendance/kiosk-tablet']);
    const linksTo = (json: string) => held.filter((path) => new RegExp(`${path.replace(/[/.]/g, '\\$&')}(?=$|[\\s"'#?)\\]])`).test(json));
    const hits: string[] = [];
    for (const p of SEED_PAGES) {
      for (const doc of [p.doc, p.whileHeld?.doc]) if (doc && linksTo(JSON.stringify(doc)).length) hits.push(`page ${p.slug}`);
    }
    for (const p of SEED_POSTS.filter((x) => !x.requires)) if (linksTo(JSON.stringify([p.body, p.excerpt, p.seo])).length) hits.push(`post ${p.slug}`);
    if (linksTo(JSON.stringify(seedGlobals())).length) hits.push('globals');
    expect(hits).toEqual([]);
  });

  it('seedOffer: `apps` once the setting lists a center, nothing otherwise — and nothing when the read fails', async () => {
    const conn = (value: unknown) => ({
      select: () => ({ from: () => ({ where: () => ({ limit: async () => (value === undefined ? [] : [{ value }]) }) }) }),
    }) as never;
    expect([...(await seedOffer(conn({ mobile: { allCenters: false, tenantIds: [4] }, push: false, directory: false })))]).toEqual(['apps']);
    expect([...(await seedOffer(conn({ mobile: { allCenters: true, tenantIds: [] }, push: false, directory: false })))]).toEqual(['apps']);
    expect([...(await seedOffer(conn({ mobile: { allCenters: false, tenantIds: [] }, push: true, directory: false })))]).toEqual([]);
    expect([...(await seedOffer(conn(undefined)))]).toEqual([]);
    const broken = { select: () => { throw new Error('relation "platform_settings" does not exist'); } } as never;
    expect([...(await seedOffer(broken))]).toEqual([]);
  });
});
