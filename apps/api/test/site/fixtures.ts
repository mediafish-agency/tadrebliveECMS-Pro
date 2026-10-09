/**
 * Test data of the site specs: the render inputs (globals, plans, settings, media) and a «showcase» page holding EVERY
 * page block in EVERY layout, filled with the copy deck's texts (docs/design/copy/home.md, pricing.md, demo-contact.md),
 * every mock screen, bento visual and step visual included. Built through the shared schema (parsePageDoc), exactly as
 * the CMS stores a page.
 */
import {
  BENTO_VISUALS, DEFAULT_PLATFORM_SETTINGS, MOCK_SCREENS, PAGE_BLOCK_TYPES, SITE_BLOCKS, STEP_VISUALS, emptyPageDoc, newSection, parsePageDoc,
  type BlockDef, type L, type SaasPlansResponse, type SitePageDoc, type SiteSection,
} from '@ecms/shared';
import type {
  PlatformRenderInput, PreviewRenderInput, SiteGlobalsView, SiteMediaView, SitePageView, SitePostView, SitePostsView, SiteSettingsView,
} from '../../src/site-kit/api.js';

export const l = (ar: string, en: string): L => ({ ar, en });
const link = (ar: string, en: string, href: string) => ({ label: l(ar, en), href });

export const ORIGIN = 'https://ecms.tadreb.live';

export const NO_GLOBALS: SiteGlobalsView = { nav: null, footer: null, seoDefaults: null, announcement: null, consentTexts: null, contact: null, social: null };

export const GLOBALS: SiteGlobalsView = {
  nav: {
    items: [
      { label: l('المزايا', 'Features'), href: '/features' }, { label: l('جولة في النظام', 'Product tour'), href: '/#tour' },
      { label: l('الأسعار', 'Pricing'), href: '/pricing' }, { label: l('الأسئلة الشائعة', 'FAQ'), href: '/#faq' },
    ],
    cta: link('ابدأ تجربتك المجانية', 'Start your free trial', '/signup'),
  } as SiteGlobalsView['nav'],
  footer: null,
  seoDefaults: { titleTemplate: l('', ''), description: l('نظام عربي لإدارة المراكز التعليمية في مصر.', 'The Arabic-first system for education centers in Egypt.'), ogImageMediaId: 1, verification: { 'google-site-verification': 'abc-123_XYZ', 'evil"><script>': 'x' } } as unknown as SiteGlobalsView['seoDefaults'],
  announcement: { enabled: true, text: l('شاشة الاستقبال والحضور الذاتي وبطاقات الطلاب.', 'The reception screen, self check-in and printed student cards.'), link: link('تعرّف عليها', 'See them', '/features/reception'), startsAt: null, endsAt: null } as unknown as SiteGlobalsView['announcement'],
  consentTexts: null,
  contact: { email: 'sales@tadreb.live', phones: ['+201000000000'] } as unknown as SiteGlobalsView['contact'],
  social: { facebook: 'https://facebook.com/tadreb.live', x: 'javascript:alert(1)' } as unknown as SiteGlobalsView['social'],
};

export const SETTINGS: SiteSettingsView = {
  brand: { ...DEFAULT_PLATFORM_SETTINGS.brand, salesWhatsApp: '201000000000' }, signupMode: 'assisted', lifecycle: DEFAULT_PLATFORM_SETTINGS.lifecycle, collect: true,
};

/** The standard plan: no price (the 0002 row) or the M1.1 mock's illustrative prices. */
export function plans(priced: boolean): SaasPlansResponse {
  return {
    vatRate: 0.14, currency: 'EGP',
    plans: [{
      code: 'standard', name: l('الباقة الاحترافية', 'Professional plan'), tagline: l('كل مزايا ECMS Pro لمركزك', 'Every ECMS Pro feature for your center'), highlight: true, trialDays: 14,
      features: [{ icon: 'check', text: l('الحضور والحضور الذاتي وبطاقات الطلاب', 'Attendance, self check-in and student cards') }, { icon: 'check', text: l('شاشة الاستقبال والإيصالات الحرارية', 'Reception screen and thermal receipts') }],
      prices: priced ? [{ period: 'month', amountGross: 1140, currency: 'EGP' }, { period: 'year', amountGross: 11400, currency: 'EGP' }] : [],
    }],
  } as SaasPlansResponse;
}

/** One uploaded image (id 1) with its variants and the 1200×630 OG JPEG. */
export const MEDIA: ReadonlyMap<number, SiteMediaView> = new Map([[1, {
  id: 1, mime: 'image/webp', width: 1600, height: 900,
  variants: [{ w: 640, path: '/files/ab/abc-640.webp', sha256: 'a', bytes: 1 }, { w: 1280, path: '/files/ab/abc-1280.webp', sha256: 'b', bytes: 1 }, { w: 400, path: 'https://evil.example/x.webp', sha256: 'c', bytes: 1 }],
  ogVariant: { w: 1200, h: 630, path: '/files/ab/abc-og.jpg', sha256: 'd', bytes: 1 }, alt: l('شاشة الاستقبال', 'The reception screen'), focal: null,
} as unknown as SiteMediaView]]);

export function post(over: Partial<SitePostView> = {}): SitePostView {
  return {
    id: 1, kind: 'blog', slug: 'launch', categoryId: null, title: l('أطلقنا ECMS Pro', 'ECMS Pro is live'), excerpt: l('ملخص قصير', 'A short summary'),
    body: l('## أولًا\n\nنص **المقال** مع [رابط](/pricing).\n\n## ثانيًا\n\nفقرة 14 يومًا.', '## First\n\nThe **post** with [a link](/pricing).\n\n## Second\n\nA paragraph.'),
    coverMediaId: 1, authorName: l('فريق ECMS Pro', 'The ECMS Pro team'), tags: ['أخبار', 'news'], seo: { title: l('', ''), description: l('', ''), ogImageMediaId: null, noindex: false } as SitePostView['seo'],
    langs: ['ar', 'en'], publishedAt: '2026-10-01T10:00:00.000Z', updatedAt: null, featured: true, ...over,
  };
}

export const POSTS: SitePostsView = {
  blog: [post()],
  help: [post({ id: 2, kind: 'help', slug: 'print-receipt', categoryId: 10, title: l('طباعة الإيصال', 'Printing a receipt'), tags: [] })],
  categories: [{ id: 10, kind: 'help', slug: 'reception', name: l('شاشة الاستقبال', 'Reception screen'), description: l('التحصيل والطباعة', 'Payments and printing'), icon: 'monitor', sort: 1 }],
};

/* ------------------------------------------------------------------ the showcase page */

/** The data of one block in one layout, from the copy deck (every list filled, every picture used). */
function dataOf(type: string, variant: string): Record<string, unknown> {
  const H = (ar: string, en: string) => l(ar, en);
  switch (type) {
    case 'hero': return {
      eyebrow: variant === 'centered' ? H('الأسعار', 'Pricing') : H('', ''), title: H('مركزك التعليمي في نظام واحد', 'Your center, in one system'),
      subtitle: H('سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ.', 'Take attendance by scanning the student’s card and print the receipt in seconds.'),
      primary: link('ابدأ تجربتك المجانية لمدة 14 يومًا', 'Start your 14-day free trial', '/signup'), secondary: link('احجز عرضًا توضيحيًا', 'Book a demo', '/demo'),
      media: variant === 'centered' ? { mediaId: 1 } : null, mock: variant === 'split' ? 'pos' : variant === 'mockup' ? 'kpis' : null,
      badges: [{ icon: 'check', text: H('كل المزايا خلال التجربة', 'Every feature during the trial') }, { icon: 'check', text: H('دون بيانات دفع لمدة 14 يومًا', 'No payment details for 14 days') }],
      flow: [H('مسح البطاقة', 'Card scan'), H('تسجيل الحضور', 'Check-in'), H('التحصيل وطباعة الإيصال', 'Payment and receipt'), H('رسالة ولي الأمر', 'The parent’s message')],
    };
    case 'feature-grid': return {
      title: H('كل شيء مشمول', 'Everything included'), subtitle: H('لا توجد إضافات مدفوعة.', 'No paid add-ons.'), columns: 3,
      items: ['الحضور', 'شاشة الاستقبال', 'المدفوعات'].map((t, i) => ({ icon: ['calendar-check', 'scan-barcode', 'wallet'][i], title: H(t, `Group ${i + 1}`), text: H('', ''), link: i === 0 ? link('تفاصيل الحضور', 'More about attendance', '/features/attendance') : null, bullets: [H('كشف حضور لكل حصة بأربع حالات', 'A register per session, four statuses'), H('إيصال حراري 80 مم أو 58 مم', '80 mm or 58 mm thermal receipt')] })),
    };
    case 'feature-bento': return {
      title: H('كل ما يحتاجه المركز في يومه', 'Everything a center needs in a day'), subtitle: H('اختر ميزة لتعرف تفاصيلها.', 'Pick a feature to learn more.'),
      items: [
        ...BENTO_VISUALS.map((v, i) => ({ icon: 'check', title: H(`ميزة ${i + 1}`, `Feature ${i + 1}`), text: H('نص قصير للميزة.', 'A short feature text.'), media: null, mock: null, size: i < 4 ? (i % 2 ? 'm' : 'l') : 's', link: { label: H('', ''), href: '/features/attendance' }, visual: v, soon: v === 'desktop' })),
        { icon: 'monitor', title: H('شاشة', 'Screen'), text: H('', ''), media: null, mock: 'attendance', size: 's', link: null, visual: null, soon: false },
        { icon: 'image', title: H('صورة', 'Picture'), text: H('', ''), media: { mediaId: 1 }, mock: null, size: 's', link: null, visual: null, soon: false },
      ],
    };
    case 'feature-rows': return {
      title: H('ما تفعله اليوم بالورق، يتولاه النظام', 'What you do on paper today, the system takes over'), subtitle: H('هذا ما يتغيّر من أول أسبوع.', 'Here is what changes in the first week.'),
      items: [
        { title: H('كشف حضور على الشاشة', 'An on-screen register'), text: H('حاضر ومتأخر وبعذر وغائب بضغطة.', 'Present, late, excused or absent in one tap.'), before: H('كشف حضور ورقي لكل حصة.', 'A paper register for every session.'), bullets: [H('يُحفظ تلقائيًا', 'Saved automatically')], media: null, mock: variant === 'pairs' ? null : 'attendance', link: link('تفاصيل', 'Details', '/features/attendance') },
        { title: H('تحصيل من شاشة الاستقبال', 'Payments at the reception screen'), text: H('إيصال حراري مرقّم يُطبع فورًا.', 'A numbered thermal receipt prints at once.'), before: H('إيصالات مكتوبة باليد.', 'Handwritten receipts.'), bullets: [], media: variant === 'pairs' ? null : { mediaId: 1 }, mock: null, link: null },
      ],
    };
    case 'product-tour': return {
      title: H('جولة في النظام', 'Product tour'), subtitle: H('هذه هي الشاشات التي يعمل عليها فريقك كل يوم.', 'These are the screens your team works on every day.'),
      tabs: ['attendance', 'kiosk', 'student-account', 'results', 'kpis', null].map((mock, i) => ({
        label: H(`تبويب ${i + 1}`, `Tab ${i + 1}`), title: H('كشف الحضور', 'Attendance register'), text: H('افتح حصة اليوم.', 'Open today’s session.'), media: mock ? null : { mediaId: 1 }, mock,
        icon: 'clipboard-check', bullets: [H('حاضر ومتأخر بضغطة، أو بالأرقام 1 إلى 4.', 'One tap, or keys 1 to 4.')], link: link('تفاصيل تسجيل الحضور', 'More about attendance', '/features/attendance'),
      })),
    };
    case 'steps': return {
      title: H('ابدأ في ثلاث خطوات', 'Get started in three steps'), subtitle: H('لا تحتاج إلى تركيب أي برنامج.', 'Nothing to install.'),
      items: STEP_VISUALS.map((v, i) => ({ icon: 'check', title: H(`الخطوة رقم ${i + 1}`, `Step number ${i + 1}`), text: H('أدخل اسمك ورقم المحمول.', 'Enter your name and mobile number.'), visual: v, when: H('', '') })),
    };
    case 'rich-text': return { body: H('## سياسة\n\nنص مع [رابط](/legal/privacy) و**تأكيد**.\n\n- بند 1\n- بند 2\n\n| أ | ب |\n|---|---|\n| 1 | 2 |', '## Policy\n\nText with [a link](/legal/privacy) and **emphasis**.') };
    case 'image': return { media: { mediaId: 1, alt: H('صورة', 'A picture') }, caption: H('شاشة الاستقبال', 'The reception screen'), width: 'wide' };
    case 'video': return { youtubeId: 'dQw4w9WgXcQ', title: H('جولة مصورة', 'A video tour'), poster: { mediaId: 1 } };
    case 'comparison': return {
      title: H('مقارنة', 'Comparison'), subtitle: H('', ''), columns: [{ label: H('ECMS Pro', 'ECMS Pro'), highlight: true }, { label: H('الورق', 'Paper'), highlight: false }],
      rows: [{ label: H('الحضور', 'Attendance'), cells: [{ kind: 'yes', text: H('', '') }, { kind: 'no', text: H('', '') }] }, { label: H('الإيصالات', 'Receipts'), cells: [{ kind: 'partial', text: H('جزئيًا', 'Partly') }, { kind: 'text', text: H('يدويًا 100%', '100% by hand') }] }],
    };
    case 'mock-screen': return { screen: 'receipt', device: 'phone', title: H('الإيصال', 'The receipt'), caption: H('إيصال حراري 80 مم', 'An 80 mm thermal receipt') };
    case 'logo-strip': return { title: H('يثقون بنا', 'Trusted by'), logos: [{ media: { mediaId: 1 }, name: 'Center A', href: 'https://example.com' }, { media: { mediaId: 99 }, name: 'Missing', href: null }] };
    case 'stats': return {
      title: H('لماذا ECMS Pro', 'Why ECMS Pro'),
      items: [{ value: '14', prefix: H('', ''), suffix: H('يومًا', 'days'), label: H('تجربة مجانية', 'Free trial') }, { value: '98.5', prefix: H('', ''), suffix: H('%', '%'), label: H('نسبة', 'A rate') }],
      facts: [{ title: H('قاعدة بيانات مستقلة', 'A database of its own'), text: H('لكل مركز، على رابطه الخاص', 'For every center, on its own address') }, { title: H('14 يومًا مجانًا', '14 days free'), text: H('بكل المزايا ودون بيانات دفع', 'Every feature, no payment details') }],
    };
    case 'testimonials': return {
      title: H('من أصحاب المراكز', 'From center owners'),
      items: [{ quote: H('كنا نقضي أول ساعة من كل يوم في مراجعة الكشوف.', 'We used to spend the first hour checking registers.'), name: H('يوسف أحمد', 'Youssef Ahmed'), role: H('مدير مركز', 'Center manager'), center: H('الجيزة', 'Giza'), photo: null }, { quote: H('لكل إيصال رقم.', 'Every receipt has a number.'), name: H('سارة', 'Sara'), role: H('', ''), center: H('', ''), photo: { mediaId: 1 } }],
    };
    case 'cta-band': return {
      title: H('جرّب ECMS Pro في مركزك 14 يومًا مجانًا', 'Try ECMS Pro free for 14 days'), text: H('أنشئ حساب مركزك.', 'Create your center’s account.'),
      primary: link('ابدأ تجربتك المجانية', 'Start your free trial', '/signup'), secondary: link('احجز عرضًا توضيحيًا', 'Book a demo', '/demo'), whatsapp: link('تفضّل الحديث مباشرة؟ راسلنا عبر واتساب', 'Prefer to talk? Message us on WhatsApp', 'https://wa.me/201000000000'),
    };
    case 'lead-form': return {
      form: variant === 'split' ? 'contact' : 'demo', title: H('احجز عرضًا توضيحيًا', 'Book a demo'), text: H('خلال 30 دقيقة نعرض عليك النظام.', 'In 30 minutes we walk you through the system.'),
      submitLabel: H('إرسال الطلب', 'Send request'), successText: H('يتصل بك فريقنا خلال يوم عمل.', 'Our team will call you within one working day.'),
    };
    case 'pricing': return {
      title: H('باقة واحدة بكل المزايا', 'One plan with every feature'), subtitle: H('سعر ثابت لكل مركز، شامل ضريبة القيمة المضافة 14%.', 'A flat price per center, including 14% VAT.'),
      showToggle: true, defaultPeriod: 'month', planCodes: [], note: H('', ''), bullets: [H('الحضور والحضور الذاتي', 'Attendance and self check-in')],
      paymentMethods: [{ icon: 'store', label: H('الدفع في منافذ فوري', 'Pay at Fawry outlets'), media: null }, { icon: 'credit-card', label: H('البطاقات البنكية', 'Bank cards'), media: { mediaId: 1 } }],
    };
    case 'faq': return {
      title: H('الأسئلة الشائعة', 'Frequently asked questions'), jsonLd: true, more: link('لم تجد إجابتك؟ تواصل معنا', 'Didn’t find your answer? Contact us', '/contact'),
      items: [{ q: H('هل أحتاج إلى بطاقة دفع لبدء التجربة؟', 'Do I need a payment card?'), a: H('لا. تبدأ التجربة دون أي بيانات دفع، وتستمر **14 يومًا**.', 'No. The trial lasts **14 days**.') }, { q: H('هل يعمل النظام على الهاتف؟', 'Does it work on a phone?'), a: H('نعم.', 'Yes.') }],
    };
    case 'blog-latest': return { title: H('أحدث المقالات', 'Latest posts'), kind: 'blog', count: 3, tag: null };
    case 'help-search': return { title: H('كيف يمكننا مساعدتك؟', 'How can we help?'), placeholder: H('اكتب سؤالك', 'Type your question'), showCategories: true };
    default: throw new Error(`no showcase data for ${type}`);
  }
}

/** Every page block × every layout (the hero split first: it takes the h1), validated like a CMS document. */
export function showcaseSections(): SiteSection[] {
  const out: SiteSection[] = [];
  const types = ['hero', ...PAGE_BLOCK_TYPES.filter((t) => t !== 'hero')];
  for (const type of types) {
    for (const v of (SITE_BLOCKS[type as keyof typeof SITE_BLOCKS] as BlockDef).variants) {
      const s = newSection(type as SiteSection['type'], `${type.replace(/-/g, '')}${v.value.replace(/-/g, '')}`.slice(0, 24));
      s.variant = v.value as SiteSection['variant'];
      s.data = dataOf(type, v.value) as SiteSection['data'];
      out.push(s);
    }
  }
  // every mock screen in its own block, with and without a device
  for (const screen of MOCK_SCREENS) {
    for (const device of ['laptop', 'none'] as const) {
      const s = newSection('mock-screen', `mock${screen.replace(/-/g, '')}${device}`);
      s.data = { screen, device, title: l('', ''), caption: l('', '') };
      out.push(s as SiteSection);
    }
  }
  return out;
}

/** A page document from sections, validated like the CMS stores it (throws on a schema problem). */
export function docOf(sections: unknown[]): SitePageDoc {
  const r = parsePageDoc({ ...emptyPageDoc(), sections });
  if (!r.success) throw new Error(r.error.issues.map((i) => `${i.path.join('.')} ${i.message}`).join('; '));
  return r.data;
}

/** The showcase as pages within the 40-section cap (each opens with the split hero, so each has its h1). */
export function showcaseDocs(): SitePageDoc[] {
  const all = showcaseSections();
  const hero = all[0]!;
  const rest = all.slice(1);
  const docs: SitePageDoc[] = [];
  for (let i = 0; i < rest.length; i += 30) docs.push(docOf([i === 0 ? hero : { ...hero, id: `herosplit${i}` }, ...rest.slice(i, i + 30)]));
  return docs;
}

export function page(doc: SitePageDoc, over: Partial<SitePageView> = {}): SitePageView {
  return { id: 1, slug: 'home', kind: 'home', title: l('الرئيسية', 'Home'), langs: ['ar', 'en'], doc, legalVersion: null, publishedAt: '2026-10-08T12:00:00.000Z', ...over };
}

function base(p: SitePageView, lang: 'ar' | 'en' = 'ar') {
  return {
    lang, path: lang === 'ar' ? '/' : '/en', origin: ORIGIN, page: p, globals: GLOBALS, plans: plans(true), settings: SETTINGS, media: MEDIA, posts: POSTS,
    assets: { css: '/site.css?v=12345678', js: '/site.js?v=abcdef01', fonts: { ar: '/media/rubik-arabic-wght-normal-X.woff2' } },
  };
}
export const live = (p: SitePageView, over: Partial<PlatformRenderInput> = {}): PlatformRenderInput => ({ ...base(p, over.lang), preview: false, csp: 'site', ...over });
export const draft = (p: SitePageView, over: Partial<PreviewRenderInput> = {}): PreviewRenderInput => ({ ...base(p, over.lang), preview: true, csp: 'preview', ...over });
