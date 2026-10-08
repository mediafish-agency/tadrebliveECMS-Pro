/**
 * Public-site contracts (docs/SAAS-DESIGN.md §1.2, §1.4, §1.6, §5.2): the block catalog (schemas, hints, defaults,
 * limits), link safety, the preview postMessage protocol, routing lists, the consent cookie and theme contrast.
 */
import { describe, expect, it } from 'vitest';
import {
  CENTER_SPA_ROOT_PATHS, LEGACY_CONSOLE_PATHS, PAGE_BLOCK_TYPES, PLATFORM_SITE_PATHS, SITE_BLOCKS, SITE_BLOCK_TYPES, SITE_PATHS, SITE_THEMES,
  SPA_ROOT_PATHS, contrastRatio, emptyPageDoc, formatConsentCookie, isAllowedImageSrc, isSafeHref, jsonBytes, legacyConsoleRedirect,
  matchesAnyPath, matchesPathPattern, meetsAA, missingRequired, newSection, newSectionId, onColorFor, parseConsentCookie, parsePageDoc,
  parsePreviewFromFrame, parsePreviewToFrame, parseSection, previewPath, utf8Bytes, type BlockDef, type BlockField,
} from '../src/site/index.js';
import { CMS_LIMITS, cmsRedirectFrom, cmsRevTag, isCmsRedirectCode, isSafeRedirectTo, parseCmsRevTag } from '../src/cms.js';
import { PLAN_FEATURE_ICON_RE, checkBilingual, checkPlanFeatures } from '../src/registry/json-widgets.js';
import { siteIconSchema } from '../src/site/blocks.js';

const defOf = (t: string) => SITE_BLOCKS[t as keyof typeof SITE_BLOCKS] as BlockDef;
const isL = (v: unknown) => !!v && typeof v === 'object' && 'ar' in (v as object) && 'en' in (v as object);

describe('block catalog', () => {
  it('has the platform blocks of §5.2', () => {
    expect([...SITE_BLOCK_TYPES].sort()).toEqual([
      'announcement', 'blog-latest', 'comparison', 'cta-band', 'faq', 'feature-bento', 'feature-grid', 'feature-rows', 'help-search', 'hero', 'image',
      'lead-form', 'logo-strip', 'mock-screen', 'pricing', 'product-tour', 'rich-text', 'stats', 'steps', 'testimonials', 'video',
    ]);
    expect(PAGE_BLOCK_TYPES).not.toContain('announcement'); // a global, not a page section
  });

  it('every default is valid, and a new section of every page block parses', () => {
    for (const t of SITE_BLOCK_TYPES) {
      const d = defOf(t);
      expect(d.type).toBe(t);
      expect(d.variants.length, t).toBeGreaterThan(0);
      expect(d.schema.safeParse(d.defaults()).success, t).toBe(true);
    }
    for (const t of PAGE_BLOCK_TYPES) {
      const r = parseSection(newSection(t));
      expect(r.success, `${t}: ${r.error?.message}`).toBe(true);
    }
  });

  it('hints describe real data keys, and every text field is bilingual', () => {
    const check = (fields: readonly BlockField[], data: Record<string, unknown>, where: string) => {
      for (const f of fields) {
        expect(f.key in data, `${where}.${f.key}`).toBe(true);
        expect(f.label.ar && f.label.en, `${where}.${f.key} label`).toBeTruthy();
        if (f.bilingual && f.kind !== 'link') expect(isL(data[f.key]), `${where}.${f.key} is L`).toBe(true);
      }
    };
    for (const t of SITE_BLOCK_TYPES) check(defOf(t).fields, defOf(t).defaults() as Record<string, unknown>, t);
    // a string data value is never free text: it is an id, a code, a link target or an enum
    const textKinds = new Set(['text', 'textarea', 'markdown']);
    for (const t of SITE_BLOCK_TYPES) {
      const walk = (fields: readonly BlockField[]) => fields.forEach((f) => {
        if (textKinds.has(f.kind) && f.bilingual === false) expect(['name', 'tag'], `${t}.${f.key}`).toContain(f.key);
        if (f.item) walk(f.item);
      });
      walk(defOf(t).fields);
    }
  });

  it('refuses unknown blocks, unsafe links, wrong variants and oversize lists', () => {
    expect(parseSection({ id: 'abc123', type: 'script', data: {} }).success).toBe(false);
    const hero = newSection('hero', 'abc123');
    expect(parseSection({ ...hero, data: { ...hero.data, primary: { label: { ar: 'x', en: 'x' }, href: 'javascript:alert(1)' } } }).success).toBe(false);
    expect(parseSection({ ...hero, variant: 'carousel' }).success).toBe(false);
    expect(parseSection({ ...hero, id: 'BAD ID' }).success).toBe(false);
    const badges = Array.from({ length: 5 }, () => ({ icon: 'star', text: { ar: 'a', en: 'a' } }));
    expect(parseSection({ ...hero, data: { ...hero.data, badges } }).success).toBe(false);
    expect(parseSection({ ...hero, data: { ...hero.data, title: { ar: 'x'.repeat(121), en: '' } } }).success).toBe(false);
  });

  it('limits a page to 40 sections, 256 KB and unique section ids', () => {
    const doc = emptyPageDoc();
    expect(parsePageDoc(doc).success).toBe(true);
    const many = Array.from({ length: 41 }, () => newSection('steps'));
    expect(parsePageDoc({ ...doc, sections: many }).success).toBe(false);
    expect(parsePageDoc({ ...doc, sections: many.slice(0, 40) }).success).toBe(true);
    const twins = [newSection('steps', 'same01'), newSection('faq', 'same01')];
    expect(parsePageDoc({ ...doc, sections: twins }).success).toBe(false);
    const big = Array.from({ length: 20 }, () => {
      const s = newSection('rich-text');
      return { ...s, data: { body: { ar: 'ع'.repeat(10_000), en: 'e'.repeat(10_000) } } };
    });
    expect(jsonBytes({ ...doc, sections: big })).toBeGreaterThan(CMS_LIMITS.maxDocBytes);
    expect(parsePageDoc({ ...doc, sections: big }).success).toBe(false);
  });

  it('counts UTF-8 bytes like the database', () => {
    expect(utf8Bytes('abc')).toBe(3);
    expect(utf8Bytes('مرحبا')).toBe(10);
    expect(utf8Bytes('😀')).toBe(4);
    expect(utf8Bytes('€')).toBe(3);
  });

  it('lists required fields left empty per language, skipping a hidden language', () => {
    const s = newSection('faq', 'faq001');
    s.data.items = [{ q: { ar: 'سؤال؟', en: '' }, a: { ar: '', en: '' } }];
    expect(missingRequired(s, 'ar')).toEqual(['items.0.a']);
    expect(missingRequired(s, 'en')).toEqual(['items.0.q', 'items.0.a']);
    expect(missingRequired({ ...s, hidden: { ar: false, en: true } }, 'en')).toEqual([]);
    const cta = newSection('cta-band', 'cta001');
    expect(missingRequired(cta, 'ar')).toEqual(['title']);
  });

  it('makes distinct section ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newSectionId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{12}$/);
  });
});

describe('link and image safety (§5.3)', () => {
  it('allows https, mailto, tel, wa.me, same-site paths and anchors only', () => {
    for (const ok of ['/pricing', '/en/blog/x?y=1', '#faq', 'https://ecms.tadreb.live/demo', 'https://wa.me/201000000000', 'mailto:sales@tadreb.live', 'tel:+201000000000']) {
      expect(isSafeHref(ok), ok).toBe(true);
    }
    for (const bad of [
      'javascript:alert(1)', 'JAVASCRIPT:alert(1)', 'data:text/html,x', 'http://example.com', '//evil.com/x', 'vbscript:x', 'pricing', ' /x', '/x y',
      'https://user:pw@evil.com', 'https:///x', '#', '#1x', '/\\evil.com', 'https://evil.com\u0000', '',
    ]) {
      expect(isSafeHref(bad), bad).toBe(false);
    }
  });

  it('allows uploaded images only', () => {
    expect(isAllowedImageSrc('/files/p/ab/abcdef-640.webp')).toBe(true);
    expect(isAllowedImageSrc('/files/../etc/passwd')).toBe(false);
    expect(isAllowedImageSrc('https://i.ytimg.com/vi/x/hqdefault.jpg')).toBe(false);
    expect(isAllowedImageSrc('/media/rubik.woff2')).toBe(false);
  });
});

describe('preview protocol (§1.4)', () => {
  const head = { source: 'ecms-preview', v: 1 };
  it('accepts only well-formed messages', () => {
    expect(parsePreviewFromFrame({ ...head, type: 'select', sectionId: 'abc123' })).toEqual({ ...head, type: 'select', sectionId: 'abc123' });
    expect(parsePreviewFromFrame({ ...head, type: 'scroll', y: 120 })).not.toBeNull();
    expect(parsePreviewFromFrame({ ...head, type: 'ready', sections: ['abc123'], height: 900 })).not.toBeNull();
    expect(parsePreviewFromFrame({ ...head, type: 'select', sectionId: '<img src=x>' })).toBeNull();
    expect(parsePreviewFromFrame({ source: 'other', v: 1, type: 'select', sectionId: 'abc123' })).toBeNull();
    expect(parsePreviewFromFrame({ ...head, v: 2, type: 'scroll', y: 1 })).toBeNull();
    expect(parsePreviewFromFrame('select')).toBeNull();
    expect(parsePreviewToFrame({ ...head, type: 'highlight', sectionId: null })).not.toBeNull();
    expect(parsePreviewToFrame({ ...head, type: 'eval', code: '1' })).toBeNull();
  });
  it('carries only safe link targets', () => {
    expect(parsePreviewFromFrame({ ...head, type: 'link', href: '/pricing' })).not.toBeNull();
    expect(parsePreviewFromFrame({ ...head, type: 'link', href: 'https://wa.me/201000000000' })).not.toBeNull();
    for (const bad of ['javascript:alert(1)', '//evil.com/x', 'data:text/html,x', ' /x']) {
      expect(parsePreviewFromFrame({ ...head, type: 'link', href: bad }), bad).toBeNull();
    }
  });
  it('builds preview paths', () => {
    expect(previewPath('a.b-c')).toBe('/__preview/a.b-c');
  });
});

describe('routing lists (§1.2)', () => {
  it('matches Caddy-style patterns', () => {
    expect(matchesPathPattern('/admin', '/admin')).toBe(true);
    expect(matchesPathPattern('/admin', '/admin/x')).toBe(false);
    expect(matchesPathPattern('/admin/*', '/admin/x')).toBe(true);
    expect(matchesPathPattern('/courses*', '/courses/12')).toBe(true);
    expect(matchesPathPattern('/downloads', '/downloads/app.deb')).toBe(false);
  });

  it('keep site paths and SPA paths apart', () => {
    for (const p of SITE_PATHS) {
      const sample = p.replace(/\*$/, '').replace(/\/$/, '') || '/';
      expect(matchesAnyPath(CENTER_SPA_ROOT_PATHS, sample), p).toBe(false);
    }
    for (const p of PLATFORM_SITE_PATHS) {
      const sample = p.replace(/\/?\*$/, '') || '/';
      expect(matchesAnyPath(SPA_ROOT_PATHS, sample), p).toBe(false);
      expect(matchesAnyPath(LEGACY_CONSOLE_PATHS, sample), p).toBe(false);
    }
    for (const spa of ['/admin', '/admin/m/tenant', '/signup', '/download', '/downloads', '/subscription']) {
      expect(matchesAnyPath(SPA_ROOT_PATHS, spa), spa).toBe(true);
      expect(matchesAnyPath(PLATFORM_SITE_PATHS, spa), spa).toBe(false);
    }
    expect(matchesAnyPath(SPA_ROOT_PATHS, '/downloads/x.deb')).toBe(false); // the installers stay files
  });

  it('redirects legacy console URLs under /admin', () => {
    expect(legacyConsoleRedirect('/m/tenant?q=1')).toBe('/admin/m/tenant?q=1');
    expect(legacyConsoleRedirect('/login')).toBe('/admin/login');
    expect(legacyConsoleRedirect('/centers/new')).toBe('/admin/centers/new');
    expect(legacyConsoleRedirect('/pricing')).toBeNull();
    expect(legacyConsoleRedirect('/')).toBeNull();
  });
});

describe('consent cookie and CMS revisions', () => {
  it('round-trips ecms_consent', () => {
    const s = { version: 3, analytics: true, marketing: false, at: 1791500000 };
    expect(formatConsentCookie(s)).toBe('v3.10.1791500000');
    expect(parseConsentCookie('v3.10.1791500000')).toEqual(s);
    expect(parseConsentCookie('v3.1.1')).toBeNull();
    expect(parseConsentCookie(undefined)).toBeNull();
  });

  it('parses If-Match revisions', () => {
    expect(cmsRevTag(7)).toBe('"7"');
    expect(parseCmsRevTag('"7"')).toBe(7);
    expect(parseCmsRevTag('W/"12"')).toBe(12);
    expect(parseCmsRevTag('5')).toBe(5);
    expect(parseCmsRevTag('*')).toBeNull();
    expect(parseCmsRevTag(undefined)).toBeNull();
  });
});

describe('themes', () => {
  it('computes WCAG contrast', () => {
    expect(contrastRatio('#000000', '#FFFFFF')).toBeCloseTo(21, 5);
    expect(contrastRatio('#FFFFFF', '#FFFFFF')).toBeCloseTo(1, 5);
    expect(meetsAA('#2B2B2B', '#FFFFFF')).toBe(true);
  });

  it('every built-in theme reads at AA (ink on surfaces, text on primary)', () => {
    for (const [key, t] of Object.entries(SITE_THEMES)) {
      expect(meetsAA(t.tokens.ink, t.tokens.surface), `${key} ink/surface`).toBe(true);
      expect(meetsAA(t.tokens.ink, t.tokens.surface2), `${key} ink/surface2`).toBe(true);
      expect(meetsAA(t.tokens.muted, t.tokens.surface), `${key} muted/surface`).toBe(true);
      expect(meetsAA(onColorFor(t.tokens.primary), t.tokens.primary), `${key} on-primary`).toBe(true);
    }
  });
});

describe('cms redirects', () => {
  it('normalizes the source path and refuses anything but a plain same-site path', () => {
    expect(cmsRedirectFrom('/old/')).toBe('/old');
    expect(cmsRedirectFrom('/old//?utm=1#x')).toBe('/old');
    expect(cmsRedirectFrom(' /en/blog/post ')).toBe('/en/blog/post');
    expect(cmsRedirectFrom('/')).toBe('/');
    for (const bad of ['old', '//evil.com', 'https://x.com/a', '/a b', '/a\\b', `/${'a'.repeat(300)}`, '']) expect(cmsRedirectFrom(bad), bad).toBeNull();
  });
  it('sends only same-site paths and https URLs as Location', () => {
    for (const ok of ['/new', '/en/pricing?x=1', 'https://ecms.tadreb.live/demo']) expect(isSafeRedirectTo(ok), ok).toBe(true);
    for (const bad of ['javascript:alert(1)', '//evil.com', 'http://x.com', 'mailto:a@b.co', '#faq', 'new']) expect(isSafeRedirectTo(bad), bad).toBe(false);
    expect([301, 302, 307, '301'].map(isCmsRedirectCode)).toEqual([true, true, false, false]);
  });
});

describe('registry JSON widgets', () => {
  it('checks bilingual values', () => {
    expect(checkBilingual({ ar: ' أ ', en: 'A ' })).toEqual({ ok: true, value: { ar: 'أ', en: 'A' } });
    expect(checkBilingual(null)).toEqual({ ok: true, value: { ar: '', en: '' } });
    expect(checkBilingual(null, { required: true })).toEqual({ ok: false, code: 'required' });
    expect(checkBilingual({ ar: '', en: 'Only English' }, { required: true })).toEqual({ ok: false, code: 'required' });
    expect(checkBilingual('x')).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkBilingual([])).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkBilingual({ ar: 'أ', de: 'x' })).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkBilingual({ ar: 'أب', en: '' }, { maxLen: 1 })).toEqual({ ok: false, code: 'too_long' });
  });
  it('checks plan features', () => {
    expect(checkPlanFeatures([{ icon: 'check', text: { ar: ' حضور ', en: 'Attendance' } }])).toEqual({ ok: true, value: [{ icon: 'check', text: { ar: 'حضور', en: 'Attendance' } }] });
    expect(checkPlanFeatures(null)).toEqual({ ok: true, value: [] });
    expect(checkPlanFeatures({})).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanFeatures([{ icon: '@tui.check', text: { ar: 'x', en: 'y' } }])).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanFeatures([{ icon: 'check', text: { ar: 'x', en: 'y' }, extra: 1 }])).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanFeatures([{ icon: 'check', text: 'x' }])).toEqual({ ok: false, code: 'invalid_type' });
    expect(checkPlanFeatures(Array.from({ length: 13 }, () => ({ icon: 'check', text: { ar: 'x', en: 'y' } })))).toEqual({ ok: false, code: 'too_long' });
  });
  it('uses the block catalog icon rule', () => {
    for (const icon of ['check', 'badge-percent', 'a1', '', 'Check', '@tui.check', 'x'.repeat(41), 'a b']) {
      expect(PLAN_FEATURE_ICON_RE.test(icon), icon).toBe(siteIconSchema.safeParse(icon).success);
    }
  });
});
