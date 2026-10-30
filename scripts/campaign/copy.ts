/**
 * The campaign kit's words and plan (docs/CAMPAIGNS.md): the ad copy of every platform (Egyptian MSA,
 * docs/ARABIC-STYLE.md, + English), the Google Search keyword plan and its negatives, the audiences, the UTM convention
 * and the ready URL of every ad, the budget plan under 15,000 EGP a month. `docs.ts` writes it to docs/campaigns/*.csv
 * and the generated blocks of docs/CAMPAIGNS.md; `check.ts` (and scripts/test/campaign.spec.ts) verifies it.
 *
 * Claims (owner): only what the product does today — the 14-day trial without payment details, two plans (Phase 10):
 * «الباقة الأساسية» at 1,140 EGP a month or 11,400 a year and «باقة التعلّم» (with «التعلّم») at 1,640 / 16,400, VAT
 * included — the ads sell the Basic plan's features, so their price is the Basic plan's —, WhatsApp from the center's own number with
 * delivered / read ticks, the WhatsApp inbox, center websites, the guardian portal, attendance with cards and the self
 * check-in device, the reception screen with thermal receipts, payments and installments, marks and the results link.
 * No testimonial, no customer count, no «#1», no invented figure. Keywords may be colloquial («سنتر», «سيستم»); every
 * visible text stays MSA.
 */
import { CONCEPTS, type ConceptId, type Lang } from './kit.js';
import { featureLanding } from './pages.js';
import { PACK, PRICE } from './prices.js';

export const SITE = 'https://ecms.tadreb.live';
export const WA_SALES = { display: '+20 11 25353363', link: 'https://wa.me/201125353363' };

/** The month the campaigns start (`utm_campaign`'s yyyymm); the second month's tests take the next one. */
export const MONTH = process.env.CAMPAIGN_MONTH ?? '202611';
export function nextMonth(m: string): string {
  const y = Number(m.slice(0, 4));
  const mo = Number(m.slice(4));
  return mo === 12 ? `${y + 1}01` : `${y}${String(mo + 1).padStart(2, '0')}`;
}
export const MONTH2 = nextMonth(MONTH);

/** The planning budget: the owner's ceiling and what the plan spends (the rest is headroom for platform overspend). */
export const BUDGET = { ceiling: 15000, planned: 14000, daysPerMonth: 30.4 } as const;

/* ------------------------------------------------------------------------------------------------ UTM */

export type Source = 'facebook' | 'instagram' | 'google' | 'tiktok';
export type Medium = 'paid_social' | 'cpc' | 'paid_video';
export const SOURCES: Source[] = ['facebook', 'instagram', 'google', 'tiktok'];
export const MEDIUMS: Medium[] = ['paid_social', 'cpc', 'paid_video'];
export const OBJECTIVES = ['traffic', 'leads', 'contact'] as const;
export const AUDIENCES = ['owners', 'owners-en', 'teachers', 'retarget', 'lookalike', 'intent', 'brand'] as const;
export type Objective = (typeof OBJECTIVES)[number];
export type AudienceToken = (typeof AUDIENCES)[number];

export const CAMPAIGN_RE = /^p7_(traffic|leads|contact)_(owners|owners-en|teachers|retarget|lookalike|intent|brand)_\d{6}$/;
export const CONTENT_RE = /^[a-z0-9-]+_(1x1|4x5|9x16|16x9|191x1|text)_v\d+$/;

export function campaignName(objective: Objective, audience: AudienceToken, month = MONTH): string {
  return `p7_${objective}_${audience}_${month}`;
}

export function utmUrl(path: string, p: { source: Source; medium: Medium; campaign: string; content: string; term?: string }): string {
  const q = new URLSearchParams({ utm_source: p.source, utm_medium: p.medium, utm_campaign: p.campaign, utm_content: p.content });
  let s = q.toString();
  // {keyword} stays a macro (Google fills it at click time)
  if (p.term) s += `&utm_term=${p.term}`;
  return `${SITE}${path}?${s}`;
}

/** The landing of a concept in a language (English pages live under /en). */
export function landing(concept: ConceptId, lang: Lang): string {
  const c = CONCEPTS.find((x) => x.id === concept)!;
  if (lang === 'ar') return c.landing;
  return c.landing === '/' ? '/en' : `/en${c.landing}`;
}

/** Each platform's dynamic macros for the URL-parameters field (names follow the convention, so the macro = the value). */
export const MACROS = {
  meta: {
    field: 'Ad → Destination → URL parameters',
    value: 'utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_content={{ad.name}}',
    notes: 'Name the campaign p7_<objective>_<audience>_<yyyymm> and each ad <creative>_<ratio>_v<n>: the macros copy the names. Meta adds fbclid itself. {{placement}} and {{site_source_name}} (fb / ig / msg / an) exist but give values outside the convention: read the placement split in Ads Manager\'s breakdown instead.',
  },
  google: {
    field: 'Ad group → Settings → Final URL suffix (auto-tagging ON adds gclid / gbraid / wbraid)',
    value: 'utm_source=google&utm_medium=cpc&utm_campaign=p7_leads_intent_<yyyymm>&utm_content=rsa-<ad group>_text_v1&utm_term={keyword}',
    notes: 'ValueTrack {keyword} is the keyword that matched (not the search term). {matchtype}, {device}, {campaignid}, {adgroupid}, {creative} exist; the convention does not carry them (Google Ads reports them).',
  },
  tiktok: {
    field: 'Ad → Destination → URL (Build URL parameters)',
    value: 'utm_source=tiktok&utm_medium=paid_video&utm_campaign=__CAMPAIGN_NAME__&utm_content=__CID_NAME__',
    notes: '__CAMPAIGN_NAME__, __AID_NAME__ (ad group), __CID_NAME__ (ad), __PLACEMENT__, __CSITE__. Turn on «TikTok click ID» so ttclid is appended.',
  },
} as const;

/* ------------------------------------------------------------------------------------------------ Meta */

export interface MetaCopy { primary: string; headline: string; description: string }

export const META_COPY: Record<ConceptId | 'retarget', Record<Lang, MetaCopy>> = {
  wa: {
    ar: {
      primary: 'أرسل رسائل الغياب والمستحقات والدرجات إلى أولياء الأمور بضغطة واحدة من رقم مركزك على واتساب للأعمال، وتابع حالة كل رسالة: تم التسليم، تمت القراءة. وتصل ردودهم إلى «محادثات واتساب» داخل النظام. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'رسائل أولياء الأمور من رقم مركزك',
      description: 'تجربة مجانية 14 يومًا',
    },
    en: {
      primary: 'Send absence, fee and marks messages to parents in one tap from your center’s own WhatsApp Business number, and see each message’s status: delivered, read. Their replies reach the WhatsApp inbox inside the system. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Parent messages from your own number',
      description: '14-day free trial',
    },
  },
  attend: {
    ar: {
      primary: 'سجّل الحضور بمسح بطاقة الطالب: كشف لكل حصة بأربع حالات، وجهاز حضور ذاتي عند باب المركز، وبطاقات بشعار مركزك ورمز QR ورمز شريطي. وتصل رسالة الغياب إلى ولي الأمر من رقم مركزك. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'الحضور بمسح بطاقة الطالب',
      description: 'بطاقات برمز QR وحضور ذاتي',
    },
    en: {
      primary: 'Take attendance with a card scan: a register for every session with four statuses, a self check-in device at your door, and student cards with your logo, a QR code and a barcode. The absence message reaches the parent from your center’s number. Try ECMS Pro free for 14 days.',
      headline: 'Attendance with a card scan',
      description: 'QR cards and self check-in',
    },
  },
  fees: {
    ar: {
      primary: 'من شاشة الاستقبال: امسح بطاقة الطالب فيظهر المستحق، ثم حصّل واطبع إيصالًا حراريًا مرقّمًا برمز QR. الاشتراكات الشهرية والأقساط والمتأخرات محسوبة لكل طالب، والمدرس لا يرى المبالغ. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'حصّل الرسوم واطبع الإيصال فورًا',
      description: 'الأقساط والمتأخرات لكل طالب',
    },
    en: {
      primary: 'At the reception screen, scan a student’s card to see what is due, then collect and print a numbered thermal receipt with a QR code. Monthly fees, installments and overdue amounts are tracked for every student, and teachers never see the money. Try ECMS Pro free for 14 days.',
      headline: 'Collect fees, print the receipt at once',
      description: 'Installments and overdue fees',
    },
  },
  site: {
    ar: {
      primary: 'أنشئ موقعًا لمركزك من بياناته وحرره بنفسك: المجموعات ومواعيدها والمدرسون، ونموذج يصل إليك طلبَ التحاق. أربعة تصميمات جاهزة، بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص، والموقع مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'موقع لمركزك تحرره بنفسك',
      description: 'مشمول في الباقة',
    },
    en: {
      primary: 'Build a website for your center from its own data and edit it yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry. Four ready designs, in Arabic and English, on your center’s address or your own domain, included in the plan. Try ECMS Pro free for 14 days.',
      headline: 'A website for your center, edited by you',
      description: 'Included in the plan',
    },
  },
  portal: {
    ar: {
      primary: 'يدخل ولي الأمر برقم محموله ورمز تحقق يصله عبر واتساب، فيتابع الحضور والدرجات والنتائج المنشورة والمواعيد من هاتفه، دون مكالمات. ويختار مركزك ما يظهر في البوابة. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'بوابة لأولياء الأمور على الهاتف',
      description: 'الحضور والدرجات والمواعيد',
    },
    en: {
      primary: 'Parents sign in with their mobile number and a verification code sent on WhatsApp, then follow attendance, marks, published results and the schedule from their phone, with no phone calls. Your center chooses what the portal shows. Try ECMS Pro free for 14 days.',
      headline: 'A portal for parents, on their phone',
      description: 'Attendance, marks, schedule',
    },
  },
  trial: {
    ar: {
      primary: `الحضور والتحصيل والدرجات ورسائل واتساب وموقع المركز وبوابة أولياء الأمور في نظام واحد، يعمل في المتصفح على الكمبيوتر والهاتف دون تثبيت. الباقة الأساسية: ${PRICE.basic.month} ج.م شهريًا أو ${PRICE.basic.year} ج.م سنويًا، شاملة ضريبة القيمة المضافة. ابدأ تجربتك المجانية لمدة 14 يومًا، دون بيانات دفع.`,
      headline: 'مركزك التعليمي في نظام واحد',
      description: 'تجربة مجانية 14 يومًا',
    },
    en: {
      primary: `Attendance, fees, marks, WhatsApp messages, a center website and a parent portal in one system that runs in the browser on a computer or a phone, with nothing to install. The Basic plan: EGP ${PRICE.basic.month} a month or EGP ${PRICE.basic.year} a year, VAT included. Start your 14-day free trial, no payment details.`,
      headline: 'Your whole center in one system',
      description: '14-day free trial',
    },
  },
  // Phase 10 (S7): «التعلّم» of «باقة التعلّم» → /p/learning-video; protection in the approved P2 words only
  // (docs/design/copy/learning/claims.md, backed by docs/LEARNING.md §6), the Learning plan's and the pack's prices
  learn: {
    ar: {
      primary: `انشر لطلاب مركزك مقررات ودروسًا واختبارات إلكترونية بتصحيح تلقائي في بوابة المركز، ودروس فيديو محمية: فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة، وعلامة مائية متحركة تكشف من سرّب الفيديو. باقة التعلّم: ${PRICE.learning.month} ج.م شهريًا، شاملة الضريبة، و${PACK.name.ar} بـ${PRICE.pack.month} ج.م شهريًا. جرّب ECMS Pro مجانًا 14 يومًا.`,
      headline: 'مقررات وفيديو محمي لطلاب مركزك',
      description: `باقة التعلّم ${PRICE.learning.month} ج.م شهريًا`,
    },
    en: {
      primary: `Publish online courses, lessons and auto-graded quizzes for your students in your center’s portal, and protected video lessons: encrypted videos that do not play outside the student’s account, one device at a time and a limit on devices, and a moving watermark that reveals who leaked the video. The Learning plan: EGP ${PRICE.learning.month} a month, VAT included; ${PACK.name.en} for EGP ${PRICE.pack.month} a month. Try ECMS Pro free for 14 days.`,
      headline: 'Courses and protected video for students',
      description: `Learning plan, EGP ${PRICE.learning.month}/month`,
    },
  },
  // Phase 11 (K): the five new concepts, each on its feature page; every sentence is that page's own claim
  // (apps/api/src/cms/seed/pages/features.ts; groups: help 17)
  marks: {
    ar: {
      primary: 'سجّل التسميع والواجب في كشف الحصة، وارصد درجات الاختبارات وانشر نتائجها متى أردت. ويصل إلى ولي الأمر رابط نتائج خاص بكل طالب عبر واتساب، فيتابع الحضور والدرجات من هاتفه. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'الدرجات والنتائج لولي الأمر',
      description: 'رابط نتائج لكل طالب',
    },
    en: {
      primary: 'Enter recitation and homework on the session register, record exam scores and publish the results when you choose. Every student gets a private results link that reaches the parent on WhatsApp, to follow attendance and marks from their phone. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Marks and results for parents',
      description: 'A results link per student',
    },
  },
  groups: {
    ar: {
      primary: 'أنشئ المجموعة بمادتها ومدرسها وصفها وقاعتها، وأضف مواعيدها الأسبوعية، فتُنشأ حصصها تلقائيًا وتظهر في كشف الحضور وعلى الصفحة الرئيسية، وينبّهك النظام إن تداخل موعدان. والمدرسون والمواد والصفوف والقاعات في «البيانات الأساسية». جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'المجموعات والمواعيد والحصص',
      description: 'حصص تُنشأ من المواعيد',
    },
    en: {
      primary: 'Create a group with its subject, teacher, grade and room, add its weekly schedule, and its sessions are created for you, ready on the attendance register and the home page; the system warns you when two times overlap. Teachers, subjects, grades and rooms live in the master data. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Groups, schedules and sessions',
      description: 'Sessions from your schedule',
    },
  },
  team: {
    ar: {
      primary: 'لكل مستخدم دوره، ولكل دور صلاحياته في كل شاشة: المالك ومدير المركز والسكرتير والمحاسب والمدرس والمساعد، والمدرس لا يرى المبالغ. انقل بيانات مركزك من ملفات إكسل وراجعها قبل الحفظ، وصدّر أي قائمة، على رابط مركزك الخاص. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'لكل مستخدم ما يحتاجه فقط',
      description: 'الأدوار والاستيراد من إكسل',
    },
    en: {
      primary: 'Every user gets a role, and every role its permissions on each screen: owner, administrator, secretary, accountant, teacher and assistant, and teachers never see the money. Bring your center’s data over from Excel, review it before saving, and export any list, on your center’s own address. Try ECMS Pro free for 14 days.',
      headline: 'Every user gets just what they need',
      description: 'Roles, Excel import, export',
    },
  },
  chat: {
    ar: {
      primary: 'ردود أولياء الأمور والطلاب على رقم مركزك تصل إلى صندوق واحد داخل النظام: يرى فريقك الطالب المرتبط بكل رقم، ويسند المحادثة إلى زميل، ويرد برقم المركز دون هواتف شخصية. ولا تظهر المحادثات للمدرسين. جرّب ECMS Pro مجانًا 14 يومًا.',
      headline: 'ردود أولياء الأمور في صندوق واحد',
      description: 'يرد فريقك برقم المركز',
    },
    en: {
      primary: 'Replies from parents and students to your center’s number reach one inbox inside the system: your team sees the student linked to each number, assigns the chat to a colleague and answers with the center’s number, with no personal phones. Teachers never see the chats. Try ECMS Pro free for 14 days.',
      headline: 'Parents’ replies in one inbox',
      description: 'One inbox for your team',
    },
  },
  allinone: {
    ar: {
      primary: `الحضور بالبطاقة والحضور الذاتي، والتحصيل والإيصالات، والدرجات والنتائج، ورسائل واتساب والمحادثات، وموقع المركز وبوابة أولياء الأمور، والأدوار والاستيراد من إكسل: كلها في نظام واحد يعمل في المتصفح. الباقة الأساسية: ${PRICE.basic.month} ج.م شهريًا، شاملة الضريبة. جرّب كل المزايا مجانًا 14 يومًا، دون بيانات دفع.`,
      headline: 'من الحضور حتى رسالة ولي الأمر',
      description: 'كل المزايا 14 يومًا مجانًا',
    },
    en: {
      primary: `Card attendance and self check-in, fees and receipts, marks and results, WhatsApp messages and chats, a center website and a parent portal, roles and Excel import: all in one system that runs in the browser. The Basic plan: EGP ${PRICE.basic.month} a month, VAT included. Try every feature free for 14 days, no payment details.`,
      headline: 'From attendance to the parent’s message',
      description: 'Every feature, 14 days free',
    },
  },
  // 2026-10-29: «الكتب والمذكرات» → /p/books; every sentence is /features/books' own (phase 1: no shipping, no camera,
  // no guardian notification)
  books: {
    ar: {
      primary: 'سجّل كتب مركزك ومذكراته برموزها الشريطية، واستلمها في المخزن، ثم بِعها أو سلّم النسخ المجانية لطلاب المجموعات من شاشة الاستقبال بمسح بطاقة الطالب. يسدد المبلغ الكتب وحدها، والمخزون والتقارير أمامك. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'الكتب والمذكرات من شاشة الاستقبال',
      description: 'نسخة مجانية لكل طالب مشترك',
    },
    en: {
      primary: 'Add your center’s books and handouts with their barcodes, receive them into stock, then sell them or hand free copies to your groups’ students at the reception screen with a card scan. The money pays the books only, and the stock and reports stay in view. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Books and handouts at your front desk',
      description: 'Free copies for your students',
    },
  },
  // 2026-10-29: «الحسابات» → /p/accounting (help 40–45, docs/ACCOUNTING.md; ACC-2 since 2026-10-30: supplier bills, aging, the
  // balance sheet, the period lock; no teacher settlements, no VAT or tax filing, no payroll, never «replaces your accountant»;
  // the daily limit without its figure)
  accounting: {
    ar: {
      primary: 'كل تحصيل ومصروف واسترداد في مركزك يُسجَّل قيدًا مزدوجًا تلقائيًا. افتح «وردية الصندوق» في شاشة الاستقبال وأغلقها بعدّ النقدية، وسجّل المصروفات بحد يومي لكل موظف وما يتجاوزه ينتظر اعتمادك، وراجع «قائمة الدخل» و«ميزان المراجعة» في أي وقت. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'حسابات مركزك تُسجَّل تلقائيًا',
      description: 'قائمة الدخل في أي وقت',
    },
    en: {
      primary: 'Every payment, expense and refund at your center is posted as a double-entry journal entry, automatically. Open the cash shift at the reception screen and close it with a cash count, record expenses with a daily limit per cashier, with anything over it waiting for your approval, and check the income statement and the trial balance any time. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Your center’s accounts, posted for you',
      description: 'The income statement, any time',
    },
  },
  // 2026-10-29: «مسح بالكاميرا» → /features/reception (shared/camera-scan, the `pos` scope's camera.*)
  camera: {
    ar: {
      primary: 'لا يوجد قارئ رموز في الاستقبال؟ اضغط «مسح بالكاميرا» في شاشة الاستقبال، ووجّه كاميرا الهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول إلى بطاقة الطالب، رمز QR أو الرمز الشريطي، فتظهر بطاقته. وتقرأ الكاميرا رموز الكتب الشريطية في تبويب «الكتب». جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'امسح بطاقة الطالب بكاميرا جهازك',
      description: 'دون قارئ رموز',
    },
    en: {
      primary: 'No scanner at the front desk? Press “Scan with camera” on the reception screen and point a phone’s, a tablet’s or a laptop’s camera at the student’s card, its QR code or its barcode, and their card opens. The camera reads book barcodes in the “Books” tab too. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Scan student cards with your camera',
      description: 'No scanner needed',
    },
  },
  // 2026-10-29: «الجولة الإرشادية» and «ابدأ مركزك خطوة بخطوة» → /features/dashboard (help 39, 01)
  start: {
    ar: {
      primary: 'يرشدك ECMS Pro من أول دخول: «الجولة الترحيبية»، وجولة قصيرة في كل شاشة أول مرة تفتحها، وعلى الصفحة الرئيسية «ابدأ مركزك خطوة بخطوة» بسبع خطوات، لكل خطوة زر يفتح شاشتها، وبجوارها «أرني كيف» ترشدك وأنت تنفذها. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline: 'ابدأ مركزك خطوة بخطوة',
      description: 'جولة إرشادية في كل شاشة',
    },
    en: {
      primary: 'ECMS Pro guides you from your first sign-in: the “Welcome tour”, a short tour of each screen the first time you open it, and on the home page “Set up your center step by step”, seven steps, each with a button to its screen and “Show me how” beside it to guide you while you do it. Try ECMS Pro free for 14 days, no payment details.',
      headline: 'Set up your center step by step',
      description: 'A guided tour of every screen',
    },
  },
  retarget: {
    ar: {
      primary: 'هل لديك سؤال عن ECMS Pro؟ تحدّث مع فريق المبيعات عبر واتساب، أو ابدأ تجربتك المجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع.',
      headline: 'ابدأ تجربتك المجانية',
      description: 'دون بيانات دفع',
    },
    en: {
      primary: 'Questions about ECMS Pro? Talk to our sales team on WhatsApp, or start your 14-day free trial with every feature, no payment details.',
      headline: 'Start your free trial',
      description: 'No payment details',
    },
  },
};

/** The message a Click-to-WhatsApp ad pre-fills (optional; the sales number must be the Page's WhatsApp Business number). */
export const CTWA_GREETING: Record<Lang, string> = {
  ar: 'مرحبًا، أريد معرفة المزيد عن ECMS Pro لمركزي.',
  en: 'Hello, I would like to know more about ECMS Pro for my center.',
};

export type Kind = 'img' | 'v15' | 'v30';
export interface MetaAd {
  name: string;               // = utm_content
  campaign: string;
  phase: 'weeks 1-2' | 'weeks 3-4' | 'month 2';
  concept: ConceptId;
  lang: Lang;
  kind: Kind;
  copy: ConceptId | 'retarget';
  cta: 'Learn more' | 'Sign up' | 'Send WhatsApp message';
  /** the kit files: feed asset first, then the placement customizations */
  assets: string[];
  source: Source;
}

const shortName: Record<ConceptId, string> = { wa: 'wa', attend: 'attend', fees: 'fees', site: 'site', portal: 'portal', trial: 'trial', learn: 'learn', marks: 'marks', groups: 'groups', team: 'team', chat: 'chat', allinone: 'all', books: 'books',
  accounting: 'accounting', camera: 'camera', start: 'start' };
const fileBase = (c: ConceptId) => CONCEPTS.find((x) => x.id === c)!.name;

function metaAssets(c: ConceptId, lang: Lang, kind: Kind): string[] {
  const b = fileBase(c);
  if (kind === 'img') return [`${b}_${lang}_1080x1350.png`, `${b}_${lang}_1080x1920.png`, `${b}_${lang}_1080x1080.png`, `${b}_${lang}_1200x628.png`];
  if (kind === 'v15') return [`${b}_${lang}_1080x1080_15s.mp4`, `${b}_${lang}_1080x1920_15s.mp4`];
  return [`${b}_${lang}_1080x1920_30s.mp4`, `${b}_${lang}_1920x1080_30s.mp4`];
}

export function adName(c: ConceptId, kind: Kind, lang: Lang, n = 1): string {
  const ratio = kind === 'img' ? '4x5' : kind === 'v15' ? '1x1' : '9x16';
  return `${shortName[c]}-${kind}${lang === 'en' ? '-en' : ''}_${ratio}_v${n}`;
}

const metaAd = (campaign: string, phase: MetaAd['phase'], c: ConceptId, lang: Lang, kind: Kind, cta: MetaAd['cta'], copy: MetaAd['copy'] = c): MetaAd =>
  ({ name: adName(c, kind, lang), campaign, phase, concept: c, lang, kind, copy, cta, assets: metaAssets(c, lang, kind), source: 'facebook' });

export const META_ADS: MetaAd[] = [
  // weeks 1–2: one prospecting ad set, Traffic → landing page views (seeds the pixel and the retargeting pools)
  ...(['wa', 'attend', 'fees', 'trial'] as const).map((c) => metaAd(campaignName('traffic', 'owners'), 'weeks 1-2', c, 'ar', c === 'fees' || c === 'trial' ? 'img' : 'v15', 'Learn more')),
  // weeks 3–4: Leads (website, the Lead event), the winners kept + the remaining concepts
  ...(['wa', 'attend', 'fees', 'trial'] as const).map((c) => metaAd(campaignName('leads', 'owners'), 'weeks 3-4', c, 'ar', c === 'fees' || c === 'trial' ? 'img' : 'v15', 'Sign up')),
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'site', 'ar', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'portal', 'ar', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'fees', 'ar', 'v15', 'Sign up'),
  // weeks 3–4: retargeting
  metaAd(campaignName('leads', 'retarget'), 'weeks 3-4', 'trial', 'ar', 'img', 'Sign up', 'retarget'),
  metaAd(campaignName('leads', 'retarget'), 'weeks 3-4', 'trial', 'ar', 'v15', 'Sign up', 'retarget'),
  metaAd(campaignName('leads', 'retarget'), 'weeks 3-4', 'wa', 'ar', 'img', 'Sign up'),
  // month 2: the English test, the teachers' test, a lookalike once the source holds 100 people, Click-to-WhatsApp
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'wa', 'en', 'v15', 'Sign up'),
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'trial', 'en', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'fees', 'en', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'teachers', MONTH2), 'month 2', 'attend', 'ar', 'v15', 'Sign up'),
  metaAd(campaignName('leads', 'teachers', MONTH2), 'month 2', 'portal', 'ar', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'lookalike', MONTH2), 'month 2', 'trial', 'ar', 'v15', 'Sign up'),
  metaAd(campaignName('leads', 'lookalike', MONTH2), 'month 2', 'site', 'ar', 'v15', 'Sign up'),
  { ...metaAd(campaignName('contact', 'retarget', MONTH2), 'month 2', 'trial', 'ar', 'img', 'Send WhatsApp message', 'retarget'), name: 'trial-img-ctwa_4x5_v1' },
  // Phase 10 (S7): «التعلّم» → /p/learning-video — inside the leads campaigns' shares (no new budget line): the picture
  // from weeks 3–4, the video and the English picture in month 2
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'learn', 'ar', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'owners', MONTH2), 'month 2', 'learn', 'ar', 'v15', 'Sign up'),
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'learn', 'en', 'img', 'Sign up'),
  // Phase 11 (K): the new creatives, the pool of month 2's «one new creative a week» (inside the same shares, no new
  // budget line): the portal's and the new concepts' videos and pictures, each to its feature page; the montage to /
  ...(['portal', 'marks', 'chat', 'allinone'] as const).map((c) => metaAd(campaignName('leads', 'owners', MONTH2), 'month 2', c, 'ar', 'v15', 'Sign up')),
  ...(['groups', 'team'] as const).map((c) => metaAd(campaignName('leads', 'owners', MONTH2), 'month 2', c, 'ar', 'img', 'Sign up')),
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'allinone', 'en', 'v15', 'Sign up'),
  // 2026-10-29: «الكتب والمذكرات» → /p/books, in the leads campaign that runs now (§13.5: the image and the video ad), the
  // English picture with month 2's English test (inside the same shares, no new budget line)
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'books', 'ar', 'v15', 'Sign up'),
  metaAd(campaignName('leads', 'owners'), 'weeks 3-4', 'books', 'ar', 'img', 'Sign up'),
  metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', 'books', 'en', 'img', 'Sign up'),
  // 2026-10-29: «الحسابات», «مسح بالكاميرا», «ابدأ مركزك خطوة بخطوة» — as books: the video and the image ad in the leads
  // campaign that runs now (§13.6), the English picture with month 2's English test (inside the same shares)
  ...(['accounting', 'camera', 'start'] as const).flatMap((c) => [
    metaAd(campaignName('leads', 'owners'), 'weeks 3-4', c, 'ar', 'v15', 'Sign up'),
    metaAd(campaignName('leads', 'owners'), 'weeks 3-4', c, 'ar', 'img', 'Sign up'),
    metaAd(campaignName('leads', 'owners-en', MONTH2), 'month 2', c, 'en', 'img', 'Sign up'),
  ]),
];

/**
 * The live Meta ads' copy (docs/CAMPAIGNS.md §13.2–13.3: one video ad and one image ad per concept): text 1 = the video
 * ad's primary text (the center's angle), text 2 = the image ad's (the tutor's angle), each with its headline and
 * description. check.ts lints them with every visible text; docs.ts prints them into §13.5 (gen:meta-live-books).
 */
export interface MetaLiveCopy { text1: string; headline1: string; description1: string; text2: string; headline2: string; description2: string }

export const META_LIVE_COPY: Partial<Record<ConceptId, Record<Lang, MetaLiveCopy>>> = {
  books: {
    ar: {
      text1: 'هل تُباع كتب المركز ومذكراته من دفتر، ولا تعرف كم بقي منها في المخزن؟\n\n«الكتب والمذكرات» في ECMS Pro:\n✔ أصناف برموزها الشريطية، وملصقات تطبعها بنفسك\n✔ البيع من شاشة الاستقبال بمسح بطاقة الطالب\n✔ نسخة مجانية لكل طالب مشترك، مرة واحدة فقط\n✔ «بيع سريع» لمن يشتري من خارج المركز\n✔ استلام البضاعة والجرد وتقارير المخزون والمبيعات\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline1: 'الكتب والمذكرات من شاشة الاستقبال',
      description1: 'تجربة مجانية 14 يومًا',
      text2: 'مدرس دروس خصوصية ولديك مذكرات لطلابك؟\n\nسجّل مذكراتك وكتبك، وسلّم كل طالب مشترك نسخته المجانية مرة واحدة، وبِع الباقي بإيصال، واعرف المتبقي في المخزن في أي وقت.\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline2: 'مذكراتك ونسخها المجانية في نظام واحد',
      description2: 'دون بيانات دفع',
    },
    en: {
      text1: 'Are your center’s books and handouts sold from a notebook, with no idea how many are left?\n\n“Books and handouts” in ECMS Pro:\n✔ Items with their barcodes, and labels you print yourself\n✔ Sales at the reception screen with a card scan\n✔ One free copy for every enrolled student, once\n✔ A quick sale for buyers from outside the center\n✔ Goods receipts, stock counts, and stock and sales reports\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline1: 'Books and handouts at your front desk',
      description1: '14-day free trial',
      text2: 'A private tutor with handouts for your students?\n\nRecord your handouts and books, give every enrolled student their free copy once, sell the rest with a receipt, and know what is left in stock at any time.\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline2: 'Handouts and free copies in one place',
      description2: 'No payment details',
    },
  },
  // 2026-10-29 (§13.6): the three new concepts, the same pattern
  accounting: {
    ar: {
      text1: 'هل تعرف كم في صندوق الاستقبال الآن، وكم صرف مركزك هذا الشهر، وكم ربح؟\n\n«الحسابات» في ECMS Pro:\n✔ كل عملية تُسجَّل قيدًا مزدوجًا تلقائيًا\n✔ «وردية الصندوق» في شاشة الاستقبال: رصيد البداية، ثم النقدية المتوقعة والمعدودة والفرق\n✔ «إيرادات ومصروفات أخرى» من الاستقبال، بإذن مطبوع لكل عملية\n✔ حد يومي لمصروفات كل كاشير، وما يتجاوزه ينتظر الاعتماد\n✔ الخزائن والتحويلات، و«ميزان المراجعة» و«دفتر الأستاذ» و«قائمة الدخل»\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline1: 'حسابات مركزك تُسجَّل تلقائيًا',
      description1: 'تجربة مجانية 14 يومًا',
      text2: 'صاحب مركز وتريد أن تعرف صافي ربحك كل شهر؟\n\nكل تحصيل ومصروف في مركزك يُسجَّل في الدفاتر تلقائيًا، فترى «قائمة الدخل» وصافي الربح مقارنةً بالشهر السابق، وتجد على الصفحة الرئيسية صافي ربح الشهر والنقدية في الخزائن.\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline2: 'صافي ربح مركزك أمامك كل شهر',
      description2: 'دون بيانات دفع',
    },
    en: {
      text1: 'Do you know what is in your front-desk drawer now, what your center spent this month and what it earned?\n\n“Finance” in ECMS Pro:\n✔ Every operation posted automatically as a double-entry journal entry\n✔ The cash shift at the reception screen: opening float, expected and counted cash, the difference\n✔ “Other income and expenses” at the front desk, each with a printed voucher\n✔ A daily expense limit per cashier; anything over it waits for approval\n✔ Treasuries, transfers, the trial balance, the account ledger and the income statement\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline1: 'Your center’s accounts, posted for you',
      description1: '14-day free trial',
      text2: 'You run a center and want to know your net profit every month?\n\nEvery payment and expense at your center is posted to the ledger automatically, so you see the income statement and the net profit against the previous month, and the home page shows this month’s net profit and the cash in the treasuries.\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline2: 'Your center’s net profit, every month',
      description2: 'No payment details',
    },
  },
  camera: {
    ar: {
      text1: 'لا يوجد قارئ رموز في استقبال مركزك؟\n\n«مسح بالكاميرا» في شاشة الاستقبال في ECMS Pro:\n✔ امسح بطاقة الطالب، رمز QR أو الرمز الشريطي، بكاميرا جهازك\n✔ بالهاتف أو الجهاز اللوحي أو كاميرا الكمبيوتر المحمول\n✔ ورموز الكتب الشريطية في تبويب «الكتب»\n✔ تبديل الكاميرا، وتشغيل الكشاف في الأجهزة التي بها كشاف\n✔ على الرابط الآمن، في أحدث إصدار من Chrome أو Safari\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline1: 'امسح بطاقة الطالب بكاميرا جهازك',
      description1: 'تجربة مجانية 14 يومًا',
      text2: 'مدرس دروس خصوصية وليس لديك قارئ رموز؟\n\nافتح شاشة الاستقبال على هاتفك، واضغط «مسح بالكاميرا»، ووجّه الكاميرا إلى بطاقة الطالب، فتظهر بطاقته لتحصّل أو تسجّل حضوره.\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline2: 'شاشة الاستقبال على هاتفك دون قارئ',
      description2: 'دون بيانات دفع',
    },
    en: {
      text1: 'No scanner at your center’s front desk?\n\n“Scan with camera” on the reception screen of ECMS Pro:\n✔ Scan the student’s card, its QR code or its barcode, with your device’s camera\n✔ On a phone, a tablet or a laptop’s webcam\n✔ And book barcodes in the “Books” tab\n✔ Switch cameras, and turn the torch on where the device has one\n✔ Over the secure link, in a current Chrome or Safari\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline1: 'Scan student cards with your camera',
      description1: '14-day free trial',
      text2: 'A private tutor with no scanner?\n\nOpen the reception screen on your phone, press “Scan with camera” and point the camera at the student’s card: their card opens, so you can collect or check them in.\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline2: 'The front desk on your phone, no scanner',
      description2: 'No payment details',
    },
  },
  start: {
    ar: {
      text1: 'تبدأ مع نظام جديد ولا تعرف من أين تبدأ؟\n\nفي ECMS Pro يرشدك النظام بنفسه:\n✔ «الجولة الترحيبية» عند أول دخول\n✔ جولة قصيرة في كل شاشة أول مرة تفتحها، بحسب صلاحيات كل مستخدم وبلغته\n✔ «ابدأ مركزك خطوة بخطوة»: سبع خطوات على الصفحة الرئيسية، لكل خطوة زر يفتح شاشتها\n✔ «أرني كيف» بجوار كل خطوة: جولة ترشدك وأنت تنفذها بنفسك\n✔ زر «؟» يعيد أي جولة ويفتح دليل الشاشة\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline1: 'ابدأ مركزك خطوة بخطوة',
      description1: 'تجربة مجانية 14 يومًا',
      text2: 'مدرس دروس خصوصية وتريد أن تبدأ بنظام لمجموعاتك؟\n\nتجد على الصفحة الرئيسية سبع خطوات: شعار مركزك، وأول مدرس، وأول مجموعة وحصصها، وطلابك، وبطاقاتهم، وأول حضور، وأول دفعة. وبجوار كل خطوة «أرني كيف» ترشدك وأنت تنفذها، ويُحدَّث التقدم تلقائيًا.\n\nجرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
      headline2: 'نظام يرشدك وأنت تجهّز مركزك',
      description2: 'دون بيانات دفع',
    },
    en: {
      text1: 'Starting with a new system and not sure where to begin?\n\nIn ECMS Pro the system guides you itself:\n✔ The “Welcome tour” at your first sign-in\n✔ A short tour of each screen the first time you open it, by each user’s permissions and language\n✔ “Set up your center step by step”: seven steps on the home page, each with a button to its screen\n✔ “Show me how” beside each step: a tour that guides you while you do it yourself\n✔ The “?” button replays any tour and opens the screen’s guide\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline1: 'Set up your center step by step',
      description1: '14-day free trial',
      text2: 'A private tutor ready to run your groups on a system?\n\nYour home page lists seven steps: your center’s logo, your first teacher, your first group and its sessions, your students, their cards, the first attendance and the first payment. “Show me how” beside each step guides you while you do it, and the progress updates on its own.\n\nTry ECMS Pro free for 14 days, no payment details.',
      headline2: 'A system that guides your setup',
      description2: 'No payment details',
    },
  },
};

/* ------------------------------------------------------------------------------------------------ TikTok */

export const TIKTOK_TEXT: Partial<Record<ConceptId, Partial<Record<Lang, string>>>> = {
  wa: { ar: 'رسائل الغياب لأولياء الأمور من رقم مركزك، بحالة التسليم والقراءة. جرّبه مجانًا 14 يومًا.', en: 'Absence messages to parents from your center’s number, with read ticks. Free for 14 days.' },
  attend: { ar: 'الحضور بمسح بطاقة الطالب وجهاز حضور ذاتي عند الباب. جرّب ECMS Pro مجانًا 14 يومًا.' },
  fees: { ar: 'امسح البطاقة وحصّل واطبع الإيصال من شاشة واحدة. جرّب ECMS Pro مجانًا 14 يومًا.' },
  site: { ar: 'موقع لمركزك تحرره بنفسك، مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا.' },
  trial: { ar: 'مركزك التعليمي في نظام واحد: الحضور والتحصيل والدرجات وواتساب. 14 يومًا مجانًا.', en: 'Attendance, fees, marks and WhatsApp in one system. Try ECMS Pro free for 14 days.' },
  learn: { ar: 'فيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومقررات واختبارات في بوابة مركزك. جرّبها 14 يومًا مجانًا.' },
  // Phase 11 (K)
  portal: { ar: 'بوابة لأولياء الأمور برقم المحمول: الحضور والدرجات والمواعيد. جرّبها 14 يومًا مجانًا.' },
  marks: { ar: 'التسميع والواجب في كشف الحصة، ورابط نتائج لكل طالب عبر واتساب. جرّب ECMS Pro مجانًا 14 يومًا.' },
  groups: { ar: 'مواعيد أسبوعية لكل مجموعة، فتُنشأ الحصص تلقائيًا. جرّب ECMS Pro مجانًا 14 يومًا.' },
  team: { ar: 'أدوار وصلاحيات لكل شاشة، واستيراد طلابك من إكسل. جرّب ECMS Pro مجانًا 14 يومًا.' },
  chat: { ar: 'ردود أولياء الأمور في صندوق واحد، ويرد فريقك برقم المركز. جرّب ECMS Pro مجانًا 14 يومًا.' },
  allinone: { ar: 'الحضور والتحصيل والدرجات وواتساب والموقع والبوابة في نظام واحد. 14 يومًا مجانًا.', en: 'Attendance, fees, marks, WhatsApp, a website and a portal in one system. 14 days free.' },
};

export interface TikTokAd { name: string; campaign: string; phase: MetaAd['phase']; concept: ConceptId; lang: Lang; kind: Kind; text: string; cta: 'Learn more' | 'Sign up'; asset: string }

export const TIKTOK_ADS: TikTokAd[] = [
  ...(['wa', 'fees', 'attend', 'trial'] as const).map((c): TikTokAd => ({
    name: adName(c, 'v15', 'ar').replace('_1x1_', '_9x16_'), campaign: campaignName('traffic', 'owners'), phase: 'weeks 3-4', concept: c, lang: 'ar', kind: 'v15',
    text: TIKTOK_TEXT[c]!.ar!, cta: 'Learn more', asset: `${fileBase(c)}_ar_1080x1920_15s.mp4`,
  })),
  ...(['wa', 'site', 'trial', 'learn'] as const).map((c): TikTokAd => ({
    name: adName(c, 'v30', 'ar'), campaign: campaignName('traffic', 'owners', MONTH2), phase: 'month 2', concept: c, lang: 'ar', kind: 'v30',
    text: TIKTOK_TEXT[c]!.ar!, cta: 'Learn more', asset: `${fileBase(c)}_ar_1080x1920_30s.mp4`,
  })),
  // Phase 11 (K): the montage's 30 s cut and the portal's 15 s cut join month 2
  {
    name: adName('allinone', 'v30', 'ar'), campaign: campaignName('traffic', 'owners', MONTH2), phase: 'month 2', concept: 'allinone', lang: 'ar', kind: 'v30',
    text: TIKTOK_TEXT.allinone!.ar!, cta: 'Learn more', asset: `${fileBase('allinone')}_ar_1080x1920_30s.mp4`,
  },
  {
    name: adName('portal', 'v15', 'ar').replace('_1x1_', '_9x16_'), campaign: campaignName('traffic', 'owners', MONTH2), phase: 'month 2', concept: 'portal', lang: 'ar', kind: 'v15',
    text: TIKTOK_TEXT.portal!.ar!, cta: 'Learn more', asset: `${fileBase('portal')}_ar_1080x1920_15s.mp4`,
  },
  // the English pair, only if Meta's English test (month 2) brought leads
  ...(['wa', 'trial'] as const).map((c): TikTokAd => ({
    name: adName(c, 'v15', 'en').replace('_1x1_', '_9x16_'), campaign: campaignName('traffic', 'owners-en', MONTH2), phase: 'month 2', concept: c, lang: 'en', kind: 'v15',
    text: TIKTOK_TEXT[c]!.en!, cta: 'Learn more', asset: `${fileBase(c)}_en_1080x1920_15s.mp4`,
  })),
];

/* ------------------------------------------------------------------------------------------------ Google Search */

export interface AdGroup {
  id: string;                 // rsa-<id>
  lang: Lang;
  intent: string;
  path: string;               // the landing path
  paths: [string, string];    // display path 1 / 2 (≤ 15 each)
  headlines: string[];        // 15 × ≤ 30
  descriptions: string[];     // 4 × ≤ 90
}

export const RSA_LIMITS = { headlines: 15, headline: 30, descriptions: 4, description: 90, path: 15 } as const;

export const AD_GROUPS: AdGroup[] = [
  {
    id: 'software', lang: 'ar', intent: 'software for running a center (generic, high intent)', path: '/', paths: ['إدارة-المراكز', 'التعليمية'],
    headlines: [
      'برنامج إدارة المراكز التعليمية', 'نظام متكامل لإدارة مركزك', 'جرّب ECMS Pro مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'الحضور والتحصيل في نظام واحد',
      'رسائل واتساب من رقم مركزك', 'إيصال حراري برمز QR', 'بوابة لأولياء الأمور', 'موقع لمركزك مشمول في الباقة', `${PRICE.basic.month} ج.م شهريًا شاملة الضريبة`,
      'يعمل على الكمبيوتر والهاتف', 'بالعربية والإنجليزية', 'قاعدة بيانات مستقلة لكل مركز', 'المدرس لا يرى المبالغ', 'استورد طلابك من ملف إكسل',
    ],
    descriptions: [
      'سجّل الحضور بمسح البطاقة، وحصّل الرسوم واطبع الإيصال، وأرسل الغياب لأولياء الأمور.',
      `الباقة الأساسية: ${PRICE.basic.month} ج.م شهريًا أو ${PRICE.basic.year} ج.م سنويًا، شاملة الضريبة.`,
      'تجربة مجانية 14 يومًا بكل المزايا، دون بيانات دفع. يعمل في المتصفح دون تثبيت.',
      'رسائل واتساب من رقم مركزك، وموقع للمركز، وبوابة لأولياء الأمور، كلها في الباقة.',
    ],
  },
  {
    id: 'attendance', lang: 'ar', intent: 'attendance software, cards, barcode / QR', path: '/p/attendance-reception', paths: ['الحضور', 'بطاقة-الطالب'],
    headlines: [
      'برنامج الحضور والغياب للمراكز', 'الحضور بمسح بطاقة الطالب', 'جهاز حضور ذاتي عند الباب', 'بطاقات طلاب برمز QR', 'بطاقات برمز شريطي وشعارك',
      'كشف حضور لكل حصة', 'حاضر ومتأخر وبعذر وغائب', 'رسالة الغياب لولي الأمر', 'من رقم مركزك على واتساب', 'جرّب مجانًا 14 يومًا',
      'دون بيانات دفع للبدء', 'يعمل على الكمبيوتر والهاتف', 'شاشة استقبال للتحصيل والحضور', 'حضور طالب من مجموعة أخرى', 'الحضور والدرجات في كشف واحد',
    ],
    descriptions: [
      'كشف لكل حصة بأربع حالات، ومسح بطاقة الطالب، وجهاز حضور ذاتي يسجّل الطالب عند الباب.',
      'اطبع بطاقات الطلاب بشعار مركزك ورمز QR ورمز شريطي، على ورق A4 أو طابعة بطاقات.',
      'تصل رسالة الغياب إلى ولي الأمر من رقم مركزك، وتظهر حالة التسليم والقراءة.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'fees', lang: 'ar', intent: 'fees, receipts, installments, accounts', path: '/p/fees-receipts', paths: ['الرسوم', 'الإيصالات'],
    headlines: [
      'برنامج حسابات مركزك التعليمي', 'تحصيل الرسوم وطباعة الإيصال', 'إيصال حراري برمز QR', 'شاشة استقبال بلوحة أرقام', 'شهري أو بالحصة أو بالتقسيط',
      'المتأخرات أمامك دائمًا', 'الرصيد يُخصم تلقائيًا', 'إيصال استرداد مرقّم', 'ملخص اليوم لكل موظف', 'المدرس لا يرى المبالغ',
      'رسالة المستحقات لولي الأمر', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'النقد وفودافون كاش وإنستاباي', 'صدّر المدفوعات إلى إكسل',
    ],
    descriptions: [
      'امسح بطاقة الطالب فيظهر المستحق، ثم حصّل واطبع إيصالًا حراريًا مرقّمًا برمز QR.',
      'خطة دفع لكل طالب: شهري أو بالحصة أو الدورة كاملة أو تقسيط، والمتأخرات محسوبة دائمًا.',
      'رسائل المستحقات لأولياء الأمور بضغطة من رقم مركزك، ويُسجَّل كل ما أُرسل.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'whatsapp', lang: 'ar', intent: 'WhatsApp messages to parents', path: '/p/whatsapp-messages', paths: ['رسائل-واتساب', 'أولياء-الأمور'],
    headlines: [
      'رسائل واتساب لأولياء الأمور', 'من رقم مركزك على واتساب', 'رسالة الغياب بضغطة واحدة', 'تم التسليم، تمت القراءة', 'رسائل المستحقات والدرجات',
      'إرسال تلقائي بعد حفظ الكشف', 'الردود في صندوق واحد', 'محادثات واتساب لفريقك', 'لا نضيف رسومًا على الرسائل', 'واتساب للأعمال مشمول',
      'نتائج الاختبارات لولي الأمر', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'بوابة لأولياء الأمور', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'اربط رقم مركزك على واتساب للأعمال، فتُرسل رسائل الغياب والمستحقات والدرجات بضغطة.',
      'تظهر حالة كل رسالة: تم الإرسال، ثم تم التسليم، ثم تمت القراءة. وتصل الردود إلى النظام.',
      'حسابك لدى Meta باسم مركزك، ولا يضيف ECMS Pro أي رسوم على الرسائل.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'website', lang: 'ar', intent: 'a website for a center or a teacher', path: '/p/center-website', paths: ['موقع-المركز', 'تصميمات'],
    headlines: [
      'موقع لمركزك التعليمي', 'موقع تحرره بنفسك', 'أربعة تصميمات جاهزة', 'المجموعات ومواعيدها', 'نموذج تسجيل يصل إليك',
      'بالعربية والإنجليزية', 'على نطاقك الخاص', 'مشمول في الباقة', 'مواعيد تتحدث تلقائيًا', 'صفحات المدرسين والمجموعات',
      'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'ومعه نظام لإدارة مركزك', 'طلبات الالتحاق في مكان واحد', 'انشر التعديلات بضغطة',
    ],
    descriptions: [
      'أنشئ موقعًا لمركزك من بياناته: المجموعات ومواعيدها والمدرسون ونموذج تسجيل.',
      'أربعة تصميمات جاهزة تعدّل ألوانها وخطها، بالعربية والإنجليزية، على نطاقك الخاص.',
      'تصل إليك طلبات الالتحاق بحالتها، وتفتح منها نموذج الطالب ببياناته بضغطة.',
      'الموقع مشمول في الباقة. جرّب ECMS Pro مجانًا 14 يومًا، دون بيانات دفع.',
    ],
  },
  {
    id: 'pricing', lang: 'ar', intent: 'price of center software', path: '/pricing', paths: ['الأسعار', 'الباقة'],
    headlines: [
      'أسعار برنامج إدارة المراكز', 'باقتان بسعر ثابت لكل مركز', `${PRICE.basic.month} ج.م شهريًا`, `${PRICE.basic.year} ج.م سنويًا`, 'الأسعار شاملة الضريبة',
      'الاشتراك السنوي بسعر 10 أشهر', 'لا رسوم على عدد الطلاب', 'تجربة مجانية 14 يومًا', 'دون بيانات دفع للبدء', 'ادفع بالبطاقة أو في فوري',
      'فاتورة بكل دفعة', 'لا نخصم أي مبلغ تلقائيًا', 'الحضور والتحصيل وواتساب', 'موقع وبوابة لأولياء الأمور', `باقة التعلّم ${PRICE.learning.month} ج.م شهريًا`,
    ],
    descriptions: [
      `الباقة الأساسية ${PRICE.basic.month} ج.م شهريًا، وباقة التعلّم ${PRICE.learning.month} ج.م شهريًا، شاملتان الضريبة.`,
      'لا رسوم على عدد الطلاب. واتساب للأعمال والموقع والبوابة مشمولة في الباقتين.',
      'ادفع بالبطاقة البنكية أو المحفظة الإلكترونية أو في منافذ فوري، وتصلك فاتورة بكل دفعة.',
      'ابدأ بتجربة مجانية 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'brand', lang: 'ar', intent: 'brand searches', path: '/', paths: ['ECMS-Pro', ''],
    headlines: [
      'ECMS Pro', 'ECMS Pro لإدارة المراكز', 'نظام إدارة المراكز التعليمية', 'جرّب ECMS Pro مجانًا 14 يومًا', 'دون بيانات دفع للبدء',
      'الحضور والتحصيل والدرجات', 'رسائل واتساب من رقم مركزك', 'بوابة لأولياء الأمور', 'باقتان بسعر ثابت لكل مركز', `${PRICE.basic.month} ج.م شهريًا شاملة الضريبة`,
      'بالعربية والإنجليزية', 'يعمل على الكمبيوتر والهاتف', 'قاعدة بيانات مستقلة لكل مركز', 'احجز عرضًا توضيحيًا', 'موقع لمركزك مشمول في الباقة',
    ],
    descriptions: [
      'ECMS Pro: الحضور بمسح البطاقة، والتحصيل وطباعة الإيصال، ورسائل واتساب من رقم مركزك.',
      `الباقة الأساسية: ${PRICE.basic.month} ج.م شهريًا أو ${PRICE.basic.year} ج.م سنويًا، شاملة الضريبة.`,
      'تجربة مجانية 14 يومًا بكل المزايا، دون بيانات دفع. يعمل في المتصفح دون تثبيت.',
      'موقع للمركز وبوابة لأولياء الأمور ومحادثات واتساب، كلها مشمولة في الباقة.',
    ],
  },
  // Phase 11 (K): three more intents, each to its feature page (pages.ts reads the seed: groups lands on the
  // features overview until W1's /features/groups-schedules exists)
  {
    id: 'marks', lang: 'ar', intent: 'marks, exam results, results for parents', path: featureLanding('marks'), paths: ['الدرجات', 'النتائج'],
    headlines: [
      'برنامج درجات الطلاب', 'التسميع والواجب في الكشف', 'رابط نتائج لكل طالب', 'نتائج الاختبارات لولي الأمر', 'تنشر النتائج متى أردت',
      'تقدير تلقائي لكل درجة', 'اختبار واحد لمجموعات المدرس', 'الدرجات عبر واتساب', 'من رقم مركزك على واتساب', 'الحضور والدرجات في كشف واحد',
      'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'يعمل على الكمبيوتر والهاتف', 'المساعد يرصد الدرجات', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'سجّل التسميع والواجب في كشف الحصة، بدرجة عظمى تحددها وتقدير تلقائي لكل طالب.',
      'أنشئ الاختبار مرة واحدة لمجموعات المدرس، وارصد درجاته، ثم انشر النتائج متى أردت.',
      'رابط نتائج خاص لكل طالب يصل إلى ولي الأمر عبر واتساب، ويفتح دون تسجيل دخول.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'groups', lang: 'ar', intent: 'group schedules, timetables, sessions', path: featureLanding('groups-schedules'), paths: ['المجموعات', 'المواعيد'],
    headlines: [
      'برنامج مواعيد المجموعات', 'جدول الحصص لمركزك', 'مواعيد أسبوعية لكل مجموعة', 'الحصص تُنشأ تلقائيًا', 'تنبيه عند تداخل المواعيد',
      'المدرسون والمواد والقاعات', 'تسجيل الطلاب في المجموعات', 'قائمة انتظار عند الاكتمال', 'حصص اليوم في كشف الحضور', 'خطة دفع لكل مجموعة',
      'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'يعمل على الكمبيوتر والهاتف', 'بالعربية والإنجليزية', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'أنشئ المجموعة بمادتها ومدرسها وصفها، وأضف مواعيدها الأسبوعية، فتُنشأ حصصها تلقائيًا.',
      'تظهر حصص اليوم في كشف الحضور وعلى الرئيسية، وينبّهك النظام إن تداخل موعدان.',
      'المدرسون والمواد والصفوف والقاعات في البيانات الأساسية، وخطة دفع لكل مجموعة.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'chat', lang: 'ar', intent: 'a shared WhatsApp inbox for a team', path: featureLanding('whatsapp-chat'), paths: ['محادثات-واتساب', 'الفريق'],
    headlines: [
      'محادثات واتساب لفريق مركزك', 'كل الردود في صندوق واحد', 'يرد فريقك برقم المركز', 'دون هواتف شخصية', 'أسند المحادثة إلى زميل',
      'الطالب المرتبط بكل رقم', 'صور ومستندات ورسائل صوتية', 'لا تظهر للمدرسين', 'واتساب للأعمال مشمول', 'المحادثات مشمولة في الباقة',
      'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'من رقم مركزك على واتساب', 'غير المقروءة والمسندة إليك', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'ردود أولياء الأمور والطلاب على رقم مركزك تصل إلى صندوق واحد داخل النظام.',
      'أسند المحادثة إلى زميل، وأغلقها بعد إنهائها، وتعرّف على الطالب المرتبط بكل رقم.',
      'تظهر المحادثات لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين أبدًا.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  // 2026-10-29: «الكتب والمذكرات» → /p/books (phase 1's claims only)
  {
    id: 'books', lang: 'ar', intent: 'books and handouts: stock, sales and free copies', path: '/p/books', paths: ['الكتب', 'المذكرات'],
    headlines: [
      'برنامج مخزن الكتب والمذكرات', 'بيع الكتب من شاشة الاستقبال', 'نسخة مجانية لكل طالب مشترك', 'أصناف برموزها الشريطية', 'ملصقات تطبعها بنفسك',
      'استلام البضاعة والجرد', 'تقارير المخزون والمبيعات', 'بيع سريع لمن يشتري من الخارج', 'ثمن الكتب لا يختلط بالمستحقات', 'طلبات مسبقة للكتب الناقصة',
      'المرتجعات تعود إلى المخزن', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', '«كتبي» في بوابة ولي الأمر', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'سجّل كتبك ومذكراتك برموزها الشريطية، واطبع ملصقاتها، واستلمها في المخزن بتكلفتها.',
      'امسح بطاقة الطالب فتظهر نسخه المجانية، ثم بِع الكتب بإيصال من شاشة الاستقبال.',
      'تقارير المخزون وقيمته والمبيعات والنسخ المجانية لكل مجموعة، والجرد والمرتجعات.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  // 2026-10-29: «الحسابات» → /p/accounting, «مسح بالكاميرا» → /features/reception, «ابدأ مركزك خطوة بخطوة» → /features/dashboard
  {
    id: 'accounting', lang: 'ar', intent: 'accounting for a center: cash shifts, expenses, financial reports', path: '/p/accounting', paths: ['الحسابات', 'الخزينة'],
    headlines: [
      'برنامج حسابات مراكز تعليمية', 'حسابات مركزك تُسجَّل تلقائيًا', 'قيد مزدوج لكل عملية', 'وردية الصندوق في الاستقبال', 'المتوقع والمعدود والفرق',
      'حد يومي لمصروفات كل كاشير', 'ما يتجاوز الحد ينتظر اعتمادك', 'إيرادات ومصروفات أخرى', 'إذن صرف وإذن قبض مطبوعان', 'الخزائن والتحويلات بينها',
      'ميزان المراجعة ودفتر الأستاذ', 'قائمة الدخل وصافي الربح', 'تقرير النقدية اليومي', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء',
    ],
    descriptions: [
      'كل تحصيل ومصروف واسترداد يُسجَّل قيدًا مزدوجًا تلقائيًا، وشجرة حسابات جاهزة لمركزك.',
      'افتح وردية الصندوق برصيد البداية، وأغلقها بعدّ النقدية: المتوقع والمعدود والفرق.',
      'ميزان المراجعة ودفتر الأستاذ ودفتر النقدية وقائمة الدخل، مع التصدير إلى إكسل.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'camera', lang: 'ar', intent: 'scanning student cards and book barcodes with a phone camera', path: featureLanding('reception'), paths: ['الاستقبال', 'الكاميرا'],
    headlines: [
      'مسح بالكاميرا دون قارئ', 'امسح بطاقة الطالب بالهاتف', 'كاميرا الهاتف بدلًا من القارئ', 'رمز QR والرمز الشريطي', 'رموز الكتب الشريطية أيضًا',
      'الهاتف أو الجهاز اللوحي', 'كاميرا الكمبيوتر المحمول', 'تبديل الكاميرا والكشاف', 'شاشة الاستقبال على هاتفك', 'التحصيل والحضور بعد المسح',
      'إيصال حراري برمز QR', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'يعمل في المتصفح دون تثبيت', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'اضغط «مسح بالكاميرا» في شاشة الاستقبال، ووجّه كاميرا جهازك إلى بطاقة الطالب.',
      'تقرأ الكاميرا رمز QR والرمز الشريطي للبطاقة، ورموز الكتب الشريطية في تبويب «الكتب».',
      'بالهاتف أو الجهاز اللوحي أو الكمبيوتر المحمول، مع تبديل الكاميرا وتشغيل الكشاف.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'start', lang: 'ar', intent: 'an easy system to start a center with (guided tours, the start checklist)', path: featureLanding('dashboard'), paths: ['ابدأ-مركزك', 'خطوة-بخطوة'],
    headlines: [
      'ابدأ مركزك خطوة بخطوة', 'سبع خطوات لتجهيز مركزك', '«أرني كيف» بجوار كل خطوة', 'جولة إرشادية في كل شاشة', 'الجولة الترحيبية عند أول دخول',
      'جولة بلغة كل مستخدم', 'جولة بحسب صلاحيات المستخدم', 'زر «؟» يعيد أي جولة', 'التقدم يُحدَّث تلقائيًا', 'دليل لكل شاشة',
      'جولات في بوابة أولياء الأمور', 'جرّب مجانًا 14 يومًا', 'دون بيانات دفع للبدء', 'بالعربية والإنجليزية', 'نظام إدارة مراكز تعليمية',
    ],
    descriptions: [
      'سبع خطوات على الصفحة الرئيسية، لكل خطوة زر يفتح شاشتها، والتقدم يُحدَّث تلقائيًا.',
      '«أرني كيف» بجوار كل خطوة: جولة ترشدك وأنت تنفذها بنفسك على بيانات مركزك.',
      'الجولة الترحيبية عند أول دخول، وجولة قصيرة في كل شاشة أول مرة يفتحها المستخدم.',
      'جرّب ECMS Pro مجانًا 14 يومًا بكل المزايا، دون بيانات دفع.',
    ],
  },
  {
    id: 'en-software', lang: 'en', intent: 'English searches for center software', path: '/en', paths: ['center-software', 'free-trial'],
    headlines: [
      'Education Center Software', 'Tuition Center Management', 'Try ECMS Pro Free for 14 Days', 'No Payment Details to Start', 'Attendance With a Card Scan',
      'Thermal Receipts With QR', 'WhatsApp From Your Own Number', 'A Portal for Parents', 'A Website for Your Center', `EGP ${PRICE.basic.month} a Month, VAT Incl.`,
      'Arabic and English', 'Runs in Your Browser', 'Two Plans, Flat Prices', 'Teachers Never See the Money', 'Import Students From Excel',
    ],
    descriptions: [
      'Take attendance with a card scan, collect fees, print receipts and message parents.',
      `The Basic plan: EGP ${PRICE.basic.month} a month or EGP ${PRICE.basic.year} a year, VAT included.`,
      'Start a 14-day free trial with every feature and no payment details. Nothing to install.',
      'WhatsApp from your center’s number, a center website and a parent portal, all included.',
    ],
  },
];

/** Account-level assets for the Search campaign (sitelinks ≤ 25 + 2 × 35; callouts ≤ 25; snippet values ≤ 25). */
export const GOOGLE_ASSETS: { kind: 'sitelink' | 'callout' | 'snippet' | 'price' | 'business name'; lang: Lang; text: string; line1?: string; line2?: string; path?: string; limit: number }[] = [
  { kind: 'sitelink', lang: 'ar', text: 'الأسعار', line1: 'باقتان بسعر ثابت لكل مركز', line2: 'شاملة الضريبة', path: '/pricing', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'رسائل واتساب', line1: 'من رقم مركزك بضغطة واحدة', line2: 'بحالة التسليم والقراءة', path: '/p/whatsapp-messages', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'الحضور والاستقبال', line1: 'بمسح بطاقة الطالب', line2: 'وجهاز حضور ذاتي عند الباب', path: '/p/attendance-reception', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'الرسوم والإيصالات', line1: 'إيصال حراري برمز QR', line2: 'الأقساط والمتأخرات لكل طالب', path: '/p/fees-receipts', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'موقع المركز', line1: 'أربعة تصميمات جاهزة', line2: 'مشمول في الباقة', path: '/p/center-website', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'الكتب والمذكرات', line1: 'البيع والنسخ المجانية', line2: 'من شاشة الاستقبال', path: '/p/books', limit: 25 },
  // 2026-10-29
  { kind: 'sitelink', lang: 'ar', text: 'الحسابات', line1: 'وردية الصندوق والمصروفات', line2: 'وقائمة الدخل في أي وقت', path: '/p/accounting', limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'مسح بالكاميرا', line1: 'بطاقة الطالب ورموز الكتب', line2: 'بكاميرا الهاتف دون قارئ', path: featureLanding('reception'), limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'ابدأ مركزك خطوة بخطوة', line1: 'جولة إرشادية في كل شاشة', line2: 'و«أرني كيف» بجوار كل خطوة', path: featureLanding('dashboard'), limit: 25 },
  { kind: 'sitelink', lang: 'ar', text: 'احجز عرضًا توضيحيًا', line1: 'اطلب عرضًا للنظام', line2: 'ويتواصل معك فريقنا', path: '/demo', limit: 25 },
  { kind: 'sitelink', lang: 'en', text: 'Pricing', line1: 'Two plans, flat prices', line2: 'VAT included', path: '/en/pricing', limit: 25 },
  { kind: 'sitelink', lang: 'en', text: 'WhatsApp messages', line1: 'From your center’s number', line2: 'With delivered and read ticks', path: '/en/p/whatsapp-messages', limit: 25 },
  { kind: 'sitelink', lang: 'en', text: 'Attendance and reception', line1: 'With a student card scan', line2: 'And self check-in at the door', path: '/en/p/attendance-reception', limit: 25 },
  { kind: 'sitelink', lang: 'en', text: 'Book a demo', line1: 'Ask for a walkthrough', line2: 'Our team will contact you', path: '/en/demo', limit: 25 },
  ...['تجربة مجانية 14 يومًا', 'دون بيانات دفع', 'بالعربية والإنجليزية', 'يعمل في المتصفح', 'قاعدة بيانات لكل مركز', 'فاتورة بكل دفعة', 'لا رسوم على عدد الطلاب', 'الأسعار شاملة الضريبة']
    .map((text) => ({ kind: 'callout' as const, lang: 'ar' as const, text, limit: 25 })),
  ...['14-day free trial', 'No payment details', 'Arabic and English', 'Runs in the browser', 'A database per center', 'An invoice per payment', 'No per-student fees', 'Prices include VAT']
    .map((text) => ({ kind: 'callout' as const, lang: 'en' as const, text, limit: 25 })),
  ...['الحضور والحضور الذاتي', 'شاشة الاستقبال', 'المدفوعات والأقساط', 'الدرجات والنتائج', 'واتساب للأعمال', 'موقع المركز', 'بوابة أولياء الأمور']
    .map((text) => ({ kind: 'snippet' as const, lang: 'ar' as const, text, line1: 'Service catalog / كتالوج الخدمات', limit: 25 })),
  { kind: 'price', lang: 'ar', text: 'الباقة الأساسية', line1: `${PRICE.basic.month} EGP / month`, line2: 'شاملة الضريبة', path: '/pricing', limit: 25 },
  { kind: 'price', lang: 'ar', text: 'الأساسية سنويًا', line1: `${PRICE.basic.year} EGP / year`, line2: 'شاملة الضريبة', path: '/pricing', limit: 25 },
  { kind: 'price', lang: 'ar', text: 'باقة التعلّم', line1: `${PRICE.learning.month} EGP / month`, line2: 'ومعها التعلّم الإلكتروني', path: '/pricing', limit: 25 },
  { kind: 'business name', lang: 'ar', text: 'ECMS Pro', limit: 25 },
];

export type Match = 'phrase' | 'exact' | 'broad';
export interface Keyword { group: string; text: string; match: Match; colloquial: boolean }

const P = (group: string, text: string, colloquial = false): Keyword => ({ group, text, match: 'phrase', colloquial });
const E = (group: string, text: string, colloquial = false): Keyword => ({ group, text, match: 'exact', colloquial });

export const KEYWORDS: Keyword[] = [
  // software (generic, high intent) — the colloquial words people type
  E('software', 'برنامج سنتر', true), P('software', 'برنامج سنتر', true), P('software', 'برنامج ادارة سنتر', true), P('software', 'برنامج إدارة سنتر', true),
  P('software', 'سيستم سنتر', true), P('software', 'سيستم سناتر', true), P('software', 'برنامج سناتر', true), P('software', 'برنامج سنتر تعليمي', true),
  P('software', 'برنامج ادارة مراكز تعليمية'), P('software', 'برنامج إدارة المراكز التعليمية'), P('software', 'نظام إدارة مركز تعليمي'),
  P('software', 'برنامج سنتر دروس خصوصية', true), P('software', 'برنامج مجموعات دروس خصوصية', true), P('software', 'برنامج للمدرسين الخصوصيين', true),
  P('software', 'برنامج ادارة مجموعات المدرس', true), P('software', 'تطبيق ادارة سنتر', true),
  // attendance
  E('attendance', 'برنامج حضور وغياب'), P('attendance', 'برنامج حضور وغياب'), P('attendance', 'برنامج حضور وغياب الطلاب'), P('attendance', 'برنامج حضور وغياب بالباركود', true),
  P('attendance', 'حضور وغياب بالباركود', true), P('attendance', 'حضور وغياب بالكارنيه', true), P('attendance', 'برنامج حضور وغياب سنتر', true), P('attendance', 'برنامج غياب الطلاب'),
  P('attendance', 'كارنيه طلاب qr', true), P('attendance', 'طباعة كارنيهات الطلاب', true), P('attendance', 'حضور الطلاب بالكارت', true), P('attendance', 'حضور الطلاب qr'),
  // fees
  P('fees', 'برنامج حسابات سنتر', true), P('fees', 'برنامج حسابات سنتر تعليمي', true), P('fees', 'برنامج تحصيل مصاريف الطلاب', true), P('fees', 'برنامج مصاريف السنتر', true),
  P('fees', 'برنامج ايصالات سنتر', true), P('fees', 'برنامج طباعة ايصالات', true), P('fees', 'برنامج اشتراكات الطلاب'), P('fees', 'برنامج اقساط الطلاب', true),
  // whatsapp
  P('whatsapp', 'رسائل واتساب لأولياء الأمور'), P('whatsapp', 'رسايل واتساب لاولياء الامور', true), P('whatsapp', 'ارسال الغياب واتساب', true), P('whatsapp', 'برنامج رسائل واتساب للسنتر', true),
  P('whatsapp', 'ارسال الدرجات لولي الامر', true), P('whatsapp', 'واتساب بيزنس للسنتر', true), P('whatsapp', 'رسائل ولي الامر سنتر', true),
  // website
  P('website', 'عمل موقع لسنتر', true), P('website', 'موقع لسنتر دروس', true), P('website', 'تصميم موقع سنتر تعليمي', true), P('website', 'موقع مركز تعليمي'), P('website', 'عمل موقع لمدرس', true),
  // pricing
  P('pricing', 'سعر برنامج سنتر', true), P('pricing', 'اسعار برامج ادارة السناتر', true), P('pricing', 'برنامج سنتر اشتراك شهري', true), P('pricing', 'سعر سيستم سنتر', true),
  // brand
  E('brand', 'ecms pro'), P('brand', 'ecms pro'), P('brand', 'ecms tadreb'), P('brand', 'ecms tadreb live'),
  // English
  P('en-software', 'education center management software'), P('en-software', 'tuition center software'), P('en-software', 'tuition centre management system'),
  P('en-software', 'coaching center management software'), P('en-software', 'learning center management system'), P('en-software', 'student attendance system qr code'),
  P('en-software', 'student attendance app'), P('en-software', 'center management system egypt'),
  // Phase 11 (K): marks, groups and schedules, the team's WhatsApp inbox
  P('marks', 'برنامج درجات الطلاب'), P('marks', 'برنامج رصد الدرجات'), P('marks', 'برنامج رصد درجات الطلاب'), P('marks', 'برنامج نتائج الطلاب'),
  P('marks', 'برنامج متابعة درجات الطلاب'), P('marks', 'ارسال نتائج الطلاب واتساب', true),
  P('groups', 'برنامج جدول الحصص'), P('groups', 'برنامج مواعيد المجموعات'), P('groups', 'برنامج مواعيد الدروس الخصوصية'), P('groups', 'برنامج تنظيم مجموعات الدروس'),
  P('groups', 'برنامج جدول مواعيد الحصص'),
  // 2026-10-29: «الكتب والمذكرات»
  P('books', 'برنامج مخزن كتب'), P('books', 'برنامج مخزن الكتب والمذكرات'), P('books', 'برنامج بيع الكتب والمذكرات'), P('books', 'برنامج جرد الكتب'),
  P('books', 'برنامج بيع مذكرات سنتر', true), P('books', 'برنامج باركود كتب', true), P('books', 'برنامج تسليم الملازم', true), P('books', 'برنامج مكتبة سنتر', true),
  // 2026-10-29: «الحسابات», «مسح بالكاميرا», «ابدأ مركزك خطوة بخطوة»
  P('accounting', 'برنامج محاسبة مركز تعليمي'), P('accounting', 'برنامج محاسبة للمراكز التعليمية'), P('accounting', 'برنامج حسابات المراكز التعليمية'),
  P('accounting', 'برنامج محاسبة سنتر', true), P('accounting', 'برنامج محاسبة سناتر', true), P('accounting', 'برنامج خزنة سنتر', true),
  P('accounting', 'برنامج ايرادات ومصروفات سنتر', true), P('accounting', 'برنامج وردية كاشير', true),
  P('camera', 'برنامج سنتر بكاميرا الموبايل', true), P('camera', 'برنامج سنتر بدون قارئ باركود', true), P('camera', 'مسح كارنيه الطالب بالموبايل', true),
  P('camera', 'قراءة باركود الكتب بالموبايل', true), P('camera', 'مسح qr الطلاب بالكاميرا', true), P('camera', 'برنامج حضور بكاميرا الموبايل', true),
  P('start', 'برنامج ادارة سنتر سهل', true), P('start', 'برنامج سنتر سهل الاستخدام', true), P('start', 'شرح برنامج ادارة سنتر', true),
  P('start', 'برنامج ادارة مركز تعليمي سهل'), P('start', 'نظام ادارة مراكز تعليمية سهل'), P('start', 'برنامج سنتر للمبتدئين', true),
  P('chat', 'واتساب بيزنس لاكثر من موظف', true), P('chat', 'واتساب لاكثر من مستخدم', true), P('chat', 'واتساب بيزنس متعدد المستخدمين', true), P('chat', 'صندوق وارد واتساب'),
];

/** Campaign-level negative keywords (phrase match): jobs, cracks, «free forever», government schools, courses, results, students looking for a center. */
export const NEGATIVES: { list: string; text: string; match: Match; reason: string }[] = [
  ...['وظائف', 'وظيفة', 'مطلوب', 'شغل', 'مرتب'].map((text) => ({ list: 'jobs', text, match: 'phrase' as const, reason: 'job seekers' })),
  ...['مجاني مدى الحياة', 'مجانا مدى الحياة', 'مجاني بالكامل'].map((text) => ({ list: 'free-forever', text, match: 'phrase' as const, reason: 'want a free-forever tool (the trial is 14 days)' })),
  ...['تحميل كراك', 'كراك', 'تحميل مجاني', 'سيريال', 'تفعيل', 'مهكر', 'apk'].map((text) => ({ list: 'piracy', text, match: 'phrase' as const, reason: 'downloads / cracks: a web system has none' })),
  ...['مدرسة حكومية', 'المدارس الحكومية', 'وزارة التربية والتعليم', 'منصة مدرستي'].map((text) => ({ list: 'schools', text, match: 'phrase' as const, reason: 'government schools and the ministry' })),
  ...['كورسات', 'كورس', 'دورة تدريبية', 'دورات تدريبية', 'جامعة', 'كلية'].map((text) => ({ list: 'learners', text, match: 'phrase' as const, reason: 'people looking for a course, not for software' })),
  ...['نتيجة', 'رقم الجلوس', 'تنسيق', 'جدول امتحانات'].map((text) => ({ list: 'results', text, match: 'phrase' as const, reason: 'exam results and placement' })),
  ...['اقرب سنتر', 'سنتر قريب', 'عنوان سنتر', 'رقم سنتر', 'مواعيد سنتر', 'حجز سنتر'].map((text) => ({ list: 'students', text, match: 'phrase' as const, reason: 'students looking for a center to attend' })),
  ...['شيت اكسل', 'شيت حضور وغياب', 'نموذج حضور وغياب pdf', 'pdf'].map((text) => ({ list: 'templates', text, match: 'phrase' as const, reason: 'free paper / Excel templates' })),
  ...['jobs', 'job', 'salary', 'hiring', 'free download', 'crack', 'cracked', 'torrent', 'course', 'courses', 'university', 'government school', 'excel template', 'free forever']
    .map((text) => ({ list: 'english', text, match: 'phrase' as const, reason: 'off-intent English searches' })),
];

/* ------------------------------------------------------------------------------------------------ audiences */

export interface Audience { id: string; platform: 'meta' | 'tiktok' | 'google'; type: 'core' | 'retargeting' | 'lookalike' | 'exclusion' | 'observation'; name: string; definition: string; start: string; usedBy: string }

export const AUDIENCE_LIST: Audience[] = [
  { id: 'M-A1', platform: 'meta', type: 'core', name: 'Center owners and managers', definition: 'Egypt (start: Cairo, Giza, Alexandria, Qalyubia, Dakahlia, Sharqia, Gharbia, Monufia; widen once delivery is stable); age 25–60; languages Arabic, English; Advantage+ audience ON with suggestions: interests Education, Private tutoring, Teacher, Educational technology, Small business, Entrepreneurship; behaviours Small business owners, Facebook page admins (keep only what the Detailed targeting box offers). Exclude M-X1.', start: 'week 1', usedBy: 'p7_traffic_owners → p7_leads_owners' },
  { id: 'M-A2', platform: 'meta', type: 'core', name: 'Teachers who run groups', definition: 'Egypt; age 24–55; Arabic; interests Teacher, Tutor, Private tutoring, Mathematics, Physics, Chemistry, English as a second language, Education; no Advantage+ expansion for the first 7 days. Exclude M-X1.', start: 'month 2', usedBy: 'p7_leads_teachers' },
  { id: 'M-R1', platform: 'meta', type: 'retargeting', name: 'Site visitors 30 days', definition: 'Website custom audience from the dataset: all visitors (PageView) of ecms.tadreb.live in the last 30 days. Exclude M-X1.', start: 'week 3 (needs ≥ 100 people; Meta shows the size)', usedBy: 'p7_leads_retarget' },
  { id: 'M-R2', platform: 'meta', type: 'retargeting', name: 'Landing and pricing viewers 30 days', definition: 'Website custom audience: event ViewContent (the 5 landing pages, /pricing, the feature pages) in the last 30 days.', start: 'week 3', usedBy: 'p7_leads_retarget' },
  { id: 'M-R3', platform: 'meta', type: 'retargeting', name: 'WhatsApp clickers 60 days', definition: 'Website custom audience: event Contact (a wa.me click on the site) in the last 60 days, plus the engagement audience «people who messaged your business on WhatsApp» (90 days) when Click-to-WhatsApp runs.', start: 'week 3', usedBy: 'p7_leads_retarget, p7_contact_retarget' },
  { id: 'M-R4', platform: 'meta', type: 'retargeting', name: 'Video viewers 30 days', definition: 'Engagement custom audience: people who watched ≥ 50% (or ThruPlay) of the kit\'s videos in the last 30 days.', start: 'week 3', usedBy: 'p7_leads_retarget' },
  { id: 'M-R5', platform: 'meta', type: 'retargeting', name: 'Page and Instagram engagers 60 days', definition: 'Engagement custom audiences: people who engaged with the Facebook Page or the Instagram profile in the last 60 days.', start: 'week 3', usedBy: 'p7_leads_retarget' },
  { id: 'M-R6', platform: 'meta', type: 'retargeting', name: 'Lead-form openers 90 days', definition: 'Engagement custom audience «Opened this form» — only if an Instant Form is ever tested (the plan sends leads to the site\'s own forms).', start: 'only with Instant Forms', usedBy: '—' },
  { id: 'M-L1', platform: 'meta', type: 'lookalike', name: 'Lookalike 1% of leads and signups', definition: 'Lookalike, Egypt, 1%, source: website custom audience Lead + CompleteRegistration (180 days). Meta needs ≥ 100 people from Egypt in the source; until then, do not create it.', start: 'month 2 (source ≥ 100)', usedBy: 'p7_leads_lookalike' },
  { id: 'M-X1', platform: 'meta', type: 'exclusion', name: 'Already converted', definition: 'Website custom audience: CompleteRegistration or Purchase in the last 180 days (and Lead in the last 30 days for prospecting).', start: 'week 1', usedBy: 'every prospecting ad set' },
  { id: 'T-A1', platform: 'tiktok', type: 'core', name: 'Owners and teachers (broad)', definition: 'Egypt; age 25–54; Arabic; interest and behaviour categories under Education and Business (keep broad: the creative does the targeting); or Automatic targeting.', start: 'week 3', usedBy: 'p7_traffic_owners (TikTok)' },
  { id: 'T-R1', platform: 'tiktok', type: 'retargeting', name: 'Site visitors and video viewers', definition: 'Custom audiences: website visitors 30 days (the pixel), people who watched ≥ 6 s of the ads in 15 days.', start: 'month 2, only if the test continues', usedBy: 'TikTok month 2' },
  { id: 'G-S1', platform: 'google', type: 'core', name: 'Search intent (keywords)', definition: 'The keyword plan (docs/campaigns/google-keywords.csv); locations Egypt, «Presence: people in or regularly in your targeted locations»; languages Arabic and English; Search network only (no Display, no search partners at first).', start: 'week 1', usedBy: 'p7_leads_intent, p7_leads_brand' },
  { id: 'G-O1', platform: 'google', type: 'observation', name: 'Site visitors and in-market segments (observation)', definition: 'Observation only (no narrowing): the GA4 audience «site visitors 30 days» imported through the GA4 link, and in-market segments close to business software and education services. Use their reports to adjust bids later.', start: 'week 1', usedBy: 'p7_leads_intent' },
];

/* ------------------------------------------------------------------------------------------------ the budget plan */

export interface BudgetLine { phase: 'weeks 1-2' | 'weeks 3-4' | 'month 2'; platform: 'google' | 'meta' | 'tiktok' | 'reserve'; campaign: string; objective: string; optimizes: string; share: number; notes: string }

export const BUDGET_PLAN: BudgetLine[] = [
  { phase: 'weeks 1-2', platform: 'google', campaign: campaignName('leads', 'intent'), objective: 'Search, Leads goal', optimizes: 'Maximize clicks with a max CPC cap (no conversions yet); primary conversions generate_lead + sign_up', share: 0.4, notes: 'all AR ad groups + en-software; review search terms twice a week' },
  { phase: 'weeks 1-2', platform: 'google', campaign: campaignName('leads', 'brand'), objective: 'Search, Leads goal', optimizes: 'Manual CPC or Maximize clicks', share: 0.05, notes: 'brand only; cheap insurance' },
  { phase: 'weeks 1-2', platform: 'meta', campaign: campaignName('traffic', 'owners'), objective: 'Traffic', optimizes: 'Landing page views', share: 0.45, notes: 'one ad set (M-A1), Advantage+ placements, 4 ads; builds the pixel and the retargeting pools' },
  { phase: 'weeks 1-2', platform: 'reserve', campaign: '—', objective: '—', optimizes: '—', share: 0.1, notes: 'unspent: covers platform overspend and the week-3 starts' },
  { phase: 'weeks 3-4', platform: 'google', campaign: campaignName('leads', 'intent'), objective: 'Search, Leads goal', optimizes: 'Maximize clicks → Maximize conversions once ≥ 15 conversions in 30 days', share: 0.35, notes: 'pause keywords by the kill rules; budget to the ad groups that convert' },
  { phase: 'weeks 3-4', platform: 'google', campaign: campaignName('leads', 'brand'), objective: 'Search, Leads goal', optimizes: 'Manual CPC', share: 0.05, notes: '' },
  { phase: 'weeks 3-4', platform: 'meta', campaign: campaignName('leads', 'owners'), objective: 'Leads (website)', optimizes: 'Lead (generate_lead) — conversion location: website', share: 0.3, notes: 'a NEW campaign with the traffic winners + the other concepts; the traffic campaign stops' },
  { phase: 'weeks 3-4', platform: 'meta', campaign: campaignName('leads', 'retarget'), objective: 'Leads (website)', optimizes: 'Lead', share: 0.1, notes: 'M-R1…M-R5 in one ad set; starts when the pool shows ≥ 100 people' },
  { phase: 'weeks 3-4', platform: 'tiktok', campaign: campaignName('traffic', 'owners'), objective: 'Traffic', optimizes: 'Landing page view', share: 0.1, notes: 'the test: 4 videos 9:16 15 s; TikTok sets a minimum daily budget per ad group (check it in the account): if the share is under it, spend the share at that minimum as a lifetime-budget burst, or carry it to month 2 when it buys fewer than 3 days' },
  { phase: 'weeks 3-4', platform: 'reserve', campaign: '—', objective: '—', optimizes: '—', share: 0.1, notes: 'kept for scaling a winner by the scale rule' },
  { phase: 'month 2', platform: 'google', campaign: campaignName('leads', 'intent', MONTH2), objective: 'Search, Leads goal', optimizes: 'Maximize conversions (or tCPA = the target CPL once stable)', share: 0.35, notes: 'keep the converting ad groups; the others paused' },
  { phase: 'month 2', platform: 'google', campaign: campaignName('leads', 'brand', MONTH2), objective: 'Search, Leads goal', optimizes: 'Manual CPC', share: 0.05, notes: '' },
  { phase: 'month 2', platform: 'meta', campaign: campaignName('leads', 'owners', MONTH2), objective: 'Leads (website)', optimizes: 'Lead', share: 0.25, notes: 'the 3 best ads + 1 new creative a week (the pool: the portal, marks, chat, groups, team and all-in-one ads of Phase 11)' },
  { phase: 'month 2', platform: 'meta', campaign: campaignName('leads', 'retarget', MONTH2), objective: 'Leads (website)', optimizes: 'Lead', share: 0.1, notes: '+ optional p7_contact_retarget (Click-to-WhatsApp) inside this share' },
  { phase: 'month 2', platform: 'meta', campaign: `${campaignName('leads', 'teachers', MONTH2)} / ${campaignName('leads', 'lookalike', MONTH2)} / ${campaignName('leads', 'owners-en', MONTH2)}`, objective: 'Leads (website)', optimizes: 'Lead', share: 0.05, notes: 'ONE test at a time, 14 days each: teachers first, then the lookalike (source ≥ 100), then English' },
  { phase: 'month 2', platform: 'tiktok', campaign: campaignName('traffic', 'owners', MONTH2), objective: 'Traffic', optimizes: 'Landing page view', share: 0.1, notes: 'only if week 3–4 brought leads at ≤ 2× the Meta CPL; else 0 and the share goes to Meta' },
  { phase: 'month 2', platform: 'reserve', campaign: '—', objective: '—', optimizes: '—', share: 0.1, notes: 'to the winner by the scale rule, never above the ceiling' },
];

/** Daily budget (EGP) of a line: its share of the planned monthly spend over the month's days, rounded to 5. */
export function daily(share: number): number {
  return Math.round((BUDGET.planned * share) / BUDGET.daysPerMonth / 5) * 5;
}

/* ------------------------------------------------------------------------------------------------ the ready URLs */

/** A Meta ad's landing: its concept's page; the retargeting copy («start your free trial») goes to /pricing. */
export function metaPath(a: MetaAd): string {
  if (a.copy === 'retarget') return a.lang === 'ar' ? '/pricing' : '/en/pricing';
  return landing(a.concept, a.lang);
}

export interface UrlRow { platform: 'meta' | 'google' | 'tiktok'; campaign: string; adOrGroup: string; source: Source; medium: Medium; content: string; term: string; url: string }

export function urlTable(): UrlRow[] {
  const rows: UrlRow[] = [];
  for (const a of META_ADS) {
    const content = a.name;
    // Click-to-WhatsApp opens WhatsApp, not the site: no URL to tag (Meta reports «messaging conversations started»)
    const url = a.cta === 'Send WhatsApp message' ? WA_SALES.link : utmUrl(metaPath(a), { source: a.source, medium: 'paid_social', campaign: a.campaign, content });
    rows.push({ platform: 'meta', campaign: a.campaign, adOrGroup: a.name, source: a.source, medium: 'paid_social', content, term: '', url });
  }
  for (const g of AD_GROUPS) {
    const campaign = campaignName('leads', g.id === 'brand' ? 'brand' : 'intent');
    const content = `rsa-${g.id}_text_v1`;
    rows.push({ platform: 'google', campaign, adOrGroup: g.id, source: 'google', medium: 'cpc', content, term: '{keyword}', url: utmUrl(g.path, { source: 'google', medium: 'cpc', campaign, content, term: '{keyword}' }) });
  }
  for (const t of TIKTOK_ADS) {
    rows.push({ platform: 'tiktok', campaign: t.campaign, adOrGroup: t.name, source: 'tiktok', medium: 'paid_video', content: t.name, term: '', url: utmUrl(landing(t.concept, t.lang), { source: 'tiktok', medium: 'paid_video', campaign: t.campaign, content: t.name }) });
  }
  return rows;
}
