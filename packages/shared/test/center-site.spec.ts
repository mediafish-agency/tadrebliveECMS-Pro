/**
 * Center websites (Phase 3 step 0 `p3-0`, docs/SAAS-DESIGN.md §6): the center block catalog behind the BlockCatalog
 * seam, guardian consent and its server-side stamps, the four themes and the save check (AA), page kinds and paths,
 * the public-catalog whitelist helpers, the SITE_PATHS / SPA disjointness, permissions and the `site-inquiry` model.
 */
import { describe, expect, it } from 'vitest';
import {
  CENTER_BLOCKS, CENTER_BLOCK_CATALOG, CENTER_BLOCK_TYPES, CENTER_NEVER_SITE_PATHS, CENTER_PAGE_KINDS, CENTER_PAGE_PATHS, CENTER_PUBLIC_FORBIDDEN_KEYS,
  CENTER_SITE_LIMITS, CENTER_SPA_ROOT_PATHS, DEFAULT_CENTER_SITE_SETTINGS, GUARDIAN_CONSENT_LABEL, PLATFORM_BLOCK_CATALOG, SEAT_BUCKET_LABELS,
  SITE_FONT_PAIRS, SITE_FONT_STACKS, SITE_PATHS, SITE_THEMES, SITE_THEME_KEYS, centerDetailPath, centerMissingRequired, centerPagePath,
  checkCenterTheme, consentIssues, consentTargets, contrastRatio, emptyCenterPageDoc, forbiddenPublicKeys, isCenterSlug, jsonBytes, matchesAnyPath,
  meetsAA, newCenterSection, parseCenterPageDoc, parseCenterSection, poweredByHref, resolveCenterTheme, seatBucket, stampGuardianConsents,
  type BlockDef, type BlockField, type CenterPageDoc, type CenterSection,
} from '../src/site/index.js';
import { MODELS, getModelDef } from '../src/registry/index.js';
import { SEEDED_ROLES, SPECIAL_PERMS, canEditSite, canPublishSite, hasPerm } from '../src/perms.js';
import { API } from '../src/routes.js';
import { NOTIF_KINDS } from '../src/notifications.js';

const defOf = (t: string) => CENTER_BLOCKS[t as keyof typeof CENTER_BLOCKS] as unknown as BlockDef;
const isL = (v: unknown) => !!v && typeof v === 'object' && 'ar' in (v as object) && 'en' in (v as object);
const L = (ar: string, en = '') => ({ ar, en });

describe('center block catalog (§6 sections)', () => {
  it('has every section of §6', () => {
    expect([...CENTER_BLOCK_TYPES].sort()).toEqual([
      'about', 'achievements', 'contact', 'courses', 'cta-band', 'faq', 'gallery', 'hero', 'inquiry-form', 'news', 'rich-text', 'schedule', 'stats',
      'teachers', 'testimonials', 'video',
    ]);
    // the data-bound ones take their data from the public catalog / site settings, never from the section
    const bound = CENTER_BLOCK_TYPES.filter((t) => defOf(t).dataBound).sort();
    expect(bound).toEqual(['contact', 'courses', 'inquiry-form', 'schedule', 'teachers']);
  });

  it('every default is valid and a new section of every block parses', () => {
    for (const t of CENTER_BLOCK_TYPES) {
      const d = defOf(t);
      expect(d.type).toBe(t);
      expect(d.variants.length, t).toBeGreaterThan(0);
      expect(d.schema.safeParse(d.defaults()).success, t).toBe(true);
      const r = parseCenterSection(newCenterSection(t));
      expect(r.success, `${t}: ${r.error?.message}`).toBe(true);
    }
  });

  it('hints describe real data keys; texts are bilingual except the year and the date', () => {
    const textKinds = new Set(['text', 'textarea', 'markdown']);
    const check = (t: string, fields: readonly BlockField[], data: Record<string, unknown> | null) => {
      for (const f of fields) {
        if (data) expect(f.key in data, `${t}.${f.key}`).toBe(true);
        expect(f.label.ar && f.label.en, `${t}.${f.key} label`).toBeTruthy();
        if (data && f.bilingual && f.kind !== 'link') expect(isL(data[f.key]), `${t}.${f.key} is L`).toBe(true);
        if (textKinds.has(f.kind) && f.bilingual === false) expect(['year', 'date'], `${t}.${f.key}`).toContain(f.key);
        if (f.item) check(t, f.item, null);
      }
    };
    for (const t of CENTER_BLOCK_TYPES) check(t, defOf(t).fields, defOf(t).defaults() as Record<string, unknown>);
  });

  it('the platform and center catalogs sit behind one seam', () => {
    expect(PLATFORM_BLOCK_CATALOG.scope).toBe('platform');
    expect(CENTER_BLOCK_CATALOG.scope).toBe('center');
    expect(CENTER_BLOCK_CATALOG.pageBlockTypes).toEqual(CENTER_BLOCK_TYPES);
    expect(CENTER_BLOCK_CATALOG.isBlockType('courses')).toBe(true);
    expect(CENTER_BLOCK_CATALOG.isBlockType('pricing')).toBe(false); // a platform block is not a center block
    expect(PLATFORM_BLOCK_CATALOG.isBlockType('courses')).toBe(false);
    const s = CENTER_BLOCK_CATALOG.newSection('hero', 'hero01');
    expect(CENTER_BLOCK_CATALOG.parseSection(s).success).toBe(true);
    // the catalogs are not interchangeable: a center hero is not a platform hero (no mock screen), and there are no courses there
    expect(PLATFORM_BLOCK_CATALOG.parseSection(s).success).toBe(false);
    expect(PLATFORM_BLOCK_CATALOG.parseSection(CENTER_BLOCK_CATALOG.newSection('courses', 'crs001')).success).toBe(false);
    expect(CENTER_BLOCK_CATALOG.parseSection(PLATFORM_BLOCK_CATALOG.newSection('pricing', 'pri001')).success).toBe(false);
    expect(CENTER_BLOCK_CATALOG.missingRequired(s, 'ar')).toEqual(['title']);
    expect(CENTER_BLOCK_CATALOG.limits).toEqual({ maxSections: 40, maxBytes: 256 * 1024 });
  });

  it('refuses unknown blocks, unsafe links, oversize galleries and pages', () => {
    expect(parseCenterSection({ id: 'abc123', type: 'pricing', data: {} }).success).toBe(false);
    const hero = newCenterSection('hero', 'abc123');
    expect(parseCenterSection({ ...hero, data: { ...hero.data, primary: { label: L('x'), href: 'javascript:alert(1)' } } }).success).toBe(false);
    const g = newCenterSection('gallery', 'gal001');
    const img = { media: { mediaId: 1 }, caption: L('') };
    expect(parseCenterSection({ ...g, data: { ...g.data, images: Array(60).fill(img) } }).success).toBe(true);
    expect(parseCenterSection({ ...g, data: { ...g.data, images: Array(61).fill(img) } }).success).toBe(false);
    const doc = emptyCenterPageDoc();
    const many = Array.from({ length: 41 }, () => newCenterSection('faq'));
    expect(parseCenterPageDoc({ ...doc, sections: many }).success).toBe(false);
    expect(parseCenterPageDoc({ ...doc, sections: many.slice(0, 40) }).success).toBe(true);
    const big = Array.from({ length: 20 }, () => ({ ...newCenterSection('rich-text'), data: { body: { ar: 'ع'.repeat(10_000), en: 'e'.repeat(10_000) } } }));
    expect(jsonBytes({ ...doc, sections: big })).toBeGreaterThan(CENTER_SITE_LIMITS.maxDocBytes);
    expect(parseCenterPageDoc({ ...doc, sections: big }).success).toBe(false);
    // stats / news / years: numbers and dates only
    const st = newCenterSection('stats', 'sta001');
    expect(parseCenterSection({ ...st, data: { ...st.data, items: [{ value: '15+', prefix: L(''), suffix: L(''), label: L('عامًا') }] } }).success).toBe(false);
    const n = newCenterSection('news', 'new001');
    expect(parseCenterSection({ ...n, data: { ...n.data, items: [{ date: '15/10/2026', title: L('خبر'), text: L(''), media: null, link: null }] } }).success).toBe(false);
  });

  it('lists required fields per language (English off by default: only Arabic is checked)', () => {
    const f = newCenterSection('faq', 'faq001');
    f.data.items = [{ q: L('سؤال؟'), a: L('') }];
    expect(centerMissingRequired(f, 'ar')).toEqual(['items.0.a']);
    const about = newCenterSection('about', 'abo001');
    expect(centerMissingRequired(about, 'ar')).toEqual(['body']);
    expect(centerMissingRequired({ ...about, hidden: { ar: true, en: false } }, 'ar')).toEqual([]);
    expect(DEFAULT_CENTER_SITE_SETTINGS.langs).toEqual(['ar']);
  });
});

describe('guardian consent «تم الحصول على موافقة ولي الأمر على النشر»', () => {
  const at = '2026-10-11T10:00:00.000Z';
  const ach = (items: Record<string, unknown>[]) => {
    const s = newCenterSection('achievements', 'ach001');
    const base = { title: L('الأول على المحافظة'), text: L(''), studentName: L(''), year: '2026', photo: null, guardianConsent: false, consentStamp: null };
    return { ...s, data: { ...s.data, items: items.map((i) => ({ ...base, ...i })) } } as CenterSection;
  };

  it('is the label of the glossary', () => {
    expect(GUARDIAN_CONSENT_LABEL.ar).toBe('تم الحصول على موافقة ولي الأمر على النشر');
  });

  it('is needed for a named student, a photo, a student’s testimonial and a gallery that shows students', () => {
    expect(consentTargets(ach([{}]))).toEqual([]); // no name, no photo
    expect(consentTargets(ach([{ studentName: L('يوسف أحمد') }, { photo: { mediaId: 3 } }, {}]))).toEqual([
      { path: 'items.0', given: false }, { path: 'items.1', given: false },
    ]);
    const t = newCenterSection('testimonials', 'tes001');
    const quote = { quote: L('مركز ممتاز'), name: L('أم يوسف'), role: L(''), photo: null, guardianConsent: false, consentStamp: null };
    t.data.items = [{ ...quote, who: 'guardian' }, { ...quote, who: 'student' }, { ...quote, who: 'guardian', photo: { mediaId: 2 } }];
    expect(consentIssues(t)).toEqual(['items.1.guardianConsent', 'items.2.guardianConsent']);
    const g = newCenterSection('gallery', 'gal001');
    g.data.images = [{ media: { mediaId: 1 }, caption: L('') }];
    expect(consentIssues(g)).toEqual([]);
    expect(consentIssues({ ...g, data: { ...g.data, showsStudents: true } })).toEqual(['guardianConsent']);
  });

  it('only the server stamps: on, kept, re-stamped when forged, cleared when off', () => {
    const doc = (s: CenterSection): CenterPageDoc => ({ ...emptyCenterPageDoc(), sections: [s] });
    // the editor sends the toggle on, with a forged stamp: the server stamps it itself
    const sent = doc(ach([{ studentName: L('يوسف'), guardianConsent: true, consentStamp: { at: '2020-01-01T00:00:00Z', by: 999 } }]));
    const saved = stampGuardianConsents(sent, null, 7, at);
    const item = (d: CenterPageDoc, i = 0) => (d.sections[0]!.data as { items: { guardianConsent: boolean; consentStamp: unknown }[] }).items[i]!;
    expect(item(saved).consentStamp).toEqual({ at, by: 7 });
    expect(consentIssues(saved.sections[0]!)).toEqual([]);
    // a later save by someone else keeps who confirmed it (the stored draft holds that stamp)
    const later = stampGuardianConsents(saved, saved, 8, '2026-10-12T09:00:00.000Z');
    expect(item(later).consentStamp).toEqual({ at, by: 7 });
    // toggled off: cleared, and publish refuses it again
    const off = structuredClone(later);
    (off.sections[0]!.data as { items: { guardianConsent: boolean }[] }).items[0]!.guardianConsent = false;
    const cleared = stampGuardianConsents(off, later, 8, at);
    expect(item(cleared).consentStamp).toBeNull();
    expect(consentIssues(cleared.sections[0]!)).toEqual(['items.0.guardianConsent']);
    // the stamped document still parses
    expect(parseCenterPageDoc(saved).success).toBe(true);
  });

  it('a stored stamp is kept only on the SAME item: never copied onto another item, a duplicate or a changed subject', () => {
    const doc = (...sections: CenterSection[]): CenterPageDoc => ({ ...emptyCenterPageDoc(), sections });
    type LT = ReturnType<typeof L>;
    type Item = { title: LT; studentName: LT; photo: unknown; guardianConsent: boolean; consentStamp: { at: string; by: number } | null };
    const items = (d: CenterPageDoc, si = 0) => (d.sections[si]!.data as { items: Item[] }).items;
    const later = '2026-10-12T09:00:00.000Z';
    // two achievements stamped by user 7
    const stored = stampGuardianConsents(doc(ach([
      { studentName: L('يوسف'), guardianConsent: true }, { studentName: L('مريم'), photo: { mediaId: 4 }, guardianConsent: true },
    ])), null, 7, at);
    const [yousef, mariam] = items(stored);
    expect(yousef!.consentStamp).toEqual({ at, by: 7 });

    // a reorder and an unrelated edit (the title) keep both stamps
    const reordered = structuredClone(stored);
    (reordered.sections[0]!.data as { items: Item[] }).items = [{ ...mariam!, title: L('الأولى على الإدارة') }, yousef!];
    expect(items(stampGuardianConsents(reordered, stored, 8, later)).map((i) => i.consentStamp)).toEqual([{ at, by: 7 }, { at, by: 7 }]);

    // Yousef's stamp copied onto a NEW item (another student) → that item is stamped by whoever saves it
    const copied = structuredClone(stored);
    items(copied).push({ ...yousef!, studentName: L('سارة') });
    expect(items(stampGuardianConsents(copied, stored, 8, later))[2]!.consentStamp).toEqual({ at: later, by: 8 });

    // a duplicate of Yousef's item (same student, same stamp): the stored stamp is taken once
    const dup = structuredClone(stored);
    items(dup).push(structuredClone(yousef!));
    const dupSaved = items(stampGuardianConsents(dup, stored, 8, later));
    expect(dupSaved.map((i) => i.consentStamp)).toEqual([{ at, by: 7 }, { at, by: 7 }, { at: later, by: 8 }]);

    // the subject changed (another student name, another photo) → stamped again
    const renamed = structuredClone(stored);
    items(renamed)[0]!.studentName = L('يوسف محمود');
    items(renamed)[1]!.photo = { mediaId: 5 };
    expect(items(stampGuardianConsents(renamed, stored, 8, later)).map((i) => i.consentStamp)).toEqual([{ at: later, by: 8 }, { at: later, by: 8 }]);

    // the same item moved into ANOTHER section → stamped again
    const other = ach([{ ...yousef! }]);
    const moved = doc({ ...other, id: 'ach002' });
    expect(items(stampGuardianConsents(moved, stored, 8, later))[0]!.consentStamp).toEqual({ at: later, by: 8 });

    // a gallery: a caption edit keeps the stamp, a new image is stamped again
    const g = newCenterSection('gallery', 'gal001');
    Object.assign(g.data, { showsStudents: true, guardianConsent: true, images: [{ media: { mediaId: 1 }, caption: L('') }, { media: { mediaId: 2 }, caption: L('') }] });
    const gStored = stampGuardianConsents(doc(g), null, 7, at);
    const gStamp = (d: CenterPageDoc) => (d.sections[0]!.data as { consentStamp: unknown }).consentStamp;
    const captioned = structuredClone(gStored);
    const gd = captioned.sections[0]!.data as { images: { media: { mediaId: number }; caption: LT }[] };
    gd.images = [{ ...gd.images[1]!, caption: L('حفل التكريم') }, gd.images[0]!];
    expect(gStamp(stampGuardianConsents(captioned, gStored, 8, later))).toEqual({ at, by: 7 });
    gd.images.push({ media: { mediaId: 3 }, caption: L('') });
    expect(gStamp(stampGuardianConsents(captioned, gStored, 8, later))).toEqual({ at: later, by: 8 });
  });
});

describe('themes «إشارة» «أكاديمي» «نضارة» «هادئ»', () => {
  it('four themes, three font pairs, each passing AA with its own tokens', () => {
    expect([...SITE_THEME_KEYS]).toEqual(['signal', 'academic', 'fresh', 'minimal']);
    expect(SITE_THEME_KEYS.map((k) => SITE_THEMES[k].label.ar)).toEqual(['إشارة', 'أكاديمي', 'نضارة', 'هادئ']);
    expect(Object.keys(SITE_FONT_STACKS).sort()).toEqual([...SITE_FONT_PAIRS].sort());
    for (const k of SITE_THEME_KEYS) {
      const t = SITE_THEMES[k];
      const c = checkCenterTheme(k, { primary: t.tokens.primary, accent: t.tokens.accent, radius: t.tokens.radius, fontPair: t.tokens.fontPair });
      expect(c.issues, k).toEqual([]);
      expect(c.ok, k).toBe(true);
      expect(meetsAA(c.tokens!.onPrimary, c.tokens!.primary), `${k} on-primary`).toBe(true);
      expect(meetsAA(t.tokens.ink, t.tokens.surface) && meetsAA(t.tokens.muted, t.tokens.surface), `${k} body text`).toBe(true);
    }
  });

  it('refuses a palette that fails AA, and names the pairs', () => {
    // a pale yellow primary: no text colour reads on it, and it vanishes on white
    const c = checkCenterTheme('signal', { primary: '#FFE680', accent: '#444444', radius: 'm', fontPair: 'rubik' });
    expect(c.ok).toBe(false);
    expect(c.issues.map((i) => i.pair)).toEqual(['primary-surface']);
    const d = checkCenterTheme('fresh', { primary: '#0F766E', accent: '#F5F5F5', radius: 'l', fontPair: 'tajawal' });
    expect(d.issues.map((i) => i.pair)).toEqual(['accent-surface']);
    expect(d.issues[0]!.ratio).toBeLessThan(3);
    // malformed values are refused before any contrast is measured
    expect(checkCenterTheme('signal', { primary: 'red', accent: '#444444', radius: 'm', fontPair: 'rubik' })).toEqual({ ok: false, tokens: null, issues: [] });
    expect(checkCenterTheme('signal', { primary: '#DC0022', accent: '#444444', radius: 'xl' as 'm', fontPair: 'rubik' }).ok).toBe(false);
  });

  it('resolves the full token set: the choice over the theme, the text colours computed', () => {
    const t = resolveCenterTheme('academic', { primary: '#7A1F2B' });
    expect(t.primary).toBe('#7A1F2B');
    expect(t.accent).toBe(SITE_THEMES.academic.tokens.accent);
    expect(t.onPrimary).toBe('#FFFFFF');
    expect(contrastRatio(t.onPrimary, t.primary)).toBeGreaterThanOrEqual(4.5);
    expect([t.headerStyle, t.buttonShape, t.shadow]).toEqual(['brand', 'square', 'none']);
  });
});

describe('pages, paths and the SPA (disjointness)', () => {
  it('every fixed page and detail page is a SITE_PATHS path; English under /en', () => {
    for (const kind of CENTER_PAGE_KINDS) {
      if (kind === 'custom') continue;
      for (const lang of ['ar', 'en'] as const) {
        const p = centerPagePath({ kind, slug: '' }, lang)!;
        expect(matchesAnyPath(SITE_PATHS, p), `${kind} ${lang} ${p}`).toBe(true);
      }
    }
    expect(centerPagePath({ kind: 'home', slug: '' }, 'en')).toBe('/en');
    expect(centerPagePath({ kind: 'custom', slug: 'summer-camp' }, 'ar')).toBe('/p/summer-camp');
    expect(centerPagePath({ kind: 'custom', slug: 'Summer Camp' }, 'ar')).toBeNull();
    expect(centerDetailPath('course', 'math-sec3', 'ar')).toBe('/courses/math-sec3');
    expect(centerDetailPath('teacher', 'mr-ahmed', 'en')).toBe('/en/teachers/mr-ahmed');
    for (const p of ['/courses/math-sec3', '/teachers/mr-ahmed', '/p/x', '/en/p/x', '/robots.txt', '/sitemap.xml']) expect(matchesAnyPath(SITE_PATHS, p), p).toBe(true);
    expect(isCenterSlug('a'.repeat(61))).toBe(false);
    expect(Object.values(CENTER_PAGE_PATHS)).toContain('/register');
  });

  it('never matches an SPA route or a never-site path (/admin, /login, /m, /pos, /kiosk, /r, /s, /print, /portal, /api, /files, /__preview …)', () => {
    const spa = [
      '/admin', '/admin/login', '/admin/m/student', '/admin/settings/website', '/login', '/subscription', '/m/student', '/m/student/12', '/pos', '/kiosk',
      '/r/tok', '/s/tok', '/print/receipt/1', '/print/cards', '/portal', '/portal/login', '/download', '/downloads', '/signup',
    ];
    const never = ['/api/public/site/inquiries', '/api/boot', '/files/t1/a.webp', '/__preview/tok', '/__site/purge', '/downloads/app.deb', '/media/rubik.woff2',
      '/i18n/ar.json', '/site.css', '/site.js', '/favicon.ico'];
    for (const p of [...spa, ...never]) expect(matchesAnyPath(SITE_PATHS, p), p).toBe(false);
    for (const p of CENTER_SPA_ROOT_PATHS) expect(matchesAnyPath(SITE_PATHS, p.replace(/\/\*$/, '/x')), p).toBe(false);
    for (const p of CENTER_NEVER_SITE_PATHS) expect(matchesAnyPath(SITE_PATHS, p.replace(/\/\*$/, '/x')), p).toBe(false);
    // no prefix patterns any more: `/coursesX` stays the SPA's
    expect(SITE_PATHS.filter((p) => p.endsWith('*') && !p.endsWith('/*'))).toEqual([]);
    expect(matchesAnyPath(SITE_PATHS, '/coursesX')).toBe(false);
  });
});

describe('public data helpers', () => {
  it('seat buckets never reveal the numbers', () => {
    expect(seatBucket(0, 30)).toBe('available');
    expect(seatBucket(23, 30)).toBe('available');
    expect(seatBucket(24, 30)).toBe('limited'); // 6 left = 20%
    expect(seatBucket(28, 30)).toBe('limited');
    expect(seatBucket(30, 30)).toBe('full');
    expect(seatBucket(33, 30)).toBe('full');
    expect(seatBucket(7, 10)).toBe('limited'); // 3 left: max(3, 20%)
    expect(seatBucket(5, 0)).toBe('available');
    expect(SEAT_BUCKET_LABELS.limited.ar).toBe('أماكن محدودة');
  });

  it('finds forbidden keys anywhere in a payload, except the center’s own contact block', () => {
    const payload = {
      settings: { contact: { phones: ['01000000000'], whatsapp: '01000000000' } },
      catalog: { courses: [{ slug: 'm', teacher: { displayName: L('أ. أحمد') }, roomId: 3 }], teachers: [{ slug: 't', phone: '010' }] },
    };
    expect(forbiddenPublicKeys(payload)).toEqual(['catalog.courses.0.roomId', 'catalog.teachers.0.phone']);
    expect(CENTER_PUBLIC_FORBIDDEN_KEYS).toContain('capacity');
    expect(forbiddenPublicKeys({ catalog: { courses: [{ seats: 'limited' }] } })).toEqual([]);
  });

  it('defaults: fees hidden, seats shown, English off, «Powered by tadreb.live» with UTM tags', () => {
    expect(DEFAULT_CENTER_SITE_SETTINGS).toMatchObject({ enabled: false, showFees: false, showSeats: true, autoPublishGroups: false, poweredBy: true, langs: ['ar'] });
    expect(poweredByHref('demo')).toBe('https://ecms.tadreb.live/?utm_source=center_site&utm_medium=referral&utm_campaign=powered_by&utm_content=demo');
  });
});

describe('permissions, the inquiry model, routes and the notification', () => {
  it('admin edits and publishes the site; the front desk (secretary) answers inquiries; teachers never', () => {
    expect(SPECIAL_PERMS['site:edit']?.ar).toBe('تعديل الموقع الإلكتروني');
    expect(SPECIAL_PERMS['site:publish']?.ar).toBe('نشر الموقع الإلكتروني');
    const role = (k: string) => SEEDED_ROLES.find((r) => r.key === k)!.permissions;
    for (const p of ['site:edit', 'site:publish', 'site-inquiry:read', 'site-inquiry:update', 'site-inquiry:export']) expect(hasPerm(role('admin'), p), `admin ${p}`).toBe(true);
    for (const p of ['site-inquiry:read', 'site-inquiry:update']) expect(hasPerm(role('secretary'), p), `secretary ${p}`).toBe(true);
    for (const k of ['secretary', 'accountant', 'teacher', 'assistant', 'kiosk']) {
      expect(hasPerm(role(k), 'site:edit'), k).toBe(false);
      expect(hasPerm(role(k), 'site:publish'), k).toBe(false);
    }
    for (const k of ['accountant', 'teacher', 'assistant', 'kiosk']) expect(hasPerm(role(k), 'site-inquiry:read'), k).toBe(false);
    const teacher = { isOwner: false, roles: ['teacher', 'admin'], perms: ['site:edit', 'site:publish'] };
    expect(canEditSite(teacher) || canPublishSite(teacher)).toBe(false);
    expect(canEditSite({ isOwner: true, roles: [], perms: [] })).toBe(true);
  });

  it('`site-inquiry` is a tenant model created only by the intake, hidden from teacher-limited users', () => {
    const m = getModelDef('site-inquiry')!;
    expect(m).toBe(MODELS['site-inquiry']);
    expect(m.label.many.ar).toBe('طلبات الالتحاق');
    expect(m.crud).toEqual({ create: false, delete: false });
    expect(m.recordRules).toEqual([{ role: 'teacher', domain: ['status', 'not set'] }]);
    expect(m.fields['status']!.options!.map((o) => o.value)).toEqual(['new', 'contacted', 'enrolled', 'closed', 'spam']);
    expect(m.fields['phoneE164']!.label.ar).toBe('رقم المحمول');
    // its empty list never offers «add» / «import» (both off): it says where the requests come from
    expect(m.emptyHint?.ar).toBe('لا توجد طلبات التحاق حتى الآن. تظهر هنا الطلبات المرسلة من موقع المركز.');
    expect(m.emptyHint?.en).toMatch(/^No inquiries yet\./);
  });

  it('routes and the bell', () => {
    expect(API.website.pageDraft(3)).toBe('/api/website/pages/3/draft');
    expect(API.website.teacher(5)).toBe('/api/website/teachers/5');
    expect(API.website.group(9)).toBe('/api/website/groups/9');
    expect(API.website.starter).toBe('/api/website/starter');
    expect(API.website.inquiryPrefill(12)).toBe('/api/website/inquiries/12/prefill');
    expect(API.publicSite.inquiries).toBe('/api/public/site/inquiries');
    expect(NOTIF_KINDS['inquiry.new']).toEqual({ category: 'system', severity: 'info', icon: 'inbox' });
  });
});
