/**
 * The seeded home and pricing pages against the M1.1 mock the owner approved (docs/design/mock/{home,home-en,pricing}.html,
 * docs/DESIGN.md §9.5): the mock's blocks in the mock's order (Phase 6 inserted its new sections between them, listed
 * below), and every text the mock shows comes from the seed — except the texts listed below, each for a stated reason
 * (site-kit's own chrome, a value bound to the plans, a text Phase 6 replaced because it was no longer the whole truth).
 * Mock screens, device frames and the purple M1.1 review notes are not copy and are left out. Each listed exception
 * must still be in the mock, so the list cannot outlive the mock.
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
  /*
   * Phase 6 (docs/PHASE6-MARKETING-PLAN.md «B — content»; docs/CONTRACTS.md «Phase 6 — WP-B»): the instant-signup step,
   * the sales WhatsApp line and the Phase 2 timeline / Fawry questions the mock prepared are seeded now. These texts
   * were replaced on purpose:
   */
  phase6: [
    // the announcement now announces WhatsApp Business and the WhatsApp chats (the plan's «جديد: …»)
    'شاشة الاستقبال والحضور الذاتي وبطاقات الطلاب.', 'The reception screen, self check-in and printed student cards.',
    // the hero lead names the center's own WhatsApp number, the center website and the portal
    'سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ، وأرسل الدرجات والغياب إلى أولياء الأمور عبر واتساب. نظام عربي صُمّم للمراكز التعليمية في مصر.',
    'Take attendance by scanning the student’s card, collect fees and print the receipt in seconds, and send marks and absences to parents on WhatsApp. Built Arabic-first for education centers in Egypt.',
    // pair 3: messages now go from the center's number (one tap or automatic) with ticks, not only «تُفتح بضغطة»
    'للغياب والمستحقات والدرجات، تُفتح لكل ولي أمر بضغطة، ويُسجَّل كل ما أُرسل حتى لا يتكرر دون قصد.',
    'For absences, dues and marks, opened for each parent in one tap. Every message sent is logged, so none goes out twice by mistake.',
    // the trust bar keeps four facts (one row): the WhatsApp number and the website designs replaced these two
    '6 رسائل جاهزة', 'للغياب والمستحقات والدرجات ونتائج الاختبارات، وتعدّل نصوصها بنفسك', '6 ready messages', 'For absences, dues, marks and exam results, with text you can edit',
    'إيصال حراري', '80 مم أو 58 مم، ومعه رمز QR لعرضه على الهاتف', 'Thermal receipts', '80 mm or 58 mm, with a QR code to view them on a phone',
    // the desktop and center-address tiles left the bento (twelve tiles at most; four new features); both stay on /features
    'نافذة مستقلة لنظام مركزك على أجهزة الكمبيوتر، دون شريط المتصفح.', 'Your center’s system in its own window on your computers, without the browser bar.',
    'مركزك على رابطه الخاص وبقاعدة بيانات مستقلة، ويمكنك ربط نطاقك الخاص.', 'Your center on its own address with its own database, and you can connect your own domain.',
    // FAQ 2: «the owner can always export» is not true of a locked center (its owner reaches only «اشتراك المركز»)
    'تبقى بياناتك كما هي. اشترك في أي وقت لتكمل العمل دون انقطاع. ولا نحذف بيانات أي مركز تلقائيًا، ويستطيع مالك المركز تصدير بياناته دائمًا.',
    'It stays as it is. Subscribe at any time to carry on without interruption. We never delete a center’s data automatically, and the center owner can always export it.',
    // FAQ «كيف تصل الرسائل»: from the center's WhatsApp Business number once connected, wa.me otherwise
    'يجهّز النظام نص الرسالة ورقم محمول ولي الأمر، ويفتح محادثة واتساب بضغطة واحدة من جهاز الموظف، ويسجّل كل رسالة حتى لا تتكرر.',
    'The system prepares the text and the guardian’s mobile number and opens a WhatsApp chat in one tap from the staff member’s device. Every message is logged so it isn’t sent twice.',
    // timeline step 5: the center is locked («يُغلق المركز», the app's word) and its owner can pay — the export is offered
    // in the read-only step only (paywall-shell.ts); the Fawry answer quotes the page as «اشتراك المركز»
    'يُغلق الحساب', 'ويبقى بإمكان مالك المركز الدخول والدفع وتصدير البيانات. لا نحذف بيانات أي مركز تلقائيًا.',
    'من صفحة اشتراك المركز يفتح لك رابط دفع آمن عبر فوري: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي تدفعه في أي منفذ من منافذ فوري أو من تطبيق myFawry.',
    // pricing FAQ 7 (integration QA): the owner switches the billing period on the open renewal invoice
    // («تغيير دورة الدفع إلى …», open-invoice.card.ts), not «في أي وقت»
    'نعم، في أي وقت. يسري التغيير من التجديد التالي، دون حساب فروق عن المدة الحالية.',
  ],
  // Phase 10 (platform migration 0018, docs/PHASE10-PLANS-PLAN.md): the public plan is «الباقة الأساسية» now, without
  // «التعلّم», so its tagline no longer promises every feature (cms/seed/plans.ts SEED_PLAN_TAGLINE)
  phase10: [
    'كل مزايا ECMS Pro لمركزك',
    // C1 (§3.8): two plans — no «سعر واحد / باقة واحدة / لا توجد إضافات مدفوعة»; the feature grid is what BOTH plans
    // include; the trial is the Learning plan's; the trial's end and the renewal choose the plan as well as the period
    'سعر واحد واضح لكل مركز',
    'كل مزايا ECMS Pro في باقة واحدة، شهريًا أو سنويًا. لا رسوم على عدد الطلاب، ولا مزايا مخفية في باقات أعلى.',
    'كل شيء مشمول', 'لا توجد إضافات مدفوعة. كل ما تراه هنا متاح لمركزك من أول يوم في التجربة.',
    'كل المزايا لمدة 14 يومًا، دون بيانات دفع.',
    'قبل انتهاء التجربة بسبعة أيام ثم بثلاثة ثم بيوم واحد، فتختار الدفع الشهري أو السنوي.',
    'المزايا واحدة. يُدفع السنوي مرة واحدة كل عام بسعر أقل من مجموع اثني عشر شهرًا، والتوفير ظاهر بجوار زر «سنوي».',
    'لا. السعر ثابت لكل مركز، مهما كان عدد طلابه.',
    '14 يومًا بكل المزايا. لا تحتاج إلى بيانات دفع للبدء.',
    // the home teaser: two plans (its card is the first one, «الباقة الأساسية»), and the trial's end chooses the plan
    'باقة واحدة بكل المزايا', 'One plan with every feature',
    'سعر ثابت لكل مركز، شهريًا أو سنويًا، شامل ضريبة القيمة المضافة 14%. لا رسوم على عدد الطلاب ولا مزايا مخفية في باقات أعلى.',
    'A flat price per center, monthly or yearly, including 14% VAT. No per-student fees and no features held back for a higher tier.',
    'لا. تبدأ التجربة دون أي بيانات دفع، وتستمر 14 يومًا بكل المزايا. وعند انتهائها تختار الدفع الشهري أو السنوي.',
    'No. The trial starts without any payment details and lasts 14 days with every feature. When it ends, you choose to pay monthly or yearly.',
    // the built-in «التعلّم» (/features/learning) took the tadreb.live connection's bento tile (twelve tiles at most; two
    // learning tiles would read as one feature); /features/lms stays on /features and in the footer
    'إن كان لمركزك موقع تعليمي على tadreb.live، يشترك الطالب في دورة الشهر تلقائيًا عند سداده.',
    'If your center has a learning site on tadreb.live, a paid month subscribes the student to that month’s course automatically.',
  ],
  // Phase 11 (docs/PHASE11-PLAN.md «W1»): the announcement bar announces «التعلّم» (one feature) with «تعرّف على التعلّم»
  phase11: ['تعرّف عليها', 'See them'],
  /*
   * SEO-D (owner decision O3, 2026-10-29; docs/design/copy/seo-keywords.md §6): the h1s name each page's primary search
   * term. The home's «مركزك التعليمي في نظام واحد» became «إدارة مركزك التعليمي في نظام واحد» (K01, «برنامج إدارة المراكز
   * التعليمية») — the mock's words are still inside the new h1, listed so the change is on record — and "Your center, in
   * one system" became "Run your education center in one system". The pricing h1 (the mock's «سعر واحد واضح لكل مركز»,
   * phase10's above; then «باقتان واضحتان بسعر ثابت لكل مركز») is «أسعار الباقتين: سعر ثابت لكل مركز» now (K20).
   */
  seoD: ['مركزك التعليمي في نظام واحد', 'Your center, in one system'],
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

  it('SEO-D (O3): the home and pricing h1s are the keyword map’s, not the mock’s', () => {
    const h1 = (slug: string) => (SEED_PAGES.find((p) => p.slug === slug)!.doc.sections.find((s) => s.type === 'hero') as SiteSection<'hero'>).data.title;
    expect(h1('home')).toEqual({ ar: 'إدارة مركزك التعليمي في نظام واحد', en: 'Run your education center in one system' });
    expect(h1('pricing')).toEqual({ ar: 'أسعار الباقتين: سعر ثابت لكل مركز', en: 'Pricing: two plans, one flat price per center' });
    expect(mockTexts('home.html')).toContain('مركزك التعليمي في نظام واحد');
    expect(mockTexts('home-en.html')).toContain('Your center, in one system');
    expect(mockTexts('pricing.html')).toContain('سعر واحد واضح لكل مركز');
  });

  it('home and pricing use the mock’s blocks in the mock’s order (DESIGN.md §9.5), with Phase 6’s sections between them', () => {
    // Phase 6 added: the «الجديد» showcase (feature-rows:alternate), «لمن ECMS Pro؟» and the trust section (feature-grid:cards);
    // 2026-10-30, on purpose: the audience block `homeaudiences` (feature-grid:cards) after «لمن ECMS Pro؟», the three audience
    // pages' internal links (pages/audiences.ts); the h1, title and description did not move
    expect(blocks('home')).toEqual([
      'hero:split', 'stats:facts', 'feature-rows:pairs', 'feature-bento:default', 'feature-rows:alternate', 'feature-grid:cards', 'feature-grid:cards', 'product-tour:tabs',
      'feature-grid:cards', 'steps:row', 'testimonials:cards', 'pricing:teaser', 'faq:two-columns', 'cta-band:contrast',
    ]);
    const PHASE6 = new Set(['homenew', 'homewho', 'homeaudiences', 'homesafe']);
    expect(SEED_PAGES.find((p) => p.slug === 'home')!.doc.sections.filter((s) => !PHASE6.has(s.id)).map((s) => `${s.type}:${s.variant}`)).toEqual([
      'hero:split', 'stats:facts', 'feature-rows:pairs', 'feature-bento:default', 'product-tour:tabs', 'steps:row', 'testimonials:cards',
      'pricing:teaser', 'faq:two-columns', 'cta-band:contrast',
    ]);
    // the payments band is shown now (Fawry is live), and Phase 6 added the «اشتراك المركز» mock screen after it
    expect(blocks('pricing')).toEqual([
      'hero:centered', 'pricing:cards', 'feature-grid:cards', 'steps:row', 'pricing:payments', 'mock-screen:default', 'faq:two-columns', 'cta-band:contrast',
    ]);
    const pricing = SEED_PAGES.find((p) => p.slug === 'pricing')!.doc.sections;
    // the mock's six groups of four checks, with Phase 6's WhatsApp Business, center website and portal groups after «التواصل»,
    // and Phase 11's dashboard, groups and schedules, and students groups before «الحضور»; 2026-10-29: «شاشة الاستقبال» gains a
    // fifth line, «الكتب والمذكرات» (the grid holds its twelve groups), then «الحسابات» a sixth there (the cash shift and the
    // reception's «إيرادات ومصروفات أخرى»; six is a group's limit) and a fifth in «المدفوعات» (the back office's books)
    expect((pricing.find((s) => s.type === 'feature-grid') as SiteSection<'feature-grid'>).data.items.map((i) => i.bullets.length)).toEqual([4, 4, 4, 4, 6, 5, 4, 4, 4, 4, 4, 4]);
    expect((pricing.find((s) => s.type === 'pricing' && s.variant === 'cards') as SiteSection<'pricing'>).data).toMatchObject({ showToggle: true, defaultPeriod: 'month', planCodes: [] });
  });
});
