/**
 * The seeded home and pricing pages against the M1.1 mock the owner approved (docs/design/mock/{home,home-en,pricing}.html,
 * docs/DESIGN.md §9.5): the same blocks in the same order, and every text the mock shows comes from the seed — except
 * the texts listed below, each for a stated reason (site-kit's own chrome, a value bound to the plans, a choice the seed
 * makes for Phase 1). Mock screens, device frames and the purple M1.1 review notes are not copy and are left out.
 * Each listed exception must still be in the mock, so the list cannot outlive the mock.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { SiteSection } from '@ecms/shared';
import { BLOG_POSTS, HELP_ARTICLES, SEED_PAGES, SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, seedGlobals } from '../../src/cms/seed/index.js';

const MOCK = join(resolve(__dirname, '../../../..'), 'docs/design/mock');

/** Elements whose text is not page copy: the HTML/CSS mock screens and frames (site-kit), the owner's review notes. */
const DROP = new Set(['screen', 'ui', 'tile-visual', 'device-browser', 'device-phone', 'paper-receipt', 'card-print', 'stage', 'visual', 'quick', 'review-note']);
const VOID = new Set(['br', 'img', 'input', 'meta', 'link', 'hr', 'source', 'wbr']);

/** The visible text runs of a mock page's body (an element boundary ends a run; `<bdi>` around a number does not). */
function mockTexts(file: string): string[] {
  const page = readFileSync(join(MOCK, file), 'utf8');
  const body = page.slice(page.indexOf('<body'), page.lastIndexOf('</body>')).replace(/<(style|script|svg)\b[\s\S]*?<\/\1>/g, '').replace(/<!--[\s\S]*?-->/g, '');
  const out: string[] = [];
  const stack: boolean[] = [];
  let drop = 0;
  let run = '';
  const flush = () => {
    const t = run.replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
    if (t.length > 2) out.push(t);
    run = '';
  };
  for (const m of body.matchAll(/<(\/?)([a-zA-Z][\w-]*)([^>]*)>|([^<]+)/g)) {
    if (m[4] !== undefined) {
      if (!drop) run += m[4];
      continue;
    }
    const [, close, name, attrs = ''] = m;
    const tag = name!.toLowerCase();
    if (tag === 'bdi') continue;
    flush();
    if (VOID.has(tag) || attrs.trimEnd().endsWith('/')) continue;
    if (close) {
      if (stack.pop()) drop--;
    } else {
      const d = (/\bclass="([^"]*)"/.exec(attrs)?.[1] ?? '').split(/\s+/).some((c) => DROP.has(c));
      stack.push(d);
      if (d) drop++;
    }
  }
  flush();
  return out;
}

/** Every string the seed writes (pages incl. hidden sections, globals, the plan's texts, posts), Markdown links and emphasis as their text. */
function seedCorpus(): string {
  const strings: string[] = [];
  const walk = (v: unknown): void => {
    if (typeof v === 'string') strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === 'object') Object.values(v).forEach(walk);
  };
  walk([SEED_PAGES, seedGlobals(), SEED_PLAN_FEATURES, SEED_PLAN_TAGLINE, BLOG_POSTS, HELP_ARTICLES]);
  return strings.join('\n').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\*\*/g, '').replace(/\s+/g, ' ');
}

/** Texts of the mock the seed does not write, and why. */
const NOT_SEEDED: Record<string, string[]> = {
  // site-kit's own chrome: the skip link, the announcement tag, the language switch, the pairs' column labels, step
  // numbers, the footer line about the product, the copyright year and the tadreb.live lockup
  chrome: [
    'انتقل إلى المحتوى', 'Skip to content', 'جديد:', 'New:', 'English', 'قبل ECMS Pro', 'مع ECMS Pro', 'Before ECMS Pro', 'With ECMS Pro',
    'الخطوة 1', 'الخطوة 2', 'الخطوة 3', 'Step 1', 'Step 2', 'Step 3',
    'نظام عربي لإدارة المراكز التعليمية في مصر: الحضور والتحصيل والدرجات ورسائل أولياء الأمور.',
    'The Arabic-first system for education centers in Egypt: attendance, payments, marks and messages to parents.',
    '© 2026 ECMS Pro. جميع الحقوق محفوظة.', '© 2026 ECMS Pro. All rights reserved.', 'Powered by',
  ],
  // the plan card is bound to `plans` / `plan_prices` (name, «تواصل معنا» state, trial line, prices, saving, its features
  // under «تشمل الباقة») and links to /pricing
  plans: [
    'الباقة الاحترافية', 'Professional plan', 'تشمل الباقة', 'يحدد فريق المبيعات السعر معك حسب مدة اشتراك المركز.', 'Our sales team sets the price with you based on the billing period.',
    'تفاصيل الأسعار', 'Pricing details', 'تجربة 14 يومًا مجانًا', 'تجربة مجانية 14 يومًا، دون بيانات دفع', 'سعر توضيحي', 'التوفير: 17%', '1,140', '11,400', 'ج.م',
    'يُجدَّد كل شهر، ويمكنك التحويل إلى السنوي في أي وقت.', 'يعادل 950 ج.م شهريًا. التوفير: 17% مقارنة بالدفع الشهري.',
  ],
  // production signs up in assisted mode: step 1 is the assisted text (docs/design/copy/home.md)
  instantSignup: ['أدخل اسمك ورقم المحمول، ثم رمز التأكيد الذي يصلك في رسالة.', 'Enter your name and mobile number, then the confirmation code we send you.'],
  // no sales WhatsApp number yet: the CTA band's WhatsApp line («… عبر [واتساب].») is off
  whatsapp: ['أو تحدّث مع فريق المبيعات عبر', 'Or talk to our sales team on'],
  // Phase 2 (online payments, enforcement on): the read-only and closed timeline steps, the Fawry questions
  phase2: [
    'ثم 7 أيام', 'تتصفح بياناتك وتصدّرها، دون إضافة أو تعديل.', 'حتى تشترك', 'يُغلق الحساب', 'ويبقى بإمكان مالك المركز الدخول والدفع وتصدير البيانات. لا نحذف بيانات أي مركز تلقائيًا.',
    'كيف أدفع؟', 'من صفحة اشتراك المركز يفتح لك رابط دفع آمن عبر فوري: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي تدفعه في أي منفذ من منافذ فوري أو من تطبيق myFawry.',
    'هل يتجدد اشتراك المركز تلقائيًا؟', 'لا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة بسبعة أيام إذا كان الدفع شهريًا، وبأربعة عشر يومًا إذا كان سنويًا، ومعها رابط الدفع.',
  ],
};
const EXCEPTIONS = new Set(Object.values(NOT_SEEDED).flat());

const blocks = (slug: string) => SEED_PAGES.find((p) => p.slug === slug)!.doc.sections.map((s) => `${s.type}:${s.variant}`);

describe('the seed reproduces the approved M1.1 mock', () => {
  const corpus = seedCorpus();
  const mocks = { 'home.html': mockTexts('home.html'), 'home-en.html': mockTexts('home-en.html'), 'pricing.html': mockTexts('pricing.html') };

  for (const [file, texts] of Object.entries(mocks)) {
    it(`every text of ${file} is seeded, or a listed exception`, () => {
      expect(texts.length, file).toBeGreaterThan(80);
      const missing = texts.filter((t) => !corpus.includes(t) && !EXCEPTIONS.has(t));
      expect(missing, file).toEqual([]);
    });
  }

  it('every listed exception is still in the mock', () => {
    const all = new Set(Object.values(mocks).flat());
    expect([...EXCEPTIONS].filter((t) => !all.has(t))).toEqual([]);
  });

  it('home and pricing use the mock’s blocks in the mock’s order (DESIGN.md §9.5)', () => {
    expect(blocks('home')).toEqual([
      'hero:split', 'stats:facts', 'feature-rows:pairs', 'feature-bento:default', 'product-tour:tabs', 'steps:row', 'testimonials:cards',
      'pricing:teaser', 'faq:two-columns', 'cta-band:contrast',
    ]);
    // the payments band (Phase 2) is kept, hidden; the rest is the mock's /pricing
    expect(blocks('pricing')).toEqual(['hero:centered', 'pricing:cards', 'feature-grid:cards', 'steps:row', 'pricing:payments', 'faq:two-columns', 'cta-band:contrast']);
    const pricing = SEED_PAGES.find((p) => p.slug === 'pricing')!.doc.sections;
    expect((pricing.find((s) => s.type === 'feature-grid') as SiteSection<'feature-grid'>).data.items.map((i) => i.bullets.length)).toEqual([4, 4, 4, 4, 4, 4]);
    expect((pricing.find((s) => s.type === 'pricing' && s.variant === 'cards') as SiteSection<'pricing'>).data).toMatchObject({ showToggle: true, defaultPeriod: 'month', planCodes: [] });
  });
});
