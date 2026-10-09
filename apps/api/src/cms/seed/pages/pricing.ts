/**
 * «الأسعار» (`/pricing`): the M1.1 mock docs/design/mock/pricing.html, with the copy of docs/design/copy/pricing.md (which
 * mirrors this file). The plan card is BOUND to the plans (`plans` / `plan_prices`: name, tagline, price or «تواصل
 * معنا», «التوفير: n%», the plan's features); no price is written here.
 *
 * Phase 1 has no online payments (docs/SAAS-DESIGN.md §9), so only what is true then is live: the trial timeline's first
 * three steps, the billing questions that do not depend on Fawry, and the payment-methods band HIDDEN in both languages
 * (show it from the editor once Fawry is live, then add timeline steps 4–5 and the other questions from the deck).
 */
import { BOOK_DEMO, HIDDEN, MORE_QUESTIONS, START_TRIAL, ctaBand, l, noText, pageHero, qa, section, seo } from '../kit.js';
import type { SeedPage } from '../types.js';

const group = (icon: string, titleAr: string, titleEn: string, bullets: [string, string][]) => ({
  icon, title: l(titleAr, titleEn), text: noText(), link: null, bullets: bullets.map(([ar, en]) => l(ar, en)),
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
          group('shield-check', 'الإدارة والبيانات', 'Administration and data', [
            ['أدوار وصلاحيات لكل مستخدم', 'Roles and permissions for every user'],
            ['استيراد من إكسل وتصدير لكل قائمة', 'Excel import and export of every list'],
            ['رابط خاص وقاعدة بيانات مستقلة', 'Your own address and database'],
            ['ربط المنصة التعليمية على tadreb.live', 'Connection to your learning platform on tadreb.live'],
          ]),
        ],
      }, { band: 'white' }),
      // a real sequence; steps 4–5 (read-only, closed) only once billing and enforcement are on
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
        ],
      }, { band: 'paper' }),
      // Phase 2 (Fawry): hidden until online payments are live; when you show it, give the FAQ the paper band
      section('pricingpay', 'pricing', 'payments', {
        title: l('ادفع بالطريقة التي تناسبك', 'Pay the way that suits you'),
        subtitle: l('تدفع من صفحة الدفع الآمنة عبر فوري، وتصلك فاتورة بكل دفعة.', 'You pay on Fawry’s secure payment page and get an invoice for every payment.'),
        showToggle: false,
        defaultPeriod: 'month',
        planCodes: [],
        note: l('لا نحفظ بيانات بطاقتك، ولا نخصم أي مبلغ تلقائيًا. تصلك فاتورة التجديد قبل نهاية المدة ومعها رابط الدفع.',
          'We never store your card details or charge you automatically. The renewal invoice reaches you before the period ends, with a payment link.'),
        bullets: [],
        paymentMethods: [
          { icon: 'store', label: l('الدفع في منافذ فوري', 'Pay at any Fawry outlet'), media: null },
          { icon: 'credit-card', label: l('البطاقات البنكية', 'Bank cards'), media: null },
          { icon: 'wallet', label: l('المحافظ الإلكترونية', 'Mobile wallets'), media: null },
          { icon: 'smartphone', label: l('تطبيق myFawry', 'The myFawry app'), media: null },
        ],
      }, { band: 'white', hidden: HIDDEN }),
      section('pricingfaq', 'faq', 'two-columns', {
        title: l('أسئلة اشتراك المركز والدفع', 'Subscription and payment questions'),
        items: [
          qa('هل الأسعار شاملة الضريبة؟', 'نعم. كل الأسعار المعروضة شاملة ضريبة القيمة المضافة 14%، والمبلغ الذي تراه هو ما تدفعه.',
            'Do prices include tax?', 'Yes. Every price shown includes 14% VAT; the amount you see is the amount you pay.'),
          qa('ما الفرق بين الدفع الشهري والسنوي؟', 'المزايا واحدة. يُدفع السنوي مرة واحدة كل عام بسعر أقل من مجموع اثني عشر شهرًا، والتوفير ظاهر بجوار زر «سنوي».',
            'What is the difference between monthly and yearly?', 'The features are the same. Yearly is paid once a year for less than twelve monthly payments; the saving is shown next to “Yearly”.'),
          qa('هل يمكنني التحويل من الشهري إلى السنوي؟', 'نعم، في أي وقت. يسري التغيير من التجديد التالي، دون حساب فروق عن المدة الحالية.',
            'Can I switch from monthly to yearly?', 'Yes, at any time. The change applies from the next renewal, with no proration for the current period.'),
          qa('كيف ألغي اشتراك مركزي؟', 'يسري الإلغاء في نهاية المدة المدفوعة. بعدها تبقى بياناتك متاحة للعرض والتصدير ثلاثين يومًا.',
            'How do I cancel?', 'Cancellation takes effect at the end of the paid period. After that your data stays available to view and export for thirty days.'),
          qa('هل يمكن استرداد ما دفعته؟', 'تشرح [سياسة الاسترداد](/legal/refund) متى يحق لك استرداد ما دفعته وكيف تطلبه.',
            'Can I get a refund?', 'The [refund policy](/legal/refund) explains when you can get your money back and how to ask for it.'),
          qa('هل يتغير السعر بعدد الطلاب أو المستخدمين؟', 'لا. السعر ثابت لكل مركز، مهما كان عدد طلابه.',
            'Does the price depend on students or users?', 'No. The price is flat per center, whatever its size.'),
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
      'باقة واحدة بكل المزايا بسعر ثابت لكل مركز، شهريًا أو سنويًا، شامل ضريبة القيمة المضافة 14%. ابدأ بتجربة مجانية لمدة 14 يومًا.',
      'Pricing',
      'One plan with every feature at a flat price per center, monthly or yearly, including 14% VAT. Start with a 14-day free trial.',
    ),
  },
};
