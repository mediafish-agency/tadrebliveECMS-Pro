/**
 * «الأسعار» (`/pricing`): the M1.1 mock docs/design/mock/pricing.html, with the copy of docs/design/copy/pricing.md (which
 * mirrors this file). The plan card is BOUND to the plans (`plans` / `plan_prices`: name, tagline, price or «تواصل
 * معنا», «التوفير: n%», the plan's features); no price is written here.
 *
 * Phase 6: online payment is live (billing on, enforcement on since 2026-10-15; docs/BILLING.md), so the whole trial
 * timeline (five steps, the lifecycle defaults of DEFAULT_LIFECYCLE), the Fawry payment methods (Fawry card, Pay at
 * Fawry, wallet, myFawry), the «اشتراك المركز» mock screen and every billing question are live. The feature grid names the
 * Phase 3–5 features with the «جديد» badge.
 *
 * Phase 10 (docs/PHASE10-PLANS-PLAN.md §3.8, decisions 1–12): two plans side by side — «الباقة الأساسية» and «باقة التعلّم»
 * (highlighted by its plan row), the storage pack's line under the Learning plan's prices (bound to the add-on and its
 * price, site-kit/blocks/pricing.ts) — and no «باقة واحدة» / «لا توجد إضافات مدفوعة» claim. The feature grid is what BOTH
 * plans include; the FAQ adds the difference between the plans, the trial on the Learning plan, upgrading mid-period
 * (the days left only), the extra storage, what counts in the learning storage, and moving back to Basic at the renewal.
 * Claims (docs/LEARNING.md §3, §8.3): protected video is offered to every learning center since 2026-10-23, so the
 * difference names it with the approved P2 line («فيديوهات مشفّرة لا تعمل خارج حساب الطالب») and the storage answer
 * counts the converted videos (every quality; never the original kept 30 days for reprocessing — the owner's decision
 * 2); no price or pack limit is written (they are the plans' rows).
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
        // SEO-D (owner decision O3, seo-keywords.md §6): the h1 names the page's search term — «أسعار …»
        l('أسعار الباقتين: سعر ثابت لكل مركز', 'Pricing: two plans, one flat price per center'),
        l('الباقة الأساسية لإدارة مركزك من الحضور حتى رسالة ولي الأمر، وباقة التعلّم تضيف إليها المقررات والاختبارات الإلكترونية لطلابك. شهريًا أو سنويًا، دون رسوم على عدد الطلاب.',
          'The Basic plan runs your center, from attendance to the parent’s message; the Learning plan adds online courses and quizzes for your students. Monthly or yearly, with no per-student fees.'),
      ), { band: 'paper' }),
      // the plan cards (Basic, then Learning: the plans' sort), the «شهري / سنوي» toggle, the pack's line under the Learning
      // plan's prices and the «تواصل معنا» state come from the plans and the add-ons; it closes the hero's paper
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
        title: l('كل هذا في الباقتين', 'All of this in both plans'),
        subtitle: l('كل ما تراه هنا في الباقة الأساسية وفي باقة التعلّم، ومتاح لمركزك من أول يوم في التجربة، دون رسوم على عدد الطلاب.',
          'Everything here is in both the Basic and the Learning plan, yours from the first day of the trial, with no per-student fees.'),
        columns: 3,
        items: [
          // Phase 11: the dashboard, the groups and their schedules, the student record — twelve groups, four rows of three
          group('layout-dashboard', 'لوحة المتابعة', 'Dashboard', [
            ['مؤشرات المركز اليوم في صفحة واحدة', 'Today’s figures on one page'],
            ['حصص اليوم بحالاتها', 'Today’s sessions and their status'],
            ['أكثر الطلاب تأخرًا في السداد', 'The students most behind on fees'],
            ['بداية خطوة بخطوة وجولة في كل شاشة', 'A step-by-step start and a tour of every screen'],
          ]),
          group('calendar-days', 'المجموعات والمواعيد', 'Groups and schedules', [
            ['مواعيد أسبوعية لكل مجموعة', 'A weekly schedule for every group'],
            ['حصص تُنشأ تلقائيًا من المواعيد', 'Sessions created from the schedule'],
            ['السعة وقائمة الانتظار', 'Capacity and a waitlist'],
            ['المدرسون والمواد والصفوف والقاعات', 'Teachers, subjects, grades and rooms'],
          ]),
          group('users', 'الطلاب', 'Students', [
            ['صفحة لكل طالب بتبويباتها', 'A page for every student, with its tabs'],
            ['ولي الأمر ورقم محموله', 'The guardian and their mobile number'],
            ['الحضور والدرجات والمدفوعات في الصفحة نفسها', 'Attendance, marks and payments on the same page'],
            ['قائمة بالتصفية والتجميع والمفضلة', 'A list with filters, grouping and favorites'],
          ]),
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
            // 2026-10-29: «الكتب والمذكرات» (the grid holds its twelve groups: a line here, at the reception)
            ['بيع الكتب والمذكرات وتسليم النسخ المجانية', 'Selling books and handouts, and handing over free copies'],
            // 2026-10-29: «الحسابات» at the reception (a group holds six lines at most: this one is full now)
            ['وردية الصندوق و«إيرادات ومصروفات أخرى»', 'Cash shifts and “Other income and expenses”'],
          ]),
          group('banknote', 'المدفوعات', 'Payments', [
            ['خطط شهرية وبالحصة والدورة كاملة والتقسيط', 'Monthly, per-session, full-course and installment plans'],
            ['رصيد يُخصم تلقائيًا من الشهور القادمة', 'Credit applied automatically to the coming months'],
            ['المستحقات والمتأخرات لكل طالب', 'Dues and overdue amounts per student'],
            ['الاسترداد بإيصال خاص', 'Refunds with their own voucher'],
            // 2026-10-29: «الحسابات» in the back office
            ['الحسابات: قيود تلقائية وقائمة الدخل وميزان المراجعة والميزانية', 'Accounting: automatic entries, the income statement, the trial balance and the balance sheet'],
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
            text: l('كل مزايا باقة التعلّم لمدة 14 يومًا، دون بيانات دفع.', 'Everything in the Learning plan for 14 days, no payment details.') },
          { icon: 'bell', visual: null, when: l('قبل نهايتها', 'Before it ends'), title: l('نذكّرك', 'We remind you'),
            text: l('قبل انتهاء التجربة بسبعة أيام ثم بثلاثة ثم بيوم واحد، فتختار الباقة والدفع الشهري أو السنوي.',
              'Seven days, three days and one day before the trial ends, so you can choose your plan, monthly or yearly.') },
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
          qa('ما الفرق بين الباقتين؟',
            'تشمل الباقتان كل ما يحتاجه مركزك لإدارة الطلاب والحضور والتحصيل والتواصل: شاشة الاستقبال، والمدفوعات، والدرجات، وواتساب للأعمال، وموقع المركز، وبوابة الطلاب وأولياء الأمور. وتضيف «باقة التعلّم» إليها «التعلّم»: مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، ومعها 5 جيجابايت لملفات التعلّم.',
            'What is the difference between the two plans?',
            'Both plans include everything your center needs to run students, attendance, payments and messages: the reception screen, payments, marks, WhatsApp Business, the center website and the student and guardian portal. The Learning plan adds “Learning”: online courses, lessons and quizzes your students study in the center’s portal, encrypted videos that do not play outside the student’s account, and 5 GB for learning files.'),
          qa('ما الباقة التي أجرّبها؟',
            'تبدأ التجربة المجانية على «باقة التعلّم» بكل مزاياها لمدة 14 يومًا. وعند اشتراك مركزك تختار «الباقة الأساسية» أو «باقة التعلّم»، شهريًا أو سنويًا. وإذا اخترت «الباقة الأساسية» تبقى مقرراتك واختباراتك الإلكترونية محفوظة، وتعود إليها متى رقّيت باقتك.',
            'Which plan do I try?',
            'The free trial runs on the Learning plan, with everything in it, for 14 days. When you subscribe, you choose the Basic or the Learning plan, monthly or yearly. If you choose the Basic plan, your online courses and quizzes are kept, and they come back whenever you upgrade.'),
          qa('هل الأسعار شاملة الضريبة؟', 'نعم. كل الأسعار المعروضة شاملة ضريبة القيمة المضافة 14%، والمبلغ الذي تراه هو ما تدفعه.',
            'Do prices include tax?', 'Yes. Every price shown includes 14% VAT; the amount you see is the amount you pay.'),
          qa('ما الفرق بين الدفع الشهري والسنوي؟', 'لكل باقة المزايا نفسها في الحالتين. يُدفع السنوي مرة واحدة كل عام بسعر أقل من مجموع اثني عشر شهرًا، والتوفير ظاهر بجوار زر «سنوي».',
            'What is the difference between monthly and yearly?', 'Each plan has the same features either way. Yearly is paid once a year for less than twelve monthly payments; the saving is shown next to “Yearly”.'),
          qa('كيف أدفع؟', 'من صفحة «اشتراك المركز» يفتح لك رابط دفع آمن عبر فوري: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي تدفعه في أي منفذ من منافذ فوري أو من تطبيق myFawry.',
            'How do I pay?', 'The “Center subscription” page opens a secure Fawry payment link: pay by bank card, by mobile wallet, or with a reference number at any Fawry outlet or in the myFawry app.'),
          qa('متى يبدأ اشتراك مركزي المدفوع؟', 'إذا اشتركت أثناء التجربة يبدأ اشتراك مركزك المدفوع بعد نهايتها، بالباقة والمساحة الإضافية التي اخترتها، فلا تخسر أي يوم منها.',
            'When does my center’s paid subscription start?', 'If you subscribe during the trial, the paid period starts when the trial ends, with the plan and the extra storage you chose, so you lose none of it.'),
          qa('هل أستطيع الترقية في منتصف الشهر؟',
            'نعم. ينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط، وتعمل الباقة الجديدة فور الدفع. وإذا كان التجديد التالي مدفوعًا مقدمًا، تصبح الترقية متاحة من أول يوم في الفترة الجديدة.',
            'Can I upgrade in the middle of the month?',
            'Yes. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only; the new plan works as soon as it is paid. If the next renewal is already paid, the upgrade becomes available from the first day of the new period.'),
          qa('ماذا لو احتجت إلى مساحة أكبر لملفات التعلّم؟',
            'أضف «مساحة تعلّم إضافية 5 جيجابايت» إلى «باقة التعلّم» من صفحة «اشتراك المركز»، بالسعر المعروض تحت الباقة. تُضاف المساحة فور الدفع، وتدفع عنها في الفترة الحالية للأيام المتبقية منها فقط، ثم تتجدد مع اشتراك المركز. ويمكنك إضافة أكثر من حزمة.',
            'What if I need more space for learning files?',
            'Add “Extra learning storage 5 GB” to the Learning plan on the “Center subscription” page, at the price shown under the plan. The space is added as soon as it is paid — for the current period you pay for the days left only — and then renews with the center’s subscription. You can add more than one pack.'),
          qa('ماذا يُحسب من مساحة ملفات التعلّم؟',
            'ملفات «التعلّم» كلها: ملفات PDF والصور والرسوم في الدروس، والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ 30 يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى لأنها تبقى على تلك المنصات، ولا صور موقع المركز. وإذا امتلأت المساحة لا يُحذف شيء: تبقى الدروس كما هي، ويتوقف رفع ملفات جديدة حتى تزيد المساحة.',
            'What counts toward the learning storage?',
            'Every file of “Learning”: the PDFs, pictures and diagrams in your lessons, and the videos you upload once they are converted, in all their qualities. A video’s original file, kept for 30 days for reprocessing, does not count, nor do video lessons from YouTube and other platforms, because they stay on those platforms, nor your center website’s pictures. If the space fills up, nothing is deleted: your lessons stay as they are, and new uploads stop until you add space.'),
          qa('هل أستطيع العودة إلى الباقة الأساسية؟',
            'نعم، ويسري ذلك من التجديد التالي: اختر «الباقة الأساسية» للتجديد من صفحة «اشتراك المركز»، وتبقى «باقة التعلّم» حتى نهاية الفترة المدفوعة. بعدها يتوقف «التعلّم» لطلابك وفريقك دون أن يُحذف شيء، فتبقى المقررات والاختبارات والملفات محفوظة وتعود عند الترقية. وبالطريقة نفسها تقلّل المساحة الإضافية أو تزيلها من التجديد التالي.',
            'Can I go back to the Basic plan?',
            'Yes, from the next renewal: choose the Basic plan for the renewal on the “Center subscription” page, and the Learning plan stays until the end of the paid period. Then “Learning” stops for your students and staff, but nothing is deleted: courses, quizzes and files are kept and come back when you upgrade. You reduce or remove extra storage from the next renewal the same way.'),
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
          qa('هل يتغير السعر بعدد الطلاب أو المستخدمين؟', 'لا. سعر كل باقة ثابت لكل مركز، مهما كان عدد طلابه.',
            'Does the price depend on students or users?', 'No. Each plan has a flat price per center, whatever its size.'),
          qa('هل تشمل الباقتان واتساب للأعمال؟ ومن يدفع تكلفة الرسائل؟',
            'نعم، واتساب للأعمال ومحادثات واتساب مشمولان في الباقتين، ولا يضيف ECMS Pro أي رسوم على الرسائل. يربط مركزك رقمه من خلال حسابه الخاص لدى Meta، وتحاسبه Meta مباشرةً على رسائل القوالب حسب أسعارها. وإن لم تربط رقمك، تُرسل الرسائل عبر واتساب على جهاز الموظف كما هي الآن.',
            'Do both plans include WhatsApp Business, and who pays for the messages?',
            'Yes. WhatsApp Business and WhatsApp chats are included in both plans, and ECMS Pro adds no fee for messages. Your center connects its number through its own Meta account, and Meta charges it directly for template messages at its own prices. Without a connected number, messages go through WhatsApp on the staff member’s device, as they do today.'),
          qa('هل توجد رسوم إضافية على موقع المركز أو البوابة؟', 'لا. موقع المركز وبوابة الطلاب وأولياء الأمور مشمولان في الباقتين.',
            'Is there an extra fee for the website or the portal?', 'No. The center website and the student and guardian portal are included in both plans.'),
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
        l('14 يومًا على باقة التعلّم بكل مزاياها. لا تحتاج إلى بيانات دفع للبدء.', '14 days of the Learning plan with everything in it. No payment details needed to start.'),
        START_TRIAL(),
        BOOK_DEMO(),
      )),
    ],
    seo: seo(
      'أسعار برنامج إدارة المراكز التعليمية',
      'باقتان بسعر ثابت لكل مركز شامل الضريبة، دون رسوم على عدد الطلاب: الأساسية لإدارة مركزك، وباقة التعلّم معها. ادفع عبر فوري، وجرّب 14 يومًا مجانًا.',
      'Tuition center software pricing',
      'Two plans at a flat price per center with VAT and no per-student fees: Basic runs your center, Learning adds online courses. Pay with Fawry; 14 days free.',
    ),
  },
};
