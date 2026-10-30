/**
 * The ad landing pages (Phase 7, P7-E, docs/PHASE7-PLAN.md §E): the destinations of the campaigns, each focused on
 * one benefit — `/p/whatsapp-messages`, `/p/attendance-reception`, `/p/fees-receipts`, `/p/center-website`, Phase
 * 10's `/p/learning-video` («التعلّم» in «باقة التعلّم»), `/p/books` («الكتب والمذكرات», 2026-10-29) and `/p/accounting`
 * («الحسابات», 2026-10-29: its hero is the INTERACTIVE mock screen, four screens behind tabs) — with the copy of
 * docs/design/copy/landing.md (which mirrors this file).
 *
 * Page kind `landing` (site-kit's bare header: the brand, the language switch and the trial CTA; the minimal footer)
 * and NOINDEX, like every new landing page: an ad's destination, never a search result (the feature pages are).
 * A landing page: `hero` (`mockup` with the benefit's HTML mock screen: the LCP stays text and CSS), `stats` (`facts`,
 * four proof points), the inline demo form (`lead-form` `demo`, `#demo`: its aside carries the sales WhatsApp and
 * «أو ابدأ تجربتك المجانية»), the real screens (`feature-rows`, one section per language as on the feature pages, with a
 * loop clip on the Arabic page), `faq` (three or four questions), `cta-band` (the trial, the form, the WhatsApp line). Every
 * claim is a feature page's (Phase 6 checked, P7-E rechecked): no price is written (the plan's price is on /pricing),
 * no customer, count or timing that the code does not make true.
 */
import type { SiteSection } from '@ecms/shared';
import { NEW_BADGE, START_TRIAL, ctaBand, l, link, noText, pageHero, qa, section, seo } from '../kit.js';
import { withMedia } from '../media/resolve.js';
import type { SeedMedia } from '../media/types.js';
import { LEARNING_COPY_FACTS } from '../plans.js';
import type { SeedPage } from '../types.js';
import type { ShotRow } from './feature-shots.js';

type Pair = [string, string];
type Quad = [string, string, string, string];

interface LandingCopy {
  slug: string;
  /** the section-id prefix (`l` + a short name) */
  key: string;
  name: Pair;
  eyebrow: Pair;
  title: Pair;
  lead: Pair;
  /** a new feature's landing: the «جديد» badge above the title instead of the eyebrow */
  isNew?: boolean;
  /** the benefit's HTML mock screen; null (Phase 10's learning page: no mock shows «التعلّم» yet) = a `centered` hero */
  mock: 'wa-status' | 'attendance' | 'student-account' | 'center-site' | 'accounting' | null;
  facts: [string, string, string, string][];
  shotsTitle: Pair;
  rows: ShotRow[];
  formTitle: Pair;
  formText: Pair;
  faq: Quad[];
  ctaTitle: Pair;
  seo: Quad;
}

/** «احجز عرضًا توضيحيًا» to the page's own form */
const DEMO_HERE = () => link('احجز عرضًا توضيحيًا', 'Book a demo', '#demo');

/** Phase 10: two plans (docs/PHASE10-PLANS-PLAN.md §3.8) — the prices stay on /pricing. */
const PRICE_QA: Quad = [
  'كم تكلفة ECMS Pro؟',
  'باقتان بسعر ثابت لكل مركز شامل ضريبة القيمة المضافة: «الباقة الأساسية» لإدارة مركزك، و«باقة التعلّم» ومعها المقررات والاختبارات الإلكترونية، تدفعها شهريًا أو سنويًا عبر فوري. تجد الأسعار في صفحة [الأسعار](/pricing)، وتبدأ بتجربة مجانية لمدة 14 يومًا دون بيانات دفع.',
  'How much does ECMS Pro cost?',
  'Two plans at a flat price per center including VAT — the Basic plan to run your center, and the Learning plan with online courses and quizzes — paid monthly or yearly through Fawry. The prices are on the [pricing page](/pricing), and you start with a 14-day free trial with no payment details.',
];

const LANDINGS: LandingCopy[] = [
  {
    slug: 'whatsapp-messages', key: 'lwa', mock: 'wa-status',
    name: ['رسائل واتساب لأولياء الأمور', 'WhatsApp messages to parents'],
    eyebrow: ['واتساب للأعمال من رقم مركزك', 'WhatsApp Business from your number'],
    title: ['رسالة الغياب من رقم مركزك، بضغطة واحدة', 'The absence message from your center’s number, in one tap'],
    lead: ['اربط رقم مركزك على واتساب للأعمال، فتُرسل رسائل الغياب والمستحقات والدرجات من رقم المركز مباشرة، بحالة التسليم والقراءة، وتصل ردود أولياء الأمور إلى صندوق واحد يراه فريقك.',
      'Connect your center’s WhatsApp Business number: absence, fees and marks messages leave from the center’s number, with delivered and read ticks, and parents’ replies reach one inbox your team shares.'],
    facts: [
      ['بضغطة واحدة', 'تُرسل الرسالة من رقم المركز دون فتح واتساب على جهاز الموظف.', 'One tap', 'The message leaves from the center’s number without opening WhatsApp on the staff member’s device.'],
      ['تم التسليم، تمت القراءة', 'حالة كل رسالة بجوار اسم الطالب.', 'Delivered, then read', 'Every message’s status beside the student’s name.'],
      ['تلقائيًا إن أردت', 'رسائل الغياب والدرجات ونتائج الاختبارات بعد الحفظ أو النشر.', 'Automatic, if you want', 'Absence, marks and exam-result messages once they are saved or published.'],
      ['دون رسوم على الرسائل', 'لا يضيف ECMS Pro أي رسوم، وتحاسب Meta مركزك على رسائل القوالب.', 'No fee per message', 'ECMS Pro adds no fee; Meta charges your center for template messages.'],
    ],
    shotsTitle: ['من الكشف إلى هاتف ولي الأمر', 'From the register to the parent’s phone'],
    rows: [
      {
        shot: 'feat.whatsapp-business.ticks', device: 'desk', path: '/admin/attendance/409', clip: 'clip.absence-send',
        title: ['من الكشف إلى «تمت القراءة»', 'From the register to “Read”'],
        text: ['تُرسل رسالة الغياب من رقم المركز مباشرة من كشف الحصة، وتظهر حالتها بجوار الطالب: تم الإرسال، ثم تم التسليم، ثم تمت القراءة.',
          'The absence message leaves from the center’s number straight from the session register, and its status shows beside the student: sent, then delivered, then read.'],
      },
      {
        shot: 'feat.reminders.absences', device: 'desk', path: '/admin/reminders',
        title: ['كل الغائبين في صفحة واحدة', 'Every absent student on one page'],
        text: ['صفحة «رسائل واتساب» تعرض الغائبين في كل يوم والطلاب المستحق عليهم، ومع كل صف رسالة رسمية جاهزة، و«إرسال إلى التالي» يمرّ على الجميع.',
          'The “WhatsApp reminders” page lists each day’s absences and the students who owe money, each with a formal message ready, and “Send the next one” walks through everyone.'],
      },
      {
        shot: 'feat.whatsapp-chat.absence-reply', device: 'desk', path: '/admin/chat/11', clip: 'clip.chat-reply',
        title: ['الردود في صندوق واحد', 'Replies in one inbox'],
        text: ['حين يرد ولي الأمر، يصل رده إلى «محادثات واتساب» ومعه الطالب المرتبط بالرقم، فيرد فريقك من رقم المركز، لا من هاتف شخصي.',
          'When a parent answers, the reply reaches “WhatsApp chats” with the student linked to the number, and your team answers from the center’s number, not a personal phone.'],
      },
    ],
    formTitle: ['شاهد الرسائل تخرج من رقم مركزك', 'See messages leave from your center’s number'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك الإرسال من رقم المركز وحالاته والمحادثات، ونساعدك على ربط رقمك.',
      'Book a free 30-minute demo: we show you sending from the center’s number, its ticks and the chats, and help you connect your number.'],
    faq: [
      ['هل أحتاج إلى رقم جديد؟', 'تحتاج إلى رقم لا يعمل حاليًا على تطبيق واتساب أو واتساب للأعمال في الهاتف. يمكنك استخدام رقمك الحالي بعد حذف حسابه من التطبيق، أو استخدام رقم جديد.',
        'Do I need a new number?', 'You need a number that is not currently on the WhatsApp or WhatsApp Business phone app. You can use your current number after deleting its account from the app, or use a new one.'],
      ['من يدفع تكلفة الرسائل؟', 'تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، من وسيلة الدفع في حساب واتساب للأعمال الخاص بمركزك. ولا يضيف ECMS Pro أي رسوم على الرسائل.',
        'Who pays for the messages?', 'Meta charges your center directly for template messages at its own prices, through the payment method on your center’s WhatsApp Business account. ECMS Pro adds no fee for messages.'],
      ['ماذا لو لم أربط رقمي؟', 'يعمل كل شيء كما هو: تفتح الضغطة محادثة واتساب من جهاز الموظف والرسالة مكتوبة، ويُسجَّل كل ما أُرسل.',
        'What if I do not connect my number?', 'Everything works as it does today: the tap opens a WhatsApp chat on the staff member’s device with the message written, and every message is logged.'],
      PRICE_QA,
    ],
    ctaTitle: ['أرسل رسالة الغياب الأولى من رقم مركزك', 'Send your first absence message from your center’s number'],
    seo: ['رسائل واتساب لأولياء الأمور من رقم المركز', 'أرسل رسائل الغياب والمستحقات والدرجات لأولياء الأمور من رقم مركزك على واتساب للأعمال، بحالة التسليم والقراءة، بضغطة واحدة أو تلقائيًا.',
      'WhatsApp messages to parents, from your number', 'Send absence, fees and marks messages to parents from your center’s WhatsApp Business number, with delivered and read ticks, in one tap or automatically.'],
  },
  {
    slug: 'attendance-reception', key: 'latt', mock: 'attendance',
    name: ['الحضور والاستقبال', 'Attendance and the front desk'],
    eyebrow: ['الحضور بالبطاقة وشاشة الاستقبال', 'Card attendance and the reception screen'],
    title: ['الحضور في أقل من دقيقة، والإيصال في ثوانٍ', 'Attendance in under a minute, the receipt in seconds'],
    lead: ['امسح بطاقة الطالب في كشف الحصة أو عند الباب فيُسجَّل حضوره، وحصّل الرسوم من شاشة الاستقبال واطبع إيصالًا حراريًا مرقّمًا، دون دفاتر ودون انتظار عند الباب.',
      'Scan the student’s card on the session register or at the door to check them in, and collect fees at the reception screen with a numbered thermal receipt, with no notebooks and no waiting at the door.'],
    facts: [
      ['مسح البطاقة', 'يسجّل الحضور في الكشف، أو على جهاز الحضور الذاتي عند الباب.', 'A card scan', 'Checks the student in on the register, or on the self check-in device at the door.'],
      ['أربع حالات بالأرقام', 'حاضر ومتأخر وبعذر وغائب بالأرقام 1 إلى 4 من لوحة المفاتيح.', 'Four statuses, four keys', 'Present, late, excused or absent with keys 1 to 4.'],
      ['إيصال حراري مرقّم', '80 مم أو 58 مم أو A5، برمز QR يفتحه ولي الأمر على هاتفه.', 'A numbered thermal receipt', '80 mm, 58 mm or A5, with a QR code parents open on their phone.'],
      ['ملخص اليوم', 'يرى كل موظف ما حصّله اليوم حسب طريقة الدفع، ويطبعه عند الإغلاق.', 'Today’s summary', 'Each staff member sees what they collected today by payment method, and prints it at closing.'],
    ],
    shotsTitle: ['من الباب إلى الإيصال', 'From the door to the receipt'],
    rows: [
      {
        shot: 'feat.reception.card', device: 'desk', path: '/pos', clip: 'clip.reception-collect',
        title: ['التحصيل من بطاقة الطالب', 'Collecting from the student’s card'],
        text: ['يمسح الموظف البطاقة، فتظهر المستحقات الآن والمتأخرات والرصيد، ثم مبلغ سريع وطريقة الدفع و«تحصيل وطباعة».',
          'Staff scan the card to see what is due now, overdue amounts and credit, then a quick amount, the method and “Collect & print”.'],
      },
      {
        shot: 'feat.attendance.sheet', device: 'desk', path: '/admin/attendance/412',
        title: ['كشف الحصة', 'The session register'],
        text: ['حاضر ومتأخر وبعذر وغائب لكل طالب، ومسح البطاقة أو كتابة الكود، و«الكل حاضر» و«الباقون غائبون»، والتعديلات تُحفظ تلقائيًا.',
          'Present, late, excused or absent for every student, a card scan or the code, “All present” and “Rest absent”, and changes save automatically.'],
      },
      {
        shot: 'feat.attendance.kiosk', device: 'desk', path: '/kiosk',
        title: ['الحضور الذاتي عند الباب', 'Self check-in at the door'],
        text: ['يمسح الطالب بطاقته بنفسه، فيرحّب به الجهاز ويسجّل حضوره في حصته الحالية، دون أن يعرض أي مبالغ أو درجات.',
          'Students scan their own card: the device greets them and checks them in to their current session, showing no amounts or marks.'],
      },
      {
        shot: 'feat.reception.summary', device: 'desk', path: '/pos',
        title: ['ملخص اليوم عند الإغلاق', 'Today’s summary at closing'],
        text: ['المحصَّل والمسترد والصافي حسب طريقة الدفع، وكل إيصال برقمه ووقته، ثم «طباعة» ليوقّع المستلم.',
          'Collected, refunded and net by payment method, every receipt with its number and time, then “Print” for the receiver to sign.'],
      },
    ],
    formTitle: ['شاهد يوم الاستقبال في مركزك', 'See your front desk’s day'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك الكشف ومسح البطاقة وشاشة الاستقبال والإيصال الحراري، ونساعدك على تجهيز أجهزتك.',
      'Book a free 30-minute demo: we show you the register, card scans, the reception screen and the thermal receipt, and help you set up your devices.'],
    faq: [
      ['هل أحتاج إلى قارئ رموز؟', 'لا. يمكنك كتابة الكود أو اختيار الحالة بالضغط، والقارئ يجعل المسح أسرع.',
        'Do I need a scanner?', 'No. You can type the code or tap the status; a scanner just makes it faster.'],
      ['هل أحتاج إلى طابعة حرارية؟', 'لا. يُطبع الإيصال على ورق A5 بطابعة عادية أيضًا، والطابعة الحرارية 80 مم أو 58 مم أسرع عند الاستقبال.',
        'Do I need a thermal printer?', 'No. Receipts also print on A5 paper on an office printer; an 80 mm or 58 mm thermal printer is faster at the front desk.'],
      ['ماذا لو انقطع الاتصال أثناء التحصيل؟', 'تحتفظ الشاشة بالعملية حتى تتأكد من تسجيلها، فلا تُسجَّل الدفعة مرتين.',
        'What if the connection drops while collecting?', 'The screen keeps the payment until it confirms it was recorded, so it is never recorded twice.'],
      PRICE_QA,
    ],
    ctaTitle: ['جرّب الحضور بالبطاقة وشاشة الاستقبال في مركزك', 'Try card attendance and the reception screen at your center'],
    seo: ['الحضور بالبطاقة والتحصيل بالإيصال الحراري', 'سجّل حضور الحصة بمسح بطاقة الطالب أو على جهاز الحضور الذاتي، وحصّل الرسوم واطبع إيصالًا حراريًا مرقّمًا من شاشة الاستقبال.',
      'Card attendance and thermal receipts', 'Take attendance with a card scan or a self check-in device, and collect fees with a numbered thermal receipt at the reception screen.'],
  },
  {
    slug: 'fees-receipts', key: 'lfee', mock: 'student-account',
    name: ['الرسوم والإيصالات', 'Fees and receipts'],
    eyebrow: ['التحصيل والمتأخرات', 'Payments and overdue amounts'],
    title: ['اعرف مَن عليه رسوم في كل لحظة', 'Know who owes what, at any moment'],
    lead: ['خطة دفع لكل اشتراك، وشهور تُضاف وحدها، ومتأخرات تراها على الصفحة الرئيسية، وإيصال حراري مرقّم برمز QR، ورسالة المستحقات إلى ولي الأمر بضغطة.',
      'A payment plan per enrollment, months added on their own, overdue amounts on the home page, a numbered thermal receipt with a QR code, and the fees message to the parent in one tap.'],
    facts: [
      ['الشهور تُضاف وحدها', 'يُضاف مستحق كل شهر في بدايته، وتُخصم الزيادة من الشهور القادمة.', 'Months add themselves', 'Each month’s fee is added at its start, and overpayments go to the coming months.'],
      ['المتأخرات أمامك', 'على الصفحة الرئيسية وفي قائمة المستحقات، مع ملخص يومي بها.', 'Overdue amounts in view', 'On the home page and the dues list, with a daily summary.'],
      ['إيصال لكل دفعة', 'مرقّم ومطبوع فورًا، برمز QR يفتح نسخته على الهاتف.', 'A receipt for every payment', 'Numbered and printed at once, with a QR code that opens a copy on a phone.'],
      ['المدرس لا يرى المبالغ', 'لا تظهر المستحقات ولا المدفوعات للمدرس في أي شاشة.', 'Teachers never see money', 'Dues and payments never show to a teacher, on any screen.'],
    ],
    shotsTitle: ['المال بوضوح', 'Money, clearly'],
    rows: [
      {
        shot: 'feat.reception.card', device: 'desk', path: '/pos', clip: 'clip.reception-collect',
        title: ['التحصيل في ثوانٍ', 'Collect in seconds'],
        text: ['امسح بطاقة الطالب، واختر المبلغ وطريقة الدفع، ثم «تحصيل وطباعة»: يُطبع الإيصال ويظهر رقمه.',
          'Scan the student’s card, pick the amount and the method, then “Collect & print”: the receipt prints and its number shows.'],
      },
      {
        shot: 'feat.payments.student', device: 'desk', path: '/admin/m/student/37',
        title: ['حساب الطالب في صفحة واحدة', 'A student’s account on one page'],
        text: ['المستحق حتى اليوم والمتأخرات والرصيد والاستحقاق القادم، وخطة الدفع لكل اشتراك، والأقساط بحالاتها، وسجل المدفوعات.',
          'Due until today, overdue, credit and the next due date, the payment plan of each enrollment, the installments with their status and the payment history.'],
      },
      {
        shot: 'feat.payments.overdue', device: 'desk', path: '/admin/m/student',
        title: ['المتأخرون في السداد', 'Who is behind on fees'],
        text: ['تصفية واحدة تعرض الطلاب المتأخرين في السداد، ومع كل طالب المستحق عليه، ويمكنك تصدير القائمة كما تراها.',
          'One filter lists the students behind on their fees, each with what they owe, and you can export the list as you see it.'],
      },
      {
        shot: 'feat.reminders.dues', device: 'desk', path: '/admin/reminders',
        title: ['رسالة المستحقات بضغطة', 'The fees message in one tap'],
        text: ['رسالة رسمية جاهزة إلى ولي أمر كل طالب مستحق عليه، والمبلغ في نصها، و«إرسال إلى التالي» يمرّ على الجميع.',
          'A formal message ready for the parent of every student who owes money, with the amount in it, and “Send the next one” walks through everyone.'],
      },
    ],
    formTitle: ['شاهد حسابات مركزك واضحة', 'See your center’s money, clearly'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك خطط الدفع والأقساط والمتأخرات والإيصالات، ونساعدك على نقل بيانات طلابك.',
      'Book a free 30-minute demo: we show you payment plans, installments, overdue amounts and receipts, and help you bring your students’ data over.'],
    faq: [
      ['هل يمكن التقسيط؟', 'نعم: اشتراك شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط على دفعات، مع رسوم التسجيل والخصم ويوم الاستحقاق.',
        'Can students pay in installments?', 'Yes: monthly, per session, full course or installments, with a registration fee, discounts and a due day.'],
      ['هل يمكن إلغاء دفعة سُجِّلت بالخطأ؟', 'نعم، بإلغاء الدفعة، ويبقى أثرها في السجل.', 'Can I cancel a payment recorded by mistake?', 'Yes, by voiding it; the record keeps a trace.'],
      ['هل يمكن الاسترداد؟', 'نعم، من رصيد الطالب أو من بنود مدفوعة تختارها، مع مبلغ مستقطع اختياري وإيصال استرداد مرقّم. ورسوم التسجيل لا تُسترد.',
        'Can I refund a student?', 'Yes, from the student’s credit or from paid items you pick, with an optional deduction and a numbered refund voucher. Registration fees are not refunded.'],
      PRICE_QA,
    ],
    ctaTitle: ['جرّب التحصيل والإيصالات في مركزك', 'Try payments and receipts at your center'],
    seo: ['تحصيل الرسوم والإيصالات والمتأخرات', 'خطط دفع وأقساط وشهور تُضاف تلقائيًا، ومتأخرات محسوبة لكل طالب، وإيصال حراري مرقّم برمز QR، ورسالة المستحقات لولي الأمر بضغطة.',
      'Fees, receipts and overdue amounts', 'Payment plans, installments, months added automatically, overdue amounts per student, numbered thermal receipts and the fees message in one tap.'],
  },
  {
    slug: 'center-website', key: 'lweb', mock: 'center-site', isNew: true,
    name: ['موقع المركز', 'Center website'],
    eyebrow: ['جديد: موقع المركز', 'New: the center website'],
    title: ['موقع لمركزك من بيانات النظام', 'A website for your center, from your data'],
    lead: ['موقع عام بأربعة تصاميم، بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص. تتحدث مواعيد المجموعات وحدها، وتصل طلبات الالتحاق إليك، والموقع مشمول في الباقة دون رسوم إضافية.',
      'A public site in four designs, in Arabic and English, on your center’s address or your own domain. Course times update by themselves, inquiries reach you, and the site is included in the plan with no extra fee.'],
    facts: [
      ['من بياناتك', 'صفحات الموقع المبدئي تُنشأ مسودات من اسم المركز وشعاره وأرقامه.', 'From your data', 'The starter pages are drafted from the center’s name, logo and phones.'],
      ['4 تصاميم', 'إشارة، وأكاديمي، ونضارة، وهادئ، بالألوان والخط اللذين تختارهما.', '4 designs', 'Signal, Academic, Fresh and Minimal, in the colors and font you choose.'],
      ['مواعيد تتحدث وحدها', 'المجموعات المنشورة تأخذ مواعيدها ومدرسها وصفها من النظام.', 'Times that update', 'Published groups take their times, teacher and grade from the system.'],
      ['طلبات الالتحاق', 'كل طلب من نموذج الموقع يصل إليك، وتفتح منه بضغطة نموذج الطالب ببياناته.', 'Inquiries', 'Every request from the site’s form reaches you, and one tap opens the student form with its details.'],
    ],
    shotsTitle: ['كما يراه الزوار، وكما تحرره أنت', 'As visitors see it, and as you edit it'],
    rows: [
      {
        shot: 'feat.center-website.public', device: 'desk', path: '',
        title: ['موقع مركزك كما يراه الزوار', 'Your center’s site as visitors see it'],
        text: ['تصميم «أكاديمي» باسم المركز وشعاره، وزرا «سجّل الآن» و«تعرّف على المجموعات»، والمجموعات المتاحة بمواعيدها.',
          'The “Academic” design with the center’s name and logo, the “Register now” and “See our courses” buttons, and the courses available with their times.'],
      },
      {
        shot: 'feat.center-website.editor', device: 'desk', path: '/admin/settings/website/pages/3', clip: 'clip.website-publish',
        title: ['تحرير ونشر بنفسك', 'Edit and publish yourself'],
        text: ['اختر قسمًا وعدّله بجوار معاينة حية، ثم اضغط «نشر» فيظهر التعديل للزوار.',
          'Pick a section and edit it beside a live preview, then press “Publish” and visitors see the change.'],
      },
      {
        shot: 'feat.center-website.courses', device: 'desk', path: '/courses',
        title: ['المجموعات ومواعيدها', 'Courses and their times'],
        text: ['صفحة المجموعات الدراسية تأخذ المادة والصف والمدرس والمواعيد من النظام، وتعرض الرسوم إن أردت، وحالة الأماكن دون أعداد.',
          'The courses page takes the subject, grade, teacher and times from the system, shows the fee if you want, and the seat status without numbers.'],
      },
      {
        shot: 'feat.center-website.public', device: 'phone',
        title: ['على هاتف ولي الأمر', 'On a parent’s phone'],
        text: ['الموقع نفسه على الهاتف، بقائمة مختصرة وزر «سجّل الآن».', 'The same site on a phone, with a compact menu and the “Register now” button.'],
      },
    ],
    formTitle: ['شاهد موقع مركزك قبل أن تنشره', 'See your center’s site before you publish it'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك التصاميم والصفحات والنشر وطلبات الالتحاق، ونساعدك على تجهيز موقعك.',
      'Book a free 30-minute demo: we show you the designs, the pages, publishing and the inquiries, and help you prepare your site.'],
    faq: [
      ['هل يعمل الموقع على نطاقي الخاص؟', 'نعم. أضف نطاقك وتحقق منه من «إعدادات المركز» ← «النطاق»، ثم اجعله النطاق الأساسي للموقع. ويبقى رابط المركز يعمل دائمًا.',
        'Can the site run on my own domain?', 'Yes. Add and verify your domain under “Center settings” → “Domain”, then make it the website’s main domain. The center address keeps working.'],
      ['هل تظهر أسماء الطلاب أو صورهم؟', 'لا تظهر أسماء الطلاب ولا القاعات ولا الأعداد، ولا تُنشر صورة طالب قبل تأكيد موافقة ولي الأمر، ولا صورة مدرس دون موافقته.',
        'Do students’ names or photos show?', 'Students’ names, rooms and numbers never show; a student’s photo is never published before the guardian’s consent is confirmed, nor a teacher’s photo without their consent.'],
      ['هل للموقع رسوم إضافية؟', 'لا، الموقع مشمول في الباقة.', 'Is there an extra fee for the website?', 'No, the website is included in the plan.'],
      PRICE_QA,
    ],
    ctaTitle: ['أنشئ موقع مركزك اليوم', 'Build your center’s website today'],
    seo: ['موقع لمركزك بمواعيد المجموعات ونموذج تسجيل', 'موقع عام لمركزك من بيانات النظام: المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم وبالعربية والإنجليزية، مشمول في الباقة.',
      'A website for your center, with sign-ups', 'A public site built from your data: courses and times, teachers and a sign-up form, in four designs, in Arabic and English, included in the plan.'],
  },
  // Phase 10: the Meta campaign's destination for «التعلّم» in «باقة التعلّم» — the claims of /features/learning (the
  // Learning plan's features, claims.md's approved P1 / P2 lines verbatim, help 21 / 23, /pricing's FAQ), its numbers
  // from the shared data (LEARNING_COPY_FACTS), no price (PRICE_QA: /pricing). No mock screen shows «التعلّم»: a
  // centered hero; the real screens (the showcase's, Phase 10 S6) after the demo form, and og.landing.learning-video.
  {
    slug: 'learning-video', key: 'llrn', mock: null,
    name: ['التعلّم الإلكتروني لطلاب مركزك', 'Online learning for your students'],
    eyebrow: ['باقة التعلّم', 'The Learning plan'],
    title: ['مقررات واختبارات وفيديو محمي لطلاب مركزك', 'Courses, quizzes and protected video for your students'],
    lead: ['مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو. كلها في «باقة التعلّم».',
      'Online courses, lessons and quizzes your students study in the center’s portal, encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video. All in the Learning plan.'],
    facts: [
      ['اختبارات بتصحيح تلقائي', 'يُصحَّح الاختبار تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس.', 'Auto-graded quizzes', 'Quizzes are graded automatically, except essays, which the teacher grades.'],
      ['جهاز واحد في الوقت نفسه', 'مشاهدة على جهاز واحد في الوقت نفسه، وحد لعدد الأجهزة.', 'One device at a time', 'One device at a time, and a limit on devices.'],
      ['يدخل الطالب بنفسه', 'برقم محموله أو بكوده ورقمه السري، ويتابع ولي الأمر تقدّمه ونتائجه.', 'Students sign in themselves', 'With their own mobile number or their code and PIN; guardians follow their progress and results.'],
      [`${LEARNING_COPY_FACTS.storage.ar} لملفات التعلّم`, 'ويمكن زيادتها بمساحة إضافية، ولا يُحذف شيء إذا امتلأت.',
        `${LEARNING_COPY_FACTS.storage.en} for learning files`, 'With extra storage when you need it; nothing is deleted if it fills up.'],
    ],
    shotsTitle: ['من داخل «التعلّم»', 'Inside “Learning”'],
    rows: [
      {
        shot: 'feat.learning.course', device: 'desk', path: '/admin/learning/courses/1',
        title: ['مقرر بوحداته ودروسه', 'A course with its units and lessons'],
        text: ['دروس نصية بمعادلات رياضية وفيزيائية ورموز كيميائية، ومحاضرات فيديو، وملفات PDF، واختبارات إلكترونية، في مقرر واحد لكل مادة.',
          'Text lessons with math, physics and chemistry formulas, video lectures, PDF files and online quizzes, in one course per subject.'],
      },
      {
        shot: 'feat.learning.player', device: 'phone', clip: 'clip.learn-player',
        title: ['فيديو محمي باسم الطالب', 'Protected video in the student’s name'],
        text: ['فيديوهات مشفّرة لا تعمل خارج حساب الطالب، وعلامة مائية متحركة تكشف من سرّب الفيديو.',
          'Encrypted videos that do not play outside the student’s account, and a moving watermark that reveals who leaked the video.'],
      },
      {
        shot: 'feat.learning.quiz-take', device: 'phone',
        title: ['اختبارات بتصحيح تلقائي', 'Auto-graded quizzes'],
        text: ['يحل الطالب الاختبار على هاتفه والوقت المتبقي أمامه، ويُصحَّح تلقائيًا عدا الأسئلة المقالية التي يصححها المدرس.',
          'The student takes the quiz on their phone with the time left in view, and it is graded automatically, except essays, which the teacher grades.'],
      },
      {
        shot: 'feat.learning.portal', device: 'phone',
        title: ['مقررات الطالب في بوابة المركز', 'The student’s courses in your portal'],
        text: ['يدخل الطالب برقم محموله أو بكوده ورقمه السري، فيجد مقرراته ونسبة تقدمه في كل مقرر.',
          'The student signs in with their own mobile number or their code and PIN, and finds their courses and their progress in each.'],
      },
    ],
    formTitle: ['شاهد «التعلّم» على مركز تجريبي', 'See “Learning” on a sample center'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك المقررات والاختبارات الإلكترونية على بيانات مركز تجريبي، ونساعدك على تجهيز مركزك.',
      'Book a free 30-minute demo: we show you online courses and quizzes on a sample center, and help you set up your own.'],
    faq: [
      ['هل «التعلّم» مشمول في الباقتين؟', 'لا. «التعلّم» مشمول في «باقة التعلّم» وفي التجربة المجانية، ولا تشمله «الباقة الأساسية». وينتقل مالك المركز من «الباقة الأساسية» إلى «باقة التعلّم» من صفحة «اشتراك المركز» في أي يوم من الفترة المدفوعة، ويدفع فرق السعر بين الباقتين عن الأيام المتبقية منها فقط. تجد الأسعار في صفحة [الأسعار](/pricing).',
        'Is “Learning” in both plans?', 'No. “Learning” is included in the Learning plan and in the free trial, not in the Basic plan. The center owner moves from the Basic plan to the Learning plan on the “Center subscription” page on any day of the paid period, and pays the price difference for the days left in it only. The prices are on the [pricing page](/pricing).'],
      ['هل يستطيع الطالب تسجيل الفيديو؟', 'لا توجد وسيلة تمنع تسجيل الشاشة تمامًا في المتصفح، ويمكن دائمًا تصوير الشاشة بهاتف آخر، لكن العلامة المائية تكشف صاحب الحساب.',
        'Can a student record a video?', 'Nothing can fully stop screen recording in a browser, and a screen can always be filmed with another phone, but the watermark reveals the account holder.'],
      ['ماذا يُحسب من مساحة ملفات التعلّم؟',
        `ملفات «التعلّم» كلها: ملفات PDF والصور والرسوم في الدروس، والفيديوهات التي ترفعها بعد تحويلها بكل جوداتها. ولا يُحسب الملف الأصلي للفيديو الذي يُحفظ ${LEARNING_COPY_FACTS.sourceKeptDays} يومًا لإعادة المعالجة، ولا دروس الفيديو من YouTube والمنصات الأخرى لأنها تبقى على تلك المنصات، ولا صور موقع المركز. وإذا امتلأت المساحة لا يُحذف شيء: تبقى الدروس كما هي، ويتوقف رفع ملفات جديدة حتى تزيد المساحة.`,
        'What counts toward the learning storage?',
        `Every file of “Learning”: the PDFs, pictures and diagrams in your lessons, and the videos you upload once they are converted, in all their qualities. A video’s original file, kept for ${LEARNING_COPY_FACTS.sourceKeptDays} days for reprocessing, does not count, nor do video lessons from YouTube and other platforms, because they stay on those platforms, nor your center website’s pictures. If the space fills up, nothing is deleted: your lessons stay as they are, and new uploads stop until you add space.`],
      PRICE_QA,
    ],
    ctaTitle: ['انشر أول مقرر لطلاب مركزك', 'Publish your first course for your students'],
    seo: ['مقررات واختبارات وفيديو محمي لطلاب مركزك', `مقررات ودروس واختبارات إلكترونية بتصحيح تلقائي في بوابة مركزك، وفيديوهات مشفّرة لا تعمل خارج حساب الطالب. في باقة التعلّم، جرّبها ${LEARNING_COPY_FACTS.trialDays} يومًا مجانًا.`,
      'Courses, quizzes and protected video for students', `Courses, lessons and auto-graded quizzes in your center’s portal, and encrypted videos that do not play outside the student’s account. ${LEARNING_COPY_FACTS.trialDays} days free.`],
  },
  // 2026-10-29: the Meta campaign's destination for «الكتب والمذكرات» (docs/CAMPAIGNS.md §13.5) — the claims of
  // /features/books (phase 1, docs/INVENTORY.md: no shipping, no push to guardians), no price (PRICE_QA: /pricing); no
  // mock shows the books: a centered hero with the «جديد» badge, the real screens after the demo form, og.landing.books.
  {
    slug: 'books', key: 'lbook', mock: null, isNew: true,
    name: ['الكتب والمذكرات', 'Books and handouts'],
    eyebrow: ['جديد: الكتب والمذكرات', 'New: books and handouts'],
    title: ['بِع كتب مركزك ومذكراته من شاشة الاستقبال', 'Sell your center’s books and handouts at the front desk'],
    lead: ['سجّل كتبك ومذكراتك برموزها الشريطية، واستلمها في المخزن، ثم بِعها أو سلّم النسخ المجانية لطلاب المجموعات بمسح بطاقة الطالب، وبِع لمن يشتري من خارج المركز بـ«بيع سريع». والمخزون والتقارير أمامك.',
      'Add your books and handouts with their barcodes, receive them into stock, then sell them or hand free copies to your groups’ students with a card scan, and sell to buyers from outside with a quick sale. The stock and the reports stay in view.'],
    facts: [
      ['بمسح بطاقة الطالب', 'تظهر نسخه المجانية المستحقة وأصناف مجموعاته، ثم «تحصيل وطباعة».', 'With a card scan', 'Their free copies due and their groups’ items show, then “Collect and print”.'],
      ['نسخة مجانية مرة واحدة', 'لكل طالب مشترك في المجموعة، ولا تُسلَّم له مرتين.', 'One free copy, once', 'For every student enrolled in the group, never handed over twice.'],
      ['ثمن الكتب وحدها', 'لا يُخصم من المبلغ شيء لمستحقات قديمة، ولا يُستخدم فيه رصيد الطالب.', 'The books’ money, on its own', 'None of it goes to old dues, and the student’s credit never pays for books.'],
      ['المخزون أمامك', 'الرصيد والمحجوز والمتاح لكل صنف، والجرد وتقارير المبيعات.', 'Stock in view', 'On hand, reserved and available for every item, stock counts and sales reports.'],
    ],
    shotsTitle: ['من المخزن إلى يد الطالب', 'From the shelf to the student’s hands'],
    rows: [
      {
        shot: 'feat.books.pos', device: 'desk', path: '/pos',
        title: ['تبويب «الكتب» في شاشة الاستقبال', 'The Books tab of the reception screen'],
        text: ['بعد مسح بطاقة الطالب: نسخه المجانية المستحقة، وطلباته الجاهزة بزر «تسليم»، وأصناف مجموعاته بأسعارها والمتاح منها، ثم «تحصيل وطباعة».',
          'After the card scan: the student’s free copies due, their ready orders with a Hand over button, and their groups’ items with prices and stock, then “Collect and print”.'],
      },
      {
        shot: 'feat.books.receive', device: 'desk', path: '/admin/books/receive',
        title: ['استلام بضاعة', 'Receive goods'],
        text: ['امسح كل نسخة أو ابحث عن الصنف، واكتب الكمية وتكلفة الوحدة ورقم فاتورة المورد، ثم احفظ الإذن فيزيد الرصيد فورًا.',
          'Scan each copy or search for the item, enter the quantity, the unit cost and the supplier invoice number, then save the receipt and the stock goes up at once.'],
      },
      {
        shot: 'feat.books.order', device: 'desk', path: '/admin/m/inv-order/20',
        title: ['طلب جاهز للاستلام', 'An order ready for pickup'],
        text: ['طلب مسبق حُجز له الصنف، و«إبلاغ بجاهزية الطلب» برسالة واتساب جاهزة لولي الأمر، و«تسليم» يُحصَّل عنده الثمن.',
          'A pre-order with its item reserved, “Notify: order ready” with a ready WhatsApp message to the guardian, and “Deliver”, where the price is collected.'],
      },
      {
        shot: 'feat.books.portal', device: 'phone',
        title: ['«كتبي» على هاتف ولي الأمر', '“My books” on a parent’s phone'],
        text: ['طلبات الطالب بحالاتها والنسخ المجانية المستلمة، والأسعار فقط إذا أظهر المركز المستحقات.',
          'The student’s orders and their status and the free copies received, with prices only when the center shows dues.'],
      },
    ],
    formTitle: ['شاهد الكتب والمذكرات على مركز تجريبي', 'See books and handouts on a sample center'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك الأصناف والملصقات وشاشة الاستقبال والتقارير، ونساعدك على تجهيز أصنافك.',
      'Book a free 30-minute demo: we show you the items, the labels, the reception screen and the reports, and help you set up your items.'],
    faq: [
      ['هل أستخدم الرمز الشريطي المطبوع على الكتاب؟', 'نعم: اكتب رقم ISBN أو EAN المطبوع على الصنف، أو امسحه بقارئ الرموز. وإن لم يكن للصنف رمز، مثل المذكرات التي يطبعها المركز، ينشئ النظام رمزًا داخليًا تطبعه على ملصقاته.',
        'Can I use the barcode printed on the book?', 'Yes: enter the ISBN or EAN printed on the item, or scan it. When an item has none, such as the handouts your center prints, the system creates an internal code that you print on its labels.'],
      ['هل يختلط ثمن الكتب بمستحقات الطالب؟', 'لا. المبلغ الذي يُدفع في الكتب يسددها وحدها، فلا يُخصم منه شيء لمستحقات قديمة، ولا يُستخدم رصيد الطالب في سداد الكتب. ويُطبع في إيصال الطالب المعتاد «اسم الصنف × العدد».',
        'Does book money mix with the student’s dues?', 'No. What is paid for books pays the books only: none of it goes to old dues, and the student’s credit never pays for books. The student’s usual receipt prints “item name × quantity”.'],
      ['هل الكتب والمذكرات في الباقتين؟', 'نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية.',
        'Are books and handouts in both plans?', 'Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee.'],
      PRICE_QA,
    ],
    ctaTitle: ['ابدأ بيع كتبك من شاشة الاستقبال', 'Start selling your books at the front desk'],
    seo: ['بيع الكتب والمذكرات من شاشة الاستقبال', 'سجّل الكتب والمذكرات برموزها الشريطية، واستلمها في المخزن، وبِعها أو سلّم النسخ المجانية لطلاب المجموعات بمسح بطاقة الطالب. جرّبه 14 يومًا مجانًا.',
      'Sell books and handouts at the front desk', 'Add books and handouts with their barcodes, receive them into stock, and sell them or hand free copies to your groups’ students with a card scan. 14 days free.'],
  },
  // 2026-10-29: «الحسابات» (the kit's `accounting` concept): every claim is /features/accounting's and help 40–45's
  {
    slug: 'accounting', key: 'lacc', mock: 'accounting', isNew: true,
    name: ['الحسابات', 'Accounting'],
    eyebrow: ['جديد: الحسابات', 'New: accounting'],
    title: ['اعرف أين ذهب كل جنيه في مركزك', 'Know where every pound of your center goes'],
    lead: ['كل تحصيل ومصروف في مركزك يُسجَّل في الدفاتر وحده، ونقدية الاستقبال في ورديات تُغلق بعدّ الصندوق، والمصروفات بحد يومي واعتماد، وقائمة الدخل وميزان المراجعة جاهزان متى أردتهما.',
      'Every payment and expense at your center is posted to the books by itself, the front desk’s cash runs in shifts closed with a count, expenses have a daily limit and an approval, and the income statement and the trial balance are ready whenever you want them.'],
    facts: [
      ['قيد مزدوج لكل عملية', 'كل تحصيل واسترداد وبيع ومصروف يُسجَّل في الدفاتر وحده، مدينه يساوي دائنه.', 'A double entry for each operation', 'Every payment, refund, sale and expense is posted by itself, its debit equal to its credit.'],
      ['وردية الصندوق', 'رصيد البداية، ثم النقدية المتوقعة والمعدودة والفرق وسببه عند الإغلاق.', 'Cash shifts', 'The opening float, then the expected and counted cash and the difference with its reason at the close.'],
      ['حد يومي للمصروفات', 'ما يتجاوز حد الكاشير ينتظر اعتماد صاحب المركز أو المحاسب.', 'A daily expense limit', 'Anything over a cashier’s limit waits for the owner’s or the accountant’s approval.'],
      ['صافي ربح الشهر', 'قائمة الدخل بجوار الشهر السابق، وصافي الربح على الصفحة الرئيسية.', 'This month’s net profit', 'The income statement beside the previous month, and the net profit on the home page.'],
    ],
    shotsTitle: ['من صندوق الاستقبال إلى قائمة الدخل', 'From the cash drawer to the income statement'],
    rows: [
      {
        shot: 'feat.accounting.pos-shift', device: 'desk', path: '/pos',
        title: ['تقرير الوردية في أي وقت', 'The shift report at any time'],
        text: ['رصيد البداية والإيصالات النقدية والإيرادات والمصروفات والإيداع والسحب حتى النقدية المتوقعة، والتحصيل حسب طريقة الدفع، وكل عملية برقمها ووقتها.',
          'The opening float, cash receipts, income, expenses, cash in and out up to the expected cash, collections by payment method, and every operation with its number and time.'],
      },
      {
        shot: 'feat.accounting.cash-panel', device: 'desk', path: '/pos',
        title: ['مصروف من الاستقبال', 'An expense at the front desk'],
        text: ['البند والمبلغ والمستفيد وصورة الإيصال، ويُنبَّه الموظف قبل الحفظ إن تجاوز مصروفه الحد اليومي فانتظر الاعتماد.',
          'The category, amount, payee and the receipt’s photo, and a notice before saving when the expense passes the daily limit and waits for approval.'],
      },
      {
        shot: 'feat.accounting.income-statement', device: 'desk', path: '/admin/accounting/reports',
        title: ['قائمة الدخل', 'The income statement'],
        text: ['إيرادات الفترة ومصروفاتها حسابًا حسابًا بجوار الفترة السابقة، وصافي الربح.', 'The period’s revenue and expenses account by account beside the previous period, and the net profit.'],
      },
      {
        shot: 'feat.accounting.dashboard', device: 'desk', path: '/admin',
        title: ['على الصفحة الرئيسية', 'On the home page'],
        text: ['صافي ربح هذا الشهر بإيراداته ومصروفاته، والنقدية في الخزائن والمصروفات المنتظرة، لمن يرى التقارير المالية.',
          'This month’s net profit with its revenue and expenses, and the cash in the treasuries with the expenses awaiting approval, for whoever sees the financial reports.'],
      },
    ],
    formTitle: ['شاهد الحسابات على مركز تجريبي', 'See accounting on a sample center'],
    formText: ['احجز عرضًا توضيحيًا مجانيًا لمدة 30 دقيقة: نعرض عليك وردية الصندوق و«إيرادات ومصروفات أخرى» والتقارير المالية، ونجيب عن أسئلة محاسبك.',
      'Book a free 30-minute demo: we show you the cash shift, “Other income and expenses” and the financial reports, and answer your accountant’s questions.'],
    faq: [
      ['هل الحسابات في الباقتين؟', 'نعم، في «الباقة الأساسية» و«باقة التعلّم»، وفي التجربة المجانية، دون رسوم إضافية.',
        'Is accounting in both plans?', 'Yes, in the Basic plan and the Learning plan, and in the free trial, with no extra fee.'],
      ['هل تغني «الحسابات» عن المحاسب؟', 'لا. يسجّل النظام كل عملية قيدًا مزدوجًا ويجهّز التقارير المالية، ويبقى للمحاسب أن يراجعها، ويعتمد المصروفات، ويسجّل القيود اليدوية. وتشمل الحسابات فواتير الموردين وسدادها وأعمار الديون والميزانية و«إقفال الفترة»، ولا تشمل تسويات المدرسين ولا ضريبة القيمة المضافة والإقرارات الضريبية ولا حساب الرواتب.',
        'Does accounting replace my accountant?', 'No. The system posts every operation as a double entry and prepares the financial reports; your accountant still reviews them, approves expenses and posts the manual journals. It includes supplier bills and payments, aging, the balance sheet and the period lock, but not teacher settlements, VAT or tax filing, or payroll.'],
      ['مركزي يعمل منذ مدة: هل تدخل بياناته السابقة؟', 'نعم. يُرحِّل النظام المستحقات والمدفوعات والاسترداد والكتب والمخزون السابقة إلى الدفاتر بتواريخها، ثم يكتب المالك أو المحاسب الرصيد الفعلي لكل خزينة في خطوة «بدء الحسابات»، ويُسجَّل الفرق في «جاري المالك».',
        'My center has been running for a while: does its history come in?', 'Yes. The system posts the past charges, payments, refunds, books and stock to the books on their own dates, then the owner or the accountant enters each treasury’s real balance in the “Start accounting” step, and the difference goes to the owner’s current account.'],
      PRICE_QA,
    ],
    ctaTitle: ['ابدأ حسابات مركزك اليوم', 'Start your center’s accounts today'],
    seo: ['حسابات مركزك التعليمي تُسجَّل وحدها', 'قيود تلقائية من كل تحصيل ومصروف، ووردية الصندوق في الاستقبال، وحد يومي للمصروفات، وقائمة الدخل وميزان المراجعة. جرّبه 14 يومًا مجانًا.',
      'Your center’s accounts, posted for you', 'Automatic entries from every payment and expense, cash shifts at the front desk, a daily expense limit, the income statement and trial balance. 14 days free.'],
  },
];

const HIDDEN_IN: Record<'ar' | 'en', { ar: boolean; en: boolean }> = { ar: { ar: false, en: true }, en: { ar: true, en: false } };

function shotsOf(c: LandingCopy, m: SeedMedia): SiteSection[] {
  return (['ar', 'en'] as const).flatMap((lang) => {
    const items = c.rows.flatMap((r) => {
      const still = m.ref(`${r.shot}.${r.device}.${lang}`);
      if (!still) return [];
      const clip = lang === 'ar' && r.clip ? m.ref(`${r.clip}.${r.device}.ar`) : null;
      const poster = clip ? m.ref(`${r.clip}.poster.${r.device}.ar`) : null;
      return [{
        title: l(...r.title), text: l(...r.text), bullets: [], mock: null, link: null, before: noText(),
        media: poster ?? still, clip, frame: r.device === 'phone' ? 'phone' as const : 'browser' as const, framePath: r.device === 'phone' ? null : r.path || null,
      }];
    });
    return items.length ? [section(`${c.key}shots${lang}`, 'feature-rows', 'alternate', { title: l(...c.shotsTitle), subtitle: noText(), items },
      { band: 'paper', hidden: HIDDEN_IN[lang] })] : [];
  });
}

function landingPage(c: LandingCopy): SeedPage {
  const id = (s: string) => `${c.key}${s}`;
  const build = (m: SeedMedia) => {
    const shots = shotsOf(c, m);
    const sections: SiteSection[] = [
      section(id('hero'), 'hero', c.mock ? 'mockup' : 'centered', {
        ...pageHero(l(...c.title), l(...c.lead), START_TRIAL(), DEMO_HERE(), c.isNew ? NEW_BADGE() : l(...c.eyebrow)),
        mock: c.mock,
        badges: [
          { icon: 'circle-check', text: l('14 يومًا مجانًا بكل المزايا', '14 days free, every feature') },
          { icon: 'circle-check', text: l('دون بيانات دفع', 'No payment details') },
          { icon: 'circle-check', text: l('بالعربية والإنجليزية', 'Arabic and English') },
        ],
      }, { band: 'paper' }),
      section(id('facts'), 'stats', 'facts', {
        title: l(...c.name), items: [], facts: c.facts.map(([ta, xa, te, xe]) => ({ title: l(ta, te), text: l(xa, xe) })),
      }, { band: 'paper' }),
      // the form before the screens: their pictures then sit beyond a phone's first screens, so the hero's text stays
      // the page's first paint (Lighthouse LCP / TBT), and the visitor meets the form early
      section(id('demo'), 'lead-form', 'split', {
        form: 'demo', title: l(...c.formTitle), text: l(...c.formText), submitLabel: l('إرسال الطلب', 'Send request'),
        successText: l('سيتواصل معك فريق المبيعات على رقم {{phone}} لتحديد موعد العرض.', 'Our sales team will call {{phone}} to arrange your demo.'),
      }, { band: 'white', anchor: 'demo' }),
      ...shots,
      section(id('faq'), 'faq', 'accordion', {
        title: l('الأسئلة الشائعة', 'Frequently asked questions'), items: c.faq.map(([qA, aA, qE, aE]) => qa(qA, aA, qE, aE)), jsonLd: true, more: null,
      }, { band: shots.length ? 'white' : 'paper' }),
      section(id('cta'), 'cta-band', 'contrast', ctaBand(
        l(...c.ctaTitle), l('تجربة مجانية لمدة 14 يومًا بكل المزايا، دون بيانات دفع.', 'A 14-day free trial with every feature, no payment details.'), START_TRIAL(), DEMO_HERE(),
      )),
    ];
    // a new landing page is noindex (newPageDoc('landing')): an ad's destination, never a search result
    return { sections, seo: { ...seo(...c.seo, true), ogImageMediaId: m.optional(`og.landing.${c.slug}`)?.mediaId ?? null } };
  };
  return {
    slug: `p/${c.slug}`,
    kind: 'landing',
    title: l(...c.name),
    nav: { header: false, footer: false, order: 40 },
    langs: ['ar', 'en'],
    legalVersion: null,
    ...withMedia(build),
  };
}

export const LANDING_PAGES: SeedPage[] = LANDINGS.map(landingPage);
