/**
 * Server-side validation of CMS content, without a database:
 *  - validatePageDoc (draft save): unknown block types, the 40-section and 256 KB limits, duplicate ids and XSS-ish
 *    payloads (unsafe links, markup in ids / anchors / icons, a non-image as media) are refused with their codes;
 *  - the globals' schemas: unsafe links, http social profiles, non-allowlisted verification tags;
 *  - publish validation (publish-check.ts): English required unless the section is hidden in English, alt text,
 *    internal links and anchors, Markdown links / images, SEO lengths, the video poster; globals and posts;
 *  - where a page may live (paths.ts).
 */
import { HttpException } from '@nestjs/common';
import { describe, expect, it } from 'vitest';
import { emptyPageDoc, newSection, type SitePageDoc, type SiteSection } from '@ecms/shared';
import { CMS_GLOBAL_SCHEMAS, defaultGlobal } from '../../src/cms/globals-schema.js';
import { cmsPagePath, isRoutablePageSlug, localizedPath, stripLangPrefix } from '../../src/cms/paths.js';
import { globalIssues, internalLinkOk, pageIssues, postIssues, type LinkContext } from '../../src/cms/publish-check.js';
import { publishSchema, validatePageDoc } from '../../src/cms/schemas.js';

function errorOf(fn: () => unknown): { status: number; code: string; details: Record<string, unknown> } {
  try {
    fn();
  } catch (e) {
    if (e instanceof HttpException) {
      const b = e.getResponse() as { code: string; details: Record<string, unknown> };
      return { status: e.getStatus(), code: b.code, details: b.details };
    }
    throw e;
  }
  throw new Error('no error thrown');
}

const L = (ar: string, en: string) => ({ ar, en });

function hero(id = 'hero01'): SiteSection {
  const s = newSection('hero', id);
  Object.assign(s.data, { title: L('مركزك في نظام واحد', 'Your center, one system'), primary: { label: L('ابدأ تجربتك المجانية', 'Start your free trial'), href: '/signup' } });
  return s;
}

const doc = (...sections: SiteSection[]): SitePageDoc => ({ ...emptyPageDoc(), sections });

describe('validatePageDoc (draft save)', () => {
  it('accepts a valid document and fills the defaults of newer fields', () => {
    const d = validatePageDoc(doc(hero()));
    expect((d.sections[0]!.data as { flow: unknown[] }).flow).toEqual([]);
  });

  it('refuses an unknown or page-forbidden block type by name', () => {
    const e = errorOf(() => validatePageDoc({ sections: [{ id: 'abc123', type: 'script', data: {} }], seo: emptyPageDoc().seo }));
    expect(e).toMatchObject({ status: 422, code: 'cms_unknown_block', details: { index: 0, type: 'script' } });
    // the announcement bar is a global, never a page section
    expect(errorOf(() => validatePageDoc({ sections: [{ id: 'abc123', type: 'announcement', data: {} }] })).code).toBe('cms_unknown_block');
    expect(errorOf(() => validatePageDoc({ sections: 'x' })).code).toBe('cms_invalid_section');
  });

  it('enforces 40 sections, 256 KB and unique section ids', () => {
    const many = Array.from({ length: 41 }, (_, i) => hero(`hero${String(i).padStart(4, '0')}`));
    expect(errorOf(() => validatePageDoc(doc(...many)))).toMatchObject({ code: 'cms_invalid_section', details: { maxSections: 40 } });
    const big = hero();
    (big.data as { subtitle: { ar: string } }).subtitle.ar = 'x'.repeat(300);
    const fat = Array.from({ length: 40 }, (_, i) => {
      const s = newSection('rich-text', `rich${String(i).padStart(4, '0')}`);
      (s.data as { body: { ar: string; en: string } }).body = L('ب'.repeat(4000), 'b'.repeat(2000));
      return s;
    });
    expect(errorOf(() => validatePageDoc(doc(...fat)))).toMatchObject({ status: 413, code: 'cms_doc_too_large' });
    expect(errorOf(() => validatePageDoc(doc(hero(), hero())))).toMatchObject({ code: 'cms_invalid_section' });
  });

  it('refuses XSS-ish payloads: unsafe links, markup in ids, anchors and icons, bad media and video ids', () => {
    const cases: [string, (s: SiteSection) => void][] = [
      ['javascript: link', (s) => ((s.data as { primary: { href: string } }).primary.href = 'javascript:alert(1)')],
      ['data: link', (s) => ((s.data as { primary: { href: string } }).primary.href = 'data:text/html,<script>alert(1)</script>')],
      ['protocol-relative link', (s) => ((s.data as { primary: { href: string } }).primary.href = '//evil.example')],
      ['http link', (s) => ((s.data as { primary: { href: string } }).primary.href = 'http://evil.example')],
      ['link with a newline', (s) => ((s.data as { primary: { href: string } }).primary.href = '/x\njavascript:alert(1)')],
      ['markup in the section id', (s) => (s.id = '"><script>')],
      ['markup in the anchor', (s) => (s.anchor = 'x" onmouseover="alert(1)')],
      ['markup in an icon', (s) => ((s.data as { badges: unknown[] }).badges = [{ icon: '<svg onload=alert(1)>', text: L('أ', 'a') }])],
      ['a media id that is a string', (s) => ((s.data as { media: unknown }).media = { mediaId: '/etc/passwd' })],
      ['a text that is not bilingual', (s) => ((s.data as { title: unknown }).title = '<img src=x onerror=alert(1)>')],
      ['an unknown variant', (s) => (s.variant = 'evil')],
      ['an oversized title', (s) => ((s.data as { title: { ar: string } }).title.ar = 'x'.repeat(121))],
    ];
    for (const [what, mutate] of cases) {
      const s = hero();
      mutate(s);
      expect(errorOf(() => validatePageDoc(doc(s))).code, what).toBe('cms_invalid_section');
    }
    const video = newSection('video', 'video1');
    (video.data as { youtubeId: string }).youtubeId = 'x"><script>';
    expect(errorOf(() => validatePageDoc(doc(video))).code).toBe('cms_invalid_section');
    const e = errorOf(() => {
      const s = hero();
      (s.data as { primary: { href: string } }).primary.href = 'javascript:alert(1)';
      validatePageDoc(doc(s));
    });
    expect(e.details['issues']).toEqual(expect.arrayContaining([expect.objectContaining({ path: 'sections.0.data.primary.href', code: 'link_unsafe' })]));
  });
});

describe('globals schemas', () => {
  it('accept their defaults', () => {
    for (const [key, schema] of Object.entries(CMS_GLOBAL_SCHEMAS)) expect(schema.safeParse(defaultGlobal(key as never)).success, key).toBe(true);
  });

  it('refuse unsafe links, http social profiles and verification tags off the allowlist', () => {
    const nav = { items: [{ label: L('الأسعار', 'Pricing'), href: 'javascript:alert(1)' }], cta: null };
    expect(CMS_GLOBAL_SCHEMAS.nav.safeParse(nav).success).toBe(false);
    expect(CMS_GLOBAL_SCHEMAS.social.safeParse({ ...(defaultGlobal('social') as object), facebook: 'http://facebook.com/x' }).success).toBe(false);
    expect(CMS_GLOBAL_SCHEMAS.social.safeParse({ ...(defaultGlobal('social') as object), facebook: 'https://facebook.com/x' }).success).toBe(true);
    const seo = defaultGlobal('seo_defaults') as { verification: Record<string, string> };
    expect(CMS_GLOBAL_SCHEMAS.seo_defaults.safeParse({ ...seo, verification: { 'google-site-verification': 'abc_123-X' } }).success).toBe(true);
    expect(CMS_GLOBAL_SCHEMAS.seo_defaults.safeParse({ ...seo, verification: { 'http-equiv': 'refresh' } }).success).toBe(false);
    expect(CMS_GLOBAL_SCHEMAS.seo_defaults.safeParse({ ...seo, verification: { 'google-site-verification': '"><script>' } }).success).toBe(false);
    expect(CMS_GLOBAL_SCHEMAS.announcement.safeParse({ ...(defaultGlobal('announcement') as object), startsAt: '2026-10-10T00:00:00Z', endsAt: '2026-10-01T00:00:00Z' }).success).toBe(false);
  });
});

describe('times', () => {
  it('are ISO 8601 instants with an offset: a typo never turns «جدولة النشر» into «نشر الآن»', () => {
    for (const ok of [new Date('2026-10-10T07:00:00Z').toISOString(), '2026-10-10T09:00:00+02:00', '2026-10-10T07:00Z']) {
      expect(publishSchema.safeParse({ draftRev: 1, publishAt: ok }).success, ok).toBe(true);
      expect(CMS_GLOBAL_SCHEMAS.announcement.safeParse({ ...(defaultGlobal('announcement') as object), startsAt: ok }).success, ok).toBe(true);
    }
    for (const bad of ['1', 'Oct 10 2026', '2026-10-10', '2026-10-10T07:00:00', '2026-10-10 07:00:00Z', '2026-13-40T07:00:00Z']) {
      expect(publishSchema.safeParse({ draftRev: 1, publishAt: bad }).success, bad).toBe(false);
      expect(CMS_GLOBAL_SCHEMAS.announcement.safeParse({ ...(defaultGlobal('announcement') as object), endsAt: bad }).success, bad).toBe(false);
    }
  });
});

describe('publish validation', () => {
  const ctx = (extra: Partial<LinkContext> = {}): LinkContext => ({
    paths: new Set(['/', '/pricing', '/demo', '/blog/welcome']),
    media: new Map([[7, { id: 7, sha256: 'ab'.padEnd(64, '1'), alt: L('شعار', 'Logo') }], [8, { id: 8, sha256: 'cd'.padEnd(64, '2'), alt: L('', '') }]]),
    ...extra,
  });
  const page = { title: L('الرئيسية', 'Home'), langs: ['ar', 'en'] as ('ar' | 'en')[] };

  const faq = (): SiteSection => {
    const s = newSection('faq', 'faq001');
    Object.assign(s.data, { title: L('الأسئلة الشائعة', 'FAQ'), items: [{ q: L('هل توجد فترة تجريبية؟', ''), a: L('نعم، 14 يومًا.', 'Yes, 14 days.') }] });
    return s;
  };

  it('requires English on a page offered in English, unless the section is hidden in English', () => {
    const s = faq();
    expect(pageIssues(doc(s), page, ctx())).toEqual([{ sectionId: 'faq001', path: 'items.0.q', lang: 'en', code: 'required' }]);
    s.hidden = { ar: false, en: true };
    expect(pageIssues(doc(s), page, ctx())).toEqual([]);
    expect(pageIssues(doc(hero()), { ...page, title: L('الرئيسية', '') }, ctx())).toEqual([{ sectionId: null, path: 'title', lang: 'en', code: 'required' }]);
    // an Arabic-only page needs no English; an Arabic gap is reported in Arabic
    expect(pageIssues(doc(faq()), { ...page, langs: ['ar'] }, ctx())).toEqual([]);
    const ar = faq();
    (ar.data as { items: { q: { ar: string } }[] }).items[0]!.q.ar = ' ';
    expect(pageIssues(doc(ar), { ...page, langs: ['ar'] }, ctx())).toEqual([{ sectionId: 'faq001', path: 'items.0.q', lang: 'ar', code: 'required' }]);
  });

  it('checks alt text per shown language (the use or the library), and that the image exists', () => {
    const s = hero();
    (s.data as { media: unknown }).media = { mediaId: 8 };
    expect(pageIssues(doc(s), page, ctx())).toEqual([
      { sectionId: 'hero01', path: 'media', lang: 'ar', code: 'alt_missing' },
      { sectionId: 'hero01', path: 'media', lang: 'en', code: 'alt_missing' },
    ]);
    (s.data as { media: unknown }).media = { mediaId: 8, alt: L('صورة', 'Picture') };
    expect(pageIssues(doc(s), page, ctx())).toEqual([]);
    (s.data as { media: unknown }).media = { mediaId: 99 };
    expect(pageIssues(doc(s), page, ctx())).toEqual([{ sectionId: 'hero01', path: 'media', lang: null, code: 'link_broken' }]);
  });

  it('checks internal links, anchors, Markdown and SEO lengths', () => {
    const s = hero();
    (s.data as { primary: { href: string } }).primary.href = '/no-such-page';
    (s.data as { secondary: unknown }).secondary = { label: L('الأسئلة', 'FAQ'), href: '#faq' };
    const rich = newSection('rich-text', 'rich01');
    (rich.data as { body: unknown }).body = L('[الأسعار](/en/pricing) ![x](/files/p/ab/' + 'ab'.padEnd(64, '9') + '-640.webp) [y](javascript:alert(1))', 'ok [blog](/blog/welcome)');
    const d = doc(s, rich);
    d.seo.title.ar = 'ع'.repeat(61);
    d.seo.description.en = 'd'.repeat(161);
    expect(pageIssues(d, page, ctx())).toEqual([
      { sectionId: 'hero01', path: 'primary', lang: null, code: 'link_broken' },
      { sectionId: 'hero01', path: 'secondary', lang: null, code: 'link_broken' },
      { sectionId: 'rich01', path: 'body', lang: 'ar', code: 'link_broken' },
      { sectionId: 'rich01', path: 'body', lang: 'ar', code: 'link_unsafe' },
      { sectionId: null, path: 'seo.title', lang: 'ar', code: 'seo_title_long' },
      { sectionId: null, path: 'seo.description', lang: 'en', code: 'seo_description_long' },
    ]);
    // the anchor exists once a section carries it; SPA, console and fixed routes always resolve
    rich.anchor = 'faq';
    (s.data as { primary: { href: string } }).primary.href = '/signup?plan=standard';
    expect(pageIssues(doc(s), page, ctx()).filter((i) => i.sectionId === 'hero01')).toEqual([{ sectionId: 'hero01', path: 'secondary', lang: null, code: 'link_broken' }]);
    for (const href of ['/', '/en', '/pricing/', '/en/pricing#top', '/admin/login', '/signin?find=1', '/m/tenant', '/blog', '/help']) expect(internalLinkOk(href, ctx()), href).toBe(true);
    for (const href of ['/nothing', '/en/nothing', '/files/p/ab/missing-640.webp']) expect(internalLinkOk(href, ctx()), href).toBe(false);
  });

  it('SEO-A: the title limit counts the <title> as it renders — the SEO title (else the page\'s / post\'s own) + « | <product>»', () => {
    const d = doc(hero());
    // 49 + « | ECMS Pro» (11) = 60: fits; 50: one over
    d.seo.title.ar = 'ع'.repeat(49);
    expect(pageIssues(d, page, ctx()).filter((i) => i.code === 'seo_title_long')).toEqual([]);
    d.seo.title.ar = 'ع'.repeat(50);
    expect(pageIssues(d, page, ctx()).filter((i) => i.code === 'seo_title_long')).toEqual([{ sectionId: null, path: 'seo.title', lang: 'ar', code: 'seo_title_long' }]);
    // the brand's own product name, from platform_settings (a shorter one leaves more room)
    expect(pageIssues(d, page, ctx({ product: { ar: 'X', en: 'X' } })).filter((i) => i.code === 'seo_title_long')).toEqual([]);
    // no SEO title: the page's own title is what renders — the home page shows the product alone
    d.seo.title.ar = '';
    const long = { ...page, title: L('ع'.repeat(50), 'Pricing') };
    expect(pageIssues(d, long, ctx()).filter((i) => i.code === 'seo_title_long')).toEqual([{ sectionId: null, path: 'seo.title', lang: 'ar', code: 'seo_title_long' }]);
    expect(pageIssues(d, { ...long, kind: 'home' as const }, ctx()).filter((i) => i.code === 'seo_title_long')).toEqual([]);
    // a post likewise
    const post = { title: L('ع'.repeat(50), 'A post'), bodyMd: L('نص', 'Text'), langs: ['ar', 'en'] as const, seo: d.seo, coverMediaId: null };
    expect(postIssues({ ...post, langs: [...post.langs] }, ctx()).filter((i) => i.code === 'seo_title_long')).toEqual([{ sectionId: null, path: 'seo.title', lang: 'ar', code: 'seo_title_long' }]);
    // the English share image is checked like the common one
    (d.seo as { ogImageMediaIdEn?: number | null }).ogImageMediaIdEn = 999;
    expect(pageIssues(d, page, ctx()).filter((i) => i.path === 'seo.ogImageMediaIdEn')).toEqual([{ sectionId: null, path: 'seo.ogImageMediaIdEn', lang: null, code: 'link_broken' }]);
  });

  it('requires the self-hosted poster of a video facade', () => {
    const v = newSection('video', 'video1');
    Object.assign(v.data, { youtubeId: 'dQw4w9WgXcQ', title: L('جولة', 'Tour') });
    expect(pageIssues(doc(v), page, ctx())).toEqual([{ sectionId: 'video1', path: 'poster', lang: null, code: 'required' }]);
    (v.data as { poster: unknown }).poster = { mediaId: 7 };
    expect(pageIssues(doc(v), page, ctx())).toEqual([]);
  });

  it('checks globals: required texts in both languages, links, the default OG image', () => {
    const nav = { items: [{ label: L('الأسعار', ''), href: '/gone' }], cta: { label: L('ابدأ', 'Start'), href: '/signup' } };
    expect(globalIssues('nav', nav, ctx())).toEqual([
      { sectionId: null, path: 'items.0.label', lang: 'en', code: 'required' },
      { sectionId: null, path: 'items.0', lang: null, code: 'link_broken' },
    ]);
    expect(globalIssues('seo_defaults', { ...(defaultGlobal('seo_defaults') as object), ogImageMediaId: 99 }, ctx()))
      .toEqual([{ sectionId: null, path: 'ogImageMediaId', lang: null, code: 'link_broken' }]);
    expect(globalIssues('consent_texts', defaultGlobal('consent_texts'), ctx())).toHaveLength(20);
  });

  it('checks posts: title and body per language, Markdown, cover alt text', () => {
    const post = { title: L('عنوان', ''), bodyMd: L('نص [x](//evil)', ''), langs: ['ar', 'en'] as ('ar' | 'en')[], seo: emptyPageDoc().seo, coverMediaId: 8 };
    expect(postIssues(post, ctx())).toEqual([
      { sectionId: null, path: 'bodyMd', lang: 'ar', code: 'link_unsafe' },
      { sectionId: null, path: 'title', lang: 'en', code: 'required' },
      { sectionId: null, path: 'bodyMd', lang: 'en', code: 'required' },
      { sectionId: null, path: 'coverMediaId', lang: 'ar', code: 'alt_missing' },
      { sectionId: null, path: 'coverMediaId', lang: 'en', code: 'alt_missing' },
    ]);
  });
});

describe('page paths', () => {
  it('maps kinds and slugs to public paths', () => {
    expect(cmsPagePath('home', 'home')).toBe('/');
    expect(cmsPagePath('legal', 'legal/terms')).toBe('/legal/terms');
    expect(cmsPagePath('system_404', 'not-found')).toBeNull();
    expect(localizedPath('/', 'en')).toBe('/en');
    expect(localizedPath('/pricing', 'en')).toBe('/en/pricing');
    expect(stripLangPrefix('/en/pricing')).toBe('/pricing');
    expect(stripLangPrefix('/en')).toBe('/');
  });

  it('lets a page live only where ecms-site renders pages (never over the SPA, the console, blog, help or /en)', () => {
    for (const [kind, slug] of [['pricing', 'pricing'], ['feature', 'features/attendance'], ['legal', 'legal/terms'], ['landing', 'p/ramadan'], ['about', 'about'], ['home', 'anything'], ['system_404', 'not-found']] as const) {
      expect(isRoutablePageSlug(kind, slug), slug).toBe(true);
    }
    for (const slug of ['admin', 'signup', 'blog', 'help/x', 'en', 'en/pricing', 'signin', 'login', 'm/tenant', 'careers', 'download', 'robots-txt']) {
      expect(isRoutablePageSlug('standard', slug), slug).toBe(false);
    }
  });
});
