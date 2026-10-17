/**
 * «الأسعار» (`/pricing`): the M1.1 mock docs/design/mock/pricing.html, with the copy of docs/design/copy/pricing.md (which
 * mirrors this file). The plan card is BOUND to the plans (`plans` / `plan_prices`: name, tagline, price or «تواصل
 * معنا», «التوفير: n%», the plan's features); no price is written here.
 *
 * Phase 6: online payment is live (billing on, enforcement on since 2026-10-15; docs/BILLING.md), so the whole trial
 * timeline (five steps, the lifecycle defaults of DEFAULT_LIFECYCLE), the Fawry payment methods (Fawry card, Pay at
 * Fawry, wallet, myFawry), the «اشتراك المركز» mock screen and every billing question are live. «كل شيء مشمول» names the
 * Phase 3–5 features with the «جديد» badge.
 */
import { BOOK_DEMO, MORE_QUESTIONS, NEW_BADGE, START_TRIAL, ctaBand, l, noText, pageHero, qa, section, seo } from '../kit.js';
import type { SeedPage } from '../types.js';

const group = (icon: string, titleAr: string, titleEn: string, bullets: [string, string][], isNew = false) => ({
  icon, title: l(titleAr, titleEn), text: noText(), link: null, bullets: bullets.map(([ar, en]) => l(ar, en)),
  ...(isNew ? { badge: NEW_BADGE() } : {}),
});

export const PRICING_PAGE: SeedPage = {
  slug: 'pricing',
  kind: 'pricing',
  title: l('الأسعار', 'Pricing'),
  nav: { header: true, footer: true, order: 2 },
  langs: ['ar', 'en'],
  legalVersion: null,
  doc: {
    sections: [
      section('pricinghero', 'hero', 'centered', pageHero(
        l('سعر واحد واضح لكل مركز', 'One clear price per center'),
        l('كل مزايا ECMS Pro في باقة واحدة، شهريًا أو سنويًا. لا رسوم على عدد الطلاب، ولا مزايا مخفية في باقات أعلى.',
          'Every ECMS Pro feature in one plan, monthly or yearly. No per-student fees and no features held back for a higher tier.'),
      ), { band: 'paper' }),
      // the plan card, «شهري / سنوي» toggle and «تواصل معنا» state come from the plans; it closes the hero's paper
      section('pricingplans', 'pricing', 'cards', {
        title: noText(),
        subtitle: noText(),
        showToggle: true,
        defaultPeriod: 'month',
        planCodes: [],
        note: l('الأسعار شاملة ضريبة القيمة المضافة 14%', 'Prices include 14% VAT'),
        bullets: [],
        paymentMethods: [],
      }, { band: 'paper' }),
      section('pricingincluded', 'feature-grid', 'cards', {
        title: l('كل شيء مشمول', 'Everything included'),
        subtitle: l('لا توجد إضافات مدفوعة. كل ما تراه هنا متاح لمركزك من أول يوم في التجربة.', 'No paid add-ons. Everything here is yours from the first day of the trial.'),
        columns: 3,
        items: [
          group('clipboard-check', 'الحضور', 'Attendance', [
            ['كشف حضور لكل حصة بأربع حالات', 'A register for every session with four statuses'],
            ['مسح بطاقة الطالب واختصارات لوحة المفاتيح', 'Card scanning and keyboard shortcuts'],
            ['جهاز الحضور الذاتي عند الباب', 'The self check-in device at the door'],
            ['حضور طالب من مجموعة أخرى', 'A student from another group'],
          ]),
          group('scan-line', 'شاشة الاستقبال', 'Reception screen', [
            ['بحث بالبطاقة أو الكود أو الاسم أو رقم المحمول', 'Find by card, code, name or mobile'],
            ['تحصيل بلوحة الأرقام وطباعة صامتة', 'Keypad collection and silent printing'],
            ['إيصال حراري 80 مم أو 58 مم برمز QR', 'An 80 mm or 58 mm thermal receipt with a QR code'],
            ['ملخص اليوم لكل موظف', 'Today’s summary for every staff member'],
          ]),
          group('banknote', 'المدفوعات', 'Payments', [
            ['خطط شهرية وبالحصة والدورة كاملة والتقسيط', 'Monthly, per-session, full-course and installment plans'],
            ['رصيد يُخصم تلقائيًا من الشهور القادمة', 'Credit applied automatically to the coming months'],
            ['المستحقات والمتأخرات لكل طالب', 'Dues and overdue amounts per student'],
            ['الاسترداد بإيصال خاص', 'Refunds with their own voucher'],
          ]),
          group('graduation-cap', 'الدرجات والنتائج', 'Marks and results', [
            ['التسميع والواجب في كشف الحضور', 'Recitation and homework on the register'],
            ['اختبارات تُنشر نتائجها عند اعتمادها', 'Exams with results you publish'],
            ['رابط نتائج خاص لكل طالب', 'A private results link for every student'],
            ['التقدير: ممتاز إلى ضعيف', 'Ratings from excellent to weak'],
          ]),
          group('message-circle', 'التواصل', 'Communication', [
            ['رسائل واتساب للغياب والمستحقات والدرجات', 'WhatsApp messages for absences, dues and marks'],
            ['نصوص رسائل تعدّلها بنفسك', 'Message text you edit yourself'],
            ['إشعارات فورية داخل النظام', 'Live in-app notifications'],
            ['إعلانات لفريق المركز', 'Announcements to your team'],
          ]),
          group('messages-square', 'واتساب للأعمال', 'WhatsApp Business', [
            ['الإرسال من رقم مركزك بضغطة', 'One-tap sends from your center’s number'],
            ['حالة التسليم والقراءة لكل رسالة', 'Delivered and read ticks on every message'],
            ['إرسال تلقائي للغياب والدرجات والنتائج', 'Automatic absence, marks and results messages'],
            ['محادثات واتساب لفريقك', 'WhatsApp chats for your team'],
          ], true),
          group('globe', 'موقع المركز', 'Center website', [
            ['أربعة تصاميم بالعربية والإنجليزية', 'Four designs, in Arabic and English'],
            ['المجموعات ومواعيدها والمدرسون', 'Courses, schedules and teachers'],
            ['طلبات الالتحاق من الموقع', 'Inquiries from the site'],
            ['رابط مركزك أو نطاقك الخاص', 'Your center’s address or your own domain'],
          ], true),
          group('smartphone', 'بوابة الطلاب وأولياء الأمور', 'Student and guardian portal', [
            ['دخول برقم المحمول ورمز عبر واتساب', 'Sign-in with a mobile number and a WhatsApp code'],
            ['الحضور والدرجات والنتائج والمواعيد', 'Attendance, marks, results and the schedule'],
            ['رابط دخول برمز QR', 'A login link with a QR code'],
            ['المستحقات والإيصالات إن أردت', 'Dues and receipts if you choose'],
          ], true),
          group('shield-check', 'الإدارة والبيانات', 'Administration and data', [
            ['أدوار وصلاحيات لكل مستخدم', 'Roles and permissions for every user'],
            ['استيراد من إكسل وتصدير لكل قائمة', 'Excel import and export of every list'],
            ['رابط خاص وقاعدة بيانات مستقلة', 'Your own address and database'],
            ['ربط المنصة التعليمية على tadreb.live', 'Connection to your learning platform on tadreb.live'],
          ]),
        ],
      }, { band: 'white' }),
      // a real sequence: DEFAULT_LIFECYCLE (trial 14, trial grace 3, read-only 7, then locked until paid)
      section('pricingtrial', 'steps', 'row', {
        title: l('كيف تعمل التجربة المجانية', 'How the free trial works'),
        subtitle: l('تبدأ دون بيانات دفع، ولا تدفع شيئًا قبل أن تقرر.', 'You start with no payment details, and you pay nothing until you decide.'),
        items: [
          { icon: 'play', visual: null, when: l('اليوم 1', 'Day 1'), title: l('تبدأ التجربة', 'Your trial starts'),
            text: l('كل المزايا لمدة 14 يومًا، دون بيانات دفع.', 'Every feature for 14 days, no payment details.') },
          { icon: 'bell', visual: null, when: l('قبل نهايتها', 'Before it ends'), title: l('نذكّرك', 'We remind you'),
            text: l('قبل انتهاء التجربة بسبعة أيام ثم بثلاثة ثم بيوم واحد، فتختار الدفع الشهري أو السنوي.',
              'Seven days, three days and one day before the trial ends, so you can choose monthly or yearly.') },
          { icon: 'clock', visual: null, when: l('بعد اليوم 14', 'After day 14'), title: l('مهلة سداد 3 أيام', '3 days to pay'),
            text: l('إن لم تشترك بعد، يعمل مركزك كالمعتاد ثلاثة أيام أخرى.', 'If you have not subscribed yet, your center works as usual for three more days.') },
          { icon: 'eye', visual: null, when: l('ثم 7 أيام', 'Then 7 days'), title: l('للقراءة فقط', 'Read-only'),
            text: l('تتصفح بياناتك وتصدّرها، دون إضافة أو تعديل.', 'You can browse and export your data, but not add or change anything.') },
          { icon: 'lock', visual: null, when: l('حتى تشترك', 'Until you subscribe'), title: l('يُغلق المركز', 'The center is locked'),
            text: l('ويبقى بإمكان مالك المركز الدخول والدفع في أي وقت، وتبقى قاعدة بيانات مركزك محفوظة، فلا تُحذف تلقائيًا.',
              'The center owner can still sign in and pay at any time, and your center’s database is kept: it is never deleted automatically.') },
        ],
      }, { band: 'paper' }),
      // online payment through Odoo's pay page with Fawry (docs/BILLING.md §1): the four methods
      section('pricingpay', 'pricing', 'payments', {
        title: l('ادفع بالطريقة التي تناسبك', 'Pay the way that suits you'),
        subtitle: l('تدفع من صفحة الدفع الآمنة عبر فوري، وتصلك فاتورة بكل دفعة.', 'You pay on a secure payment page through Fawry and get an invoice for every payment.'),
        showToggle: false,
        defaultPeriod: 'month',
        planCodes: [],
        note: l('لا نحفظ بيانات بطاقتك، ولا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة ومعها رابط الدفع.',
          'We never store your card details or charge you automatically. The renewal invoice reaches you before the period ends, with a payment link.'),
        bullets: [],
        paymentMethods: [
          { icon: 'credit-card', label: l('البطاقات البنكية', 'Bank cards'), media: null },
          { icon: 'store', label: l('الدفع في منافذ فوري', 'Pay at any Fawry outlet'), media: null },
          { icon: 'wallet', label: l('المحافظ الإلكترونية', 'Mobile wallets'), media: null },
          { icon: 'smartphone', label: l('تطبيق myFawry', 'The myFawry app'), media: null },
        ],
      }, { band: 'white' }),
      section('pricingsub', 'mock-screen', 'default', {
        screen: 'subscription',
        device: 'laptop',
        title: l('اشتراك مركزك في صفحة واحدة', 'Your center’s subscription on one page'),
        caption: l('الباقة وموعد التجديد والفواتير، و«الدفع الآن» بطرق فوري. يراها مالك المركز وحده.',
          'The plan, the next renewal and the invoices, with “Pay now” and the Fawry methods. Only the center owner sees it.'),
      }, { band: 'paper' }),
      section('pricingfaq', 'faq', 'two-columns', {
        title: l('أسئلة اشتراك المركز والدفع', 'Subscription and payment questions'),
        items: [
          qa('هل الأسعار شاملة الضريبة؟', 'نعم. كل الأسعار المعروضة شاملة ضريبة القيمة المضافة 14%، والمبلغ الذي تراه هو ما تدفعه.',
            'Do prices include tax?', 'Yes. Every price shown includes 14% VAT; the amount you see is the amount you pay.'),
          qa('ما الفرق بين الدفع الشهري والسنوي؟', 'المزايا واحدة. يُدفع السنوي مرة واحدة كل عام بسعر أقل من مجموع اثني عشر شهرًا، والتوفير ظاهر بجوار زر «سنوي».',
            'What is the difference between monthly and yearly?', 'The features are the same. Yearly is paid once a year for less than twelve monthly payments; the saving is shown next to “Yearly”.'),
          qa('كيف أدفع؟', 'من صفحة «اشتراك المركز» يفتح لك رابط دفع آمن عبر فوري: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي تدفعه في أي منفذ من منافذ فوري أو من تطبيق myFawry.',
            'How do I pay?', 'The “Center subscription” page opens a secure Fawry payment link: pay by bank card, by mobile wallet, or with a reference number at any Fawry outlet or in the myFawry app.'),
          qa('متى يبدأ اشتراك مركزي المدفوع؟', 'إذا اشتركت أثناء التجربة يبدأ اشتراك مركزك المدفوع بعد نهايتها، فلا تخسر أي يوم منها.',
            'When does my center’s paid subscription start?', 'If you subscribe during the trial, the paid period starts when the trial ends, so you lose none of it.'),
          qa('هل يتجدد اشتراك المركز تلقائيًا؟', 'لا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة بسبعة أيام إذا كان الدفع شهريًا، وبأربعة عشر يومًا إذا كان سنويًا، ومعها رابط الدفع.',
            'Does my center’s subscription renew automatically?', 'We never charge you automatically. The renewal invoice reaches you seven days before a monthly period ends, or fourteen days before a yearly one, with a payment link.'),
          qa('ماذا لو تأخرت في دفع التجديد؟', 'يعمل مركزك كالمعتاد سبعة أيام بعد نهاية المدة، ثم يصبح للقراءة فقط، ولا يُغلق إلا بعد ذلك. ويستطيع مالك المركز الدفع في أي وقت ليعود كل شيء كما كان.',
            'What if I pay the renewal late?', 'Your center works as usual for seven days after the period ends, then becomes read-only, and is closed only after that. The center owner can pay at any time to restore everything.'),
          qa('هل يمكنني التحويل من الشهري إلى السنوي؟', 'نعم، ويسري التغيير من التجديد التالي: عند صدور فاتورة التجديد اضغط «تغيير دورة الدفع إلى …» عليها، فتصدر فاتورة جديدة للدورة التي تختارها، دون حساب فروق عن المدة الحالية.',
            'Can I switch from monthly to yearly?', 'Yes, from the next renewal: once the renewal invoice is issued, press “Change the billing period to …” on it, and a new invoice is issued for the period you choose, with no proration for the current period.'),
          qa('كيف ألغي اشتراك مركزي؟', 'يسري الإلغاء في نهاية المدة المدفوعة. بعدها تبقى بياناتك متاحة للعرض والتصدير ثلاثين يومًا.',
            'How do I cancel?', 'Cancellation takes effect at the end of the paid period. After that your data stays available to view and export for thirty days.'),
          qa('هل يمكن استرداد ما دفعته؟', 'تشرح [سياسة الاسترداد](/legal/refund) متى يحق لك استرداد ما دفعته وكيف تطلبه.',
            'Can I get a refund?', 'The [refund policy](/legal/refund) explains when you can get your money back and how to ask for it.'),
          qa('هل يتغير السعر بعدد الطلاب أو المستخدمين؟', 'لا. السعر ثابت لكل مركز، مهما كان عدد طلابه.',
            'Does the price depend on students or users?', 'No. The price is flat per center, whatever its size.'),
          qa('هل تشمل الباقة واتساب للأعمال؟ ومن يدفع تكلفة الرسائل؟',
            'نعم، واتساب للأعمال ومحادثات واتساب مشمولان في الباقة، ولا يضيف ECMS Pro أي رسوم على الرسائل. يربط مركزك رقمه من خلال حسابه الخاص لدى Meta، وتحاسبه Meta مباشرةً على رسائل القوالب حسب أسعارها. وإن لم تربط رقمك، تُرسل الرسائل عبر واتساب على جهاز الموظف كما هي الآن.',
            'Does the plan include WhatsApp Business, and who pays for the messages?',
            'Yes. WhatsApp Business and WhatsApp chats are included in the plan, and ECMS Pro adds no fee for messages. Your center connects its number through its own Meta account, and Meta charges it directly for template messages at its own prices. Without a connected number, messages go through WhatsApp on the staff member’s device, as they do today.'),
          qa('هل توجد رسوم إضافية على موقع المركز أو البوابة؟', 'لا. موقع المركز وبوابة الطلاب وأولياء الأمور مشمولان في الباقة، مثل كل المزايا.',
            'Is there an extra fee for the website or the portal?', 'No. The center website and the student and guardian portal are included in the plan, like every other feature.'),
          qa('هل أحصل على فاتورة؟', 'نعم، تصلك فاتورة بكل دفعة باسم مركزك، شاملة ضريبة القيمة المضافة.',
            'Do I get an invoice?', 'Yes. Every payment comes with an invoice in your center’s name, including VAT.'),
          qa('مَن يستطيع الدفع وإدارة اشتراك المركز؟', 'مالك المركز وحده؛ يرى صفحة «اشتراك المركز» ويدفع منها.',
            'Who can pay and manage the center’s subscription?', 'The center owner only; they see the “Center subscription” page and pay from it.'),
        ],
        jsonLd: true,
        more: MORE_QUESTIONS(),
      }, { band: 'white', anchor: 'faq' }),
      section('pricingcta', 'cta-band', 'contrast', ctaBand(
        l('ابدأ بالتجربة، وقرّر بعد أن تراه في مركزك', 'Start with the trial and decide once you see it at your center'),
        l('14 يومًا بكل المزايا. لا تحتاج إلى بيانات دفع للبدء.', '14 days with every feature. No payment details needed to start.'),
        START_TRIAL(),
        BOOK_DEMO(),
      )),
    ],
    seo: seo(
      'الأسعار',
      'باقة واحدة بكل المزايا، ومعها واتساب للأعمال وموقع المركز والبوابة، بسعر ثابت شامل الضريبة. ادفع عبر فوري، وابدأ بتجربة مجانية 14 يومًا.',
      'Pricing',
      'One plan with every feature, WhatsApp Business, the center website and the portal included, at a flat price with VAT. Pay with Fawry; try it free for 14 days.',
    ),
  },
};
