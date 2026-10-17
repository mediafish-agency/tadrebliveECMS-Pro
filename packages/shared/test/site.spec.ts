/**
 * Public-site contracts (docs/SAAS-DESIGN.md §1.2, §1.4, §1.6, §5.2): the block catalog (schemas, hints, defaults,
 * limits), link safety, the preview postMessage protocol, routing lists, the consent cookie and theme contrast.
 */
import { describe, expect, it } from 'vitest';
import {
  BENTO_VISUALS, CENTER_SPA_ROOT_PATHS, LEGACY_CONSOLE_PATHS, MOCK_SCREENS, PAGE_BLOCK_TYPES, PLATFORM_SITE_PATHS, SITE_BLOCKS, SITE_BLOCK_TYPES,
  SITE_PATHS, SITE_THEMES, SPA_ROOT_PATHS, STEP_VISUALS, blockFieldApplies, blockFieldShown, contrastRatio, emptyPageDoc, formatConsentCookie, isAllowedImageSrc,
  isAllowedVideoSrc, isSafeHref, jsonBytes, legacyConsoleRedirect, matchesAnyPath, matchesPathPattern, meetsAA, missingRequired, newSection, newSectionId,
  onColorFor, parseConsentCookie, parseFigureTitle, parsePageDoc, parsePreviewFromFrame, parsePreviewToFrame, parseSection, previewPath, utf8Bytes,
  type BlockDef, type BlockField,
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
        // language-neutral texts: a logo's name, a tag, and (Phase 7) a browser frame's address-bar path
        if (textKinds.has(f.kind) && f.bilingual === false) expect(['name', 'tag', 'framePath'], `${t}.${f.key}`).toContain(f.key);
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

  it('variant and list hints are consistent', () => {
    const walk = (t: string, variants: string[], fields: readonly BlockField[]) => fields.forEach((f) => {
      for (const v of f.variants ?? []) expect(variants, `${t}.${f.key} names variant ${v}`).toContain(v);
      if (f.scalar) {
        expect(f.kind, `${t}.${f.key}`).toBe('list');
        expect(f.item?.length, `${t}.${f.key}: one item field`).toBe(1);
      }
      if (f.item) walk(t, variants, f.item);
    });
    for (const t of SITE_BLOCK_TYPES) walk(t, defOf(t).variants.map((v) => v.value), defOf(t).fields);
    // the pickers offer exactly the enums
    const options = (t: string, key: string, list = 'items') => {
      const fields = defOf(t).fields;
      const inList = fields.find((f) => f.key === list)?.item ?? fields;
      return inList.find((f) => f.key === key)!.options!.map((o) => o.value);
    };
    expect(options('mock-screen', 'screen')).toEqual([...MOCK_SCREENS]);
    expect(options('feature-bento', 'visual')).toEqual([...BENTO_VISUALS]);
    expect(options('steps', 'visual')).toEqual([...STEP_VISUALS]);
    expect(blockFieldApplies({}, undefined)).toBe(true);
    expect(blockFieldApplies({ variants: ['pairs'] }, 'pairs')).toBe(true);
    expect(blockFieldApplies({ variants: ['pairs'] }, 'stacked')).toBe(false);
    expect(blockFieldApplies({ variants: ['pairs'] }, undefined)).toBe(false);
  });

  it('makes distinct section ids', () => {
    const ids = new Set(Array.from({ length: 200 }, () => newSectionId()));
    expect(ids.size).toBe(200);
    for (const id of ids) expect(id).toMatch(/^[a-z0-9]{12}$/);
  });
});

describe('Signal Pro catalog changes (docs/DESIGN.md §9.5.1)', () => {
  const L = (ar: string, en = ar) => ({ ar, en });
  const link = (href: string) => ({ label: L('رابط', 'Link'), href });
  /** Sections as p1-0 saved them, before the §9.5.1 fields existed. */
  const before = {
    hero: { eyebrow: L(''), title: L('مركزك'), subtitle: L(''), primary: null, secondary: null, media: null, mock: 'pos', badges: [] },
    'feature-grid': { title: L(''), subtitle: L(''), columns: 3, items: [{ icon: 'check', title: L('الحضور'), text: L(''), link: null }] },
    'feature-bento': { title: L(''), subtitle: L(''), items: [{ icon: 'check', title: L('الحضور'), text: L(''), media: null, mock: null, size: 'l' }] },
    'feature-rows': { title: L(''), items: [{ title: L('كشف'), text: L(''), bullets: [L('أ')], media: null, mock: null, link: null }] },
    'product-tour': { title: L(''), subtitle: L(''), tabs: [{ label: L('كشف'), title: L(''), text: L(''), media: null, mock: 'attendance' }] },
    steps: { title: L(''), subtitle: L(''), items: [{ icon: 'check', title: L('أنشئ حسابك'), text: L('') }] },
    stats: { title: L(''), items: [{ value: '14', prefix: L(''), suffix: L(''), label: L('يومًا') }] },
    'cta-band': { title: L('جرّب'), text: L(''), primary: link('/signup'), secondary: null },
    pricing: { title: L(''), subtitle: L(''), showToggle: true, defaultPeriod: 'month', planCodes: [], note: L('') },
    faq: { title: L(''), items: [{ q: L('سؤال؟'), a: L('إجابة.') }], jsonLd: true },
  };
  const parse = (type: keyof typeof before, data: unknown, variant?: string) => parseSection({ id: 'sec001', type, ...(variant ? { variant } : {}), data });
  const ok = (type: keyof typeof before, data: unknown, variant?: string) => {
    const r = parse(type, data, variant);
    expect(r.success, `${type}: ${r.error?.message}`).toBe(true);
    return (r.data as { data: Record<string, any> }).data;
  };

  it('keeps data saved before them valid, filling the new fields with their defaults', () => {
    expect(ok('hero', before.hero).flow).toEqual([]);
    expect(ok('feature-grid', before['feature-grid']).items[0].bullets).toEqual([]);
    expect(ok('feature-bento', before['feature-bento']).items[0]).toMatchObject({ link: null, visual: null, soon: false });
    const rows = ok('feature-rows', before['feature-rows']);
    expect(rows.subtitle).toEqual(L(''));
    expect(rows.items[0].before).toEqual(L(''));
    expect(ok('product-tour', before['product-tour']).tabs[0]).toMatchObject({ icon: null, bullets: [], link: null });
    expect(ok('steps', before.steps).items[0]).toMatchObject({ visual: null, when: L('') });
    expect(ok('stats', before.stats).facts).toEqual([]);
    expect(ok('cta-band', before['cta-band']).whatsapp).toBeNull();
    expect(ok('pricing', before.pricing)).toMatchObject({ bullets: [], paymentMethods: [] });
    expect(ok('faq', before.faq).more).toBeNull();
    // a default is a fresh value per parse, never a shared instance
    expect(ok('hero', before.hero).flow).not.toBe(ok('hero', before.hero).flow);
  });

  it('accepts the mock’s content within the new limits', () => {
    const tile = (i: number) => ({ ...before['feature-bento'].items[0], title: L(`ميزة ${i}`), link: link('/features/attendance'), visual: 'attendance', soon: i === 9 });
    expect(ok('feature-bento', { ...before['feature-bento'], items: Array.from({ length: 12 }, (_, i) => tile(i)) }).items).toHaveLength(12);
    expect(parse('feature-bento', { ...before['feature-bento'], items: Array.from({ length: 13 }, (_, i) => tile(i)) }).success).toBe(false);
    for (const visual of BENTO_VISUALS) ok('feature-bento', { ...before['feature-bento'], items: [{ ...tile(0), visual }] });
    expect(parse('feature-bento', { ...before['feature-bento'], items: [{ ...tile(0), visual: 'pos' }] }).success).toBe(false);
    expect(parse('feature-bento', { ...before['feature-bento'], items: [{ ...tile(0), link: link('javascript:alert(1)') }] }).success).toBe(false);

    ok('stats', { ...before.stats, items: [], facts: [{ title: L('قاعدة بيانات مستقلة'), text: L('لكل مركز، على رابطه الخاص') }] }, 'facts');
    expect(parse('stats', { ...before.stats, facts: [{ title: L('x'.repeat(41)), text: L('') }] }, 'facts').success).toBe(false);

    for (const mock of ['kiosk', 'student-account', 'kpis'] as const) {
      ok('product-tour', { ...before['product-tour'], tabs: [{ ...before['product-tour'].tabs[0], mock }] });
      expect(parseSection({ ...newSection('mock-screen', 'mock01'), data: { ...newSection('mock-screen').data, screen: mock } }).success, mock).toBe(true);
    }
    const tab = { ...before['product-tour'].tabs[0], icon: 'clipboard-check', bullets: [L('أ'), L('ب'), L('ج')], link: link('/features/attendance') };
    ok('product-tour', { ...before['product-tour'], tabs: [tab] });
    expect(parse('product-tour', { ...before['product-tour'], tabs: [{ ...tab, bullets: [L('أ'), L('ب'), L('ج'), L('د')] }] }).success).toBe(false);
    expect(parse('product-tour', { ...before['product-tour'], tabs: [{ ...tab, icon: '@tui.check' }] }).success).toBe(false);

    ok('feature-rows', { ...before['feature-rows'], subtitle: L('هذا ما يتغيّر'), items: [{ ...before['feature-rows'].items[0], before: L('كشف حضور ورقي لكل حصة.') }] }, 'pairs');
    expect(parse('feature-rows', { ...before['feature-rows'], items: [{ ...before['feature-rows'].items[0], before: L('x'.repeat(161)) }] }, 'pairs').success).toBe(false);

    for (const visual of [...STEP_VISUALS, null]) ok('steps', { ...before.steps, items: [{ ...before.steps.items[0], visual, when: L('اليوم 1', 'Day 1') }] }, 'row');
    expect(parse('steps', { ...before.steps, items: [{ ...before.steps.items[0], visual: 'qr' }] }).success).toBe(false);

    ok('cta-band', { ...before['cta-band'], whatsapp: link('https://wa.me/201000000000') });
    expect(parse('cta-band', { ...before['cta-band'], whatsapp: link('http://wa.me/201000000000') }).success).toBe(false);
    ok('faq', { ...before.faq, more: link('/contact') }, 'two-columns');

    ok('pricing', { ...before.pricing, bullets: [L('الحضور والحضور الذاتي')] }, 'teaser');
    const chip = { icon: 'store', label: L('الدفع في منافذ فوري', 'Pay at any Fawry outlet'), media: null };
    ok('pricing', { ...before.pricing, paymentMethods: [chip] }, 'payments');
    expect(parse('pricing', { ...before.pricing, paymentMethods: Array.from({ length: 9 }, () => chip) }, 'payments').success).toBe(false);
    expect(parse('pricing', before.pricing, 'carousel').success).toBe(false);

    ok('feature-grid', { ...before['feature-grid'], items: [{ ...before['feature-grid'].items[0], bullets: Array.from({ length: 6 }, () => L('بند')) }] });
    expect(parse('feature-grid', { ...before['feature-grid'], items: [{ ...before['feature-grid'].items[0], bullets: Array.from({ length: 7 }, () => L('بند')) }] }).success).toBe(false);

    ok('hero', { ...before.hero, flow: [L('مسح البطاقة'), L('تسجيل الحضور'), L('التحصيل وطباعة الإيصال'), L('رسالة ولي الأمر')] }, 'split');
    expect(parse('hero', { ...before.hero, flow: Array.from({ length: 5 }, () => L('خطوة')) }).success).toBe(false);
  });

  it('checks required fields only for the layout that uses them, and bare lines one by one', () => {
    const rows = newSection('feature-rows', 'rows01');
    rows.data.items = [{ ...before['feature-rows'].items[0], before: L('') } as (typeof rows.data.items)[number]];
    expect(missingRequired(rows, 'ar')).toEqual([]); // alternate: «قبل» unused
    expect(missingRequired({ ...rows, variant: 'pairs' }, 'ar')).toEqual(['items.0.before']);

    const stats = newSection('stats', 'stat01');
    stats.data.facts = [{ title: L(''), text: L('') }];
    stats.data.items = [{ value: '14', prefix: L(''), suffix: L(''), label: L('') }];
    expect(missingRequired(stats, 'ar')).toEqual(['items.0.label']);
    expect(missingRequired({ ...stats, variant: 'facts' }, 'ar')).toEqual(['facts.0.title']);

    // a filled `L[]` list is complete; a blank line is reported by its index (a p1-0 bug reported every bullet)
    rows.data.items[0]!.bullets = [L('أ', 'A'), L('', 'B')];
    expect(missingRequired(rows, 'en')).toEqual([]);
    expect(missingRequired(rows, 'ar')).toEqual(['items.0.bullets.1']);
    const tour = newSection('product-tour', 'tour01');
    tour.data.tabs = [{ ...before['product-tour'].tabs[0], icon: null, bullets: [L('أ', 'A')], link: null } as (typeof tour.data.tabs)[number]];
    expect(missingRequired(tour, 'ar')).toEqual([]);
    const hero = newSection('hero', 'hero01');
    hero.data.title = L('مركزك');
    hero.data.flow = [L('مسح البطاقة', '')];
    expect(missingRequired(hero, 'ar')).toEqual([]);
    expect(missingRequired(hero, 'en')).toEqual(['flow.0']);
    expect(missingRequired({ ...hero, variant: 'centered' }, 'en')).toEqual([]);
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

describe('Phase 7 media fields (docs/PHASE7-PLAN.md §C.4) and Markdown figures', () => {
  const doc = (section: unknown) => ({ sections: [section], seo: { title: { ar: '', en: '' }, description: { ar: '', en: '' }, ogImageMediaId: null, noindex: false } });
  const l = (ar = '', en = '') => ({ ar, en });

  it('documents stored before Phase 7 stay valid and parse with the defaults filled in', () => {
    const rows = parseSection({
      id: 'rows000001', type: 'feature-rows', variant: 'alternate',
      data: { title: l('t'), items: [{ title: l('r'), text: l(), bullets: [], media: { mediaId: 3 }, mock: null, link: null }] },
    });
    expect(rows.success).toBe(true);
    expect((rows.data!.data as { items: Record<string, unknown>[] }).items[0]).toMatchObject({ frame: 'none', framePath: null, clip: null });
    const video = parseSection({ id: 'video00001', type: 'video', data: { youtubeId: 'dQw4w9WgXcQ', title: l('v', 'v'), poster: { mediaId: 4 } } });
    expect(video.data!.data).toMatchObject({ source: 'youtube', file: null, playback: 'click', frame: 'none', framePath: null });
    const image = parseSection({ id: 'image00001', type: 'image', data: { media: { mediaId: 3 }, caption: l(), width: 'content' } });
    expect(image.data!.data).toMatchObject({ frame: 'none', framePath: null });
    expect(parsePageDoc(doc({ id: 'tour000001', type: 'product-tour', data: { title: l(), subtitle: l(), tabs: [{ label: l('a'), title: l(), text: l(), media: null, mock: 'pos' }] } })).success).toBe(true);
  });

  it('the new fields refuse what they must: a bad frame, a path that is not one, a clip that is not a media reference', () => {
    const base = { id: 'image00001', type: 'image', data: { media: { mediaId: 3 }, caption: l(), width: 'content' } };
    expect(parseSection({ ...base, data: { ...base.data, frame: 'tablet' } }).success).toBe(false);
    // (the path is text in the drawn address bar, never a link: the plan's pattern, '//x' included, is enough)
    for (const p of ['attendance', '/a b', '/x?y=1', '/'.padEnd(82, 'a'), 'javascript:alert(1)']) {
      expect(parseSection({ ...base, data: { ...base.data, frame: 'browser', framePath: p } }).success, p).toBe(false);
    }
    for (const p of ['', '/attendance', '/attendance/2418', '/m/student_1-2']) expect(parseSection({ ...base, data: { ...base.data, frame: 'browser', framePath: p } }).success, p).toBe(true);
    const tile = { icon: 'check', title: l('t'), text: l(), media: null, mock: null, size: 's' };
    expect(parseSection({ id: 'bento00001', type: 'feature-bento', data: { title: l(), subtitle: l(), items: [{ ...tile, clip: 'clip.mp4' }] } }).success).toBe(false);
    expect(parseSection({ id: 'bento00001', type: 'feature-bento', data: { title: l(), subtitle: l(), items: [{ ...tile, clip: { mediaId: 9 } }] } }).success).toBe(true);
    const video = { id: 'video00001', type: 'video', data: { youtubeId: null, title: l(), poster: null } };
    expect(parseSection({ ...video, data: { ...video.data, source: 'vimeo' } }).success).toBe(false);
    expect(parseSection({ ...video, data: { ...video.data, playback: 'autoplay' } }).success).toBe(false);
  });

  it('missingRequired follows the source and the playback: YouTube asks for its id, a file for its file, a click video for its title', () => {
    const v = (data: Record<string, unknown>) => newSection('video', 'video00001') && { type: 'video' as const, data: { ...SITE_BLOCKS.video.defaults(), ...data } };
    expect(missingRequired(v({}), 'ar')).toEqual(['youtubeId', 'title']);
    expect(missingRequired(v({ source: 'file' }), 'ar')).toEqual(['file', 'title']);
    expect(missingRequired(v({ source: 'file', playback: 'loop' }), 'ar')).toEqual(['file']);
    expect(missingRequired(v({ source: 'file', playback: 'loop', file: { mediaId: 2 } }), 'en')).toEqual([]);
    // a document saved before `source` existed is a YouTube video
    const legacy = { type: 'video' as const, data: { youtubeId: null, title: l(), poster: null } as never };
    expect(missingRequired(legacy, 'ar')).toEqual(['youtubeId', 'title']);
    const framePath = SITE_BLOCKS.image.fields.find((f) => f.key === 'framePath')!;
    expect(blockFieldShown(framePath, 'default', { frame: 'browser' })).toBe(true);
    expect(blockFieldShown(framePath, 'default', { frame: 'phone' })).toBe(false);
    expect(blockFieldShown(framePath, 'default', {})).toBe(false);
    expect(SITE_BLOCKS['feature-rows'].fields.find((f) => f.key === 'items')!.item!.find((f) => f.key === 'clip')!.mediaKind).toBe('video');
  });

  it('isAllowedImageSrc accepts uploaded IMAGES only; isAllowedVideoSrc uploaded MP4s only', () => {
    const sha = 'a'.repeat(64);
    for (const ok of [`/files/p/aa/${sha}-640.webp`, `/files/p/aa/${sha}-1280.png`, `/files/p/aa/${sha}-og.jpg`, `/files/t7/aa/${sha}-logo.jpeg`]) expect(isAllowedImageSrc(ok), ok).toBe(true);
    for (const bad of [`/files/p/aa/${sha}-1280.mp4`, `/files/p/aa/${sha}-1280`, '/files/x.svg', '/files/x.html', '/files/../x.png', '/files/x.png?y', 'media:feat.x']) expect(isAllowedImageSrc(bad), bad).toBe(false);
    expect(isAllowedVideoSrc(`/files/p/aa/${sha}-1280.mp4`)).toBe(true);
    for (const bad of [`/files/p/aa/${sha}-640.webp`, '/files/../a.mp4', 'https://cdn.example/a.mp4']) expect(isAllowedVideoSrc(bad), bad).toBe(false);
  });

  it('parseFigureTitle: a frame prefix, then the caption', () => {
    expect(parseFigureTitle('browser: كشف الحضور')).toEqual({ frame: 'browser', caption: 'كشف الحضور' });
    expect(parseFigureTitle('phone:The portal')).toEqual({ frame: 'phone', caption: 'The portal' });
    expect(parseFigureTitle('phone:')).toEqual({ frame: 'phone', caption: '' });
    expect(parseFigureTitle('A caption: with a colon')).toEqual({ frame: null, caption: 'A caption: with a colon' });
    expect(parseFigureTitle('Browser: x')).toEqual({ frame: null, caption: 'Browser: x' });
    expect(parseFigureTitle(undefined)).toEqual({ frame: null, caption: '' });
  });
});
