/**
 * Phase 10 (C1, docs/PHASE10-PLANS-PLAN.md §3.8, D16): the seeded /pricing with the two plans and the storage pack, as
 * ecms-site renders it — two cards (Basic, then the highlighted Learning plan), the pack's line under the prices of the
 * plan whose entitlements it requires only (both periods, switched by the toggle), nothing for a plan without
 * entitlements on the wire; the home teaser's one card is the Learning plan; the snapshot reads the plans' entitlements and
 * the public add-ons (site/store.ts); no page, post or plan text left saying «one plan / one price / no paid add-ons»;
 * and protected video (offered since 2026-10-23) said only in the approved P2 lines (docs/design/copy/learning/claims.md).
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_PLATFORM_SETTINGS, type SaasPlansResponse, type SaasPublicAddon, type SaasPublicPlan } from '@ecms/shared';
import { renderPlatformPage, type SiteGlobalsView } from '../../src/site-kit/api.js';
import { SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, SEED_POSTS, seedGlobals } from '../../src/cms/seed/index.js';
import {
  BASIC_PLAN_NAME, LEARNING_PLAN_FEATURES, LEARNING_PLAN_NAME, LEARNING_PLAN_TAGLINE, LEARNING_PLAN_VIDEO_FEATURE, STORAGE_PACK_DESCRIPTION, STORAGE_PACK_NAME,
} from '../../src/cms/seed/plans.js';
import { buildSnapshot, type SiteData } from '../../src/site/store.js';

const S = DEFAULT_PLATFORM_SETTINGS;
const g = seedGlobals(new Map(SEED_PAGES.map((p, i) => [p.slug, i + 1])));
const GLOBALS: SiteGlobalsView = {
  nav: g.nav, footer: g.footer, seoDefaults: g.seo_defaults, announcement: g.announcement, consentTexts: g.consent_texts, contact: g.contact, social: g.social,
};
const GIB = 5 * 1024 ** 3;

const BASIC: SaasPublicPlan = {
  code: 'standard', name: BASIC_PLAN_NAME, tagline: SEED_PLAN_TAGLINE, features: SEED_PLAN_FEATURES, highlight: false, trialDays: 14,
  prices: [{ period: 'month', amountGross: 1140, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }],
  entitlements: { learning: false, video: false }, includedStorageBytes: null,
};
const LEARNING: SaasPublicPlan = {
  code: 'learning', name: LEARNING_PLAN_NAME, tagline: LEARNING_PLAN_TAGLINE, features: LEARNING_PLAN_FEATURES, highlight: true, trialDays: 14,
  prices: [{ period: 'month', amountGross: 1640, currency: 'EGP' }, { period: 'year', amountGross: 16400, currency: 'EGP' }],
  entitlements: { learning: true, video: true }, includedStorageBytes: GIB,
};
const PACK: SaasPublicAddon = {
  code: 'learning_storage_5gb', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'learningStorageBytes', unitValue: GIB,
  requires: 'learning', maxQuantity: 20,
  prices: [{ period: 'month', amountGross: 150, currency: 'EGP' }, { period: 'year', amountGross: 1500, currency: 'EGP' }],
};
const PLANS: SaasPlansResponse = { plans: [BASIC, LEARNING], vatRate: 0.14, currency: 'EGP', addons: [PACK] };

function render(slug: string, lang: 'ar' | 'en', plans: SaasPlansResponse = PLANS): string {
  const i = SEED_PAGES.findIndex((p) => p.slug === slug);
  const p = SEED_PAGES[i]!;
  const path = p.kind === 'home' ? '/' : `/${p.slug}`;
  return renderPlatformPage({
    lang, path: lang === 'en' ? (path === '/' ? '/en' : `/en${path}`) : path, origin: 'https://ecms.tadreb.live',
    page: { id: i + 1, slug: p.slug, kind: p.kind, title: p.title, langs: p.langs, doc: p.doc, legalVersion: p.legalVersion, publishedAt: '2026-10-23T12:00:00.000Z' },
    globals: GLOBALS, plans, media: new Map(), settings: { brand: S.brand, signupMode: 'instant', lifecycle: S.lifecycle, collect: false },
    preview: false, csp: 'site',
  }).html;
}

/** The plan cards of a rendered page, in order. */
const cards = (html: string) => [...html.matchAll(/<article class="plan[^"]*"[\s\S]*?<\/article>/g)].map((m) => m[0]);
const text = (h: string) => h.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

describe('/pricing: two plans and the storage pack (Phase 10)', () => {
  it('two cards in the plans’ order, the Learning plan highlighted, each with its prices and its signup link', () => {
    const [basic, learning, ...rest] = cards(render('pricing', 'ar'));
    expect(rest).toEqual([]);
    expect(basic).toContain('الباقة الأساسية');
    expect(basic).not.toContain('is-highlight');
    expect(basic).toContain('<bdi dir="ltr">1,140<small>ج.م</small></bdi>');
    expect(basic).toContain('href="/signup?plan=standard&amp;period=month"');
    expect(learning).toMatch(/^<article class="plan is-highlight"/);
    expect(learning).toContain('باقة التعلّم');
    expect(learning).toContain('<bdi dir="ltr">1,640<small>ج.م</small></bdi>');
    expect(learning).toContain('<bdi dir="ltr">16,400<small>ج.م</small></bdi>');
    expect(learning).toContain('href="/signup?plan=learning&amp;period=month"');
  });

  it('the pack line under the Learning plan’s prices only, per period (the toggle hides one), in both languages', () => {
    const [basic, learning] = cards(render('pricing', 'ar'));
    expect(basic).not.toContain('addon-line');
    const lines = [...learning!.matchAll(/<p class="vat addon-line ([a-z-]+)">([\s\S]*?)<\/p>/g)].map((m) => [m[1], text(m[2]!)]);
    expect(lines).toEqual([['is-month', 'مساحة تعلّم إضافية 5 جيجابايت: 150 ج.م شهريًا'], ['is-year', 'مساحة تعلّم إضافية 5 جيجابايت: 1,500 ج.م سنويًا']]);
    // after the VAT line and before the actions
    expect(learning!.indexOf('addon-line')).toBeGreaterThan(learning!.indexOf('class="vat"'));
    expect(learning!.indexOf('addon-line')).toBeLessThan(learning!.indexOf('class="actions"'));
    const en = cards(render('pricing', 'en'))[1]!;
    expect([...en.matchAll(/<p class="vat addon-line [a-z-]+">([\s\S]*?)<\/p>/g)].map((m) => text(m[1]!)))
      .toEqual(['Extra learning storage 5 GB: EGP 150 a month', 'Extra learning storage 5 GB: EGP 1,500 a year']);
  });

  it('no pack line for a plan without entitlements on the wire, nor without the add-ons; an add-on requiring nothing goes under every plan', () => {
    const bare = { ...PLANS, plans: PLANS.plans.map(({ entitlements: _e, includedStorageBytes: _b, ...p }) => p) };
    expect(render('pricing', 'ar', bare)).not.toContain('addon-line');
    expect(render('pricing', 'ar', { ...PLANS, addons: undefined })).not.toContain('addon-line');
    const open = { ...PLANS, addons: [{ ...PACK, requires: null }] };
    expect(cards(render('pricing', 'ar', open)).map((c) => (c.match(/addon-line/g) ?? []).length)).toEqual([2, 2]);
    // an add-on without a price for a period shows the period it has
    const monthOnly = { ...PLANS, addons: [{ ...PACK, prices: PACK.prices.filter((p) => p.period === 'month') }] };
    expect(cards(render('pricing', 'ar', monthOnly))[1]!.match(/addon-line[^"]*/g)).toEqual(['addon-line is-month']);
  });

  it('the home teaser shows one card, the Learning plan (planCodes), linking to its signup, and no pack line', () => {
    const home = render('home', 'ar');
    const teaser = cards(home);
    expect(teaser).toHaveLength(1);
    expect(teaser[0]).toContain('باقة التعلّم');
    expect(teaser[0]).toContain('<bdi dir="ltr">1,640<small>ج.م</small></bdi>');
    expect(teaser[0]).toContain('href="/signup?plan=learning&amp;period=month"');
    expect(home).not.toContain('addon-line');
  });

  it('the snapshot reads the plans’ entitlements and included storage, and the public add-ons with their prices (site/store.ts)', () => {
    const plan = (code: string, ent: unknown, bytes: unknown, period: string | null, amount: number | null) => ({
      code, name: { ar: code, en: code }, tagline: { ar: '', en: '' }, features: [], highlight: code === 'learning', trialDays: 14, period, amountGross: amount, currency: 'EGP',
      entitlements: ent, learningStorageBytes: bytes,
    });
    const d: SiteData = {
      epoch: 1, pages: [], globals: [], posts: [], categories: [], redirects: [], media: [], settings: [],
      plans: [plan('standard', {}, null, 'month', 1140), plan('learning', { learning: true, video: true }, GIB, 'month', 1640), plan('learning', { learning: true, video: true }, GIB, 'year', 16400)],
      addons: [
        { code: 'learning_storage_5gb', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'learningStorageBytes', unitValue: String(GIB), requires: 'learning', maxQuantity: 20, period: 'month', amountGross: '150.00' },
        { code: 'learning_storage_5gb', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'learningStorageBytes', unitValue: String(GIB), requires: 'learning', maxQuantity: 20, period: 'year', amountGross: 1500 },
        // dropped: an unknown limit key, an unknown entitlement, no active price
        { code: 'bad_key', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'students', unitValue: 1, requires: null, maxQuantity: 1, period: 'month', amountGross: 1 },
        { code: 'bad_req', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'siteMediaBytes', unitValue: 1, requires: 'apps', maxQuantity: 1, period: 'month', amountGross: 1 },
        { code: 'no_price', name: STORAGE_PACK_NAME, description: STORAGE_PACK_DESCRIPTION, limitKey: 'siteMediaBytes', unitValue: 1, requires: null, maxQuantity: 1, period: null, amountGross: null },
      ],
    };
    const p = buildSnapshot(d).plans;
    expect(p.plans.map((x) => [x.code, x.entitlements, x.includedStorageBytes, x.prices.length])).toEqual([
      ['standard', { learning: false, video: false }, null, 1], ['learning', { learning: true, video: true }, GIB, 2],
    ]);
    expect(p.addons).toEqual([{ ...PACK }]);
    // an older source (no entitlements column, no add-ons): Phase 9's answer exactly
    const old = buildSnapshot({ ...d, plans: d.plans.map(({ entitlements: _e, learningStorageBytes: _b, ...r }) => r), addons: undefined }).plans;
    expect(old.addons).toBeUndefined();
    expect(old.plans.every((x) => !('entitlements' in x) && !('includedStorageBytes' in x))).toBe(true);
  });
});

describe('the copy after Phase 10: two plans, no «one plan» claim, protected video in the approved words only', () => {
  const ONE_PLAN = /باقة واحدة|سعر واحد|إضافات مدفوعة|الباقة الاحترافية|one plan|one price|paid add-ons|professional plan|in the same plan/i;
  const pages = SEED_PAGES.map((p) => [p.slug, JSON.stringify(p.doc)] as const);
  const posts = SEED_POSTS.map((p) => [`${p.kind}/${p.slug}`, JSON.stringify([p.title, p.excerpt, p.body, p.seo])] as const);

  it('no page or post says one plan, one price, no paid add-ons, or names the old plan', () => {
    // blog 11 asks the reader about «إضافات مدفوعة لكل ميزة» as a question to put to any vendor: allowed there
    const hits = [...pages, ...posts].filter(([, t]) => ONE_PLAN.test(t.replace(/إضافات مدفوعة لكل ميزة|Paid add-ons for each feature/g, '')));
    expect(hits.map(([k]) => k)).toEqual([]);
  });

  it('the pricing page names both plans, the trial on the Learning plan, upgrading for the days left, and converted videos counting', () => {
    for (const lang of ['ar', 'en'] as const) {
      const t = text(render('pricing', lang));
      if (lang === 'ar') {
        for (const s of ['الباقة الأساسية', 'باقة التعلّم', 'تبدأ التجربة المجانية على «باقة التعلّم»', 'عن الأيام المتبقية منها فقط', 'لا يُحذف شيء',
          'والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها', 'ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة']) expect(t, s).toContain(s);
      } else {
        for (const s of ['Basic plan', 'Learning plan', 'The free trial runs on the Learning plan', 'for the days left in it only', 'nothing is deleted',
          'the videos you upload once they are converted, in all their qualities', 'kept for 30 days for reprocessing, does not count']) expect(t, s).toContain(s);
      }
    }
  });

  it('protected video (offered since 2026-10-23): only the approved P2 lines, never a forbidden claim (claims.md)', () => {
    // + (Phase 10, /features/learning and /p/learning-video) the honest limit, approved as written with help 23's «حدود
    // الحماية» and the staff-side help (claims.md P2): never a promise, the one sentence that says what cannot be stopped
    const P2 = [/فيديوهات مشفّرة لا تعمل خارج حساب الطالب/g, /علامة مائية متحركة تكشف من سرّب الفيديو/g, /Encrypted videos that do not play outside the student’s account/gi,
      /a moving watermark that reveals who leaked the video/gi,
      /لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب\./g,
      /Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder\./g];
    const FORBIDDEN = /لا يمكن تسجيل|حماية كاملة|DRM|يمنع التصوير|cannot be recorded|full protection|prevents filming/i;
    for (const t of [...SEED_PAGES.map((p) => JSON.stringify(p.doc)), JSON.stringify(LEARNING_PLAN_FEATURES), render('pricing', 'ar'), render('pricing', 'en')]) {
      expect(t).not.toMatch(FORBIDDEN);
      // every mention of encrypted videos or a watermark is one of the approved lines (backups and tokens are encrypted too)
      expect(P2.reduce((x, re) => x.replace(re, ''), t)).not.toMatch(/(?:فيديو|فيديوهات|دروس)[^.،"]{0,20}مشفّر|علامة مائية|encrypted (?:video|lesson)|watermark/i);
    }
    expect(LEARNING_PLAN_FEATURES).toContainEqual(LEARNING_PLAN_VIDEO_FEATURE);
    for (const f of LEARNING_PLAN_FEATURES) for (const lang of ['ar', 'en'] as const) expect(f.text[lang].length, f.text.en).toBeLessThanOrEqual(120);
    expect(cards(render('pricing', 'ar'))[1]).toContain('فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو');
    expect(cards(render('pricing', 'ar'))[0]).not.toContain('مشفّرة');
  });
});
