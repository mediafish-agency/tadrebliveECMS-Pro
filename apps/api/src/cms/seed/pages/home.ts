/**
 * The home page (`/`, `/en`): the M1.1 mock docs/design/mock/home.html, section by section (docs/DESIGN.md §9.5), as
 * Phase 6 rewrote it (docs/PHASE6-MARKETING-PLAN.md «B — content»), with the copy of docs/design/copy/home.md (which
 * mirrors this file).
 *
 * Choices the deck leaves to the seed: step 1 is the INSTANT variant with its `otp` visual (production signs up in
 * instant mode since 2026-10-15); the testimonials are placeholders and stay HIDDEN in both languages until real,
 * consented quotes replace them; the CTA band's WhatsApp line is the sales number (owner decision 2026-10-16). The
 * pricing teaser is bound to the plans (no price is written here). Every capability named here is live; the four Phase 5/3/4
 * features carry the «جديد» badge.
 */
import { BOOK_DEMO, HIDDEN, MORE_QUESTIONS, NEW_BADGE, NO_SHOT, START_TRIAL, ctaBand, l, link, noText, qa, section, seo } from '../kit.js';
import type { BentoVisual, MockScreen, SiteSection } from '@ecms/shared';
import { withMedia } from '../media/resolve.js';
import type { SeedMedia } from '../media/types.js';
import type { SeedPage } from '../types.js';
import { AUDIENCE_CARDS } from './audiences.js';
import { tourVideoSections } from './tour-video.js';

const hero = section('homehero', 'hero', 'split', {
  eyebrow: l('نظام إدارة المراكز التعليمية في مصر', 'Education center management for Egypt'),
  // SEO-D (owner decision O3, docs/design/copy/seo-keywords.md §6): the h1 names the home page's search term — a recorded
  // difference from the M1.1 mock's «مركزك التعليمي في نظام واحد» (test/cms-seed/mock-fidelity.spec.ts)
  title: l('إدارة مركزك التعليمي في نظام واحد', 'Run your education center in one system'),
  subtitle: l(
    'سجّل الحضور بمسح بطاقة الطالب، وحصّل الرسوم واطبع الإيصال في ثوانٍ، وأرسل الغياب والدرجات إلى أولياء الأمور من رقم مركزك على واتساب. ومعه موقع لمركزك وبوابة لأولياء الأمور.',
    'Take attendance with a card scan, collect fees and print the receipt in seconds, and send absences and marks to parents from your center’s own WhatsApp number. With a website for your center and a portal for parents.',
  ),
  primary: link('ابدأ تجربتك المجانية لمدة 14 يومًا', 'Start your 14-day free trial', '/signup'),
  secondary: BOOK_DEMO(),
  media: null,
  // `pos` in a split hero is the composed stage: the reception screen, the printed receipt, the parent's phone, the toast
  mock: 'pos',
  badges: [
    { icon: 'circle-check', text: l('كل المزايا خلال التجربة', 'Every feature during the trial') },
    { icon: 'circle-check', text: l('دون بيانات دفع', 'No payment details') },
    { icon: 'circle-check', text: l('بالعربية والإنجليزية', 'Arabic and English') },
  ],
  flow: [
    l('مسح البطاقة', 'Card scan'),
    l('تسجيل الحضور', 'Check-in'),
    l('التحصيل وطباعة الإيصال', 'Payment and receipt'),
    l('رسالة ولي الأمر', 'The parent’s message'),
  ],
}, { band: 'paper' });

/**
 * The trust bar: facts about the product, never invented customer counts (docs/DESIGN.md §9.13). Four, one row at 1440
 * (Phase 6 swapped «6 رسائل جاهزة» and «إيصال حراري» for the WhatsApp number and the website designs).
 */
const trust = section('hometrust', 'stats', 'facts', {
  title: l('لماذا ECMS Pro', 'Why ECMS Pro'),
  items: [],
  facts: [
    { title: l('قاعدة بيانات مستقلة', 'A database of its own'), text: l('لكل مركز، على رابطه الخاص', 'For every center, on its own address') },
    { title: l('14 يومًا مجانًا', '14 days free'), text: l('بكل المزايا ودون بيانات دفع', 'Every feature, no payment details') },
    {
      title: l('من رقم مركزك', 'From your own number'),
      text: l('رسائل واتساب بحالة التسليم والقراءة، والردود في صندوق واحد', 'WhatsApp messages with delivered and read ticks, and replies in one inbox'),
    },
    {
      title: l('4 تصاميم لموقعك', '4 website designs'),
      text: l('موقع لمركزك بالعربية والإنجليزية، تحرره بنفسك', 'A site for your center in Arabic and English, edited by you'),
    },
  ],
}, { band: 'paper' });

const pair = (beforeAr: string, titleAr: string, textAr: string, beforeEn: string, titleEn: string, textEn: string) => ({
  title: l(titleAr, titleEn), text: l(textAr, textEn), bullets: [], media: null, mock: null, link: null, before: l(beforeAr, beforeEn), ...NO_SHOT(),
});

/** Problem → solution: «قبل ECMS Pro» (`before`) → «مع ECMS Pro» (`title` + `text`). */
const pairs = section('homepairs', 'feature-rows', 'pairs', {
  title: l('ما تفعله اليوم بالورق، يتولاه النظام', 'What you do on paper today, the system takes over'),
  subtitle: l(
    'الكشوف الورقية ودفاتر التحصيل ومكالمات أولياء الأمور تستهلك وقت فريقك كل يوم. هذا ما يتغيّر من أول أسبوع.',
    'Paper registers, collection notebooks and calls to parents take your team’s time every day. Here is what changes in the first week.',
  ),
  items: [
    pair('كشف حضور ورقي لكل حصة، ثم نقله إلى دفتر في آخر اليوم.', 'كشف حضور على الشاشة', 'حاضر ومتأخر وبعذر وغائب بضغطة أو بمسح البطاقة، والتعديلات تُحفظ تلقائيًا.',
      'A paper register for every session, copied into a notebook at the end of the day.', 'An on-screen register', 'Present, late, excused or absent in one tap or a card scan, saved automatically.'),
    pair('إيصالات مكتوبة باليد، وحساب يدوي للمتبقي على كل طالب.', 'تحصيل من شاشة الاستقبال', 'إيصال حراري مرقّم يُطبع فورًا، والمستحق والرصيد محسوبان لكل طالب في كل لحظة.',
      'Handwritten receipts, and every student’s balance worked out by hand.', 'Payments at the reception screen', 'A numbered thermal receipt prints at once, and every student’s dues and credit are always up to date.'),
    pair('مكالمات ورسائل لأولياء الأمور واحدًا بعد الآخر.', 'رسائل واتساب من رقم المركز',
      'للغياب والمستحقات والدرجات، تُرسل بضغطة، ورسائل الغياب والدرجات تلقائيًا إن أردت، وتظهر حالة التسليم والقراءة. ويُسجَّل كل ما أُرسل حتى لا يتكرر دون قصد.',
      'Calls and messages to parents, one after another.', 'WhatsApp messages from the center’s number',
      'For absences, dues and marks, sent in one tap (absences and marks automatically too, if you want), with delivered and read ticks. Every message sent is logged, so none goes out twice by mistake.'),
    pair('ردود أولياء الأمور تصل إلى هواتف الموظفين الشخصية، ولا يتابعها أحد.', 'المحادثات في صندوق واحد',
      'تصل ردود أولياء الأمور إلى «محادثات واتساب» داخل النظام، ومعها الطالب المرتبط بالرقم، ويرد فريقك برقم المركز.',
      'Parents’ replies land on the staff’s personal phones, and nobody follows them up.', 'Chats in one inbox',
      'Parents’ replies reach “WhatsApp chats” inside the system, with the student linked to the number, and your team answers with the center’s number.'),
    pair('لا تعرف مَن تأخر في السداد إلا في آخر الشهر.', 'المتأخرات أمامك دائمًا', 'على الصفحة الرئيسية وفي قائمة المستحقات، مع إشعار فوري بكل تحصيل.',
      'You find out who is behind on payments only at the end of the month.', 'Overdue amounts always in view', 'On the home page and the dues list, with a live notification for every payment.'),
    pair('ولي الأمر يتصل ليسأل عن الحضور والدرجات والمواعيد.', 'بوابة لأولياء الأمور',
      'يدخل ولي الأمر برقم محموله فيرى الحضور والدرجات والنتائج المنشورة والمواعيد، دون مكالمة.',
      'Parents call to ask about attendance, marks and the schedule.', 'A portal for parents',
      'Parents sign in with their mobile number to see attendance, marks, published results and the schedule, with no phone call.'),
    pair('بيانات الطلاب موزعة بين ملفات إكسل وأوراق.', 'كل البيانات في مكان واحد', 'استيراد من إكسل بربط الأعمدة، وبحث وتصفية وتصدير في كل قائمة.',
      'Student data scattered across Excel files and paper.', 'All your data in one place', 'Import from Excel by matching columns, then search, filter and export every list.'),
  ],
}, { band: 'white' });

type Tile = {
  icon: string; title: [string, string]; text: [string, string]; size: 's' | 'm' | 'l'; href: string;
  visual: BentoVisual | null; isNew?: boolean;
  /** Phase 11: a tile drawn with a mock screen instead of a small visual (the dashboard's «kpis») */
  mock?: MockScreen;
};
/** A bento tile: the whole tile links to the feature page (its label is the tile's title). */
const tile = (t: Tile) => ({
  icon: t.icon, title: l(...t.title), text: l(...t.text), media: null, mock: t.mock ?? null, size: t.size,
  link: { label: l(...t.title), href: t.href }, visual: t.visual, soon: false, ...(t.isNew ? { badge: NEW_BADGE() } : {}), ...NO_SHOT(),
});

/**
 * Rows of 7 + 5 and 5 + 7, then 4 + 4 + 4 twice, then 7 + 5 (docs/DESIGN.md §9.7): twelve tiles, the catalog's limit.
 * The four new features and Phase 10's «التعلّم» are small icon tiles with the «جديد» badge (BENTO_VISUALS has no picture
 * for them; the showcase rows below draw the four). The desktop app («قريبًا»), the center address and the tadreb.live
 * connection stay on /features. Phase 11: the last row is the dashboard (its «kpis» mock screen) and the groups with
 * their schedules; the roles and the import tiles gave them their places (both stay on /features, the roles tile's text
 * on its overview card, the import tile's on the import card). 2026-10-29: «الكتب والمذكرات» («جديد») took the reminders
 * tile's place (its text moved to the reminders card on /features); then «الحسابات» («جديد») the WhatsApp chats tile's.
 */
const bento = section('homebento', 'feature-bento', 'default', {
  title: l('كل ما يحتاجه المركز في يومه', 'Everything a center needs in a day'),
  subtitle: l(
    'من أول طالب يدخل من الباب إلى ملخص اليوم عند الإغلاق. اختر ميزة لتعرف تفاصيلها.',
    'From the first student through the door to the day’s summary at closing. Pick a feature to learn more.',
  ),
  items: [
    tile({
      icon: 'clipboard-check', size: 'l', visual: 'attendance', href: '/features/attendance',
      title: ['الحضور والحضور الذاتي', 'Attendance and self check-in'],
      text: ['كشف لكل حصة بأربع حالات واختصارات لوحة المفاتيح ومسح البطاقة. وعند الباب يمسح الطالب بطاقته بنفسه على جهاز الحضور الذاتي.',
        'A register for every session with four statuses, keyboard shortcuts and card scanning. At the door, students scan their own card on the self check-in device.'],
    }),
    tile({
      icon: 'scan-line', size: 'm', visual: 'receipt', href: '/features/reception',
      title: ['شاشة الاستقبال والإيصالات', 'Reception screen and receipts'],
      text: ['امسح البطاقة فتظهر مستحقات الطالب وحصصه. حصّل بلوحة الأرقام، واطبع إيصالًا حراريًا يحمل رمز QR لعرضه على الهاتف.',
        'Scan a card to see the student’s dues and sessions. Collect on the keypad and print a thermal receipt with a QR code to view it on a phone.'],
    }),
    tile({
      icon: 'banknote', size: 'm', visual: 'months', href: '/features/payments',
      title: ['المدفوعات والأقساط والاسترداد', 'Payments, installments and refunds'],
      text: ['اشتراك شهري أو بالحصة أو الدورة كاملة أو بالتقسيط. تُضاف الشهور تلقائيًا، ويُحسب الرصيد والمتأخرات، وللاسترداد إيصال خاص.',
        'Monthly, per session, full course or installments. Months are added automatically, credit and overdue amounts are tracked, and refunds get their own voucher.'],
    }),
    tile({
      icon: 'graduation-cap', size: 'l', visual: 'marks', href: '/features/marks',
      title: ['الدرجات ونتائج واتساب', 'Marks and WhatsApp results'],
      text: ['التسميع والواجب في كشف الحضور، واختبارات تُنشر نتائجها، ورابط نتائج خاص بكل طالب يصل إلى ولي الأمر عبر واتساب بعد كل حصة.',
        'Recitation and homework on the attendance register, exams with results you publish, and a private results link for every student that reaches the parent on WhatsApp after each session.'],
    }),
    tile({
      icon: 'message-circle', size: 's', visual: null, isNew: true, href: '/features/whatsapp-business',
      title: ['واتساب للأعمال', 'WhatsApp Business'],
      text: ['رسائل المركز من رقمه مباشرة، بحالة التسليم والقراءة، أو تلقائيًا بعد حفظ الكشف.',
        'The center’s messages from its own number, with delivered and read ticks, or automatically once the register is saved.'],
    }),
    // 2026-10-29: «الحسابات» takes the WhatsApp chats tile (twelve is the limit; the chats are on this page three more times —
    // the pairs' «المحادثات في صندوق واحد», the «الجديد» showcase's chat screen and the product tour's second tab); its
    // interactive screen is in the «الجديد» showcase below; /features/whatsapp-chat stays on /features and in the footer
    tile({
      icon: 'calculator', size: 's', visual: null, isNew: true, href: '/features/accounting',
      title: ['الحسابات', 'Accounting'],
      text: ['قيود تلقائية من كل عملية، ووردية الصندوق في الاستقبال، وقائمة الدخل كل شهر.', 'Automatic entries from every operation, cash shifts at the front desk and the income statement every month.'],
    }),
    tile({
      icon: 'globe', size: 's', visual: null, isNew: true, href: '/features/center-website',
      title: ['موقع المركز', 'Center website'],
      text: ['المجموعات ومواعيدها والمدرسون ونموذج تسجيل، بأربعة تصاميم.', 'Courses and their schedules, teachers and a sign-up form, in four designs.'],
    }),
    tile({
      icon: 'smartphone', size: 's', visual: null, isNew: true, href: '/features/portal',
      title: ['بوابة الطلاب وأولياء الأمور', 'Student and guardian portal'],
      text: ['الحضور والدرجات والنتائج والمواعيد على هاتف ولي الأمر.', 'Attendance, marks, results and the schedule on the parent’s phone.'],
    }),
    // 2026-10-29: «الكتب والمذكرات» takes the reminders tile (twelve is the limit; WhatsApp's tile and the pairs above carry
    // the messages); /features/reminders stays on /features, its card carrying this tile's former text
    tile({
      icon: 'book', size: 's', visual: null, isNew: true, href: '/features/books',
      title: ['الكتب والمذكرات', 'Books and handouts'],
      text: ['بيع الكتب والمذكرات وتسليم النسخ المجانية من شاشة الاستقبال، والمخزون محسوب لكل صنف.',
        'Sell books and handouts and hand over free copies at the reception screen, with the stock kept for every item.'],
    }),
    // Phase 10: the built-in «التعلّم» of «باقة التعلّم» takes the tadreb.live connection's tile (twelve is the limit, and
    // two learning tiles side by side would read as one feature); /features/lms stays on /features and in the footer
    tile({
      icon: 'presentation', size: 's', visual: null, isNew: true, href: '/features/learning',
      title: ['التعلّم الإلكتروني', 'Online learning'],
      text: ['في باقة التعلّم: مقررات ودروس واختبارات إلكترونية يدرسها طلابك في بوابة المركز.',
        'In the Learning plan: online courses, lessons and quizzes your students study in the center’s portal.'],
    }),
    tile({
      icon: 'layout-dashboard', size: 'l', visual: null, mock: 'kpis', href: '/features/dashboard',
      title: ['لوحة المتابعة', 'Dashboard'],
      text: ['مؤشرات المركز اليوم وحصصه بحالاتها، وأكثر الطلاب تأخرًا في السداد مع التحصيل بضغطة، وإشعارات فورية لفريقك.',
        'Today’s figures and sessions with their status, the students most behind on fees with one-tap collection, and live notifications for your team.'],
    }),
    tile({
      icon: 'calendar-days', size: 'm', visual: null, href: '/features/groups-schedules',
      title: ['المجموعات والمواعيد', 'Groups and schedules'],
      text: ['مواعيد أسبوعية لكل مجموعة، وحصص تُنشأ وحدها، والمدرسون والمواد والصفوف والقاعات.',
        'A weekly schedule for every group, sessions created on their own, and your teachers, subjects, grades and rooms.'],
    }),
  ],
}, { band: 'paper', anchor: 'features' });

/**
 * Phase 10 (S6): with the media library the «التعلّم» tile shows the protected lecture (its moving watermark) in a browser
 * frame instead of its icon — one picture for both languages (the bento is one section; the slides are the center's
 * content, not the app's interface); the frame keeps the picture's shape in the tile's row (a bare picture would stretch
 * to the row's height). Without the media the tile is the icon tile above.
 */
function bentoOf(m: SeedMedia): SiteSection {
  const lecture = m.ref('feat.learning.lecture.desk.ar');
  if (!lecture) return bento;
  const data = bento.data as { items: { link: { href: string } | null }[] };
  return { ...bento, data: { ...data, items: data.items.map((it) => (it.link?.href === '/features/learning' ? { ...it, media: lecture, frame: 'browser', framePath: '' } : it)) } } as SiteSection;
}

type Row = { mock: MockScreen; title: [string, string]; text: [string, string]; bullets: [string, string][]; more: [string, string, string] };
const row = (r: Row) => ({
  title: l(...r.title), text: l(...r.text), bullets: r.bullets.map(([ar, en]) => l(ar, en)), media: null, mock: r.mock, link: link(...r.more),
  before: noText(), badge: NEW_BADGE(), ...NO_SHOT(),
});

/**
 * «الجديد في ECMS Pro»: the four features of Phases 3–5, each with its mock screen (the tour does not repeat them but chat);
 * 2026-10-29: «الحسابات» first, with the INTERACTIVE mock screen `accounting` (four screens behind tabs the visitor picks).
 */
const showcase = section('homenew', 'feature-rows', 'alternate', {
  title: l('الجديد في ECMS Pro', 'New in ECMS Pro'),
  subtitle: l(
    'الحسابات ووردية الصندوق، وواتساب للأعمال من رقم مركزك، ومحادثات واتساب، وموقع لكل مركز، وبوابة لأولياء الأمور. كلها مشمولة في الباقتين، دون رسوم إضافية.',
    'Accounting and cash shifts, WhatsApp Business from your center’s number, WhatsApp chats, a website for every center and a portal for parents. All included in both plans, with no extra fee.',
  ),
  items: [
    row({
      mock: 'accounting',
      title: ['الحسابات: كل جنيه في مكانه', 'Accounting: every pound in its place'],
      text: ['كل تحصيل ومصروف قيدٌ مزدوج يُسجَّل وحده، ونقدية الاستقبال في ورديات تُغلق بعدّ الصندوق، والتقارير المالية جاهزة. اضغط التبويبات لترى الشاشات.',
        'Every payment and expense is posted as a double entry by itself, the front desk’s cash runs in shifts closed with a count, and the financial reports are ready. Press the tabs to see the screens.'],
      bullets: [
        ['وردية الصندوق: النقدية المتوقعة والمعدودة والفرق وسببه.', 'Cash shifts: the expected and counted cash, and the difference with its reason.'],
        ['«إيرادات ومصروفات أخرى» من الاستقبال، بإذن مطبوع لكل عملية.', '“Other income and expenses” at the front desk, with a printed voucher for each.'],
        ['حد يومي لمصروفات كل كاشير، وما يتجاوزه ينتظر الاعتماد.', 'A daily expense limit per cashier; anything over it waits for approval.'],
        ['قائمة الدخل وميزان المراجعة ودفتر النقدية متى أردت.', 'The income statement, the trial balance and the cash book whenever you want.'],
      ],
      more: ['تفاصيل الحسابات', 'More about accounting', '/features/accounting'],
    }),
    row({
      mock: 'wa-status',
      title: ['رسائل المركز من رقمه على واتساب للأعمال', 'The center’s messages from its own WhatsApp Business number'],
      text: ['اربط رقم مركزك، فتُرسل رسائل الغياب والمستحقات والدرجات ونتائج الاختبارات بضغطة من رقم المركز، دون فتح واتساب على أي جهاز.',
        'Connect your center’s number, and absence, dues, marks and exam-result messages go out in one tap from the center’s number, without opening WhatsApp on any device.'],
      bullets: [
        ['حالة كل رسالة: تم الإرسال، ثم تم التسليم، ثم تمت القراءة.', 'Every message’s status: sent, then delivered, then read.'],
        ['إرسال تلقائي اختياري بعد حفظ الكشف أو الدرجات أو نشر النتائج.', 'Optional automatic sends once the register or the marks are saved, or results published.'],
        ['رموز الدخول إلى البوابة من رقم المركز نفسه.', 'Portal sign-in codes from the center’s own number.'],
        ['حسابك لدى Meta باسم مركزك، ولا يضيف ECMS Pro أي رسوم على الرسائل.', 'Your Meta account in your center’s name; ECMS Pro adds no fee for messages.'],
      ],
      more: ['تفاصيل واتساب للأعمال', 'More about WhatsApp Business', '/features/whatsapp-business'],
    }),
    row({
      mock: 'chat',
      title: ['محادثات واتساب: كل الردود في صندوق واحد', 'WhatsApp chats: every reply in one inbox'],
      text: ['تصل ردود أولياء الأمور والطلاب إلى النظام لا إلى هواتف الموظفين، فيرد فريقك برقم المركز ويعرف مع كل محادثة الطالب المرتبط بالرقم.',
        'Replies from parents and students reach the system, not the staff’s phones: your team answers with the center’s number and sees the student linked to each conversation.'],
      bullets: [
        ['غير المقروءة، والمسندة إليّ، والمغلقة، وبحث بالاسم أو الرقم.', 'Unread, assigned to me and closed, plus search by name or number.'],
        ['إسناد المحادثة إلى زميل، وإغلاقها بعد إنهائها.', 'Assign a conversation to a colleague, and close it once it is done.'],
        ['الصور والمستندات والرسائل الصوتية، وقوالب معتمدة بعد انتهاء نافذة الرد.', 'Photos, documents and voice messages, and approved templates once the reply window closes.'],
        ['افتراضيًا لمالك المركز ومدير المركز والسكرتير، ولا تظهر للمدرسين.', 'By default for the owner, the administrator and the secretary — never teachers.'],
      ],
      more: ['تفاصيل محادثات واتساب', 'More about WhatsApp chats', '/features/whatsapp-chat'],
    }),
    row({
      mock: 'center-site',
      title: ['موقع لمركزك على رابطه أو نطاقك الخاص', 'A website for your center, on its address or your own domain'],
      text: ['موقع عام تنشئه من بيانات مركزك وتحرره بنفسك: المجموعات ومواعيدها، والمدرسون، ونموذج يصل إليك طلبَ التحاق.',
        'A public site you build from your center’s data and edit yourself: courses and their schedules, teachers, and a form that reaches you as an inquiry.'],
      bullets: [
        ['أربعة تصاميم جاهزة تعدّل ألوانها وخطها.', 'Four ready designs whose colors and font you adjust.'],
        ['مواعيد المجموعات تتحدث تلقائيًا من النظام.', 'Course schedules update automatically from the system.'],
        ['طلبات الالتحاق تصل إليك، وتفتح منها نموذج الطالب ببياناته بضغطة.', 'Inquiries reach you, and one tap opens the student form with their details.'],
        ['بالعربية والإنجليزية، على رابط مركزك أو نطاقك الخاص.', 'In Arabic and English, on your center’s address or your own domain.'],
      ],
      more: ['تفاصيل موقع المركز', 'More about the center website', '/features/center-website'],
    }),
    row({
      mock: 'portal',
      title: ['بوابة الطلاب وأولياء الأمور', 'The student and guardian portal'],
      text: ['يدخل ولي الأمر برقم محموله ورمز يصله عبر واتساب، فيتابع أبناءه في المركز من هاتفه، دون مكالمة.',
        'Parents sign in with their mobile number and a code sent on WhatsApp, and follow their children at the center from their phone, with no phone call.'],
      bullets: [
        ['الحضور، والتسميع والواجب، والاختبارات والنتائج المنشورة، والمواعيد.', 'Attendance, recitation and homework, published exams and results, and the schedule.'],
        ['المستحقات والإيصالات فقط إذا فعّلها المركز.', 'Dues and receipts only if the center turns them on.'],
        ['كل رقم يرى طلابه فقط، ولا يرى بيانات غيرهم.', 'Every number sees its own students only, never anyone else’s.'],
        ['رابط دخول برمز QR لمن لا يستخدم واتساب.', 'A login link with a QR code for parents who do not use WhatsApp.'],
      ],
      more: ['تفاصيل البوابة', 'More about the portal', '/features/portal'],
    }),
  ],
}, { band: 'white', anchor: 'new' });

const persona = (icon: string, title: [string, string], text: [string, string], bullets: [string, string][]) => ({
  icon, title: l(...title), text: l(...text), link: null, bullets: bullets.map(([ar, en]) => l(ar, en)),
});

/** «لمن ECMS Pro؟»: the four people a center's day runs through (docs/PHASE6-MARKETING-PLAN.md goal 1). */
const who = section('homewho', 'feature-grid', 'cards', {
  title: l('لمن ECMS Pro؟', 'Who ECMS Pro is for'),
  subtitle: l('لكل من يعمل في المركز ما يحتاجه، ولولي الأمر ما يطمئنه.', 'Everyone at the center gets what they need, and parents get peace of mind.'),
  columns: 4,
  items: [
    persona('user-round', ['مالك المركز', 'The center owner'], ['صورة المركز كله في نظرة واحدة، دون أن تسأل أحدًا.', 'The whole center at a glance, without asking anyone.'], [
      ['المحصَّل هذا الشهر والمتأخرات على الصفحة الرئيسية.', 'Collected this month and overdue amounts on the home page.'],
      ['إشعار فوري بكل تحصيل، وملخص يومي بالمتأخرات.', 'A live notification for every payment, and a daily overdue summary.'],
      ['أدوار وصلاحيات لكل مستخدم.', 'Roles and permissions for every user.'],
      ['اشتراك المركز وفواتيره في صفحة واحدة.', 'The center’s subscription and its invoices on one page.'],
    ]),
    persona('scan-line', ['السكرتير وموظف الاستقبال', 'The secretary and the front desk'], ['التحصيل والحضور والرسائل من شاشة واحدة.', 'Payments, attendance and messages from one screen.'], [
      ['امسح البطاقة فتظهر حصص الطالب ومستحقاته.', 'Scan a card to see the student’s sessions and dues.'],
      ['إيصال حراري يُطبع فورًا.', 'A thermal receipt that prints at once.'],
      ['رسائل الغياب والمستحقات بضغطة.', 'Absence and dues messages in one tap.'],
      ['ردود أولياء الأمور في «محادثات واتساب».', 'Parents’ replies in “WhatsApp chats”.'],
    ]),
    persona('graduation-cap', ['المدرس', 'The teacher'], ['حصصه ودرجات طلابه، دون المبالغ.', 'Their sessions and students’ marks, never the money.'], [
      ['كشف الحضور بالأرقام أو بمسح البطاقة.', 'The register by number keys or card scans.'],
      ['التسميع والواجب في الكشف نفسه.', 'Recitation and homework on the same register.'],
      ['اختبارات تُنشر نتائجها متى قرر.', 'Exams whose results they publish when they decide.'],
      ['رسائل الدرجات لمجموعاته بنفسه.', 'Marks messages for their own groups.'],
    ]),
    persona('smartphone', ['ولي الأمر', 'The parent'], ['يعرف كل شيء عن ابنه من هاتفه.', 'Knows how their child is doing from their phone.'], [
      ['رسالة الغياب في يومها، والدرجات بعد الحصة.', 'The absence message on the day, marks after the session.'],
      ['رابط نتائج خاص لكل طالب.', 'A private results link for every student.'],
      ['بوابة بالحضور والدرجات والمواعيد.', 'A portal with attendance, marks and the schedule.'],
      ['إيصال برمز QR يفتح على الهاتف.', 'A receipt with a QR code that opens on the phone.'],
    ]),
  ],
}, { band: 'paper', anchor: 'who' });

/**
 * 2026-10-30: the three audience pages (pages/audiences.ts), right after the people inside a center: a tutor or a teacher on
 * their own finds their page from here. A recorded addition to the mock's blocks (test/cms-seed/mock-fidelity.spec.ts);
 * the h1, the title and the description stay K01's.
 */
const audiences = section('homeaudiences', 'feature-grid', 'cards', {
  title: l('مدرس وحدك أم صاحب مركز؟', 'On your own, or running a center?'),
  subtitle: l('اختر ما يشبه عملك، واقرأ ما كتبناه لك.', 'Pick what looks like your work, and read what we wrote for you.'),
  columns: 3,
  items: AUDIENCE_CARDS.map((c) => ({
    icon: c.icon, title: l(...c.title), text: l(...c.text), link: link(c.link[0], c.link[1], `/features/${c.slug}`), bullets: [],
  })),
}, { band: 'white', anchor: 'audiences' });

type Tab = {
  icon: string; label: [string, string]; title: [string, string]; text: [string, string]; bullets: [string, string][];
  more: [string, string, string]; mock: MockScreen; isNew?: boolean;
  /** Phase 7 (P7-E): the real screen of the tab (`<shot>.<device>.<lang>`), its browser path, its Arabic loop clip */
  real: { shot: string; device: 'desk' | 'phone'; path?: string; clip?: string };
};
const tab = (t: Tab) => ({
  label: l(...t.label), title: l(...t.title), text: l(...t.text), media: null, mock: t.mock, icon: t.icon,
  bullets: t.bullets.map(([ar, en]) => l(ar, en)), link: link(...t.more), ...(t.isNew ? { badge: NEW_BADGE() } : {}), ...NO_SHOT(),
});

/** A tab with its real screenshot (and, on the Arabic page, its loop clip) instead of the mock screen; null without it. */
function realTab(t: Tab, m: SeedMedia, lang: 'ar' | 'en') {
  const r = t.real;
  const still = m.ref(`${r.shot}.${r.device}.${lang}`);
  if (!still) return null;
  const clip = lang === 'ar' && r.clip ? m.ref(`${r.clip}.${r.device}.ar`) : null;
  const poster = clip ? m.ref(`${r.clip}.poster.${r.device}.ar`) : null;
  return {
    ...tab(t), mock: null, media: poster ?? still, clip, frame: r.device === 'phone' ? 'phone' as const : 'browser' as const,
    framePath: r.device === 'phone' ? null : r.path || null,
  };
}

const TOUR_TITLE = () => l('جولة في النظام', 'Product tour');
const TOUR_LEAD = () => l('هذه هي الشاشات التي يعمل عليها فريقك كل يوم، كما تظهر في النظام.', 'These are the screens your team works on every day, as they appear in the system.');

/**
 * The tour with the real screens (Phase 7): one section per language — the Arabic one keeps the id `hometour` — each
 * hidden in the other language, both anchored `#tour`; the mock screens' tour (`hometour`) when the library has not got
 * every screen.
 */
function tourSections(m: SeedMedia): SiteSection[] {
  const per = (['ar', 'en'] as const).map((lang) => TABS.map((t) => realTab(t, m, lang)));
  if (per.some((tabs) => tabs.some((x) => x === null))) return [tour];
  return per.map((tabs, i) => section(i === 0 ? 'hometour' : 'hometouren', 'product-tour', 'tabs', {
    title: TOUR_TITLE(), subtitle: TOUR_LEAD(), tabs: tabs as NonNullable<(typeof tabs)[number]>[],
  }, { band: 'ink', anchor: 'tour', hidden: i === 0 ? { ar: false, en: true } : { ar: true, en: false } }));
}

/** The ink band: six screens as they appear in the system (the five daily ones and the WhatsApp inbox; six is the limit). */
const TABS: Tab[] = [
    ({
      icon: 'clipboard-check', mock: 'attendance', label: ['كشف الحضور', 'Attendance register'], title: ['كشف الحضور', 'Attendance register'],
      real: { shot: 'feat.attendance.sheet-done', device: 'desk', path: '/admin/attendance/409', clip: 'clip.absence-send' },
      text: ['افتح حصة اليوم، وسجّل حضور المجموعة كلها في أقل من دقيقة.', 'Open today’s session and take the whole group’s attendance in under a minute.'],
      bullets: [
        ['حاضر ومتأخر وبعذر وغائب بضغطة، أو بالأرقام 1 إلى 4 من لوحة المفاتيح.', 'Present, late, excused or absent in one tap, or keys 1 to 4.'],
        ['«الكل حاضر» و«الباقون غائبون» لإنهاء الكشف بسرعة.', '“All present” and “Rest absent” finish the register quickly.'],
        ['درجة التسميع والواجب في الصف نفسه، ورسالة ولي الأمر جاهزة.', 'Recitation and homework marks on the same row, and the parent’s message ready.'],
      ],
      more: ['تفاصيل تسجيل الحضور', 'More about attendance', '/features/attendance'],
    }),
    ({
      icon: 'messages-square', mock: 'chat', isNew: true, label: ['محادثات واتساب', 'WhatsApp chats'], title: ['محادثات واتساب', 'WhatsApp chats'],
      real: { shot: 'feat.whatsapp-chat.inbox', device: 'desk', path: '/admin/chat/7', clip: 'clip.chat-reply' },
      text: ['ردود أولياء الأمور على رقم المركز في صندوق واحد، يرد منه فريقك دون هواتف شخصية.',
        'Parents’ replies to the center’s number in one inbox, answered by your team without personal phones.'],
      bullets: [
        ['غير المقروءة والمسندة إليّ والمغلقة في تصفية واحدة.', 'Unread, assigned to me and closed, one filter away.'],
        ['الطالب المرتبط بالرقم بجوار كل محادثة.', 'The student linked to the number beside every conversation.'],
        ['نافذة الرد 24 ساعة، ثم قوالب معتمدة.', 'A 24-hour reply window, then approved templates.'],
      ],
      more: ['تفاصيل محادثات واتساب', 'More about WhatsApp chats', '/features/whatsapp-chat'],
    }),
    ({
      icon: 'scan-face', mock: 'kiosk', label: ['الحضور الذاتي', 'Self check-in'], title: ['الحضور الذاتي وبطاقة الطالب', 'Self check-in and student cards'],
      real: { shot: 'feat.attendance.kiosk', device: 'desk', path: '/kiosk' },
      text: ['ضع جهازًا عند الباب، فيمسح كل طالب بطاقته ويدخل حصته دون انتظار.', 'Put a device at the door: every student scans their card and walks into the session without queuing.'],
      bullets: [
        ['يعرض اسم الطالب وحصته فقط، دون مبالغ أو درجات.', 'Shows the student’s name and session only, never amounts or marks.'],
        ['يُحتسب الطالب متأخرًا تلقائيًا حسب إعدادات المركز.', 'Late arrivals are marked late automatically, by your center’s rule.'],
        ['بطاقات بشعار المركز ورمز QR ورمز شريطي، تُطبع على ورق A4 أو طابعة بطاقات.', 'Cards with your logo, a QR code and a barcode, printed on A4 or a card printer.'],
      ],
      more: ['تفاصيل الحضور الذاتي', 'More about self check-in', '/features/attendance'],
    }),
    ({
      icon: 'banknote', mock: 'student-account', label: ['حساب الطالب', 'Student account'], title: ['حساب الطالب', 'Student account'],
      real: { shot: 'feat.payments.student', device: 'desk', path: '/admin/m/student/37' },
      text: ['كل ما على الطالب وما دفعه في صفحة واحدة، محسوب دائمًا.', 'Everything a student owes and has paid on one page, always up to date.'],
      bullets: [
        ['خطة دفع لكل اشتراك: شهري، أو بالحصة، أو الدورة كاملة، أو تقسيط.', 'A payment plan per enrollment: monthly, per session, full course or installments.'],
        ['الشهور تُضاف تلقائيًا، والزيادة تبقى رصيدًا يُخصم من الشهور القادمة.', 'Months are added automatically; overpayments stay as credit for the coming months.'],
        ['استرداد بإيصال خاص، مع سحب الطالب من مجموعاته إن أردت.', 'Refunds with their own voucher, and an option to withdraw the student from their groups.'],
      ],
      more: ['تفاصيل المدفوعات والأقساط', 'More about payments', '/features/payments'],
    }),
    ({
      icon: 'graduation-cap', mock: 'results', label: ['نتائج الطالب', 'Student results'], title: ['نتائج الطالب على هاتف ولي الأمر', 'Results on the parent’s phone'],
      real: { shot: 'feat.marks.results-phone', device: 'phone', clip: 'clip.marks-results' },
      text: ['لكل طالب رابط نتائج خاص يفتح دون تسجيل دخول، ويصل مع رسالة الدرجات عبر واتساب.',
        'Every student has a private results link that opens without signing in and arrives with the marks message on WhatsApp.'],
      bullets: [
        ['الحضور والتسميع والواجب والاختبارات لكل مادة ومدرس.', 'Attendance, recitation, homework and exams per subject and teacher.'],
        ['التقدير المصري: ممتاز، جيد جدًا، جيد، مقبول، ضعيف.', 'The Egyptian rating scale: excellent, very good, good, pass, weak.'],
        ['لا تظهر نتائج أي اختبار حتى ينشرها المدرس.', 'No exam result shows until the teacher publishes it.'],
      ],
      more: ['تفاصيل الدرجات والنتائج', 'More about marks and results', '/features/marks'],
    }),
    ({
      icon: 'layout-dashboard', mock: 'kpis', label: ['الصفحة الرئيسية', 'Home page'], title: ['الصفحة الرئيسية', 'Home page'],
      real: { shot: 'feat.dashboard.home', device: 'desk', path: '/admin' },
      text: ['صورة المركز اليوم في نظرة واحدة، ومنها إلى أي عمل بضغطة.', 'Your center today at a glance, and any task one tap away.'],
      bullets: [
        ['الطلاب المستمرون وحصص اليوم ونسبة الحضور.', 'Active students, today’s sessions and the attendance rate.'],
        ['المحصَّل هذا الشهر والمتأخرات، وأكثر الطلاب تأخرًا في السداد.', 'Collected this month, overdue amounts and the students most behind on payments.'],
        ['يرى كل مستخدم ما تسمح به صلاحياته فقط.', 'Every user sees only what their permissions allow.'],
      ],
      // there is no dashboard page of its own: the overview lists every feature
      more: ['تفاصيل لوحة المتابعة', 'More about the dashboard', '/features'],
    }),
];

const tour = section('hometour', 'product-tour', 'tabs', { title: TOUR_TITLE(), subtitle: TOUR_LEAD(), tabs: TABS.map(tab) }, { band: 'ink', anchor: 'tour' });

const safe = (icon: string, title: [string, string], text: [string, string]) => ({ icon, title: l(...title), text: l(...text), link: null, bullets: [] });

/** Trust and security: only what the platform does today (docs/PRIVACY.md §8, docs/OPS.md §6, docs/SITE.md §5.1). */
const security = section('homesafe', 'feature-grid', 'cards', {
  title: l('بيانات مركزك في أمان', 'Your center’s data, kept safe'),
  subtitle: l('ما نفعله لحماية بيانات طلابك وأولياء أمورهم، كما هو مطبَّق في النظام.', 'What we do to protect your students’ and parents’ data, as it runs in the system.'),
  columns: 3,
  items: [
    safe('database', ['قاعدة بيانات لكل مركز', 'A database for every center'], [
      'بيانات مركزك في قاعدة بيانات خاصة به، منفصلة تمامًا عن المراكز الأخرى، وتستطيع تصدير أي قائمة منها.',
      'Your center’s data lives in a database of its own, fully separate from other centers, and you can export any list from it.',
    ]),
    safe('shield-check', ['لكل مستخدم ما يحتاجه فقط', 'Each user sees only what they need'], [
      'أدوار وصلاحيات لكل شاشة. المدرس لا يرى المبالغ، ولا يرى محادثات واتساب.',
      'Roles and permissions for every screen. Teachers never see the money or the WhatsApp chats.',
    ]),
    safe('cloud', ['نسخ احتياطية يومية', 'Daily backups'], [
      'نسخة احتياطية كل ليلة لكل مركز، ونسخة مشفّرة منها خارج الخادم.',
      'A backup of every center every night, and an encrypted copy of it off the server.',
    ]),
    safe('lock', ['اتصال مشفّر ومفاتيح محمية', 'Encrypted connections, protected keys'], [
      'كل الصفحات عبر https. ورموز واتساب للأعمال ومفاتيح المنصة التعليمية تُحفظ مشفّرة، ولا تُعرض بعد حفظها.',
      'Every page runs over https. WhatsApp Business tokens and learning-platform keys are stored encrypted and never shown after saving.',
    ]),
    safe('file-check', ['إشعارات خصوصية واضحة', 'Clear privacy notices'], [
      'يقبل مالك المركز إشعار معالجة البيانات قبل تفعيل البوابة أو واتساب للأعمال، ويوافق ولي الأمر على إشعار الخصوصية عند أول دخول.',
      'The center owner accepts a data processing notice before the portal or WhatsApp Business is turned on, and parents accept a privacy notice at their first sign-in.',
    ]),
    // R5 (2026-10-22, docs/design/copy/drafts/home-trust-v2.md): the ECMS Pro site loads the ad tags after consent, so the
    // title names what stays tracker-free — the center websites and the portal (TAG_PAGE_TYPES: the platform host only)
    safe('zap', ['سريع، ومواقع المراكز دون أدوات تتبع', 'Fast, and center sites with no trackers'], [
      'صور المواقع من شبكة توصيل المحتوى (CDN)، ولا تحمّل مواقع المراكز ولا البوابة أي أدوات تتبع، ولا تُحمَّل الخريطة أو الفيديو من Google إلا بعد الضغط عليهما.',
      'Site images come from a content delivery network (CDN), and center websites and the portal load no trackers: a Google map or video loads only after a click.',
    ]),
  ],
}, { band: 'white', anchor: 'trust' });

/** «كيف تبدأ»: a real sequence (the renderer numbers it «الخطوة 1…»). Step 1 = the instant signup (production's mode). */
const steps = section('homesteps', 'steps', 'row', {
  title: l('ابدأ في ثلاث خطوات', 'Get started in three steps'),
  subtitle: l('لا تحتاج إلى تركيب أي برنامج. يعمل النظام في المتصفح على الكمبيوتر والهاتف.', 'Nothing to install. It runs in the browser on a computer or a phone.'),
  items: [
    {
      icon: 'user-plus', when: noText(), visual: 'otp', title: l('أنشئ حسابك', 'Create your account'),
      text: l('أدخل اسمك ورقم المحمول، ثم رمز التأكيد الذي يصلك في رسالة.', 'Enter your name and mobile number, then the confirmation code we send you.'),
    },
    {
      icon: 'link', when: noText(), visual: 'slug', title: l('جهّز مركزك', 'Set up your center'),
      text: l('اختر اسم مركزك ورابطه، ثم استورد طلابك من ملف إكسل.', 'Choose your center’s name and address, then import your students from an Excel file.'),
    },
    {
      icon: 'printer', when: noText(), visual: 'card', title: l('ابدأ العمل', 'Start working'),
      text: l('اطبع بطاقات الطلاب، وافتح شاشة الاستقبال، وسجّل حضور أول حصة.', 'Print the student cards, open the reception screen and take your first session’s attendance.'),
    },
  ],
}, { band: 'paper' });

const quote = (quoteAr: string, roleAr: string, quoteEn: string, roleEn: string) => ({
  quote: l(quoteAr, quoteEn), name: l('اسم توضيحي', 'Placeholder name'), role: l(roleAr, roleEn), center: noText(), photo: null,
});

/**
 * PLACEHOLDERS, hidden in both languages: never published as real quotes (owner decision 2026-10-16: no testimonial
 * until a real, approved one). Replace them with real ones (name, role, governorate, with the person's written consent),
 * then show the section from the editor — and swap the teaser's and the FAQ's bands, so white and paper keep alternating
 * (docs/DESIGN.md §9.3).
 */
const quotes = section('homequotes', 'testimonials', 'cards', {
  title: l('من أصحاب المراكز', 'From center owners'),
  items: [
    quote('كنا نقضي أول ساعة من كل يوم في مراجعة الكشوف. الآن يسجّل الطالب حضوره بنفسه عند الباب.', 'مدير مركز تعليمي، الجيزة',
      'We used to spend the first hour of every day checking registers. Now students check themselves in at the door.', 'Center manager, Giza'),
    quote('أكثر ما يطمئنني أن لكل إيصال رقمًا، وأن ولي الأمر يستطيع أن يراه على هاتفه.', 'محاسب، مركز تعليمي في المنصورة',
      'What reassures me most is that every receipt has a number, and parents can see it on their phones.', 'Accountant, a center in Mansoura'),
    quote('رسالة الدرجات بعد كل حصة جعلت أولياء الأمور يتابعون معنا أسبوعًا بأسبوع.', 'مدرس رياضيات، الإسكندرية',
      'The marks message after every session keeps parents following their children with us week by week.', 'Mathematics teacher, Alexandria'),
  ],
}, { band: 'white', hidden: HIDDEN });

/**
 * The teaser: the plan card is data-bound (`planCodes: ['learning']` — «باقة التعلّم», the highlighted plan the trial
 * runs on: its name, price or «تواصل معنا», trial line, «تفاصيل الأسعار»); `bullets` sit beside it: what BOTH plans
 * include (Phase 10: the two plans side by side on /pricing). A Learning plan made non-public leaves the card out.
 */
const teaser = section('homepricing', 'pricing', 'teaser', {
  title: l('باقتان بسعر ثابت لكل مركز', 'Two plans, a flat price per center'),
  subtitle: l(
    'كل ما تراه هنا في الباقتين، وتضيف باقة التعلّم إليه المقررات والاختبارات الإلكترونية لطلابك. شهريًا أو سنويًا، شاملة ضريبة القيمة المضافة 14%، ودون رسوم على عدد الطلاب.',
    'Everything listed here is in both plans, and the Learning plan adds online courses and quizzes for your students. Monthly or yearly, including 14% VAT, with no per-student fees.',
  ),
  showToggle: false,
  defaultPeriod: 'month',
  planCodes: ['learning'],
  note: l('الأسعار شاملة ضريبة القيمة المضافة 14%', 'Prices include 14% VAT'),
  bullets: [
    l('الحضور والحضور الذاتي', 'Attendance and self check-in'),
    l('شاشة الاستقبال والإيصالات', 'Reception screen and receipts'),
    // 2026-10-29: «الحسابات» (the list holds eight lines: payments and accounting share one)
    l('المدفوعات والاسترداد والحسابات', 'Payments, refunds and accounting'),
    l('الدرجات والاختبارات والنتائج', 'Marks, exams and results'),
    l('واتساب للأعمال ومحادثات واتساب', 'WhatsApp Business and WhatsApp chats'),
    l('موقع المركز وبوابة أولياء الأمور', 'The center website and the parent portal'),
    l('رسائل التذكير والإشعارات', 'Reminders and notifications'),
    l('الأدوار والصلاحيات', 'Roles and permissions'),
  ],
  paymentMethods: [],
}, { band: 'white' });

const faq = section('homefaq', 'faq', 'two-columns', {
  title: l('الأسئلة الشائعة', 'Frequently asked questions'),
  items: [
    // SEO-D (owner decision O1 (b), 2026-10-29): the one quoted colloquial searched phrase of the site's pages, «برنامج
    // السنتر» (K01's searched form), in an answer — an ALLOW entry with its reason in docs/design/copy/lint.py and
    // scripts/test/arabic-lint.spec.ts; the only other one is the pillar post's (content/blog.ts)
    qa('هل يصلح ECMS Pro لإدارة مركز الدروس الخصوصية؟', 'نعم، فقد صُمّم له، وكثيرون يسمّونه «برنامج السنتر»: نظام واحد للمجموعات ومواعيدها، والحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور، سواء كان في مركزك مدرس واحد أو مدرسون كثيرون.',
      'Does ECMS Pro suit a private tutoring center?', 'Yes, it is built for one, and many people call it a “center program”: one system for groups and their schedules, card attendance, fees and receipts and WhatsApp messages to parents, whether your center has one teacher or many.'),
    qa('هل أحتاج إلى بطاقة دفع لبدء التجربة؟', 'لا. تبدأ التجربة دون أي بيانات دفع، وتستمر 14 يومًا بكل المزايا. وعند انتهائها تختار الباقة، والدفع الشهري أو السنوي.',
      'Do I need a payment card to start the trial?', 'No. The trial starts without any payment details and lasts 14 days with every feature. When it ends, you choose your plan, and to pay monthly or yearly.'),
    qa('ماذا يحدث لبياناتي بعد انتهاء التجربة؟', 'تبقى بياناتك كما هي. اشترك قبل انتهاء مهلة السداد لتكمل العمل دون انقطاع، أو بعدها في أي وقت ليعود كل شيء كما كان. ولا تُحذف قاعدة بيانات أي مركز تلقائيًا.',
      'What happens to my data after the trial?', 'It stays as it is. Subscribe before the grace period ends to carry on without interruption, or at any time after that to get everything back. A center’s database is never deleted automatically.'),
    qa('كيف تصل الرسائل إلى أولياء الأمور؟',
      'من رقم مركزك على واتساب للأعمال إذا ربطته: تُرسل الرسالة بضغطة أو تلقائيًا، وتظهر حالة التسليم والقراءة. وإن لم تربطه، يفتح النظام محادثة واتساب من جهاز الموظف والرسالة مكتوبة. وفي الحالتين يُسجَّل كل ما أُرسل حتى لا يتكرر.',
      'How do messages reach parents?',
      'From your center’s WhatsApp Business number once you connect it: a message goes out in one tap or automatically, with delivered and read ticks. Until then, the system opens a WhatsApp chat on the staff member’s device with the message written. Either way, every message is logged so it isn’t sent twice.'),
    qa('هل تتقاضون رسومًا على رسائل واتساب؟',
      'لا يضيف ECMS Pro أي رسوم على الرسائل، وواتساب للأعمال مشمول في الباقتين. تحاسب Meta مركزك مباشرةً على رسائل القوالب حسب أسعارها، لأن الرقم وحسابه لدى Meta باسم مركزك.',
      'Do you charge for WhatsApp messages?',
      'ECMS Pro adds no fee for messages, and WhatsApp Business is included in both plans. Meta charges your center directly for template messages at its own prices, because the number and its Meta account are in your center’s name.'),
    qa('هل يعمل النظام على الهاتف؟', 'نعم. يعمل في متصفح الهاتف والكمبيوتر دون تثبيت. وتعمل شاشة الاستقبال وجهاز الحضور الذاتي على كمبيوتر بوضع ملء الشاشة.',
      'Does it work on a phone?', 'Yes. It runs in the browser on phones and computers with nothing to install. The reception screen and the self check-in device run full screen on a computer.'),
    qa('هل يمكن أن يكون لمركزي موقع إلكتروني؟',
      'نعم، وهو مشمول في الباقتين. تنشئه من بيانات مركزك بأربعة تصاميم جاهزة، وتنشر عليه المجموعات ومواعيدها والمدرسين ونموذج تسجيل، على رابط مركزك أو نطاقك الخاص.',
      'Can my center have its own website?',
      'Yes, and it is included in both plans. You build it from your center’s data in one of four ready designs, with your courses and their schedules, your teachers and a sign-up form, on your center’s address or your own domain.'),
    qa('هل يمكنني نقل بيانات طلابي من إكسل؟', 'نعم. ارفع ملف إكسل أو CSV، واربط أعمدته بحقول النظام، وراجع البيانات قبل الاستيراد. ويتوفر نموذج جاهز بالعربية.',
      'Can I bring my students over from Excel?', 'Yes. Upload an Excel or CSV file, match its columns to the system’s fields and review the data before importing. A ready-made Arabic template is included.'),
    qa('كيف يتابع ولي الأمر ابنه؟',
      'برسالة واتساب بعد الحصة، ورابط نتائج خاص لكل طالب، وبوابة الطلاب وأولياء الأمور: يدخلها برقم محموله فيرى الحضور والدرجات والنتائج المنشورة والمواعيد.',
      'How do parents follow their child?',
      'With a WhatsApp message after the session, a private results link for every student, and the student and guardian portal: they sign in with their mobile number to see attendance, marks, published results and the schedule.'),
    qa('هل بيانات مركزي منفصلة عن المراكز الأخرى؟', 'نعم. لكل مركز قاعدة بيانات مستقلة ورابط خاص، ولا يستطيع أي مركز الوصول إلى بيانات غيره.',
      'Is my center’s data separate from other centers?', 'Yes. Every center has its own database and its own address, and no center can reach another center’s data.'),
    qa('ما الأجهزة التي أحتاجها لشاشة الاستقبال؟',
      'كمبيوتر بنظام Windows، وطابعة إيصالات حرارية 80 مم أو 58 مم، وقارئ رموز USB. ودليل التجهيز خطوة بخطوة في [مركز المساعدة](/help/reception/set-up-reception-screen).',
      'What hardware does the reception screen need?',
      'A Windows computer, an 80 mm or 58 mm thermal receipt printer and a USB scanner. A step-by-step setup guide is in the [help center](/help/reception/set-up-reception-screen).'),
    qa('هل يرى المدرس المبالغ؟', 'لا. يرى المدرس مجموعاته وحصصه ودرجات طلابه فقط، ولا تظهر له المستحقات ولا المدفوعات.',
      'Can teachers see the money?', 'No. Teachers see their own groups, sessions and their students’ marks only. Dues and payments are hidden from them.'),
    qa('كيف أدفع اشتراك المركز؟',
      'من صفحة «اشتراك المركز» عبر صفحة دفع آمنة: ببطاقة بنكية، أو بمحفظة إلكترونية، أو برقم مرجعي في أي منفذ من منافذ فوري أو من تطبيق myFawry. وتصلك فاتورة بكل دفعة.',
      'How do I pay for my center’s subscription?',
      'From the “Center subscription” page, on a secure payment page: by bank card, by mobile wallet, or with a reference number at any Fawry outlet or in the myFawry app. Every payment comes with an invoice.'),
  ],
  jsonLd: true,
  more: MORE_QUESTIONS(),
}, { band: 'paper', anchor: 'faq' });

const cta = section('homecta', 'cta-band', 'contrast', ctaBand(
  l('جرّب ECMS Pro في مركزك 14 يومًا مجانًا', 'Try ECMS Pro at your center, free for 14 days'),
  l('أنشئ حساب مركزك، واستورد طلابك، وسجّل حضور أول حصة.', 'Create your center’s account, import your students and take your first session’s attendance.'),
  START_TRIAL(),
  BOOK_DEMO(),
));

export const HOME_PAGE: SeedPage = {
  slug: 'home',
  kind: 'home',
  title: l('الصفحة الرئيسية', 'Home page'),
  nav: { header: false, footer: false, order: 0 },
  langs: ['ar', 'en'],
  legalVersion: null,
  // Phase 7 (P7-E): with the media library the tour shows the real screens (one tour per language), the rest is Phase 6's;
  // Phase 11: the ~3-minute tour video under it (tour-video.ts)
  ...withMedia((m) => ({
    sections: [hero, trust, pairs, bentoOf(m), showcase, who, audiences, ...tourSections(m), ...tourVideoSections(m, 'hometourvideo', 'paper'), security, steps, quotes, teaser, faq, cta],
    seo: seo(
      'برنامج إدارة المراكز التعليمية في مصر',
      'برنامج عربي لإدارة المراكز التعليمية والدروس الخصوصية: الحضور بالبطاقة، والتحصيل والإيصالات، ورسائل واتساب لأولياء الأمور، وموقع وبوابة. جرّبه 14 يومًا مجانًا.',
      'Education center management software, Egypt',
      'Card attendance, fees and receipts, WhatsApp messages to parents from your own number, a website and a parent portal for your center. Try it free for 14 days.',
    ),
  })),
};
