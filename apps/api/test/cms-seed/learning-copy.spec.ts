/**
 * Phase 10's site copy for «التعلّم» (the built-in learning «باقة التعلّم» sells): /features/learning, the ad landing page
 * /p/learning-video and the «باقة التعلّم» announcement post. Their numbers come from the shared data, never typed
 * (plans.ts LEARNING_COPY_FACTS, PHASE10_LAUNCH_PRICES — the latter pinned here to migration 0018's inserts); the page is
 * reachable from the nav, the overview and the home page; it says «باقة التعلّم» and links /pricing; protection is said
 * only in the approved P2 words (docs/design/copy/learning/claims.md, docs/LEARNING.md §3, §6), never a forbidden claim —
 * the post included (pricing-plans.spec checks the pages).
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_LIFECYCLE, DEFAULT_LRN_SETTINGS, SAAS_LEARNING_PLAN_STORAGE_BYTES, SAAS_STORAGE_PACK_BYTES, saasStoragePackName, type SiteSection,
} from '@ecms/shared';
import { SEED_PAGES, SEED_POSTS, seedGlobals } from '../../src/cms/seed/index.js';
import { LEARNING_COPY_FACTS, PHASE10_LAUNCH_PRICES, STORAGE_PACK_NAME } from '../../src/cms/seed/plans.js';

const SQL_0018 = readFileSync(resolve(__dirname, '../../drizzle/platform/0018_plans_addons.sql'), 'utf8');
const page = (slug: string) => SEED_PAGES.find((p) => p.slug === slug)!;
const json = (v: unknown) => JSON.stringify(v);
const LEARNING = page('features/learning');
const LANDING = page('p/learning-video');
const POST = SEED_POSTS.find((p) => p.kind === 'blog' && p.slug === 'learning-plan')!;

describe('the numbers come from the shared data', () => {
  it('LEARNING_COPY_FACTS: the Learning plan’s storage, the pack, the originals kept, the trial', () => {
    const gib = 1024 ** 3;
    expect(LEARNING_COPY_FACTS.storage).toEqual({ ar: `${SAAS_LEARNING_PLAN_STORAGE_BYTES / gib} جيجابايت`, en: `${SAAS_LEARNING_PLAN_STORAGE_BYTES / gib} GB` });
    expect(LEARNING_COPY_FACTS.packSize.en).toBe(`${SAAS_STORAGE_PACK_BYTES / gib} GB`);
    // the pack's name from its size is the seeded (= 0018's) name
    expect(LEARNING_COPY_FACTS.packName).toEqual(saasStoragePackName(SAAS_STORAGE_PACK_BYTES));
    expect(LEARNING_COPY_FACTS.packName).toEqual(STORAGE_PACK_NAME);
    expect(LEARNING_COPY_FACTS.sourceKeptDays).toBe(DEFAULT_LRN_SETTINGS.keepSourceDays);
    expect(LEARNING_COPY_FACTS.trialDays).toBe(DEFAULT_LIFECYCLE.trialDays);
    // 0018's limits are the same bytes
    expect(SQL_0018).toContain(`'{"learningStorageBytes": ${SAAS_LEARNING_PLAN_STORAGE_BYTES}}'::jsonb`);
    expect(SQL_0018).toContain(`'learningStorageBytes', ${SAAS_STORAGE_PACK_BYTES}, 'learning'`);
  });

  it('PHASE10_LAUNCH_PRICES: the Learning plan’s and the pack’s are the prices migration 0018 inserts', () => {
    const { learning, learning_storage_5gb: pack } = PHASE10_LAUNCH_PRICES;
    expect(SQL_0018).toContain(`(learning_id, 'month', ${learning.month}.00, 'EGP', true, 'ECMS-LRN-M'), (learning_id, 'year', ${learning.year}.00, 'EGP', true, 'ECMS-LRN-Y')`);
    expect(SQL_0018).toContain(`(pack_id, 'month', ${pack.month}.00, 'EGP', true, 'ECMS-STG5-M'), (pack_id, 'year', ${pack.year}.00, 'EGP', true, 'ECMS-STG5-Y')`);
    // the owner's rule: yearly = 10 × monthly, for every plan and the pack
    for (const p of Object.values(PHASE10_LAUNCH_PRICES)) expect(p.year).toBe(p.month * 10);
  });

  it('the page, the landing page and the post state those numbers, and only the post a price', () => {
    const f = LEARNING_COPY_FACTS;
    for (const [what, ar, en] of [
      ['page', json(LEARNING.doc), json(LEARNING.doc)], ['landing', json(LANDING.doc), json(LANDING.doc)], ['post', POST.body.ar, POST.body.en],
    ] as const) {
      expect(ar, what).toContain(`${f.storage.ar} لملفات التعلّم`);
      expect(en, what).toContain(`${f.storage.en} for learning files`);
    }
    for (const t of [json(LEARNING.doc), json(LANDING.doc)]) {
      expect(t).toContain(`يُحفظ ${f.sourceKeptDays} يومًا لإعادة المعالجة`);
      expect(t).toContain(`kept for ${f.sourceKeptDays} days for reprocessing`);
    }
    const egp = (n: number) => n.toLocaleString('en-US');
    for (const [code, p] of Object.entries(PHASE10_LAUNCH_PRICES)) {
      expect(POST.body.ar, code).toContain(`${egp(p.month)} ج.م شهريًا أو ${egp(p.year)} ج.م سنويًا`);
      expect(POST.body.en, code).toContain(`EGP ${egp(p.month)} a month or EGP ${egp(p.year)} a year`);
    }
    expect(POST.body.ar).toContain(`لمدة ${f.trialDays} يومًا، دون بيانات دفع`);
    expect(POST.body.ar).toContain(`ضريبة القيمة المضافة ${f.vatPct}%`);
  });
});

describe('/features/learning is part of «باقة التعلّم» and reachable', () => {
  it('names the Learning plan and links /pricing (a row and the FAQ)', () => {
    const rows = LEARNING.doc.sections.find((s) => s.type === 'feature-rows') as SiteSection<'feature-rows'>;
    expect(rows.data.items.map((r) => r.link?.href ?? null)).toEqual([null, null, null, null, null, '/pricing']);
    const faq = json(LEARNING.doc.sections.find((s) => s.type === 'faq'));
    expect(faq).toContain('(/pricing)');
    expect(json(LEARNING.doc)).toContain('«التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية');
    expect(json(LEARNING.doc)).toContain('“Learning” is included in the Learning plan and in the free trial');
    expect(LEARNING.nav).toEqual({ header: false, footer: false, order: 15 });
  });

  it('the footer, the /features overview, the home bento and the post link it; /features/lms stays', () => {
    const footer = seedGlobals().footer.columns[0]!.links.map((x) => x.href);
    expect(footer.slice(0, 3)).toEqual(['/features', '/pricing', '/features/learning']);
    expect(footer).toContain('/features/lms');
    expect(json(page('features').doc)).toContain('"href":"/features/learning"');
    expect(json(page('features').doc)).toContain('"href":"/features/lms"');
    expect(json(page('home').doc)).toContain('"href":"/features/learning"');
    for (const lang of ['ar', 'en'] as const) {
      expect(POST.body[lang]).toContain('](/features/learning)');
      expect(POST.body[lang]).toContain('](/pricing)');
    }
    // 2026-10-29: the newest post is the featured one (posts.ts BLOG_ORDER) — the accounting guides came after it
    expect(POST).toMatchObject({ category: 'news', featured: false });
    // what the post editor accepts (cms/schemas.ts: no diacritics) and the site shows (site/store.ts: one word)
    for (const t of POST.tags) expect(t, t).toMatch(/^[\p{L}\p{N}-]{1,40}$/u);
  });

  it('the landing page is noindex, a centered hero (no mock shows «التعلّم» yet), its form, four facts and four questions', () => {
    expect(LANDING.kind).toBe('landing');
    expect(LANDING.doc.seo.noindex).toBe(true);
    expect(LANDING.doc.sections.map((s) => `${s.type}:${s.variant}`)).toEqual(['hero:centered', 'stats:facts', 'lead-form:split', 'faq:accordion', 'cta-band:contrast']);
    expect((LANDING.doc.sections[1] as SiteSection<'stats'>).data.facts).toHaveLength(4);
    expect((LANDING.doc.sections[3] as SiteSection<'faq'>).data.items).toHaveLength(4);
  });
});

describe('protection: the approved words only, in the post too', () => {
  const FORBIDDEN = /لا يمكن تسجيل|حماية كاملة|DRM|يمنع التصوير|منع تسجيل الشاشة|cannot be recorded|full protection|prevents filming|blocks? screen recording|iPhone|Android/i;
  const APPROVED = [/فيديوهات مشفّرة لا تعمل خارج حساب الطالب/g, /علامة مائية متحركة تكشف من سرّب الفيديو/g, /encrypted videos that do not play outside the student’s account/gi,
    /a moving watermark that reveals who leaked the video/gi,
    /لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب\./g,
    /Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder\./g];

  it('no forbidden claim, and every encrypted-video or watermark mention is an approved line', () => {
    for (const [what, t] of [['page', json(LEARNING.doc)], ['landing', json(LANDING.doc)], ['post', json([POST.title, POST.excerpt, POST.body, POST.seo])]] as const) {
      // the approved limit says what nothing can stop («تمنع تسجيل الشاشة»): checked once the approved lines are out
      const rest = APPROVED.reduce((x, re) => x.replace(re, ''), t);
      expect(rest, what).not.toMatch(FORBIDDEN);
      expect(rest, what).not.toMatch(/(?:فيديو|فيديوهات|دروس)[^.،"]{0,20}مشفّر|علامة مائية|encrypted (?:video|lesson)|watermark/i);
    }
  });

  it('the approved one-device line is verbatim wherever devices are named', () => {
    for (const t of [json(LEARNING.doc), json(LANDING.doc), POST.body.ar]) expect(t).toContain('مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة');
  });
});
